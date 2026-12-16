/**
 * کمپین جامعِ «تخفیف در همهٔ حالتها» — دفتر آزمون ۴-۱۵۴ (هدف: بیش از ۷۰۰ سناریو).
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/deep-e2e-discount-matrix-700.mjs
 *
 * هفت خانواده (شمارهها در خلاصهٔ پایان):
 *   S1 — فروش: ۱۳ حالتِ تخفیف × ۲۰ حالتِ پرداخت (نقد/کارت/ترکیب/چک/نسیه/بارکد اعتباری...)
 *   S2 — برگشتِ فاکتورِ تخفیفی: کامل/جزئی/قیمتِ تمامِ مدیر/به بارکد/دو مرحلهای
 *   S3 — تعویض با تخفیف: ۳ گزینهٔ انتقال (NO/YES/YES_ZERO) × ۴ جایگزین × ۲ شکل × ۱۰ پرداخت
 *   S4 — زنجیرههای برگشت/تعویض — فقط نقد/کارت/اعتبار (طبق قانونِ مالک: چک/نسیه زنجیره نمیخواهد)
 *   S5 — ترکیبیِ چند قلم با ساختارهای تخفیفِ متفاوت × ۳ عملیات × ۵ پرداخت
 *   S6 — تخفیفِ اجباریِ مدیر (PriceAdjust): دامنه × نحوه × پیش‌نمایش/اعمال/فروش/برگشت/بازگردانی
 *   S7 — سیاست تخفیف و دروازهها: OFF/FIXED/سقف درصد/سقف مبلغ/رمز مدیر/درِ بسته
 *
 * فرمولهای مرجع (اینجا بازنویسیِ مستقلاند، نه کپیِ خروجیِ محصول):
 *   تخصیصِ خطوط: target = grandTotal؛ سهم نسبی روی `base = unitPrice×qty − discount`
 *     با floor و سپس بزرگ‌ترین باقی‌مانده (پیوند = ایندکس) تا جمع دقیقاً target شود.
 *   ارزش برگشتِ q تا از یک قلم: round(lineNet×upto/sold) − round(lineNet×prev/sold).
 *   سهم تخفیفِ فاکتورِ تاریخی هر خط: allocate(invoiceLevelDiscount, weights).
 *   انتقال تخفیف در تعویض: t = NO:0 · YES:min(d,R) · YES_ZERO: (R−N>0 ? min(d,R,R−N) : 0)
 *     با N = ارزش برگشتی، d = تخفیفِ تاریخیِ سهمِ برگشتی، R = خالصِ جایگزین، eff = R−t−N.
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-discount-matrix-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'isolated.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { priceAdjustService } = await import('../../src/main/services/PriceAdjustService.ts')
const { DEFAULT_MANAGER_PASSWORD, SETTING_KEYS } = await import('../../src/shared/receipt.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (v) => Number(v ?? 0)
const userId = seed.user('discount matrix 700 cashier')
const shiftId = seed.insert('Shift', {
  name: 'discount-matrix-700', number: 70001,
  dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId
})
const cashId = seed.insert('PaymentMethod', { key: 'DM700-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
/** شرط مالک (سهم نقدی صفر): فاکتور بدون پرداخت نقدی/کارتی واقعی (فقط بارکد) نقد برنمی‌گرداند. */
const realMoneyOfInvoice = invoiceId => Number(seed.one(`SELECT COALESCE(SUM(p.amount),0) s FROM "Payment" p JOIN "PaymentMethod" m ON m.id=p.methodId
  WHERE p.invoiceId=? AND p.voidedAt IS NULL AND m.kind IN ('CASH','CARD')`, invoiceId).s)
const refundFor = invoiceId => (realMoneyOfInvoice(invoiceId) > 0 ? 'CASH' : 'STORE_CREDIT')
const cardId = seed.insert('PaymentMethod', { key: 'DM700-CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
const today = toJalaliDate(new Date())
const DEBTOR = { firstName: 'مشتری', lastName: 'کمپین تخفیف', phone: '09120000000' }
seed.setting(SETTING_KEYS.discountTransferPolicy, { preventExtraRefund: true })

const POLICY_BASE = {
  mode: 'FREE', fixedMode: 'PERCENT', fixedValue: 0, allowLine: true, allowInvoice: true,
  maxPercent: 100, maxAmount: 0, wholesaleMaxPercent: 100, wholesaleMaxAmount: 0
}
const setPolicy = (patch = {}) => seed.setting(SETTING_KEYS.discountPolicy, { ...POLICY_BASE, ...patch })

// ---------- هِلپرهای پایه ----------
let sku = 0
function variant(price, stock = 60, tag = 'x', categoryId = null) {
  const cat = categoryId ?? seed.category(`DM700-CAT-${Math.ceil(++sku / 40)}`)
  const productId = seed.product(`DM700-${++sku}-${tag}`, cat)
  const id = seed.variant(productId, `DM700-S${sku}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=?, salePrice=? WHERE id=?').run(stock, price, id)
  return id
}
const stockOf = (id) => n(seed.one('SELECT stock FROM "ProductVariant" WHERE id=?', id).stock)
const invRow = (id) => seed.one('SELECT goodsTotal, discountTotal, grandTotal, paidTotal FROM "SaleInvoice" WHERE id=?', id)
const itemRows = (id) => seed.rows('SELECT id, variantId, qty, unitPrice, discount, lineTotal FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', id)
const returnRow = (id) => seed.one('SELECT id, total, refundMethod, refundAmount, refundStoreCreditAmount, storeCreditCode, refundNote FROM "SaleReturn" WHERE id=?', id)
// «اثرِ رد» فقط سندِ مالی است؛ بارکدهای اعتباریِ صادرهٔ خودِ آمادهسازی (پیش از
// تلاشِ فروش) جزوِ اثرِ محصول نیستند و در snapshot نمیآیند.
const snap = () => ({
  invoices: seed.count('SaleInvoice'), returns: seed.count('SaleReturn'),
  payments: seed.count('Payment')
})

async function expectReject(fn, re, label) {
  const before = snap()
  let caught = null
  try { await fn() } catch (e) { caught = e }
  assert.ok(caught, `${label}: باید رد میشد ولی قبول شد`)
  assert.ok(caught.isBusinessError, `${label}: خطای کسب‌وکار نیست — ${String(caught?.message ?? caught)}`)
  if (re) assert.match(String(caught.message), re, `${label}: پیام نامرتبط: ${caught.message}`)
  assert.deepEqual(snap(), before, `${label}: رد باید بدونِ هیچ اثری میبود`)
  return String(caught.message).slice(0, 90)
}

// ---------- تخصیصِ مستقل (floor + بزرگ‌ترین باقی‌مانده) ----------
function allocateShares(total, weights) {
  const amount = Math.max(0, Math.round(total))
  const clean = weights.map((w) => Math.max(0, Math.round(w)))
  const sum = clean.reduce((s, w) => s + w, 0)
  if (!amount || !sum) return clean.map(() => 0)
  const parts = clean.map((w, i) => { const exact = amount * w / sum; const fl = Math.floor(exact); return { i, fl, rem: exact - fl } })
  let left = amount - parts.reduce((s, p) => s + p.fl, 0)
  for (const p of [...parts].sort((a, b) => b.rem - a.rem || a.i - b.i)) {
    if (left <= 0) break
    p.fl++; left--
  }
  const out = Array(clean.length).fill(0)
  for (const p of parts) out[p.i] = p.fl
  return out
}
/** خالصِ هر خط پس از سهمِ تخفیفِ فاکتور (بدون مالیات/ارسال در فیکسچر). */
function lineNets(lineDefs, invoiceDiscount) {
  const bases = lineDefs.map((l) => Math.max(0, Math.round(l.unitPrice * l.qty - (l.discount ?? 0))))
  const target = Math.max(0, bases.reduce((s, b) => s + b, 0) - Math.max(0, Math.round(invoiceDiscount ?? 0)))
  return allocateShares(target, bases)
}
/** سهمِ تخفیفِ سطحِ فاکتور از هر خط (برای تخفیفِ تاریخیِ تعویض). */
function invoiceSharesOf(lineDefs, invoiceDiscount) {
  const weights = lineDefs.map((l) => Math.max(0, Math.round(l.unitPrice * l.qty - (l.discount ?? 0))))
  return allocateShares(Math.max(0, Math.round(invoiceDiscount ?? 0)), weights)
}

// ---------- پرداختها ----------
const STATES = {
  CASH: { cash: 1 },
  CARD: { card: 1 },
  CASH_CARD: { cash: 1, card: 1 },
  CHEQUE: { cheque: 1 },
  DEBT: { debt: 1 },
  DEBT_CHEQUE: { debt: 1, cheque: 1 },
  CASH_CHEQUE: { cash: 1, cheque: 1 },
  CASH_DEBT: { cash: 1, debt: 1 },
  CARD_CHEQUE: { card: 1, cheque: 1 },
  CARD_DEBT: { card: 1, debt: 1 },
  CASH_CARD_CHEQUE: { cash: 1, card: 1, cheque: 1 },
  CASH_CARD_DEBT: { cash: 1, card: 1, debt: 1 },
  ALL4: { cash: 1, card: 1, cheque: 1, debt: 1 },
  CREDIT1: { credit: 1, credits: 1 },
  CREDIT2: { credit: 1, credits: 2 },
  CASH_CREDIT: { cash: 1, credit: 1, credits: 1 },
  CARD_CREDIT: { card: 1, credit: 1, credits: 1 },
  CASH_CARD_CREDIT: { cash: 1, card: 1, credit: 1, credits: 1 },
  CASH_CARD_CREDIT_DEBT: { cash: 1, card: 1, credit: 1, debt: 1, credits: 1 },
  CREDIT_CHEQUE: { credit: 1, cheque: 1, credits: 1 }
}
const STATE_KEYS = Object.keys(STATES)
/** پرداختِ کامل = پولی که در paidTotal مینشیند (نقد+کارت+اعتبار؛ چک/نسیه نه). */
const PAID_FULL = new Set(['CASH', 'CARD', 'CASH_CARD', 'CREDIT1', 'CREDIT2', 'CASH_CREDIT', 'CARD_CREDIT', 'CASH_CARD_CREDIT'])

function splitParts(net, kinds) {
  const base = Math.floor(net / kinds.length)
  const out = {}
  kinds.forEach((k, i) => { out[k] = i === kinds.length - 1 ? net - base * (kinds.length - 1) : base })
  return out
}
async function creditTender(amount, count, suffix) {
  const out = []
  const base = Math.floor(amount / count)
  for (let i = 0; i < count; i++) {
    const a = i === count - 1 ? amount - base * (count - 1) : base
    if (a <= 0) continue
    const issued = await storeCreditService.issueManual({
      amount: a, multiUse: false, maxUses: 1, carryRemainder: true, days: 30,
      userId, managerPassword: DEFAULT_MANAGER_PASSWORD, note: `DM700 ${suffix} ${i}`
    })
    const row = seed.one('SELECT code FROM "StoreCredit" WHERE id=?', issued.id)
    out.push({ code: row.code, requestedAmount: a })
  }
  return out
}
/**
 * ساختِ فاکتور در یک حالتِ پرداخت. خالصِ فاکتور = gross − خط − فاکتوری.
 * نکتهٔ S223-D4: هر جا نقد+کارت+اعتبارِ لحظهٔ ساخت کمتر از خالص باشد (چک یا نسیه)،
 * فاکتور لحظهای بدهی میسازد ⇒ بدهکارِ هویتدار میفرستیم (چک همانجا پاک میشود).
 */
async function buildInvoice(stateKey, lineDefs, invoiceDiscount = 0, opts = {}) {
  const st = STATES[stateKey]
  const gross = lineDefs.reduce((s, l) => s + l.unitPrice * l.qty, 0)
  const lineDisc = lineDefs.reduce((s, l) => s + (l.discount ?? 0), 0)
  const net = Math.max(0, Math.round(gross - lineDisc - invoiceDiscount))
  const kinds = []
  if (st.cash) kinds.push('CASH')
  if (st.card) kinds.push('CARD')
  if (st.credit) kinds.push('CREDIT')
  if (st.cheque) kinds.push('CHEQUE')
  if (st.debt) kinds.push('DEBT')
  const parts = splitParts(net, kinds)
  const payments = []
  if (parts.CASH > 0) payments.push({ methodId: cashId, amount: parts.CASH, destination: 'CASH' })
  if (parts.CARD > 0) payments.push({ methodId: cardId, amount: parts.CARD, destination: 'CARD' })
  const storeCredits = parts.CREDIT > 0 ? await creditTender(parts.CREDIT, st.credits ?? 1, `${stateKey}-${sku}`) : []
  const immediate = (parts.CASH ?? 0) + (parts.CARD ?? 0) + (parts.CREDIT ?? 0)
  const needsDebtor = immediate < net
  const before = opts.snapshotFirst ? snap() : null
  const sale = await salesService.create({
    userId, shiftId, lines: lineDefs, invoiceDiscount, payments,
    ...(storeCredits.length ? { storeCredits } : {}),
    ...(needsDebtor ? { debtor: DEBTOR } : {}),
    ...(opts.managerPassword ? { managerPassword: opts.managerPassword } : {}),
    ...(opts.extra ?? {})
  })
  if (parts.CHEQUE > 0) {
    await salesService.addPayment({
      invoiceId: sale.id, kind: 'CHEQUE', amount: parts.CHEQUE,
      chequeNo: `DM700-${sale.id}`, bankName: 'ملت', dueDateJalali: today, userId
    })
  }
  if (before) assert.deepEqual(snap(), before, 'اثرِ جانبیِ ناخواسته پیش از رد')
  return { sale, net, gross, parts, lineDisc }
}

// ---------- چارچوبِ اجرا ----------
const results = []
let suite = ''
async function run(id, name, fn) {
  try {
    const detail = await fn()
    results.push({ suite, id, name, verdict: 'PASS', detail: detail ?? null })
  } catch (e) {
    results.push({ suite, id, name, verdict: 'FAIL', detail: String(e?.stack ?? e) })
    console.error(`❌ [${suite}] ${id} — ${name}\n${String(e?.stack ?? e)}`)
  }
  if (results.length % 40 === 0) console.log(`… ${results.length} سناریو اجرا شد`)
}

// فیکسچرِ ثابتِ S2/S3/S4/S5 (دستی حساب شده — نه از روی خروجیِ محصول)
//   خط A: ۱,۰۰۰,۰۰۰ با تخفیفِ خطیِ ۱۰۰,۰۰۰ → base 900,000
//   خط B: ۲,۰۰۰,۰۰۰ بدون تخفیف → base 2,000,000
//   تخفیفِ فاکتوریِ ۱۵۰,۰۰۰ → خالص ۲,۷۵۰,۰۰۰
//   تخصیصِ خطوط (floor+LR): A=853,448 · B=1,896,552
//   سهمِ فاکتوری: A=46,552 · B=103,448
//   d(فقط A)=100,000+46,552=146,552 · d(هر دو)=250,000
const FIX_A = { price: 1_000_000, lineDiscount: 100_000 }
const FIX_B = { price: 2_000_000, lineDiscount: 0 }
const FIX_INV = 150_000
const FIX_NET = 2_750_000
const FIX_NET_A = 853_448
const FIX_NET_B = 1_896_552
const FIX_D_A = 146_552
const FIX_D_ALL = 250_000
function fixLines() {
  return [
    { variantId: variant(FIX_A.price, 60, 'fixA'), qty: 1, unitPrice: FIX_A.price, discount: FIX_A.lineDiscount, tax: 0 },
    { variantId: variant(FIX_B.price, 60, 'fixB'), qty: 1, unitPrice: FIX_B.price, discount: FIX_B.lineDiscount, tax: 0 }
  ]
}
// صحتِ فیکسچر علیه فرمولِ مستقل (اگر دستیِ بالا غلط باشد، همینجا میایستد)
{
  const nets = lineNets([{ unitPrice: 1_000_000, qty: 1, discount: 100_000 }, { unitPrice: 2_000_000, qty: 1, discount: 0 }], FIX_INV)
  assert.deepEqual(nets, [FIX_NET_A, FIX_NET_B], 'فیکسچرِ دستی با تخصیصِ مستقل نمیخواند')
  const shares = invoiceSharesOf([{ unitPrice: 1_000_000, qty: 1, discount: 100_000 }, { unitPrice: 2_000_000, qty: 1, discount: 0 }], FIX_INV)
  assert.equal(shares[0] + shares[1], FIX_INV, 'جمعِ سهمِ فاکتوری')
}

// ═══════════════════ S1 — فروش: ۱۳ حالتِ تخفیف × ۲۰ حالتِ پرداخت ═══════════════════
suite = 'S1'
const S1_CASES = [
  { key: 'NONE', lines: () => [{ price: 1_000_000, disc: 0 }, { price: 2_000_000, disc: 0 }], inv: 0 },
  { key: 'ZERO', lines: () => [{ price: 1_000_000, disc: 0 }, { price: 2_000_000, disc: 0 }], inv: 0, explicitZero: true },
  { key: 'LINE10', lines: () => [{ price: 1_000_000, disc: 100_000 }, { price: 2_000_000, disc: 0 }], inv: 0 },
  { key: 'LINE20EACH', lines: () => [{ price: 1_000_000, disc: 200_000 }, { price: 2_000_000, disc: 400_000 }], inv: 0 },
  { key: 'INV10', lines: () => [{ price: 1_000_000, disc: 0 }, { price: 2_000_000, disc: 0 }], inv: 300_000 },
  { key: 'MIX', lines: () => [{ price: 1_000_000, disc: 100_000 }, { price: 2_000_000, disc: 0 }], inv: 300_000 },
  { key: 'FREE_LINE', lines: () => [{ price: 1_000_000, disc: 1_000_000 }, { price: 2_000_000, disc: 0 }], inv: 0 },
  { key: 'FREE_INV', lines: () => [{ price: 1_000_000, disc: 0 }, { price: 2_000_000, disc: 0 }], inv: 3_000_000 },
  { key: 'OVER_OK', lines: () => [{ price: 1_000_000, disc: 900_000 }, { price: 2_000_000, disc: 0 }], inv: 0, policy: { maxPercent: 20 }, manager: true },
  { key: 'OVER_REJ', lines: () => [{ price: 1_000_000, disc: 900_000 }, { price: 2_000_000, disc: 0 }], inv: 0, policy: { maxPercent: 20 }, reject: /سقف/ },
  { key: 'OFF_REJ', lines: () => [{ price: 1_000_000, disc: 100_000 }, { price: 2_000_000, disc: 0 }], inv: 0, policy: { mode: 'OFF' }, reject: /غیرفعال/ },
  { key: 'FIXED_OK', lines: () => [{ price: 1_000_000, disc: 0 }, { price: 2_000_000, disc: 0 }], inv: 300_000, policy: { mode: 'FIXED', fixedMode: 'PERCENT', fixedValue: 10, allowLine: false, allowInvoice: true } },
  { key: 'FIXED_LINE_REJ', lines: () => [{ price: 1_000_000, disc: 100_000 }, { price: 2_000_000, disc: 0 }], inv: 0, policy: { mode: 'FIXED', fixedMode: 'PERCENT', fixedValue: 10, allowLine: false, allowInvoice: true }, reject: /فقط تخفیف ثابت|مجاز نیست/ }
]
{
  let i = 0
  for (const stateKey of STATE_KEYS) {
    for (const c of S1_CASES) {
      const id = `S1-${String(++i).padStart(3, '0')}`
      await run(id, `${stateKey} × ${c.key}`, async () => {
        setPolicy(c.policy ?? {})
        const defs = c.lines().map((l) => ({ price: l.price, disc: l.disc }))
        const lineDefs = defs.map((l, idx) => ({
          variantId: variant(l.price, 60, `s1${idx}`), qty: 1, unitPrice: l.price, discount: l.disc, tax: 0
        }))
        const inv = c.inv
        const gross = defs.reduce((s, l) => s + l.price, 0)
        const lineDisc = defs.reduce((s, l) => s + l.disc, 0)
        const net = Math.max(0, gross - lineDisc - inv)
        if (c.reject) {
          const msg = await expectReject(
            () => buildInvoice(stateKey, lineDefs, inv, { manager: c.manager, snapshotFirst: false }),
            c.reject, `${stateKey}/${c.key}`
          )
          return `رد شد: ${msg}`
        }
        const { sale, parts } = await buildInvoice(stateKey, lineDefs, inv, c.manager ? { managerPassword: DEFAULT_MANAGER_PASSWORD } : {})
        const row = invRow(sale.id)
        assert.equal(n(row.goodsTotal), gross, 'goodsTotal')
        assert.equal(n(row.discountTotal), lineDisc + inv, 'discountTotal = خطی + فاکتوری')
        assert.equal(n(row.grandTotal), net, 'grandTotal = خالص')
        const paid = (parts.CASH ?? 0) + (parts.CARD ?? 0) + (parts.CREDIT ?? 0)
        assert.equal(n(row.paidTotal), paid, 'paidTotal فقط نقد+کارت+اعتبار')
        const items = itemRows(sale.id)
        assert.equal(items.length, defs.length, 'تعداد خطوط')
        defs.forEach((l, idx) => assert.equal(n(items[idx].discount), l.disc, `تخفیفِ خط ${idx} ثبت شد`))
        for (const l of lineDefs) assert.equal(stockOf(l.variantId), 59, 'انبار −۱')
        if (net === 0) assert.equal(n(row.paidTotal), 0, 'فاکتورِ رایگان: پرداخت صفر')
        return `gross=${gross} disc=${lineDisc + inv} net=${net} paid=${paid}`
      })
    }
  }
}

// ═══════════════════ S2 — برگشتِ فاکتورِ تخفیفی ═══════════════════
suite = 'S2'
const S2_STATES = ['CASH', 'CARD', 'CASH_CARD', 'CREDIT1', 'CASH_CREDIT', 'CHEQUE', 'DEBT', 'DEBT_CHEQUE', 'CASH_CHEQUE', 'ALL4']
const S2_FULL = new Set(['CASH', 'CARD', 'CASH_CARD', 'CREDIT1', 'CASH_CREDIT'])
async function buildS2(stateKey, suffix) {
  setPolicy({})
  const built = await buildInvoice(stateKey, fixLines(), FIX_INV, { managerPassword: undefined })
  return built
}
function declinedInput(invoiceId) {
  return {
    userId, shiftId, invoiceId, full: false, lines: [], refundDecision: 'DECLINED',
    refundMethod: 'NONE', refundNote: 'کمپین تخفیف ۴-۱۵۴', confirmOverpay: true
  }
}
{
  let i = 0
  // r1 — برگشتِ کامل
  for (const st of S2_STATES) {
    await run(`S2-R1-${++i}`, `کامل × ${st}`, async () => {
      const { sale, parts } = await buildS2(st, `r1-${st}`)
      const items = itemRows(sale.id)
      const full = declinedInput(sale.id)
      full.full = true
      full.lines = items.map((it) => ({ saleItemId: n(it.id), qty: 1 }))
      if (S2_FULL.has(st) && st !== 'CREDIT1') { full.refundDecision = 'METHOD'; full.refundMethod = 'CASH'; delete full.refundNote; delete full.confirmOverpay }
      const op = await salesService.createReturn(full)
      const row = returnRow(op.id)
      assert.equal(n(row.total), FIX_NET, 'مبلغِ برگشت = خالصِ فاکتور (تخفیف کسر شد)')
      if (S2_FULL.has(st) && st !== 'CREDIT1') {
        // قاعدهٔ محصول (دیاگ ۴-۱۵۴): سهمِ بارکدیِ پرداخت اول به اعتبار اصلی برمیگردد؛
        // نقدِ باقیمانده = paidTotal − creditFunded. اعتبارِ محض ⇒ صفر نقد.
        const creditFunded = n(parts.CREDIT)
        const expectedCash = FIX_NET - creditFunded
        assert.equal(n(row.refundAmount), expectedCash, 'بازپرداخت نقدی = پولِ واقعیِ دریافتی منهای سهمِ بارکد')
        assert.equal(String(row.refundMethod), expectedCash > 0 ? 'CASH' : 'NONE', 'روشِ بازپرداخت ثبت شد')
        if (expectedCash === 0)
          assert.match(String(row.refundNote ?? ''), /بازگشت|باقی نماند/, 'یادداشتِ بازگشتِ اعتباری ثبت شد')
      } else {
        assert.equal(n(row.refundAmount), 0, 'بدون پرداختی، بازپرداخت صفر')
      }
      // انبار: فروش ۶۰→۵۹ کرده؛ برگشتِ کامل باید به ۶۰ برگرداند (نه ۶۱).
      for (const it of items) assert.equal(stockOf(n(it.variantId)), 60, 'انبارِ هر دو قلم به اول برگشت')
      return `total=${n(row.total)} refund=${n(row.refundAmount)}`
    })
  }
  // r2 — برگشتِ قلم A (سهم تخصیصیافته)
  i = 0
  for (const st of S2_STATES) {
    await run(`S2-R2-${++i}`, `جزئیِ A × ${st}`, async () => {
      const { sale, parts } = await buildS2(st, `r2-${st}`)
      const items = itemRows(sale.id)
      const input = declinedInput(sale.id)
      input.lines = [{ saleItemId: n(items[0].id), qty: 1 }]
      if (S2_FULL.has(st) && st !== 'CREDIT1') { input.refundDecision = 'METHOD'; input.refundMethod = 'CASH'; delete input.refundNote; delete input.confirmOverpay }
      const op = await salesService.createReturn(input)
      const row = returnRow(op.id)
      assert.equal(n(row.total), FIX_NET_A, 'سهمِ قلم A از تخفیفِ فاکتوری کسر شد')
      if (S2_FULL.has(st) && st !== 'CREDIT1') {
        // برگشتِ جزئی روی فاکتورِ دارایِ بارکد: کلِ سهم به اعتبار برمیگردد، نقد صفر.
        const expectedCash = Math.max(0, FIX_NET_A - n(parts.CREDIT))
        assert.equal(n(row.refundAmount), expectedCash, 'بازپرداخت = سهمِ خالصِ A منهای سهمِ بارکد (کفِ صفر)')
        assert.equal(String(row.refundMethod), expectedCash > 0 ? 'CASH' : 'NONE', 'روشِ بازپرداخت')
      }
      assert.equal(stockOf(n(items[0].variantId)), 60, 'انبارِ A به اول برگشت')
      assert.equal(stockOf(n(items[1].variantId)), 59, 'انبارِ B (فروش‌خورده) دستنخورده')
      return `total=${n(row.total)}`
    })
  }
  // r3 — برگشتِ قلم B
  i = 0
  for (const st of S2_STATES) {
    await run(`S2-R3-${++i}`, `جزئیِ B × ${st}`, async () => {
      const { sale, parts } = await buildS2(st, `r3-${st}`)
      const items = itemRows(sale.id)
      const input = declinedInput(sale.id)
      input.lines = [{ saleItemId: n(items[1].id), qty: 1 }]
      if (S2_FULL.has(st) && st !== 'CREDIT1') { input.refundDecision = 'METHOD'; input.refundMethod = 'CASH'; delete input.refundNote; delete input.confirmOverpay }
      const op = await salesService.createReturn(input)
      const row = returnRow(op.id)
      assert.equal(n(row.total), FIX_NET_B, 'سهمِ قلم B از تخفیفِ فاکتوری کسر شد')
      if (S2_FULL.has(st) && st !== 'CREDIT1') {
        const expectedCash = Math.max(0, FIX_NET_B - n(parts.CREDIT))
        assert.equal(n(row.refundAmount), expectedCash, 'بازپرداخت = سهمِ خالصِ B منهای سهمِ بارکد (کفِ صفر)')
        assert.equal(String(row.refundMethod), expectedCash > 0 ? 'CASH' : 'NONE', 'روشِ بازپرداخت')
      }
      assert.equal(stockOf(n(items[1].variantId)), 60, 'انبارِ B به اول برگشت')
      assert.equal(stockOf(n(items[0].variantId)), 59, 'انبارِ A (فروش‌خورده) دستنخورده')
      return `total=${n(row.total)}`
    })
  }
  // r4 — بازپرداختِ «قیمتِ تمام» با رمز مدیر (بدون کسر تخفیف) — فقط پرداختهای کامل
  i = 0
  for (const st of S2_STATES.filter((s) => S2_FULL.has(s))) {
    await run(`S2-R4-${++i}`, `قیمتِ تمامِ مدیر × ${st}`, async () => {
      const { sale, parts } = await buildS2(st, `r4-${st}`)
      const items = itemRows(sale.id)
      const op = await salesService.createReturn({
        userId, shiftId, invoiceId: sale.id, full: false,
        lines: [{ saleItemId: n(items[0].id), qty: 1 }],
        refundMethod: refundFor(sale.id), managerFullRefund: true,
        managerPassword: DEFAULT_MANAGER_PASSWORD, overrideReason: 'رضایت مشتری در کمپین'
      })
      const row = returnRow(op.id)
      assert.equal(n(row.total), 1_000_000, 'قیمتِ تمامِ قلم A بدونِ کسرِ تخفیفِ خطی و فاکتوری')
      // روی فاکتورِ اعتباری: پولِ واقعی نیست ⇒ صفر نقد و روش «بدون بازپرداخت» (دیاگ ۴-۱۵۴).
      const expectedCash = Math.max(0, 1_000_000 - n(parts.CREDIT))
      assert.equal(n(row.refundAmount), expectedCash, 'بازپرداخت = لیستِ قیمت (یا صفر روی فاکتورِ اعتباری)')
      assert.equal(String(row.refundMethod), expectedCash > 0 ? 'CASH' : 'NONE', 'روشِ بازپرداخت')
      return `total=${n(row.total)}`
    })
  }
  // r5 — بازپرداخت به بارکدِ اعتباری — فقط پرداختهای کامل
  i = 0
  for (const st of S2_STATES.filter((s) => S2_FULL.has(s))) {
    await run(`S2-R5-${++i}`, `بازگشت به بارکد × ${st}`, async () => {
      const { sale, parts } = await buildS2(st, `r5-${st}`)
      const items = itemRows(sale.id)
      const op = await salesService.createReturn({
        userId, shiftId, invoiceId: sale.id, full: true,
        lines: items.map((it) => ({ saleItemId: n(it.id), qty: 1 })),
        refundMethod: 'STORE_CREDIT', creditDays: 30
      })
      const row = returnRow(op.id)
      assert.equal(n(row.total), FIX_NET, 'مبلغِ برگشت')
      // قاعدهٔ محصول (دیاگ ۴-۱۵۴): بازپرداختِ بارکدی = پولِ واقعیِ دریافتی؛ سهمِ بارکدیِ
      // پرداختشده به اعتبارِ اصلی برمیگردد (بارکدِ جدید نمیخواهد).
      const creditFunded = n(parts.CREDIT)
      const expectedNew = FIX_NET - creditFunded
      assert.equal(n(row.refundAmount), expectedNew, 'مبلغِ بارکدِ تازه = پولِ واقعیِ دریافتی')
      if (expectedNew > 0) {
        assert.equal(String(row.refundMethod), 'STORE_CREDIT', 'روشِ بازپرداخت بارکد ثبت شد')
        assert.ok(row.storeCreditCode, 'بارکدِ اعتباریِ تازه صادر شد')
        const bc = seed.one('SELECT amount, usedAmount FROM "StoreCredit" WHERE code=?', row.storeCreditCode)
        assert.equal(n(bc.amount) - n(bc.usedAmount), expectedNew, 'باقیماندهٔ بارکدِ تازه = کلِ مبلغ')
      } else {
        // اعتبارِ محض: همان بازگشتِ سهم به اعتبارِ اصلی، بدونِ بارکدِ جدید.
        assert.equal(String(row.refundMethod), 'NONE', 'بدون بارکدِ جدید')
        assert.equal(row.storeCreditCode, null, 'بارکدِ تازهای صادر نشد')
        assert.match(String(row.refundNote ?? ''), /بازگشت/, 'بازگشتِ سهم به اعتبارِ اصلی ثبت شد')
      }
      return `credit=${n(row.refundAmount)}`
    })
  }
  // r6 — دو مرحله (A سپس B): جمعِ مراحل باید دقیقاً خالصِ فاکتور شود — فقط بدونِ چک/نسیه
  i = 0
  for (const st of S2_STATES.filter((s) => S2_FULL.has(s))) {
    await run(`S2-R6-${++i}`, `دو مرحله × ${st}`, async () => {
      const { sale } = await buildS2(st, `r6-${st}`)
      const items = itemRows(sale.id)
      const inA = declinedInput(sale.id); inA.lines = [{ saleItemId: n(items[0].id), qty: 1 }]
      if (S2_FULL.has(st) && st !== 'CREDIT1') { inA.refundDecision = 'METHOD'; inA.refundMethod = 'CASH'; delete inA.refundNote; delete inA.confirmOverpay }
      const opA = await salesService.createReturn(inA)
      const inB = declinedInput(sale.id); inB.lines = [{ saleItemId: n(items[1].id), qty: 1 }]
      if (S2_FULL.has(st) && st !== 'CREDIT1') { inB.refundDecision = 'METHOD'; inB.refundMethod = 'CASH'; delete inB.refundNote; delete inB.confirmOverpay }
      const opB = await salesService.createReturn(inB)
      const tA = n(returnRow(opA.id).total), tB = n(returnRow(opB.id).total)
      assert.equal(tA, FIX_NET_A, 'مرحلهٔ اول')
      assert.equal(tB, FIX_NET_B, 'مرحلهٔ دوم')
      assert.equal(tA + tB, FIX_NET, 'جمعِ دو مرحله = خالصِ فاکتور (بدون ریالِ اضافه یا کم)')
      return `${tA}+${tB}=${tA + tB}`
    })
  }
}

// ═══════════════════ S3 — تعویض با تخفیف: ۳ گزینه × ۴ جایگزین × ۲ شکل × ۱۰ پرداخت ═══════════════════
suite = 'S3'
const S3_STATES = S2_STATES.slice()
const S3_OPTIONS = ['NO', 'YES', 'YES_ZERO']
/** جایگزینها: برای پرداختِ کامل مسیرِ بازپرداخت (منفی) هم پوشش دارد؛
 *  برای چک/نسیه فقط R ≥ N+d تا هر سه گزینه eff ≥ 0 بماند (پولی در کار نیست). */
function s3Reps(shape, paidFull) {
  const N = shape === 'A' ? FIX_NET_A : FIX_NET_ALL
  const d = shape === 'A' ? FIX_D_A : FIX_D_ALL
  if (paidFull) return [
    { k: 'LOW', gross: N - 100_000, disc: 0 },
    { k: 'EQ', gross: N, disc: 0 },
    { k: 'HIGH', gross: N + 200_000, disc: 0 },
    { k: 'HIGH_DISC', gross: N + 200_000, disc: 50_000 }
  ]
  return [
    { k: 'EQ_MIN', gross: N + d, disc: 0 },
    { k: 'HIGH', gross: N + Math.max(200_000, d) + 100_000, disc: 0 },
    { k: 'HIGH_DISC', gross: N + d + 300_000, disc: 100_000 },
    { k: 'HIGHER', gross: N + d + 500_000, disc: 0 }
  ]
}
const FIX_NET_ALL = FIX_NET
{
  let i = 0
  for (const st of S3_STATES) {
    const paidFull = PAID_FULL.has(st)
    for (const shape of ['A', 'ALL']) {
      const N = shape === 'A' ? FIX_NET_A : FIX_NET_ALL
      const d = shape === 'A' ? FIX_D_A : FIX_D_ALL
      for (const option of S3_OPTIONS) {
        for (const rep of s3Reps(shape, paidFull)) {
          const id = `S3-${String(++i).padStart(3, '0')}`
          await run(id, `${st} × ${shape} × ${option} × ${rep.k}`, async () => {
            setPolicy({})
            const { sale } = await buildInvoice(st, fixLines(), FIX_INV)
            const items = itemRows(sale.id)
            const lines = shape === 'A'
              ? [{ saleItemId: n(items[0].id), qty: 1 }]
              : items.map((it) => ({ saleItemId: n(it.id), qty: 1 }))
            const repVariant = variant(rep.gross, 60, 's3rep')
            const replacements = [{ variantId: repVariant, qty: 1, unitPrice: rep.gross, discount: rep.disc, tax: 0 }]
            const previewArgs = { invoiceId: n(sale.id), lines, replacements, invoiceDiscount: 0, discountTransferOption: option }
            const preview = await salesService.previewExchangeFunding(previewArgs)
            assert.equal(preview.ok, true, preview.error ?? 'preview')
            const R = rep.gross - rep.disc
            const delta = R - N
            const t = option === 'NO' ? 0
              : option === 'YES' ? Math.min(d, R)
                : (delta > 0 ? Math.min(d, R, delta) : 0)
            // قاعدهٔ محصول (دیاگ ۴-۱۵۴): بازپرداختِ منفیِ تعویض وقتی صفر میشود که
            // یا پولِ واقعی در کار نباشد (CREDIT1 کلِ فاکتور) یا برگشتِ جزئیِ فاکتورِ
            // نقدی+بارکدی باشد (اولویتِ بازگشت به بارکد). بقیه با همان فرمولِ خام.
            const clampEff = st === 'CREDIT1' || (st === 'CASH_CREDIT' && shape === 'A')
            const eff = clampEff ? Math.max(0, R - t - N) : R - t - N
            assert.equal(n(preview.discountTransfer?.historicalDiscount), d, 'تخفیفِ تاریخیِ اثباتشده')
            assert.equal(n(preview.discountTransfer?.capacity), R, 'ظرفیت = خالصِ جایگزین')
            assert.equal(n(preview.discountTransfer?.policyDelta), delta, 'Δ = R − N')
            assert.equal(n(preview.discountTransfer?.selectedAmount), t, 'مبلغِ انتقالِ انتخابشده')
            assert.equal(n(preview.returnTotal), N, 'ارزشِ برگشتِ پیش‌نمایش')
            assert.equal(n(preview.effectiveDiff), eff, 'اختلافِ مؤثر')
            const srcBefore = [stockOf(n(items[0].variantId)), stockOf(n(items[1].variantId))]
            const repBefore = stockOf(repVariant)
            const input = {
              userId, shiftId, invoiceId: n(sale.id), lines, replacements,
              invoiceDiscount: 0, discountTransferOption: option,
              expectedDiscountTransferAmount: t, expectedSettlementDiff: eff,
              requestIdempotencyKey: `dm700-ex-${id}`
            }
            if (eff > 0) input.methodId = cashId
            if (eff < 0) { input.refundMode = 'CASH'; input.exchangeSettlementDecision = 'METHOD' }
            // گاردِ «بازپرداختِ اضافه» (۴-۱۴۸): روی پرداختِ کامل، YES فقط وقتی رد
            // میشود که ارزشِ برگشتیِ او از NO بیشتر شود — اینجا همان انتظار است.
            if (option === 'YES' && PAID_FULL.has(st) && Math.max(0, N - R + t) > Math.max(0, N - R)) {
              const msg = await expectReject(() => salesService.createExchange(input), /بیشتر می‌شود/, 'گاردِ بازپرداختِ اضافه')
              return `گارد رد کرد: ${msg.slice(0, 60)}`
            }
            const committed = await salesService.createExchange(input)
            assert.equal(n(committed.returnTotal), N, 'تعهد: برگشت')
            assert.equal(n(committed.exchangeTotal), R - t, 'تعهد: خالصِ جایگزین پس از انتقال')
            assert.equal(n(committed.diff), eff, 'تعهد: اختلاف')
            assert.equal(n(committed.discountTransferAmount), t, 'تعهد: مبلغِ انتقال')
            assert.equal(committed.discountTransferOption, d > 0 ? option : null, 'گزینه فقط وقتی تخفیفِ تاریخی هست')
            const child = seed.one('SELECT grandTotal, discountTotal, paidTotal FROM "SaleInvoice" WHERE id=?', committed.exchangeInvoiceId)
            assert.equal(n(child.grandTotal), R - t, 'فاکتورِ فرزند')
            assert.equal(n(child.paidTotal), R - t, 'تسویهٔ فرزند')
            const events = seed.rows('SELECT eventType, amount FROM "DiscountTransferEvent" WHERE sourceReturnId=?', committed.returnId)
            const sumBy = (kind) => events.filter((e) => e.eventType === kind).reduce((s, e) => s + n(e.amount), 0)
            assert.equal(sumBy('TRANSFER'), t, 'رویدادِ انتقال')
            assert.equal(sumBy('EXPIRE'), d - t, 'رویدادِ انقضای باقی‌مانده')
            const srcAfter = [stockOf(n(items[0].variantId)), stockOf(n(items[1].variantId))]
            assert.equal(srcAfter[0], srcBefore[0] + (shape === 'A' || shape === 'ALL' ? 1 : 0), 'انبارِ برگشتیِ A')
            assert.equal(srcAfter[1], srcBefore[1] + (shape === 'ALL' ? 1 : 0), 'انبارِ برگشتیِ B')
            assert.equal(stockOf(repVariant), repBefore - 1, 'انبارِ جایگزین −۱')
            return `N=${N} d=${d} R=${R} t=${t} eff=${eff}`
          })
        }
      }
    }
  }
}

// ═══════════════════ S4 — زنجیرهها (فقط نقد/کارت/اعتبار — قانونِ مالک) ═══════════════════
suite = 'S4'
const S4_STATES = ['CASH', 'CARD', 'CASH_CARD', 'CREDIT1', 'CASH_CREDIT']
const cashFlowOf = (sid) => {
  const inRow = seed.one(`SELECT COALESCE(SUM(p.amount),0) s FROM "Payment" p
    JOIN "PaymentMethod" m ON m.id=p.methodId
    WHERE p.createdShiftId=? AND m.kind='CASH' AND p.kind='CASH' AND p.voidedAt IS NULL`, sid)
  const outRow = seed.one(`SELECT COALESCE(SUM(amount),0) s FROM "CashMovement"
    WHERE shiftId=? AND type IN ('RETURN_REFUND','EXCHANGE_REFUND')`, sid)
  return { cashIn: n(inRow.s), cashOut: n(outRow.s) }
}
async function exOnce(invoiceId, lines, repGross, repDisc, option, key) {
  const repVariant = variant(repGross, 60, 's4rep')
  const replacements = [{ variantId: repVariant, qty: 1, unitPrice: repGross, discount: repDisc, tax: 0 }]
  const previewArgs = { invoiceId, lines, replacements, invoiceDiscount: 0, discountTransferOption: option }
  const preview = await salesService.previewExchangeFunding(previewArgs)
  assert.equal(preview.ok, true, preview.error ?? 'preview')
  const eff = n(preview.effectiveDiff)
  const input = {
    userId, shiftId, invoiceId, lines, replacements, invoiceDiscount: 0,
    discountTransferOption: option,
    expectedDiscountTransferAmount: n(preview.discountTransfer?.selectedAmount),
    expectedSettlementDiff: eff, requestIdempotencyKey: `dm700-ch-${key}`
  }
  if (eff > 0) input.methodId = cashId
  if (eff < 0) { input.refundMode = 'CASH'; input.exchangeSettlementDecision = 'METHOD' }
  const committed = await salesService.createExchange(input)
  return { committed, repVariant, t: n(committed.discountTransferAmount), N: n(committed.returnTotal), R: n(committed.exchangeTotal) + n(committed.discountTransferAmount), eff }
}
const fullReturn = async (saleId, items, key) => salesService.createReturn({
  userId, shiftId, invoiceId: saleId, full: true,
  lines: items.map((it) => ({ saleItemId: n(it.id), qty: 1 })),
  refundMethod: refundFor(saleId)
})
{
  let i = 0
  // ch1 — دو نسلِ کامل: فروش → برگشت کامل → فروش تازه → برگشت کامل
  for (const st of S4_STATES) {
    await run(`S4-CH1-${++i}`, `دو نسل × ${st}`, async () => {
      setPolicy({})
      // تفاوتِ نقدیِ همین زنجیره (نه تجمعِ کلِ شیفت): هر نسل باید دقیقاً بیطرف بماند.
      const c0 = cashFlowOf(shiftId)
      const s1 = await buildInvoice(st, fixLines(), FIX_INV)
      const it1 = itemRows(s1.sale.id)
      const r1 = await fullReturn(s1.sale.id, it1, `ch1a-${st}`)
      assert.equal(n(returnRow(r1.id).total), FIX_NET, 'نسلِ اول: خالصِ برگشت')
      const s2 = await buildInvoice(st, fixLines(), FIX_INV)
      const it2 = itemRows(s2.sale.id)
      const r2 = await fullReturn(s2.sale.id, it2, `ch1b-${st}`)
      assert.equal(n(returnRow(r2.id).total), FIX_NET, 'نسلِ دوم: خالصِ برگشت')
      for (const it of [...it1, ...it2]) assert.equal(stockOf(n(it.variantId)), 60, 'همهٔ انبارها به اول برگشت')
      if (st === 'CASH') {
        const c1 = cashFlowOf(shiftId)
        const delta = (c1.cashOut - c1.cashIn) - (c0.cashOut - c0.cashIn)
        assert.equal(delta, 0, 'زنجیرهٔ دو نسلِ نقدی خالصِ صفر شد')
      }
      return `2×${FIX_NET} برگشت شد`
    })
  }
  // ch2 — تعویض با انتقال، تعویضِ دوم روی فرزند با انتقال، سپس برگشتِ نوه
  i = 0
  for (const st of S4_STATES) {
    await run(`S4-CH2-${++i}`, `زنجیرهٔ تعویض×۲+برگشت × ${st}`, async () => {
      setPolicy({})
      const s = await buildInvoice(st, fixLines(), FIX_INV)
      const items = itemRows(s.sale.id)
      const linesAll = items.map((it) => ({ saleItemId: n(it.id), qty: 1 }))
      const N = FIX_NET, d = FIX_D_ALL
      // جایگزینِ ۳۰۰هزار بالاتر از N تا انتقالِ YES از گاردِ «بازپرداختِ اضافه» بگذرد
      // (t ≤ R − N ⇒ ارزشِ برگشتیِ YES از NO بیشتر نمیشود).
      const e1 = await exOnce(n(s.sale.id), linesAll, N + 300_000, 0, 'YES', `ch2-1-${st}`)
      assert.equal(e1.t, Math.min(d, N), 'انتقالِ نسلِ اول = کلِ تخفیف')
      const child1 = itemRows(e1.committed.exchangeInvoiceId)
      const linesC1 = child1.map((it) => ({ saleItemId: n(it.id), qty: 1 }))
      const R2 = e1.R + 200_000
      const e2 = await exOnce(n(e1.committed.exchangeInvoiceId), linesC1, R2, 0, 'YES', `ch2-2-${st}`)
      // ۴-۷۷ ضدِ تکرار: تخفیفِ منتقلشده به فرزند بهعنوانِ منشأیِ قابلِ انتقال شمرده نمیشود.
      assert.equal(e2.t, 0, 'ضدِ تکرار: تخفیفِ دریافتیِ فرزند دوباره انتقال نمییابد')
      const child2 = itemRows(e2.committed.exchangeInvoiceId)
      const r3 = await fullReturn(e2.committed.exchangeInvoiceId, child2, `ch2-3-${st}`)
      const c2inv = seed.one('SELECT grandTotal FROM "SaleInvoice" WHERE id=?', e2.committed.exchangeInvoiceId)
      assert.equal(n(returnRow(r3.id).total), n(c2inv.grandTotal), 'برگشتِ نوه = خالصِ فرزندِ دوم')
      return `t1=${e1.t} t2=${e2.t} نوه برگشت شد`
    })
  }
  // ch3 — دو مرحلهٔ برگشت (A سپس B)
  i = 0
  for (const st of S4_STATES) {
    await run(`S4-CH3-${++i}`, `دو مرحلهٔ برگشت × ${st}`, async () => {
      setPolicy({})
      const s = await buildInvoice(st, fixLines(), FIX_INV)
      const items = itemRows(s.sale.id)
      const rA = await salesService.createReturn({
        userId, shiftId, invoiceId: s.sale.id, full: false,
        lines: [{ saleItemId: n(items[0].id), qty: 1 }], refundMethod: refundFor(s.sale.id)
      })
      const rB = await salesService.createReturn({
        userId, shiftId, invoiceId: s.sale.id, full: false,
        lines: [{ saleItemId: n(items[1].id), qty: 1 }], refundMethod: refundFor(s.sale.id)
      })
      const tA = n(returnRow(rA.id).total), tB = n(returnRow(rB.id).total)
      assert.equal(tA, FIX_NET_A, 'مرحلهٔ اول')
      assert.equal(tB, FIX_NET_B, 'مرحلهٔ دوم')
      assert.equal(tA + tB, FIX_NET, 'جمع = خالص')
      return `${tA}+${tB}`
    })
  }
  // ch4 — تعویض سپس برگشتِ کاملِ فرزند
  i = 0
  for (const st of S4_STATES) {
    await run(`S4-CH4-${++i}`, `تعویض سپس برگشت × ${st}`, async () => {
      setPolicy({})
      const s = await buildInvoice(st, fixLines(), FIX_INV)
      const items = itemRows(s.sale.id)
      const lines = items.map((it) => ({ saleItemId: n(it.id), qty: 1 }))
      const e = await exOnce(n(s.sale.id), lines, FIX_NET, 0, 'NO', `ch4-${st}`)
      assert.equal(e.t, 0, 'NO انتقالی ندارد')
      const child = itemRows(e.committed.exchangeInvoiceId)
      const r = await fullReturn(e.committed.exchangeInvoiceId, child, `ch4r-${st}`)
      assert.equal(n(returnRow(r.id).total), FIX_NET, 'برگشتِ فرزند = خالصِ او')
      return 'تعویض+برگشت سبز'
    })
  }
  // ch5 — سه تعویضِ متوالی (هر نسل انتقالِ YES)
  i = 0
  for (const st of S4_STATES) {
    await run(`S4-CH5-${++i}`, `سه تعویض × ${st}`, async () => {
      setPolicy({})
      const s = await buildInvoice(st, fixLines(), FIX_INV)
      const items = itemRows(s.sale.id)
      const lines1 = items.map((it) => ({ saleItemId: n(it.id), qty: 1 }))
      const e1 = await exOnce(n(s.sale.id), lines1, FIX_NET + 300_000, 0, 'YES', `ch5-1-${st}`)
      const c1 = itemRows(e1.committed.exchangeInvoiceId)
      const e2 = await exOnce(n(e1.committed.exchangeInvoiceId), c1.map((it) => ({ saleItemId: n(it.id), qty: 1 })), e1.R + 300_000, 0, 'YES', `ch5-2-${st}`)
      const c2 = itemRows(e2.committed.exchangeInvoiceId)
      const e3 = await exOnce(n(e2.committed.exchangeInvoiceId), c2.map((it) => ({ saleItemId: n(it.id), qty: 1 })), e2.R + 300_000, 0, 'YES', `ch5-3-${st}`)
      assert.ok(e1.t > 0, 'نسلِ اول کلِ تخفیفِ منبع را منتقل کرد')
      assert.equal(e2.t, 0, 'ضدِ تکرار: نسلِ دوم تخفیفِ منتقلشده را دوباره نمیبرد')
      assert.equal(e3.t, 0, 'ضدِ تکرار: نسلِ سوم هم چیزی برای انتقال ندارد')
      const c3 = itemRows(e3.committed.exchangeInvoiceId)
      const r = await fullReturn(e3.committed.exchangeInvoiceId, c3, `ch5r-${st}`)
      assert.ok(n(returnRow(r.id).total) > 0, 'برگشتِ نسلِ سوم')
      assert.equal(stockOf(n(items[0].variantId)), 60, 'منبعِ A برگشت')
      assert.equal(stockOf(n(items[1].variantId)), 60, 'منبعِ B برگشت')
      assert.equal(stockOf(e1.repVariant), 60, 'جایگزینِ ۱ برگشت')
      assert.equal(stockOf(e2.repVariant), 60, 'جایگزینِ ۲ برگشت')
      assert.equal(stockOf(e3.repVariant), 60, 'جایگزینِ ۳ هم فروش رفت و برگشت (۶۰→۵۹→۶۰)')
      return `t=${e1.t}/${e2.t}/${e3.t}`
    })
  }
  // ch6 — برگشتِ جزئیِ A سپس تعویضِ باقیماندهٔ B
  i = 0
  for (const st of S4_STATES) {
    await run(`S4-CH6-${++i}`, `جزئی سپس تعویض × ${st}`, async () => {
      setPolicy({})
      const s = await buildInvoice(st, fixLines(), FIX_INV)
      const items = itemRows(s.sale.id)
      const rA = await salesService.createReturn({
        userId, shiftId, invoiceId: s.sale.id, full: false,
        lines: [{ saleItemId: n(items[0].id), qty: 1 }], refundMethod: refundFor(s.sale.id)
      })
      assert.equal(n(returnRow(rA.id).total), FIX_NET_A, 'جزئیِ A')
      const d_B = invoiceSharesOf([{ unitPrice: 1_000_000, qty: 1, discount: 100_000 }, { unitPrice: 2_000_000, qty: 1, discount: 0 }], FIX_INV)[1]
      const e = await exOnce(n(s.sale.id), [{ saleItemId: n(items[1].id), qty: 1 }], FIX_NET_B, 0, 'NO', `ch6-${st}`)
      assert.equal(e.N, FIX_NET_B, 'ارزشِ برگشتِ B')
      assert.equal(e.t, 0, 'NO بدون انتقال')
      assert.equal(stockOf(n(items[0].variantId)), 60, 'A برگشت خورد (۶۰→۵۹→۶۰)')
      assert.equal(stockOf(n(items[1].variantId)), 60, 'B با تعویض جابهجا شد')
      assert.ok(d_B > 0, 'سهمِ تخفیفِ B مثبت است')
      return `N_B=${e.N}`
    })
  }
  // ch7 — سه فروشِ تخفیفیِ متفاوت با سه برگشتِ کامل
  i = 0
  for (const st of S4_STATES) {
    await run(`S4-CH7-${++i}`, `سه فروش و سه برگشت × ${st}`, async () => {
      const shapes = [
        { inv: 0, a: 100_000, b: 0 },
        { inv: 300_000, a: 0, b: 0 },
        { inv: 300_000, a: 100_000, b: 0 }
      ]
      let totalBack = 0
      for (const [idx, sh] of shapes.entries()) {
        setPolicy({})
        const defs = [
          { variantId: variant(1_000_000, 60, `ch7${idx}a`), qty: 1, unitPrice: 1_000_000, discount: sh.a, tax: 0 },
          { variantId: variant(2_000_000, 60, `ch7${idx}b`), qty: 1, unitPrice: 2_000_000, discount: sh.b, tax: 0 }
        ]
        const s = await buildInvoice(st, defs, sh.inv)
        const items = itemRows(s.sale.id)
        const r = await fullReturn(s.sale.id, items, `ch7-${idx}-${st}`)
        const total = n(returnRow(r.id).total)
        const expected = 3_000_000 - sh.a - sh.b - sh.inv
        assert.equal(total, expected, `شکلِ ${idx}: خالصِ برگشت`)
        totalBack += total
        for (const it of items) assert.equal(stockOf(n(it.variantId)), 60, `شکلِ ${idx}: انبار برگشت`)
      }
      return `جمع=${totalBack}`
    })
  }
  // ch8 — انتقالِ تخفیفِ فرزند دوباره به همان بازگشتِ منبع نمیچسبد (ضدِ تکرار)
  i = 0
  for (const st of S4_STATES) {
    await run(`S4-CH8-${++i}`, `ضدِ تکرارِ انتقال × ${st}`, async () => {
      setPolicy({})
      const s = await buildInvoice(st, fixLines(), FIX_INV)
      const items = itemRows(s.sale.id)
      const lines = items.map((it) => ({ saleItemId: n(it.id), qty: 1 }))
      const e1 = await exOnce(n(s.sale.id), lines, FIX_NET + 300_000, 0, 'YES', `ch8-1-${st}`)
      assert.equal(e1.t, FIX_D_ALL, 'کلِ تخفیفِ منبع منتقل شد')
      const srcEvents = seed.rows('SELECT eventType, amount FROM "DiscountTransferEvent" WHERE sourceReturnId=?', e1.committed.returnId)
      const tSum = srcEvents.filter((e) => e.eventType === 'TRANSFER').reduce((a, e) => a + n(e.amount), 0)
      const xSum = srcEvents.filter((e) => e.eventType === 'EXPIRE').reduce((a, e) => a + n(e.amount), 0)
      assert.equal(tSum, FIX_D_ALL, 'بازگشتِ منبع دقیقاً یک بار انتقال داد')
      assert.equal(xSum, 0, 'چیزی از تخفیفِ منبع هدر نرفت')
      const c1 = itemRows(e1.committed.exchangeInvoiceId)
      const childDiscount = c1.reduce((a, it) => a + n(it.discount), 0)
      const e2 = await exOnce(n(e1.committed.exchangeInvoiceId), c1.map((it) => ({ saleItemId: n(it.id), qty: 1 })), e1.R + 100_000, 0, 'YES', `ch8-2-${st}`)
      assert.ok(e2.t <= childDiscount, 'فرزند بیش از تخفیفِ خودش منتقل نمیکند')
      return `t1=${e1.t} t2=${e2.t}≤${childDiscount}`
    })
  }
}

// ═══════════════════ S5 — ترکیبیِ چند قلم: ۶ ساختار تخفیف × ۳ عملیات × ۵ پرداخت ═══════════════════
suite = 'S5'
const S5_STATES = ['CASH', 'CARD', 'CASH_CARD', 'CREDIT1', 'CASH_CREDIT']
const S5_CONFIGS = [
  { key: 'LINE_MIX', a: 100_000, b: 0, c: null, inv: 0 },
  { key: 'INV_ONLY', a: 0, b: 0, c: null, inv: 300_000 },
  { key: 'MIX_3LINES', a: 50_000, b: 200_000, c: 500_000, inv: 150_000 },
  { key: 'NEAR_FREE', a: 0, b: 0, c: null, inv: 2_999_000 },
  { key: 'LINE_100', a: 1_000_000, b: 0, c: null, inv: 0 },
  { key: 'CONTROL', a: 0, b: 0, c: null, inv: 0 }
]
function s5Lines(cfg) {
  const defs = [
    { unitPrice: 1_000_000, qty: 1, discount: cfg.a },
    { unitPrice: 2_000_000, qty: 1, discount: cfg.b }
  ]
  if (cfg.c != null) defs.push({ unitPrice: 500_000, qty: 1, discount: cfg.c })
  return defs
}
{
  let i = 0
  for (const cfg of S5_CONFIGS) {
    const defs = s5Lines(cfg)
    const nets = lineNets(defs, cfg.inv)
    const invShares = invoiceSharesOf(defs, cfg.inv)
    const net = nets.reduce((s, x) => s + x, 0)
    const d0 = defs[0].discount + invShares[0]
    for (const st of S5_STATES) {
      // — عملیاتِ برگشتِ کامل
      await run(`S5-FULL-${String(++i).padStart(3, '0')}`, `کامل × ${cfg.key} × ${st}`, async () => {
        setPolicy({})
        const lineDefs = defs.map((d) => ({ variantId: variant(d.unitPrice, 60, 's5'), qty: d.qty, unitPrice: d.unitPrice, discount: d.discount, tax: 0 }))
        const { sale } = await buildInvoice(st, lineDefs, cfg.inv)
        const items = itemRows(sale.id)
        const op = await salesService.createReturn({
          userId, shiftId, invoiceId: sale.id, full: true,
          lines: items.map((it) => ({ saleItemId: n(it.id), qty: 1 })), refundMethod: refundFor(sale.id)
        })
        assert.equal(n(returnRow(op.id).total), net, 'کلِ برگشت = خالصِ تخصیصیافته')
        for (const it of items) assert.equal(stockOf(n(it.variantId)), 60, 'انبار به اول برگشت (۶۰→۵۹→۶۰)')
        return `net=${net}`
      })
      // — عملیاتِ برگشتِ جزئیِ قلمِ اول
      await run(`S5-PART-${String(++i).padStart(3, '0')}`, `جزئی × ${cfg.key} × ${st}`, async () => {
        setPolicy({})
        const lineDefs = defs.map((d) => ({ variantId: variant(d.unitPrice, 60, 's5'), qty: d.qty, unitPrice: d.unitPrice, discount: d.discount, tax: 0 }))
        const { sale } = await buildInvoice(st, lineDefs, cfg.inv)
        const items = itemRows(sale.id)
        const op = await salesService.createReturn({
          userId, shiftId, invoiceId: sale.id, full: false,
          lines: [{ saleItemId: n(items[0].id), qty: 1 }], refundMethod: refundFor(sale.id)
        })
        assert.equal(n(returnRow(op.id).total), nets[0], 'سهمِ قلمِ اول پس از تخصیص')
        assert.equal(stockOf(n(items[0].variantId)), 60, 'قلمِ اول به اول برگشت')
        const rest = items.slice(1).every((it) => stockOf(n(it.variantId)) === 59)
        assert.ok(rest, 'بقیهٔ قلمها (فروش‌خورده) دستنخورده')
        return `line0=${nets[0]}`
      })
      // — عملیاتِ تعویضِ قلمِ اول با انتقالِ تخفیف
      if (nets[0] > 0) {
        await run(`S5-EXCH-${String(++i).padStart(3, '0')}`, `تعویض × ${cfg.key} × ${st}`, async () => {
          setPolicy({})
          const lineDefs = defs.map((d) => ({ variantId: variant(d.unitPrice, 60, 's5'), qty: d.qty, unitPrice: d.unitPrice, discount: d.discount, tax: 0 }))
          const { sale } = await buildInvoice(st, lineDefs, cfg.inv)
          const items = itemRows(sale.id)
          const N = nets[0]
          // جایگزینِ دقیقاً N + d0 ⇒ t = d0 (کلِ تخفیفِ تاریخی منتقل میشود) و
          // eff = 0 ⇒ از گاردِ «بازپرداختِ اضافه» میگذرد چون ارزشِ برگشتیِ YES = NO.
          const repGross = N + d0
          const repVariant = variant(repGross, 60, 's5rep')
          const replacements = [{ variantId: repVariant, qty: 1, unitPrice: repGross, discount: 0, tax: 0 }]
          const lines = [{ saleItemId: n(items[0].id), qty: 1 }]
          const preview = await salesService.previewExchangeFunding({
            invoiceId: n(sale.id), lines, replacements, invoiceDiscount: 0, discountTransferOption: 'YES'
          })
          assert.equal(preview.ok, true, preview.error ?? 'preview')
          const t = d0
          assert.equal(n(preview.discountTransfer?.historicalDiscount), d0, 'تخفیفِ تاریخیِ قلمِ اول')
          assert.equal(n(preview.discountTransfer?.selectedAmount), t, 'انتقالِ YES = کلِ تاریخچه')
          const eff = 0
          assert.equal(n(preview.effectiveDiff), eff, 'اختلافِ مؤثر صفر (بدونِ نقدِ اضافه)')
          const input = {
            userId, shiftId, invoiceId: n(sale.id), lines, replacements, invoiceDiscount: 0,
            discountTransferOption: 'YES', expectedDiscountTransferAmount: t, expectedSettlementDiff: eff,
            requestIdempotencyKey: `dm700-s5-${cfg.key}-${st}`
          }
          const committed = await salesService.createExchange(input)
          assert.equal(n(committed.discountTransferAmount), t, 'تعهدِ انتقال')
          assert.equal(n(committed.exchangeTotal), N, 'خالصِ جایگزین = ارزشِ برگشتی (کلِ تخفیف رفت)')
          const child = seed.one('SELECT grandTotal, paidTotal FROM "SaleInvoice" WHERE id=?', committed.exchangeInvoiceId)
          assert.equal(n(child.grandTotal), N, 'فاکتورِ فرزند')
          assert.equal(n(child.paidTotal), N, 'تسویهٔ فرزند')
          return `d0=${d0} t=${t}`
        })
      }
    }
  }
}

// ═══════════════════ S6 — تخفیفِ اجباریِ مدیر (PriceAdjust) ═══════════════════
suite = 'S6'
{
  let bi = 0
  for (const scope of ['ALL', 'CATEGORY', 'VARIANTS']) {
    for (const m of [{ mode: 'PERCENT', value: 10 }, { mode: 'AMOUNT', value: 100_000 }]) {
      const tag = `B${++bi}`
      const ctx = { scope, m, tag }
      const input = () => ({
        kind: 'DISCOUNT', mode: m.mode, value: m.value, scope, target: 'SALE',
        userId, password: DEFAULT_MANAGER_PASSWORD, note: `کمپین تخفیف ${tag}`,
        ...(scope === 'CATEGORY' ? { categoryId: ctx.cat } : {}),
        ...(scope === 'VARIANTS' ? { variantIds: [ctx.v1, ctx.v2] } : {})
      })
      await run(`S6-${tag}-1`, `پیش‌نمایش ${scope}/${m.mode}`, async () => {
        ctx.cat = seed.category(`DM700-ADJ-${tag}`)
        ctx.v1 = variant(1_000_000, 60, `adj-${tag}-a`, ctx.cat)
        ctx.v2 = variant(2_000_000, 60, `adj-${tag}-b`, ctx.cat)
        ctx.outside = variant(700_000, 60, `adj-${tag}-o`)
        ctx.old = { [ctx.v1]: 1_000_000, [ctx.v2]: 2_000_000, [ctx.outside]: 700_000 }
        const preview = await priceAdjustService.preview(input())
        ctx.preview = preview
        assert.ok(preview.lines.length >= 2, 'حداقل دو کالا در پیش‌نمایش')
        for (const line of preview.lines) {
          assert.ok(n(line.newPrice) < n(line.oldPrice), 'تخفیف قیمت را پایین میآورد')
          if (m.mode === 'AMOUNT') assert.equal(n(line.newPrice), Math.max(0, n(line.oldPrice) - m.value), 'AMOUNT: کسرِ مبلغ با کفِ صفر')
          else assert.ok(Math.abs((n(line.oldPrice) - n(line.newPrice)) - Math.round(n(line.oldPrice) * m.value / 100)) <= 1, 'PERCENT: درصد با رُندِ یکریالی')
        }
        return `${preview.lines.length} کالا`
      })
      await run(`S6-${tag}-2`, `اعمال ${scope}/${m.mode}`, async () => {
        const res = await priceAdjustService.apply(input())
        assert.ok(res.batchId > 0, 'دسته ثبت شد')
        assert.ok(res.changedCount >= 2, 'تعداد تغییرات')
        ctx.batchId = res.batchId
        for (const line of ctx.preview.lines) {
          const row = seed.one('SELECT salePrice FROM "ProductVariant" WHERE id=?', line.variantId)
          assert.equal(n(row.salePrice), n(line.newPrice), 'قیمتِ روی کالا = عددِ پیش‌نمایش (واگرایی ممنوع)')
        }
        const outsideRow = seed.one('SELECT salePrice FROM "ProductVariant" WHERE id=?', ctx.outside)
        if (scope === 'ALL') assert.equal(n(outsideRow.salePrice), n(ctx.preview.lines.find((l) => n(l.variantId) === ctx.outside)?.newPrice ?? 700_000 - (m.mode === 'AMOUNT' ? m.value : Math.round(700_000 * m.value / 100))), 'ALL: بیرون از دسته هم تغییر کرد')
        else assert.equal(n(outsideRow.salePrice), 700_000, 'دامنهٔ بیرونی دستنخورده')
        return `batch=${res.batchId} changed=${res.changedCount}`
      })
      await run(`S6-${tag}-3`, `فروش در قیمتِ تازه`, async () => {
        const p1 = n(seed.one('SELECT salePrice FROM "ProductVariant" WHERE id=?', ctx.v1).salePrice)
        const p2 = n(seed.one('SELECT salePrice FROM "ProductVariant" WHERE id=?', ctx.v2).salePrice)
        setPolicy({})
        const { sale } = await buildInvoice('CASH', [
          { variantId: ctx.v1, qty: 1, unitPrice: p1, discount: 0, tax: 0 },
          { variantId: ctx.v2, qty: 2, unitPrice: p2, discount: 0, tax: 0 }
        ], 0)
        const row = invRow(sale.id)
        assert.equal(n(row.goodsTotal), p1 + 2 * p2, 'فروش در قیمتِ تخفیف‌خورده')
        assert.equal(n(row.discountTotal), 0, 'تخفیفِ فروش صفر است (خودِ قیمت ارزان شده)')
        assert.equal(n(row.grandTotal), p1 + 2 * p2, 'جمع بدون کسرِ دوباره')
        ctx.saleId = sale.id
        return `total=${p1 + 2 * p2}`
      })
      await run(`S6-${tag}-4`, `برگشتِ فروشِ تخفیفی`, async () => {
        const items = itemRows(ctx.saleId)
        const op = await salesService.createReturn({
          userId, shiftId, invoiceId: ctx.saleId, full: true,
          lines: items.map((it) => ({ saleItemId: n(it.id), qty: 1 })), refundMethod: refundFor(ctx.saleId)
        })
        const row = returnRow(op.id)
        const inv = invRow(ctx.saleId)
        assert.equal(n(row.total), n(inv.grandTotal), 'برگشت = همان قیمتِ پرداختشده')
        assert.equal(n(row.refundAmount), n(inv.grandTotal), 'بازپرداخت = پرداختی')
        return `refund=${n(row.refundAmount)}`
      })
      await run(`S6-${tag}-5`, `بازگردانی به قیمتِ قبل`, async () => {
        const res = await priceAdjustService.revert({ batchId: ctx.batchId, userId, password: DEFAULT_MANAGER_PASSWORD })
        assert.ok(res, 'بازگردانی انجام شد')
        for (const [vid, oldPrice] of Object.entries(ctx.old)) {
          const row = seed.one('SELECT salePrice FROM "ProductVariant" WHERE id=?', n(vid))
          assert.equal(n(row.salePrice), oldPrice, 'قیمتِ قبل برگشت')
        }
        return 'قیمتها برگشت'
      })
    }
  }
  // پیش‌نمایشِ خالص: بدونِ apply هیچ قیمتی نباید عوض شود
  await run('S6-X1', 'پیش‌نمایش بدونِ اثر', async () => {
    const cat = seed.category('DM700-ADJ-X1')
    const v = variant(800_000, 60, 'adj-x1', cat)
    const before = n(seed.one('SELECT salePrice FROM "ProductVariant" WHERE id=?', v).salePrice)
    const preview = await priceAdjustService.preview({ kind: 'DISCOUNT', mode: 'PERCENT', value: 25, scope: 'VARIANTS', variantIds: [v], userId })
    assert.ok(preview.lines.length === 1, 'یک ردیف')
    const after = n(seed.one('SELECT salePrice FROM "ProductVariant" WHERE id=?', v).salePrice)
    assert.equal(after, before, 'پیش‌نمایش قیمتی را عوض نکرد')
    return 'بدون اثر'
  })
  // بازگردانیِ دوباره نباید قیمت را دوباره پایین بیاورد (ایستایی)
  await run('S6-X2', 'فروشِ پس از بازگردانی با قیمتِ قبلی', async () => {
    const cat = seed.category('DM700-ADJ-X2')
    const v = variant(900_000, 60, 'adj-x2', cat)
    const input = { kind: 'DISCOUNT', mode: 'PERCENT', value: 10, scope: 'VARIANTS', variantIds: [v], userId, password: DEFAULT_MANAGER_PASSWORD }
    const preview = await priceAdjustService.preview(input)
    const res = await priceAdjustService.apply(input)
    await priceAdjustService.revert({ batchId: res.batchId, userId, password: DEFAULT_MANAGER_PASSWORD })
    const price = n(seed.one('SELECT salePrice FROM "ProductVariant" WHERE id=?', v).salePrice)
    assert.equal(price, 900_000, 'پس از revert قیمتِ قبلی')
    setPolicy({})
    const { sale } = await buildInvoice('CASH', [{ variantId: v, qty: 1, unitPrice: price, discount: 0, tax: 0 }], 0)
    assert.equal(n(invRow(sale.id).grandTotal), 900_000, 'فروش در قیمتِ بازگردانیشده')
    assert.equal(n(preview.lines[0].newPrice), 810_000, 'پیش‌نمایشِ10٪ =810,000')
    return '900k برگشت و فروخته شد'
  })
}

// ═══════════════════ S7 — سیاست تخفیف و دروازهها ═══════════════════
suite = 'S7'
{
  let i = 0
  const L = (disc) => [
    { variantId: variant(1_000_000, 60, 's7'), qty: 1, unitPrice: 1_000_000, discount: disc, tax: 0 },
    { variantId: variant(2_000_000, 60, 's7'), qty: 1, unitPrice: 2_000_000, discount: 0, tax: 0 }
  ]
  const okSale = async (name, patch, lineDisc, inv, expectDisc) => run(`S7-${String(++i).padStart(2, '0')}`, name, async () => {
    setPolicy(patch)
    const { sale } = await buildInvoice('CASH', L(lineDisc), inv)
    const row = invRow(sale.id)
    assert.equal(n(row.discountTotal), expectDisc, 'تخفیفِ ثبت‌شده')
    assert.equal(n(row.grandTotal), 3_000_000 - expectDisc, 'خالص')
    return `disc=${expectDisc}`
  })
  const rejSale = async (name, patch, lineDisc, inv, re) => run(`S7-${String(++i).padStart(2, '0')}`, name, async () => {
    setPolicy(patch)
    const msg = await expectReject(() => buildInvoice('CASH', L(lineDisc), inv), re, name)
    return `رد: ${msg}`
  })

  await okSale('OFF بدون تخفیف قبول', { mode: 'OFF' }, 0, 0, 0)
  await rejSale('OFF + تخفیفِ خطی رد', { mode: 'OFF' }, 100_000, 0, /غیرفعال/)
  await rejSale('OFF + تخفیفِ فاکتوری رد', { mode: 'OFF' }, 0, 300_000, /غیرفعال/)
  await okSale('FIXED دقیق قبول', { mode: 'FIXED', fixedMode: 'PERCENT', fixedValue: 10, allowLine: false, allowInvoice: true }, 0, 300_000, 300_000)
  await rejSale('FIXED مبلغِ غلط رد', { mode: 'FIXED', fixedMode: 'PERCENT', fixedValue: 10, allowLine: false, allowInvoice: true }, 0, 200_000, /فقط تخفیف ثابت|مجاز نیست/)
  await rejSale('FIXED + خطی رد', { mode: 'FIXED', fixedMode: 'PERCENT', fixedValue: 10, allowLine: false, allowInvoice: true }, 100_000, 0, /فقط تخفیف ثابت|مجاز نیست/)
  await okSale('سقف ۲۰٪ · ۱۹٪ قبول', { maxPercent: 20 }, 570_000, 0, 570_000)
  await rejSale('سقف ۲۰٪ · ۳۰٪ بدون رمز رد', { maxPercent: 20 }, 900_000, 0, /سقف/)
  await run(`S7-${String(++i).padStart(2, '0')}`, 'سقف ۲۰٪ · ۳۰٪ با رمز مدیر قبول', async () => {
    setPolicy({ maxPercent: 20 })
    const { sale } = await buildInvoice('CASH', L(900_000), 0, { managerPassword: DEFAULT_MANAGER_PASSWORD })
    assert.equal(n(invRow(sale.id).discountTotal), 900_000, 'تخفیفِ فراتر از سقف با تأیید مدیر ثبت شد')
    return '900k با رمز'
  })
  await rejSale('درِ بستهٔ ردیف', { allowLine: false }, 100_000, 0, /بسته/)
  await rejSale('درِ بستهٔ فاکتور', { allowInvoice: false }, 0, 300_000, /بسته/)
  await okSale('درِ بستهٔ ردیف بدون تخفیف قبول', { allowLine: false }, 0, 0, 0)
  await rejSale('سقفِ مبلغی ۵۰هزار · ۶۰هزار رد', { maxAmount: 50_000 }, 60_000, 0, /سقف/)
  await run(`S7-${String(++i).padStart(2, '0')}`, 'سقفِ مبلغی · ۵۵هزار با رمز قبول', async () => {
    setPolicy({ maxAmount: 50_000 })
    const { sale } = await buildInvoice('CASH', L(55_000), 0, { managerPassword: DEFAULT_MANAGER_PASSWORD })
    assert.equal(n(invRow(sale.id).discountTotal), 55_000, 'با رمز از سقفِ مبلغی گذشت')
    return '55k با رمز'
  })
  await run(`S7-${String(++i).padStart(2, '0')}`, 'تعویضِ زیرِ سیاستِ OFF رد', async () => {
    setPolicy({ mode: 'OFF' })
    const { sale } = await buildInvoice('CASH', L(0), 0)
    const items = itemRows(sale.id)
    const rep = variant(900_000, 60, 's7rep')
    const lines = [{ saleItemId: n(items[0].id), qty: 1 }]
    const replacements = [{ variantId: rep, qty: 1, unitPrice: 900_000, discount: 50_000, tax: 0 }]
    const msg = await expectReject(async () => {
      const preview = await salesService.previewExchangeFunding({ invoiceId: n(sale.id), lines, replacements, invoiceDiscount: 0, discountTransferOption: 'NO' })
      assert.equal(preview.ok, true, preview.error ?? 'preview')
      await salesService.createExchange({
        userId, shiftId, invoiceId: n(sale.id), lines, replacements, invoiceDiscount: 0,
        discountTransferOption: 'NO', expectedDiscountTransferAmount: 0,
        expectedSettlementDiff: n(preview.effectiveDiff), requestIdempotencyKey: `dm700-s7-off-${i}`
      })
    }, /تخفیف|غیرفعال/, 'تعویضِ OFF')
    return `رد: ${msg}`
  })
  await run(`S7-${String(++i).padStart(2, '0')}`, 'تعویضِ بدون تخفیف زیرِ FIXED قبول', async () => {
    setPolicy({ mode: 'FIXED', fixedMode: 'PERCENT', fixedValue: 10, allowLine: false, allowInvoice: true })
    const { sale } = await buildInvoice('CASH', L(0), 0)
    const items = itemRows(sale.id)
    const rep = variant(1_500_000, 60, 's7rep2')
    const lines = [{ saleItemId: n(items[0].id), qty: 1 }]
    const replacements = [{ variantId: rep, qty: 1, unitPrice: 1_500_000, discount: 0, tax: 0 }]
    const preview = await salesService.previewExchangeFunding({ invoiceId: n(sale.id), lines, replacements, invoiceDiscount: 0, discountTransferOption: 'NO' })
    assert.equal(preview.ok, true, preview.error ?? 'preview')
    const eff = n(preview.effectiveDiff)
    const input = {
      userId, shiftId, invoiceId: n(sale.id), lines, replacements, invoiceDiscount: 0,
      discountTransferOption: 'NO', expectedDiscountTransferAmount: 0, expectedSettlementDiff: eff,
      requestIdempotencyKey: `dm700-s7-fixed-${i}`
    }
    if (eff > 0) input.methodId = cashId
    if (eff < 0) { input.refundMode = 'CASH'; input.exchangeSettlementDecision = 'METHOD' }
    const committed = await salesService.createExchange(input)
    assert.ok(committed.exchangeInvoiceId, 'تعویضِ بدون تخفیف ثبت شد')
    return `eff=${eff}`
  })
  await rejSale('تخفیفِ خطی بیش از مبلغِ خودِ ردیف رد', { maxPercent: 100 }, 2_000_000, 0, /مبلغ نهایی|غیرمنفی/)
  await rejSale('تخفیفِ منفی رد', {}, -100, 0, /تخفیف هر قلم|غیرمنفی/)
}

// ═══════════════════ جمع‌بندی ═══════════════════
console.log('\n══ خلاصهٔ کمپین تخفیف ۴-۱۵۴ ══')
const suites = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7']
let failCount = 0
for (const s of suites) {
  const rows = results.filter((r) => r.suite === s)
  const p = rows.filter((r) => r.verdict === 'PASS').length
  const f = rows.filter((r) => r.verdict === 'FAIL').length
  failCount += f
  console.log(`${s}: ${rows.length} سناریو — PASS=${p} FAIL=${f}`)
}
for (const r of results.filter((x) => x.verdict === 'FAIL'))
  console.log(`  ✗ ${r.id} ${r.name} — ${String(r.detail).split('\n').slice(0, 2).join(' | ').slice(0, 300)}`)
const passCount = results.length - failCount
console.log(`\nکل: ${results.length} سناریو · PASS=${passCount} · FAIL=${failCount}`)
assert.ok(results.length >= 700, `کمتر از ۷۰۰ سناریو: ${results.length}`)
assert.equal(failCount, 0, `${failCount} سناریو شکست خورد`)
console.log(`DISCOUNT-MATRIX PASS — ${results.length} سناریوی تخفیف در همهٔ حالتها بدون هیچ خرابکاری سبز شد.`)
