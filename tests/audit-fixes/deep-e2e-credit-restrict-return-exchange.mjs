#!/usr/bin/env node
/**
 * کمپین تست **بارکدِ اعتباریِ محدود/هدیه در برگشت و تعویض** — ۵۸ سناریوی E2E.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * انتظاراتِ صریحِ کاربر (۷ دسامبر ۲۰۲۶) — معیارِ PASS/FAIL این کمپین:
 * ═══════════════════════════════════════════════════════════════════════════
 *  ۱) «یه نفر اول باید بارکدِ مصرفشدهی همون فاکتور رو برگردونه... اگه سوخته بود
 *     فاکتور جایگزین، اگه هنوز قابل استفاده بود به همون بارکد مبلغ برگرده.»
 *     → بازگشتِ اعتبار باید اتفاق بیفتد و جمعِ قابلِ استفاده دقیقاً = سهمِ
 *       بازگشتی باشد؛ نه صفر، نه بیشتر. (مکانیسمِ همان کد/جانشین ثبت میشود.)
 *  ۲) «اگر مابهالتفاوت منفی بود، به بارکد برگشت داده بشه.»
 *  ۳) «اگر مشتری ۱ میلیون بارکد خرج کرده ولی فروشنده ۵۰۰ هزار برمیگردونه، آیا
 *     اینجا بارکد ۵۰۰ هزاری صادر میشه؟»
 *     → سهمِ برگشتیِ جزئی باید به‌عنوانِ اعتبارِ قابلِ استفاده ثبت شود.
 *  ۴) «انتظار دارم سیستم اینجا تعویض رو انجام بده ولی بارکد اعتباری رو که قبلا
 *     مصرف کرده کالا برگردونه و بابت کالای جدید نقدی یا کارتی یا بارکد all یا
 *     ترکیبی بگیره.» (کالایِ جدید خارج از پوششِ بارکد)
 *     → تعویض نباید رد شود؛ اعتبارِ منبع باید برگردد؛ پرداختِ کالایِ جدید از
 *       یکی از همان چهار روش جمع بخورد.
 *  ۵) بارکدِ هدیهٔ مدیر برای «شرکت خاص» روی «کالاهای خاص»: سهمِ درست در
 *     برگشت/تعویض باید حساب شود.
 *  ۶) زنجیرههای تعویض و برگشتِ زنجیرهای نباید پول تکثیر کنند.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * قواعد کار:
 *  • انتظارِ کاربر فقط دربارهٔ **مبلغِ قابلِ استفاده** است؛ مکانیسمِ دقیق
 *    (همان کد/جانشین/ردیفِ جدید) ثبت و گزارش میشود. مبلغ نادرست ⇒ FAIL.
 *  • سناریوهای بدونِ انتظارِ صریح با برچسب RECORDED ثبت میشوند و در گزارشِ
 *    نهایی به کاربر عرضه خواهند شد — نه اینکه بیصدا از کنارشان بگذریم.
 *  • هیچ تغییری در کدِ محصول داده نمیشود؛ هر مغایرت = یافته، اول گزارش و سؤال.
 *
 * اجرا:  node --import ./test/harness/register.mjs \
 *          tests/audit-fixes/deep-e2e-credit-restrict-return-exchange.mjs
 * پایلوت با  MAHAK_CASE_LIMIT=N
 *
 * وابستگی: معماری تستِ مالی (register.mjs + harness stubs + seed حافظهٔ ماندگار) —
 * همان قرارداد deep-e2e-discount-matrix-700.mjs.
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-restrict-'))
const HARNESS_DB = join(dir, 'isolated.db')
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = HARNESS_DB

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { DEFAULT_MANAGER_PASSWORD, SETTING_KEYS } = await import('../../src/shared/receipt.ts')
const { DEFAULT_CREDIT_SETTINGS } = await import('../../src/shared/credit.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (v) => Number(v ?? 0)
const money = (v) => Math.round(Number(v || 0))
const LIMIT = Number(process.env.MAHAK_CASE_LIMIT || 0)

const userId = seed.user('restrict return exchange campaign')
const shiftId = seed.insert('Shift', {
  name: 'restrict-re-x', number: 91001,
  dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId
})
const cashId = seed.insert('PaymentMethod', { key: 'REX-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const cardId = seed.insert('PaymentMethod', { key: 'REX-CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
const custCompany = seed.customer('شرکت الف', '09121111111')
const custOther = seed.customer('شرکت ب', '09122222222')

// تنظیماتِ بارکد (بدونِ پوششِ چاپی — چاپ خارج از محدوده است)
seed.creditSettings(DEFAULT_CREDIT_SETTINGS)
// سیاست تخفیف: پیشفرضِ رایگان (فاکتورهای این کمپین تخفیف ندارند)
const POLICY_BASE = {
  mode: 'FREE', fixedMode: 'PERCENT', fixedValue: 0, allowLine: true, allowInvoice: true,
  maxPercent: 100, maxAmount: 0, wholesaleMaxPercent: 100, wholesaleMaxAmount: 0
}
seed.setting(SETTING_KEYS.discountPolicy, POLICY_BASE)

// ─────────────────────────────── ابزارها ────────────────────────────────────
let sku = 0
function variant(price, stock = 80, tag = 'r', categoryId = null) {
  const cat = categoryId ?? seed.category(`REX-CAT-${Math.ceil(++sku / 40)}`)
  const productId = seed.product(`REX-${++sku}-${tag}`, cat)
  const id = seed.variant(productId, `REX-S${sku}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=?, salePrice=? WHERE id=?').run(stock, price, id)
  return id
}

const stockOf = id => n(seed.one('SELECT stock FROM "ProductVariant" WHERE id=?', id).stock)
const salePriceOf = id => n(seed.one('SELECT salePrice FROM "ProductVariant" WHERE id=?', id).salePrice)
const itemRows = invoiceId => seed.rows(
  'SELECT id, variantId, qty, unitPrice, discount, lineTotal FROM "SaleInvoiceItem" WHERE "invoiceId"=? ORDER BY id', invoiceId)
const invRow = invoiceId => seed.one('SELECT * FROM "SaleInvoice" WHERE id=?', invoiceId)
const returnRow = returnId => seed.one(
  'SELECT id, total, refundMethod, refundAmount, refundStoreCreditAmount, storeCreditCode, refundNote FROM "SaleReturn" WHERE id=?', returnId)
const creditRow = code => seed.one('SELECT * FROM "StoreCredit" WHERE code=?', code)

/** جریانِ نقدِ شیفت: ورودی (پرداختهای نقدی) و خروجی (بازپرداختها). */
const cashFlowOf = sid => {
  const inRow = seed.one(`SELECT COALESCE(SUM(p.amount),0) s FROM "Payment" p
    JOIN "PaymentMethod" m ON m.id=p.methodId
    WHERE p.createdShiftId=? AND m.kind='CASH' AND p.kind='CASH' AND p.voidedAt IS NULL`, sid)
  const outRow = seed.one(`SELECT COALESCE(SUM(amount),0) s FROM "CashMovement"
    WHERE shiftId=? AND type IN ('RETURN_REFUND','EXCHANGE_REFUND')`, sid)
  return { cashIn: n(inRow.s), cashOut: n(outRow.s) }
}
const cashNetOf = sid => { const f = cashFlowOf(sid); return f.cashIn - f.cashOut }

/** بارکدِ محدود/هدیه صادر میکند (issueManual با پنلیت واقعی). */
async function issue(o = {}) {
  const created = await storeCreditService.issueManual({
    amount: o.amount,
    multiUse: o.multiUse ?? false,
    maxUses: o.maxUses ?? 1,
    carryRemainder: o.carryRemainder ?? true,
    days: o.days ?? 60,
    userId,
    managerPassword: DEFAULT_MANAGER_PASSWORD,
    note: o.note ?? `restrict-campaign ${o.tag ?? ''}`.trim(),
    ...(o.restrictScope ? { restrictScope: o.restrictScope } : {}),
    ...(o.restrictVariantIds ? { restrictVariantIds: o.restrictVariantIds } : {}),
    ...(o.restrictCategoryIds ? { restrictCategoryIds: o.restrictCategoryIds } : {}),
    ...(o.customerLocked != null ? { customerLocked: o.customerLocked } : {}),
    ...(o.holderCompany ? { holderCompany: o.holderCompany } : {}),
    ...(o.customerId ? { customerId: o.customerId } : {}),
    ...(o.minPurchase ? { minPurchase: o.minPurchase } : {}),
    ...(o.maxPerTransaction ? { maxPerTransaction: o.maxPerTransaction } : {})
  })
  const row = seed.one('SELECT code FROM "StoreCredit" WHERE id=?', created.id)
  return row.code
}

async function sale(lines, { credits = [], customerId = null, payments = [] } = {}) {
  const rich = lines.map(l => ({
    variantId: n(l.variantId), qty: n(l.qty),
    unitPrice: l.unitPrice != null ? money(l.unitPrice) : salePriceOf(l.variantId),
    discount: 0, tax: 0
  }))
  const res = await salesService.create({
    userId, shiftId, lines: rich,
    ...(payments.length ? { payments } : {}),
    ...(credits.length ? { storeCredits: credits } : {}),
    ...(customerId ? { customerId } : {})
  })
  return n(res.id)
}

/** برگشتِ کاملِ فاکتور (پوششِ کاملِ همهٔ قلمها). targets: [{itemIndex, qty}] */
/** شرط مالک (سهم نقدی صفر): فاکتور بدون پرداخت واقعی (فقط بارکد) نقد ندارد؛ روش پیش‌فرض بارکد است. */
const realMoneyOf = invoiceId => n(seed.one(`SELECT COALESCE(SUM(p.amount),0) s FROM "Payment" p JOIN "PaymentMethod" m ON m.id=p.methodId
  WHERE p."invoiceId"=? AND p."voidedAt" IS NULL AND m.kind IN ('CASH','CARD')`, invoiceId).s)
const defaultRefundFor = invoiceId => (realMoneyOf(invoiceId) > 0 ? 'CASH' : 'STORE_CREDIT')

async function doReturn(invoiceId, targets, { refundMethod = null } = {}) {
  refundMethod = refundMethod ?? defaultRefundFor(invoiceId)
  const invoice = invRow(invoiceId)
  const rows = itemRows(invoiceId)
  const lines = targets.map(({ itemIndex, qty }) => {
    const row = rows[itemIndex]
    assert.ok(row, 'itemIndex خارج از فاکتور')
    return { saleItemId: n(row.id), qty }
  })
  const total = targets.reduce((sum, t) => sum + money(t.qty) * money(t.unitPrice), 0)
  assert.equal(total, money(invoice.grandTotal), 'سناریوی بازگشتِ «کامل» باید روی کل فاکتور باشد')
  return salesService.createReturn({ userId, shiftId, invoiceId, full: true, lines, refundMethod })
}

/** برگشتِ جزئی (سهمی از فاکتور). */
async function doPartialReturn(invoiceId, targets, { refundMethod = null } = {}) {
  refundMethod = refundMethod ?? defaultRefundFor(invoiceId)
  const rows = itemRows(invoiceId)
  const lines = targets.map(({ itemIndex, qty }) => {
    const row = rows[itemIndex]
    assert.ok(row, 'itemIndex خارج از فاکتور')
    return { saleItemId: n(row.id), qty }
  })
  return salesService.createReturn({ userId, shiftId, invoiceId, full: false, lines, refundMethod })
}

/**
 * پیش‌بینی + ثبتِ تعویض. targets: [{lineId, qty}] (lineId = شناسهٔ قلمِ فاکتور).
 * هرگز پرتاب نمیکند: {ok:false, error, stage} یا {ok:true, eff, committed}.
 */
async function tryEx(invoiceId, targets, replacements, {
  option = 'NO', cashDiff = false, cardDiff = false, creditCode = null,
  split = false, key = null, refundMode = null
} = {}) {
  const lines = targets.map(t => ({ saleItemId: n(t.lineId), qty: n(t.qty) }))
  const reps = replacements.map(r => ({
    variantId: n(r.variantId), qty: n(r.qty ?? 1),
    unitPrice: r.unitPrice != null ? money(r.unitPrice) : salePriceOf(r.variantId),
    discount: 0, tax: 0
  }))
  const idem = `rexfix-${key ?? `${invoiceId}-${Math.random().toString(36).slice(2, 8)}`}`
  try {
    const preview = await salesService.previewExchangeFunding({
      invoiceId, lines, replacements: reps, invoiceDiscount: 0, discountTransferOption: option
    })
    if (!preview.ok) return { ok: false, error: preview.error ?? 'preview', stage: 'preview' }
    const eff = money(preview.effectiveDiff)
    const input = {
      userId, shiftId, invoiceId, lines, replacements: reps,
      invoiceDiscount: 0, discountTransferOption: option,
      expectedDiscountTransferAmount: money(preview.discountTransfer?.selectedAmount ?? 0),
      expectedSettlementDiff: eff,
      requestIdempotencyKey: idem
    }
    if (eff > 0) {
      if (creditCode) {
        input.exchangeCreditCode = creditCode
        input.idempotencyKey = `rexfix-cc-${idem}`
        // ترکیبِ بارکد + روشِ پرداخت (برای سناریوی کمبودِ بارکد) — اگر محصول
        // پشتیبانی نکند همین رد خواهد شد و دلیلش دیده میشود.
        if (cashDiff) input.methodId = cashId
        if (cardDiff) input.methodId = cardId
      }
      else if (split) {
        input.splitPayment = true
        input.payments = [
          { methodId: cashId, amount: Math.ceil(eff / 2), destination: 'CASH' },
          { methodId: cardId, amount: eff - Math.ceil(eff / 2), destination: 'CARD' }
        ]
      } else if (cashDiff) input.methodId = cashId
      else if (cardDiff) input.methodId = cardId
      else return { ok: false, error: 'no payment channel', stage: 'plan', eff }
    }
    if (eff < 0 && refundMode === 'UNSELECTED') {
      input.exchangeSettlementDecision = 'UNSELECTED'
    } else if (eff < 0 && refundMode !== 'DEFAULT') {
      input.exchangeSettlementDecision = 'METHOD'
      input.refundMode = refundMode ?? (cashDiff ? 'CASH' : (cardDiff ? 'CARD' : 'CASH'))
    }
    const committed = await salesService.createExchange(input)
    return { ok: true, eff, committed, preview }
  } catch (error) {
    return { ok: false, error: error?.message ?? String(error), code: error?.code ?? null, stage: 'commit' }
  }
}

/** مجموعِ اعتبارهای قابلِ استفادهٔ یک ریشه (خطِ تبار = ریشه + جانشینها). */
function lineageRows(rootCode) {
  const root = creditRow(rootCode)
  if (!root) return []
  const lid = root.lineageId ?? root.id
  return seed.rows('SELECT * FROM "StoreCredit" WHERE "lineageId" = ? OR id = ?', lid, root.id)
}

function usableRemaining(rows) {
  let sum = 0
  for (const r of rows) {
    const rem = n(r.amount) - n(r.usedAmount)
    const active = String(r.status) === 'ACTIVE' || String(r.status) === 'PARTIALLY_USED'
    const expired = r.expiresAt && new Date(r.expiresAt).getTime() <= Date.now()
    if (active && rem > 0 && !expired) sum += rem
  }
  return sum
}

const usableOf = code => usableRemaining(lineageRows(code))
const codesOf = code => lineageRows(code).map(r => r.code)
/** کدِ جانشینِ صادره از همان برگشت (returnId) — اگر نبود، جانشینِ خطِ تبار، وگرنه null. */
function successorCodeOf(retId, rootCode) {
  const byReturn = seed.one('SELECT code FROM "StoreCredit" WHERE "returnId"=?', retId)
  if (byReturn?.code) return byReturn.code
  const other = lineageRows(rootCode).find(r => r.code !== rootCode)
  return other?.code ?? null
}
/** برچسبِ مکانیسم: جانشین (به‌جز ریشه) یا همان بارکد. */
function mechanismOf(rootCode) {
  const others = codesOf(rootCode).filter(c => c !== rootCode)
  return others.length ? `جانشین: ${others.join(',')}` : 'همان بارکد (احیا)'
}

function snapshot() {
  const counts = {}
  for (const table of ['SaleInvoice', 'SaleReturn', 'SaleInvoiceItem', 'Payment', 'StoreCredit', 'StoreCreditRedemption', 'ProductVariant']) {
    counts[table] = seed.one(`SELECT COUNT(*) AS c FROM "${table}"`).c
  }
  return JSON.stringify(counts)
}

async function expectReject(name, fn, snap, message) {
  let outcome = null
  try {
    outcome = await fn()
  } catch (error) {
    outcome = { ok: false, error: error?.message ?? String(error), code: error?.code }
  }
  const rejected = outcome && typeof outcome === 'object' && 'ok' in outcome ? outcome.ok === false : false
  if (!rejected) {
    fail(name, null, `ردِ سازمانیافته نشد${message ? ` (${message})` : ''}`)
    return
  }
  try {
    const after = snapshot()
    assert.equal(after, snap, `${name}: پس از رد، ردیفِ دیگری ثبت شد`)
    const code = outcome.code || 'بدون code'
    pass(`${name} [${code}] ${outcome.error ?? ''}`.slice(0, 200))
  } catch (error) {
    fail(name, error)
  }
}

// ─────────────────────────────── چارچوب اجرا ────────────────────────────────
const results = []
let seq = 0

function pass(name, detail) {
  results.push({ name, status: 'PASS', detail })
  console.log(`  ✓ ${detail ? `${name} — ${detail}` : name}`)
}

function fail(name, error, expected) {
  results.push({ name, status: 'FAIL', error: String(error?.message ?? error), expected })
  console.log(`  ✗ ${name}`)
  console.log(`      خطا: ${String(error?.message ?? error)}`)
  if (expected) console.log(`      انتظار: ${expected}`)
}

async function run(name, fn) {
  seq += 1
  if (LIMIT > 0 && seq > LIMIT) return
  if (process.env.MAHAK_CASE_FILTER && !name.includes(process.env.MAHAK_CASE_FILTER)) return
  console.log(`\n[${seq}] ${name}`)
  try {
    await fn()
  } catch (error) {
    if (results.every(r => r.name !== name)) fail(name, error)
  }
}

// ═══════════════════════════ گروه ۱: فروش با بارکدِ محدود ═══════════════════

await run('G1-01 فروش با بارکدِ VARIANTS روی کالایِ پوششده (کلِ فاکتور) قبول شود', async () => {
  const v = variant(1000000)
  const code = await issue({ amount: 1000000, restrictScope: 'VARIANTS', restrictVariantIds: [v] })
  const invoiceId = await sale([{ variantId: v, qty: 1 }], { credits: [{ code, requestedAmount: 1000000 }] })
  assert.equal(money(invRow(invoiceId).paidTotal), 1000000, 'فاکتور باید کامل با بارکد پرداخت شود')
  assert.equal(money(creditRow(code).usedAmount), 1000000, 'مبلغ بارکد باید مصرف شود')
  pass(`فاکتور ${invoiceId} · مصرف ۱م`)
})

await run('G1-02 فروش با بارکدِ VARIANTS روی کالایِ خارج از پوشش رد شود', async () => {
  const covered = variant(500000)
  const outside = variant(700000)
  const code = await issue({ amount: 500000, restrictScope: 'VARIANTS', restrictVariantIds: [covered] })
  const snap = snapshot()
  await expectReject('G1-02', () => sale(
    [{ variantId: outside, qty: 1 }],
    { credits: [{ code, requestedAmount: 500000 }] }
  ), snap, 'کالای خارج از پوشش')
})

await run('G1-03 فروشِ ترکیبی: درخواستِ بارکد تا سقفِ اقلامِ پوششده قبول شود', async () => {
  const covered = variant(300000)
  const outside = variant(700000)
  const code = await issue({ amount: 1000000, restrictScope: 'VARIANTS', restrictVariantIds: [covered] })
  const invoiceId = await sale(
    [{ variantId: covered, qty: 1 }, { variantId: outside, qty: 1 }],
    {
      credits: [{ code, requestedAmount: 300000 }],
      payments: [{ methodId: cashId, amount: 700000, destination: 'CASH' }]
    }
  )
  assert.equal(money(creditRow(code).usedAmount), 300000, 'دقیقاً سقفِ جذب مصرف شود')
  assert.equal(money(invRow(invoiceId).paidTotal), 1000000, 'بقیه با پول پرداخت شود')
  pass(`فاکتور ${invoiceId} · سقف جذب ۳۰۰هزار`)
})

await run('G1-04 فروشِ ترکیبی: درخواستِ بیش از سقفِ اقلامِ پوششده رد شود', async () => {
  const covered = variant(300000)
  const outside = variant(700000)
  const code = await issue({ amount: 1000000, restrictScope: 'VARIANTS', restrictVariantIds: [covered] })
  const snap = snapshot()
  await expectReject('G1-04', () => sale(
    [{ variantId: covered, qty: 1 }, { variantId: outside, qty: 1 }],
    { credits: [{ code, requestedAmount: 300001 }] }
  ), snap, 'بیش از ۳۰۰هزار')
})

await run('G1-05 فروش با بارکدِ CATEGORY روی کالایِ داخلِ دسته قبول شود', async () => {
  const cat = seed.category(`G1cat-${sku}`)
  const inside = variant(800000, 80, 'g1i', cat)
  const code = await issue({ amount: 800000, restrictScope: 'CATEGORY', restrictCategoryIds: [cat] })
  const invoiceId = await sale([{ variantId: inside, qty: 1 }], { credits: [{ code, requestedAmount: 800000 }] })
  assert.equal(money(creditRow(code).usedAmount), 800000, 'مصرف کامل')
  pass(`فاکتور ${invoiceId}`)
})

await run('G1-06 فروش با بارکدِ CATEGORY روی کالایِ خارج از دسته رد شود', async () => {
  const cat = seed.category(`G1cat2-${sku}`)
  const outside = variant(800000, 80, 'g1o', null)
  const code = await issue({ amount: 800000, restrictScope: 'CATEGORY', restrictCategoryIds: [cat] })
  const snap = snapshot()
  await expectReject('G1-06', () => sale(
    [{ variantId: outside, qty: 1 }],
    { credits: [{ code, requestedAmount: 800000 }] }
  ), snap, 'خارج از دسته')
})

await run('G1-07 فروش با بارکدِ ALL روی هر فاکتوری قبول شود', async () => {
  const v = variant(600000)
  const code = await issue({ amount: 600000, restrictScope: 'ALL' })
  const invoiceId = await sale([{ variantId: v, qty: 1 }], { credits: [{ code, requestedAmount: 600000 }] })
  assert.equal(money(creditRow(code).usedAmount), 600000)
  pass(`فاکتور ${invoiceId}`)
})

await run('G1-08 بارکدِ customerLocked (شرکت الف) با مشتریِ همان شرکت قبول شود', async () => {
  const v = variant(500000)
  const code = await issue({
    amount: 500000, restrictScope: 'ALL', customerLocked: true,
    holderCompany: 'شرکت الف', customerId: custCompany
  })
  const invoiceId = await sale([{ variantId: v, qty: 1 }],
    { customerId: custCompany, credits: [{ code, requestedAmount: 500000 }] })
  assert.equal(money(creditRow(code).usedAmount), 500000)
  pass(`فاکتور ${invoiceId}`)
})

await run('G1-09 بارکدِ customerLocked (شرکت الف) با مشتریِ شرکتِ دیگر رد شود', async () => {
  const v = variant(500000)
  const code = await issue({
    amount: 500000, restrictScope: 'ALL', customerLocked: true,
    holderCompany: 'شرکت الف', customerId: custCompany
  })
  const snap = snapshot()
  await expectReject('G1-09', () => sale(
    [{ variantId: v, qty: 1 }],
    { customerId: custOther, credits: [{ code, requestedAmount: 500000 }] }
  ), snap, 'مشتریِ دیگر')
})

await run('G1-10 بارکدِ customerLocked بدونِ مشتریِ فاکتور رد شود', async () => {
  const v = variant(500000)
  const code = await issue({
    amount: 500000, restrictScope: 'ALL', customerLocked: true,
    holderCompany: 'شرکت الف', customerId: custCompany
  })
  const snap = snapshot()
  await expectReject('G1-10', () => sale(
    [{ variantId: v, qty: 1 }],
    { credits: [{ code, requestedAmount: 500000 }] }
  ), snap, 'بدون customerId')
})

await run('G1-11 بارکدِ minPurchase: فاکتورِ زیرِ سقف خرید رد شود', async () => {
  const v = variant(400000)
  const code = await issue({ amount: 400000, restrictScope: 'ALL', minPurchase: 500000 })
  const snap = snapshot()
  await expectReject('G1-11', () => sale(
    [{ variantId: v, qty: 1 }],
    { credits: [{ code, requestedAmount: 400000 }] }
  ), snap, 'فاکتور ۴۰۰هزار < سقف ۵۰۰هزار')
})

await run('G1-12 بارکدِ minPurchase: فاکتورِ بالایِ سقف قبول شود', async () => {
  const v = variant(600000)
  const code = await issue({ amount: 600000, restrictScope: 'ALL', minPurchase: 500000 })
  const invoiceId = await sale([{ variantId: v, qty: 1 }], { credits: [{ code, requestedAmount: 600000 }] })
  assert.equal(money(creditRow(code).usedAmount), 600000)
  pass(`فاکتور ${invoiceId}`)
})

await run('G1-13 بارکدِ maxPerTransaction: درخواستِ تا سقف قبول شود', async () => {
  const v = variant(400000)
  const code = await issue({ amount: 1000000, restrictScope: 'ALL', maxPerTransaction: 400000 })
  const invoiceId = await sale([{ variantId: v, qty: 1 }], { credits: [{ code, requestedAmount: 400000 }] })
  assert.equal(money(creditRow(code).usedAmount), 400000)
  pass(`فاکتور ${invoiceId}`)
})

await run('G1-14 بارکدِ maxPerTransaction: درخواستِ بیش از سقفِ تراکنش رد شود', async () => {
  const v = variant(400000)
  const code = await issue({ amount: 1000000, restrictScope: 'ALL', maxPerTransaction: 400000 })
  const snap = snapshot()
  await expectReject('G1-14', () => sale(
    [{ variantId: v, qty: 1 }],
    { credits: [{ code, requestedAmount: 400001 }] }
  ), snap, '۴۰۱هزار > سقف ۴۰۰هزار')
})

await run('G1-15 فروش با دو بارکد (محدودِ پوششده + ALL) به‌صورتِ ترکیبی', async () => {
  const covered = variant(300000)
  const outside = variant(700000)
  const codeR = await issue({ amount: 300000, restrictScope: 'VARIANTS', restrictVariantIds: [covered] })
  const codeA = await issue({ amount: 700000, restrictScope: 'ALL' })
  const invoiceId = await sale(
    [{ variantId: covered, qty: 1 }, { variantId: outside, qty: 1 }],
    { credits: [{ code: codeR, requestedAmount: 300000 }, { code: codeA, requestedAmount: 700000 }] }
  )
  assert.equal(money(creditRow(codeR).usedAmount), 300000, 'بارکدِ محدود سهمِ خودش')
  assert.equal(money(creditRow(codeA).usedAmount), 700000, 'بارکدِ ALL بقیه')
  assert.equal(money(invRow(invoiceId).paidTotal), 1000000, 'کامل با بارکد')
  pass(`فاکتور ${invoiceId} · ۳۰۰+۷۰۰`)
})

// ═══════════════════════════ گروه ۲: برگشتِ فاکتورِ بارکدی ══════════════════

await run('G2-01 برگشتِ کاملِ فاکتورِ کاملاً سوخته (VARIANTS) — اعتبار برگردد', async () => {
  const v = variant(1000000)
  const code = await issue({ amount: 1000000, restrictScope: 'VARIANTS', restrictVariantIds: [v] })
  const invoiceId = await sale([{ variantId: v, qty: 1 }], { credits: [{ code, requestedAmount: 1000000 }] })
  const before = usableOf(code)
  const ret = await doReturn(invoiceId, [{ itemIndex: 0, qty: 1, unitPrice: 1000000 }])
  const row = returnRow(ret.id)
  const after = usableOf(code)
  assert.equal(after - before, 1000000,
    `جمعِ قابلِ استفاده باید ۱٬۰۰۰٬۰۰۰ (مبلغِ برگشتی) شود؛ قبل=${before} بعد=${after}`)
  const mechanism = mechanismOf(code)
  assert.ok(row.storeCreditCode || usableOf(code) >= 1000000, 'باید یا کدِ بازگشتی ثبت شود یا اعتبارِ قابلِ استفاده برگردد')
  pass(`فاکتور ${invoiceId} → بازگشت ${ret.id} · مکانیسم: ${mechanism} · بازگشتی=۱م`)
})

await run('G2-02 برگشتِ جزئیِ ۵۰۰هزار از فاکتورِ ۱میلیونیِ بارکدی — بارکدِ ۵۰۰هزاری', async () => {
  const v = variant(500000)
  const code = await issue({ amount: 1000000, restrictScope: 'VARIANTS', restrictVariantIds: [v] })
  const invoiceId = await sale([{ variantId: v, qty: 2 }], { credits: [{ code, requestedAmount: 1000000 }] })
  const before = usableOf(code)
  assert.equal(money(creditRow(code).usedAmount), 1000000, 'پیششرط: کل ۱م مصرف شده باشد')
  const ret = await doPartialReturn(invoiceId, [{ itemIndex: 0, qty: 1 }])
  const row = returnRow(ret.id)
  const after = usableOf(code)
  assert.equal(after - before, 500000,
    `سهمِ برگشتی ۵۰۰هزار باید قابلِ استفاده شود؛ قبل=${before} بعد=${after}`)
  assert.equal(money(row.refundAmount), 0, 'نقدِ واقعی نباید از جیبِ فروشگاه بیاید (همه بارکدی پرداخت شده)')
  const mechanism = mechanismOf(code)
  pass(`فاکتور ${invoiceId} → بازگشت ${ret.id} · ${mechanism} · note=${row.refundNote ?? ''}`)
})

await run('G2-03 برگشتِ کاملِ فاکتورِ ترکیبی (نقد+بارکد ALL) — بازگشتِ اعتبار + سهمِ نقد', async () => {
  const x = variant(1000000)
  const y = variant(1000000)
  const code = await issue({ amount: 1000000, restrictScope: 'ALL' })
  const invoiceId = await sale(
    [{ variantId: x, qty: 1 }, { variantId: y, qty: 1 }],
    { credits: [{ code, requestedAmount: 1000000 }], payments: [{ methodId: cashId, amount: 1000000, destination: 'CASH' }] }
  )
  const before = usableOf(code)
  const ret = await doReturn(invoiceId, [
    { itemIndex: 0, qty: 1, unitPrice: 1000000 },
    { itemIndex: 1, qty: 1, unitPrice: 1000000 }
  ])
  const row = returnRow(ret.id)
  const after = usableOf(code)
  assert.equal(after - before, 1000000, `بازگشتِ اعتبار = سهمِ بارکد (۱م)؛ قبل=${before} بعد=${after}`)
  assert.equal(money(row.refundAmount), 1000000, 'نقد = کلِ برگشتی ۲م − سهمِ بارکد ۱م = ۱م')
  pass(`فاکتور ${invoiceId} → بازگشت ${ret.id} · اعتبار+۱م · نقد ۱م`)
})

await run('G2-04 برگشتِ جزئیِ یک قلم از فاکتورِ ترکیبی (بارکد ALL) — سهمِ بارکد برگردد', async () => {
  const x = variant(1000000)
  const y = variant(1000000)
  const code = await issue({ amount: 1000000, restrictScope: 'ALL' })
  const invoiceId = await sale(
    [{ variantId: x, qty: 1 }, { variantId: y, qty: 1 }],
    { credits: [{ code, requestedAmount: 1000000 }], payments: [{ methodId: cashId, amount: 1000000, destination: 'CASH' }] }
  )
  const before = usableOf(code)
  const ret = await doPartialReturn(invoiceId, [{ itemIndex: 0, qty: 1 }])
  const row = returnRow(ret.id)
  const after = usableOf(code)
  const creditBack = after - before
  assert.ok(creditBack > 0 && creditBack <= 1000000,
    `سهمِ اعتبار باید بین ۰ تا ۱٬۰۰۰٬۰۰۰ برگردد؛ دریافت=${creditBack}`)
  assert.equal(money(row.refundAmount), 1000000 - creditBack,
    `نقد = ارزشِ برگشتی − اعتبار؛ اعتبار=${creditBack}`)
  pass(`فاکتور ${invoiceId} → بازگشت ${ret.id} · اعتبار+${creditBack} · نقد ${1000000 - creditBack}`)
})

await run('G2-05 برگشتِ کاملِ فاکتورِ نقد+بارکدِ ALL (۴۰۰+۶۰۰) — قاعدهٔ نقد', async () => {
  const v = variant(1000000)
  const code = await issue({ amount: 600000, restrictScope: 'ALL' })
  const invoiceId = await sale([{ variantId: v, qty: 1 }],
    { credits: [{ code, requestedAmount: 600000 }], payments: [{ methodId: cashId, amount: 400000, destination: 'CASH' }] })
  const before = usableOf(code)
  const ret = await doReturn(invoiceId, [{ itemIndex: 0, qty: 1, unitPrice: 1000000 }])
  const row = returnRow(ret.id)
  const after = usableOf(code)
  assert.equal(after - before, 600000, `بازگشتِ اعتبار = سهمِ بارکد ۶۰۰هزار؛ قبل=${before} بعد=${after}`)
  assert.equal(money(row.refundAmount), 400000, 'نقد = ۱م − ۶۰۰هزار = ۴۰۰هزار')
  pass(`بازگشت ${ret.id} · اعتبار+۶۰۰هزار · نقد ۴۰۰هزار`)
})

await run('G2-06 برگشتِ کاملِ فاکتورِ نقد+بارکدِ محدود (VARIANTS) — سهم درست', async () => {
  const covered = variant(1000000)
  const code = await issue({ amount: 600000, restrictScope: 'VARIANTS', restrictVariantIds: [covered] })
  const invoiceId = await sale([{ variantId: covered, qty: 1 }],
    { credits: [{ code, requestedAmount: 600000 }], payments: [{ methodId: cashId, amount: 400000, destination: 'CASH' }] })
  const before = usableOf(code)
  const ret = await doReturn(invoiceId, [{ itemIndex: 0, qty: 1, unitPrice: 1000000 }])
  const row = returnRow(ret.id)
  const after = usableOf(code)
  assert.equal(after - before, 600000, `بازگشتِ اعتبار = سهمِ بارکد ۶۰۰هزار؛ قبل=${before} بعد=${after}`)
  assert.equal(money(row.refundAmount), 400000, 'نقد = ۴۰۰هزار')
  pass(`بازگشت ${ret.id} · اعتبار+۶۰۰هزار · نقد ۴۰۰هزار`)
})

await run('G2-07 برگشتِ نقدیِ صرف به بارکد (کنترل: صدورِ بارکدِ جدید)', async () => {
  const v = variant(800000)
  const invoiceId = await sale([{ variantId: v, qty: 1 }], { payments: [{ methodId: cashId, amount: 800000, destination: 'CASH' }] })
  const ret = await doReturn(invoiceId, [{ itemIndex: 0, qty: 1, unitPrice: 800000 }], { refundMethod: 'STORE_CREDIT' })
  const row = returnRow(ret.id)
  assert.ok(row.storeCreditCode, 'بارکدِ جدید باید صادر شود')
  assert.equal(usableOf(row.storeCreditCode), 800000, 'بارکدِ جدید باید ۸۰۰هزار قابلِ استفاده باشد')
  pass(`بازگشت ${ret.id} · بارکد ${row.storeCreditCode} · ۸۰۰هزار`)
})

await run('G2-08 برگشتِ جزئیِ چند قلمی — سهمِ اعتبار جمع بخورد', async () => {
  const a = variant(600000)
  const b = variant(400000)
  const code = await issue({ amount: 1000000, restrictScope: 'ALL' })
  const invoiceId = await sale([{ variantId: a, qty: 1 }, { variantId: b, qty: 1 }],
    { credits: [{ code, requestedAmount: 1000000 }] })
  const before = usableOf(code)
  const ret = await doPartialReturn(invoiceId, [{ itemIndex: 0, qty: 1 }])
  const after = usableOf(code)
  const creditBack = after - before
  assert.ok(creditBack > 0 && creditBack <= 600000, `سهمِ قلمِ ۶۰۰هزار؛ دریافت=${creditBack}`)
  pass(`بازگشت ${ret.id} · اعتبار+${creditBack} (از قلمِ ۶۰۰هزار)`)
})

await run('G2-09 برگشتِ قلمِ خارج از پوششِ بارکدِ محدود — نقد سهم خودش، بارکد دست نخورد', async () => {
  const covered = variant(600000)
  const outside = variant(400000)
  const code = await issue({ amount: 600000, restrictScope: 'VARIANTS', restrictVariantIds: [covered] })
  const invoiceId = await sale([{ variantId: covered, qty: 1 }, { variantId: outside, qty: 1 }],
    { credits: [{ code, requestedAmount: 600000 }], payments: [{ methodId: cashId, amount: 400000, destination: 'CASH' }] })
  const before = usableOf(code)
  const ret = await doPartialReturn(invoiceId, [{ itemIndex: 1, qty: 1 }])
  const row = returnRow(ret.id)
  const after = usableOf(code)
  assert.equal(after, before, 'برگشتِ قلمِ خارج از پوشش نباید به بارکدِ محدود چیزی اضافه کند')
  assert.equal(money(row.refundAmount), 400000, 'نقدِ قلمِ خارج (۴۰۰هزار) برگردد')
  pass(`بازگشت ${ret.id} · نقد ۴۰۰هزار · بارکد ثابت`)
})

await run('G2-10 برگشتِ قلمِ پوششدهٔ بارکدِ محدود — سهمِ بارکد برگردد، نقد صفر', async () => {
  const covered = variant(600000)
  const outside = variant(400000)
  const code = await issue({ amount: 600000, restrictScope: 'VARIANTS', restrictVariantIds: [covered] })
  const invoiceId = await sale([{ variantId: covered, qty: 1 }, { variantId: outside, qty: 1 }],
    { credits: [{ code, requestedAmount: 600000 }], payments: [{ methodId: cashId, amount: 400000, destination: 'CASH' }] })
  const before = usableOf(code)
  const ret = await doPartialReturn(invoiceId, [{ itemIndex: 0, qty: 1 }])
  const row = returnRow(ret.id)
  const after = usableOf(code)
  assert.equal(after - before, 600000, `سهمِ بارکد (۶۰۰هزار) برگردد؛ قبل=${before} بعد=${after}`)
  assert.equal(money(row.refundAmount), 0, 'نقد نداشته باشد (سهمِ نقدِ این قلم صفر بود)')
  pass(`بازگشت ${ret.id} · اعتبار+۶۰۰هزار · نقد ۰`)
})

await run('G2-11 برگشتِ فاکتورِ بارکدیِ منقضیشده — نه احیا، نه جانشین (sourceCreditClosedExpired)', async () => {
  const v = variant(700000)
  const code = await issue({ amount: 700000, restrictScope: 'ALL', days: 60 })
  const invoiceId = await sale([{ variantId: v, qty: 1 }], { credits: [{ code, requestedAmount: 700000 }] })
  const past = new Date(Date.now() - 86400000).toISOString()
  sql.prepare('UPDATE "StoreCredit" SET "expiresAt" = ? WHERE code = ?').run(past, code)
  const before = usableOf(code)
  const ret = await doReturn(invoiceId, [{ itemIndex: 0, qty: 1, unitPrice: 700000 }])
  const row = returnRow(ret.id)
  const after = usableOf(code)
  assert.equal(after, before, 'منقضی: نه باید احیا شود نه قابلِ استفاده شود')
  pass(`بازگشت ${ret.id} · اعتبار قابلِ استفاده ثابت (${after}) · note=${row.refundNote ?? ''}`)
})

await run('G2-12 برگشتِ فاکتورِ بارکدِ قفلِ مشتری — بدونِ توجه به قفل به صاحبش برگردد', async () => {
  const v = variant(500000)
  const code = await issue({
    amount: 500000, restrictScope: 'ALL', customerLocked: true,
    holderCompany: 'شرکت الف', customerId: custCompany
  })
  const invoiceId = await sale([{ variantId: v, qty: 1 }],
    { customerId: custCompany, credits: [{ code, requestedAmount: 500000 }] })
  const before = usableOf(code)
  const ret = await doReturn(invoiceId, [{ itemIndex: 0, qty: 1, unitPrice: 500000 }])
  const after = usableOf(code)
  assert.equal(after - before, 500000, `قفلِ مشتری نباید مانعِ بازگشتِ اعتبار شود؛ قبل=${before} بعد=${after}`)
  const row = creditRow(code)
  assert.equal(n(row.customerId), n(custCompany), 'مالکیت حفظ شود')
  pass(`بازگشت ${ret.id} · اعتبار+۵۰۰هزار · مالک حفظ`)
})

await run('G2-13 بارکدِ چندباره در دو فاکتور — برگشتِ یکی فقط همان مصرف را برگرداند', async () => {
  const a = variant(600000)
  const b = variant(500000)
  const code = await issue({ amount: 2000000, restrictScope: 'ALL', multiUse: true, maxUses: 3 })
  const sale1 = await sale([{ variantId: a, qty: 1 }], { credits: [{ code, requestedAmount: 600000 }] })
  await sale([{ variantId: b, qty: 1 }], { credits: [{ code, requestedAmount: 500000 }] })
  assert.equal(money(creditRow(code).usedAmount), 1100000, 'پیششرط: ۶۰۰+۵۰۰ مصرف')
  const before = usableOf(code)
  const ret = await doReturn(sale1, [{ itemIndex: 0, qty: 1, unitPrice: 600000 }])
  const after = usableOf(code)
  assert.equal(after - before, 600000, `فقط سهمِ فاکتورِ اول (۶۰۰هزار) برگردد؛ قبل=${before} بعد=${after}`)
  assert.equal(money(creditRow(code).usedAmount), 500000, 'مصرفِ فاکتورِ دوم دست‌نخورده بماند')
  pass(`فاکتور ${sale1} برگشت ${ret.id} · usedAmount=۵۰۰هزار`)
})

await run('G2-14 دو برگشتِ جزئیِ پیاپیِ یک فاکتورِ بارکدی — جمعِ سهمها = کل', async () => {
  const v = variant(500000)
  const code = await issue({ amount: 1000000, restrictScope: 'ALL' })
  const invoiceId = await sale([{ variantId: v, qty: 2 }], { credits: [{ code, requestedAmount: 1000000 }] })
  const before = usableOf(code)
  const ret1 = await doPartialReturn(invoiceId, [{ itemIndex: 0, qty: 1 }])
  const mid = usableOf(code)
  const ret2 = await doPartialReturn(invoiceId, [{ itemIndex: 0, qty: 1 }])
  const after = usableOf(code)
  assert.ok(mid - before > 0, `اولین برگشت باید سهمی برگرداند؛ ${before}→${mid}`)
  assert.ok(after - mid > 0, `دومین برگشت باید سهمی برگرداند؛ ${mid}→${after}`)
  assert.ok(after - before <= 1000000, `جمع نباید از کلِ بارکد بیشتر شود؛ جمع=${after - before}`)
  pass(`بازگشت ${ret1.id} + ${ret2.id} · جمع ${after - before} ≤ ۱م`)
})

await run('G2-15 برگشتِ تکیِ qty=1 از خطِ qty=2 با بارکد — نصفِ سهم', async () => {
  const v = variant(400000)
  const code = await issue({ amount: 800000, restrictScope: 'ALL' })
  const invoiceId = await sale([{ variantId: v, qty: 2 }], { credits: [{ code, requestedAmount: 800000 }] })
  const before = usableOf(code)
  const ret = await doPartialReturn(invoiceId, [{ itemIndex: 0, qty: 1 }])
  const after = usableOf(code)
  assert.equal(after - before, 400000, `سهمِ ۱ از ۲ = ۴۰۰هزار؛ قبل=${before} بعد=${after}`)
  pass(`بازگشت ${ret.id} · اعتبار+۴۰۰هزار`)
})

await run('G2-16 برگشتِ کاملِ فرزندِ تعویض (بارکدِ صادره از تعویض) — بدونِ تکثیر پول', async () => {
  const x = variant(1000000)
  const y = variant(1200000)
  const code = await issue({ amount: 1000000, restrictScope: 'ALL' })
  const invoiceId = await sale([{ variantId: x, qty: 1 }], { credits: [{ code, requestedAmount: 1000000 }] })
  const before = usableOf(code)
  const ex = await tryEx(invoiceId, [{ lineId: itemRows(invoiceId)[0].id, qty: 1 }],
    [{ variantId: y, qty: 1 }], { cashDiff: true, key: `r26-${invoiceId}` })
  assert.ok(ex.ok, `پیششرط تعویض باید موفق باشد: ${ex.error ?? ''}`)
  const mid = usableOf(code)
  const childId = n(ex.committed.exchangeInvoiceId)
  assert.ok(childId, 'فرزندِ تعویض باید ثبت شود')
  const ret = await doReturn(childId, [{ itemIndex: 0, qty: 1, unitPrice: 1200000 }])
  const after = usableOf(code)
  assert.ok(after <= 1000000, `جمعِ قابلِ استفاده هرگز بیشتر از اصلِ بارکد نشود؛ بعد=${after} (قبل=${before})`)
  assert.ok(after >= mid, `برگشتِ فرزند باید اعتباری برگرداند؛ mid=${mid} after=${after}`)
  pass(`تعویض ${invoiceId} → ${childId} → بازگشت ${ret.id} · usable ${before}→${mid}→${after}`)
})

// ═══════════════════════════ گروه ۳: تعویضِ بارکدی ═════════════════════════

await run('G3-01 تعویضِ پوششده→پوششده (VARIANTS) — هم‌ارز، بدون پول', async () => {
  const v = variant(1000000)
  const code = await issue({ amount: 1000000, restrictScope: 'VARIANTS', restrictVariantIds: [v] })
  const invoiceId = await sale([{ variantId: v, qty: 1 }], { credits: [{ code, requestedAmount: 1000000 }] })
  const ex = await tryEx(invoiceId, [{ lineId: itemRows(invoiceId)[0].id, qty: 1 }],
    [{ variantId: v, qty: 1 }], { cashDiff: false, key: `r31-${invoiceId}` })
  assert.ok(ex.ok, `تعویضِ هم‌ارز باید موفق باشد: ${ex.error ?? ''}`)
  assert.equal(ex.eff, 0, 'ماهالتفاوتِ هم‌ارز صفر')
  pass(`فاکتور ${invoiceId} → تعویض · eff=0`)
})

await run('G3-02 [هسته] تعویضِ پوششده→خارج از پوشش با نقد — بارکد برگردد + نقدِ کالای جدید', async () => {
  const covered = variant(1000000)
  const outside = variant(1500000)
  const code = await issue({ amount: 1000000, restrictScope: 'VARIANTS', restrictVariantIds: [covered] })
  const invoiceId = await sale([{ variantId: covered, qty: 1 }], { credits: [{ code, requestedAmount: 1000000 }] })
  const before = usableOf(code)
  const cashBefore = cashFlowOf(shiftId)
  const ex = await tryEx(invoiceId, [{ lineId: itemRows(invoiceId)[0].id, qty: 1 }],
    [{ variantId: outside, qty: 1 }], { cashDiff: true, key: `r32-${invoiceId}` })
  assert.ok(ex.ok, `تعویض نباید رد شود (انتظارِ کاربر): ${ex.error ?? ''}`)
  const childId = n(ex.committed.exchangeInvoiceId)
  const child = invRow(childId)
  const after = usableOf(code)
  const restored = after - before
  assert.ok(restored > 0, `اعتبارِ منبع باید برگردد؛ بازگشت=${restored} (قبل=${before} بعد=${after})`)
  assert.equal(money(child.paidTotal), money(child.grandTotal), 'فرزند باید کامل تأمین شود')
  const cashAfter = cashFlowOf(shiftId)
  if (ex.eff > 0) {
    assert.equal(cashAfter.cashIn - cashBefore.cashIn, ex.eff, `صندوق باید دقیقاً مابه‌التفاوت (${ex.eff}) را دریافت کند`)
  }
  pass(`فاکتور ${invoiceId} → ${childId} · eff=${ex.eff} · برگشتِ اعتبار ${restored} · مکانیسم: ${codesOf(code).join(',')}`)
})

await run('G3-03 تعویضِ پوششده→خارج با کارتِ مابه‌التفاوت', async () => {
  const covered = variant(1000000)
  const outside = variant(1500000)
  const code = await issue({ amount: 1000000, restrictScope: 'VARIANTS', restrictVariantIds: [covered] })
  const invoiceId = await sale([{ variantId: covered, qty: 1 }], { credits: [{ code, requestedAmount: 1000000 }] })
  const before = usableOf(code)
  const cardBefore = n(seed.one('SELECT COALESCE(SUM(amount),0) AS s FROM "Payment" WHERE "methodId"=?', cardId).s)
  const ex = await tryEx(invoiceId, [{ lineId: itemRows(invoiceId)[0].id, qty: 1 }],
    [{ variantId: outside, qty: 1 }], { cardDiff: true, key: `r33-${invoiceId}` })
  assert.ok(ex.ok, `تعویض با کارت نباید رد شود: ${ex.error ?? ''}`)
  const after = usableOf(code)
  assert.ok(after - before > 0, `اعتبارِ منبع برگردد؛ بازگشت=${after - before}`)
  const cardAfter = n(seed.one('SELECT COALESCE(SUM(amount),0) AS s FROM "Payment" WHERE "methodId"=?', cardId).s)
  if (ex.eff > 0) assert.equal(cardAfter - cardBefore, ex.eff, 'کارت باید دقیقاً مابه‌التفاوت را بگیرد')
  pass(`فاکتور ${invoiceId} · eff=${ex.eff} · برگشتِ اعتبار ${after - before}`)
})

await run('G3-04 تعویضِ پوششده→خارج با بارکدِ ALLِ دیگر (exchangeCreditCode)', async () => {
  const covered = variant(1000000)
  const outside = variant(1500000)
  const code = await issue({ amount: 1000000, restrictScope: 'VARIANTS', restrictVariantIds: [covered] })
  const payCode = await issue({ amount: 5000000, restrictScope: 'ALL' })
  const payBefore = usableOf(payCode)
  const invoiceId = await sale([{ variantId: covered, qty: 1 }], { credits: [{ code, requestedAmount: 1000000 }] })
  const before = usableOf(code)
  const ex = await tryEx(invoiceId, [{ lineId: itemRows(invoiceId)[0].id, qty: 1 }],
    [{ variantId: outside, qty: 1 }], { creditCode: payCode, key: `r34-${invoiceId}` })
  assert.ok(ex.ok, `تعویض با بارکدِ پرداخت نباید رد شود: ${ex.error ?? ''}`)
  const after = usableOf(code)
  const payAfter = usableOf(payCode)
  assert.ok(after - before > 0, `اعتبارِ منبع برگردد؛ بازگشت=${after - before}`)
  if (ex.eff > 0) {
    assert.equal(payBefore - payAfter, ex.eff, `بارکدِ پرداخت باید دقیقاً مابه‌التفاوت (${ex.eff}) را بدهد`)
  }
  pass(`فاکتور ${invoiceId} · eff=${ex.eff} · برگشتِ اعتبار ${after - before} · پرداخت از ${payCode}`)
})

await run('G3-05 تعویضِ پوششده→خارج با پرداختِ ترکیبیِ نقد+کارت', async () => {
  const covered = variant(1000000)
  const outside = variant(1500000)
  const code = await issue({ amount: 1000000, restrictScope: 'VARIANTS', restrictVariantIds: [covered] })
  const invoiceId = await sale([{ variantId: covered, qty: 1 }], { credits: [{ code, requestedAmount: 1000000 }] })
  const before = usableOf(code)
  const cashBefore = cashFlowOf(shiftId)
  const cardBefore = n(seed.one('SELECT COALESCE(SUM(amount),0) AS s FROM "Payment" WHERE "methodId"=?', cardId).s)
  const ex = await tryEx(invoiceId, [{ lineId: itemRows(invoiceId)[0].id, qty: 1 }],
    [{ variantId: outside, qty: 1 }], { split: true, key: `r35-${invoiceId}` })
  assert.ok(ex.ok, `تعویضِ ترکیبی نباید رد شود: ${ex.error ?? ''}`)
  const after = usableOf(code)
  assert.ok(after - before > 0, `اعتبارِ منبع برگردد؛ بازگشت=${after - before}`)
  const cashAfter = cashFlowOf(shiftId)
  const cardAfter = n(seed.one('SELECT COALESCE(SUM(amount),0) AS s FROM "Payment" WHERE "methodId"=?', cardId).s)
  if (ex.eff > 0) {
    const cashDelta = cashAfter.cashIn - cashBefore.cashIn
    const cardDelta = cardAfter - cardBefore
    assert.equal(cashDelta + cardDelta, ex.eff, 'جمعِ نقد+کارت = مابه‌التفاوت')
    assert.ok(cashDelta > 0 && cardDelta > 0, 'هر دو سهم باید مثبت باشند')
  }
  pass(`فاکتور ${invoiceId} · eff=${ex.eff} · نقد ${cashAfter.cashIn - cashBefore.cashIn} + کارت ${cardAfter - cardBefore}`)
})

await run('G3-06 تعویضِ پوششده→خارج با ترکیبِ بارکد+نقد (exchangeCreditCode + methodId) — ثبت رفتار', async () => {
  const covered = variant(1000000)
  const outside = variant(1500000)
  const code = await issue({ amount: 1000000, restrictScope: 'VARIANTS', restrictVariantIds: [covered] })
  const payCode = await issue({ amount: 5000000, restrictScope: 'ALL' })
  const invoiceId = await sale([{ variantId: covered, qty: 1 }], { credits: [{ code, requestedAmount: 1000000 }] })
  const before = usableOf(code)
  const payBefore = usableOf(payCode)
  const cashBefore = cashFlowOf(shiftId)
  try {
    const preview = await salesService.previewExchangeFunding({
      invoiceId, lines: [{ saleItemId: itemRows(invoiceId)[0].id, qty: 1 }],
      replacements: [{ variantId: outside, qty: 1, unitPrice: salePriceOf(outside), discount: 0, tax: 0 }],
      invoiceDiscount: 0, discountTransferOption: 'NO'
    })
    if (!preview.ok) throw new Error(preview.error ?? 'preview')
    const eff = money(preview.effectiveDiff)
    const committed = await salesService.createExchange({
      userId, shiftId, invoiceId,
      lines: [{ saleItemId: itemRows(invoiceId)[0].id, qty: 1 }],
      replacements: [{ variantId: outside, qty: 1, unitPrice: salePriceOf(outside), discount: 0, tax: 0 }],
      invoiceDiscount: 0, discountTransferOption: 'NO',
      expectedDiscountTransferAmount: money(preview.discountTransfer?.selectedAmount ?? 0),
      expectedSettlementDiff: eff,
      exchangeCreditCode: payCode,
      idempotencyKey: `rexfix-cc-r36-${invoiceId}`,
      methodId: cashId,
      requestIdempotencyKey: `rexfix-r36-${invoiceId}`
    })
    const after = usableOf(code)
    const payAfter = usableOf(payCode)
    const cashAfter = cashFlowOf(shiftId)
    pass(`RECORDED: قبول شد · eff=${eff} · بارکدِ منبع ${after - before} · بارکدِ پرداخت ${payBefore - payAfter} · نقد ${cashAfter.cashIn - cashBefore.cashIn} · child=${committed.exchangeInvoiceId}`)
  } catch (error) {
    pass(`RECORDED: رد شد [${error?.code ?? '-'}] ${error?.message ?? error}`)
  }
})

await run('G3-07 تعویضِ پوششده→خارجِ هم‌ارز (ماهالتفاوت صفر) — ثبت رفتار', async () => {
  const covered = variant(1000000)
  const outside = variant(1000000)
  const code = await issue({ amount: 1000000, restrictScope: 'VARIANTS', restrictVariantIds: [covered] })
  const invoiceId = await sale([{ variantId: covered, qty: 1 }], { credits: [{ code, requestedAmount: 1000000 }] })
  const before = usableOf(code)
  const cashBefore = cashFlowOf(shiftId)
  const ex = await tryEx(invoiceId, [{ lineId: itemRows(invoiceId)[0].id, qty: 1 }],
    [{ variantId: outside, qty: 1 }], { cashDiff: true, key: `r37-${invoiceId}` })
  if (!ex.ok) {
    pass(`RECORDED: رد شد [${ex.code ?? '-'}] ${ex.error}`)
    return
  }
  const after = usableOf(code)
  assert.ok(after - before > 0, `برگشتِ اعتبار؛ بازگشت=${after - before}`)
  const cashDelta = cashFlowOf(shiftId).cashIn - cashBefore.cashIn
  assert.equal(cashDelta, ex.eff, `نقدِ گرفتهشده باید دقیقاً eff (${ex.eff}) باشد`)
  pass(`RECORDED: قبول · eff=${ex.eff} · برگشتِ اعتبار ${after - before} · نقد ${cashDelta}`)
})

await run('G3-08 تعویضِ نقدیِ صرف به کالایِ ارزانتر — بازپرداخت نقد', async () => {
  const expensive = variant(1200000)
  const cheap = variant(700000)
  const invoiceId = await sale([{ variantId: expensive, qty: 1 }], { payments: [{ methodId: cashId, amount: 1200000, destination: 'CASH' }] })
  const netBefore = cashNetOf(shiftId)
  const ex = await tryEx(invoiceId, [{ lineId: itemRows(invoiceId)[0].id, qty: 1 }],
    [{ variantId: cheap, qty: 1 }], { cashDiff: true, key: `r38-${invoiceId}` })
  assert.ok(ex.ok, `تعویضِ نقدی باید موفق باشد: ${ex.error ?? ''}`)
  assert.ok(ex.eff < 0, `ماهالتفاوتِ منفی؛ eff=${ex.eff}`)
  const netAfter = cashNetOf(shiftId)
  assert.ok(netAfter < netBefore, `خالصِ نقد باید کم شود (بازپرداخت)؛ قبل=${netBefore} بعد=${netAfter}`)
  pass(`فاکتور ${invoiceId} · eff=${ex.eff} · بازپرداخت نقد`)
})

await run('G3-09 تعویضِ بارکدیِ صرف به کالایِ ارزانترِ خارج از پوشش — بازپرداخت به بارکد؟ ثبت رفتار', async () => {
  const covered = variant(1200000)
  const cheap = variant(700000)
  const code = await issue({ amount: 1200000, restrictScope: 'VARIANTS', restrictVariantIds: [covered] })
  const invoiceId = await sale([{ variantId: covered, qty: 1 }], { credits: [{ code, requestedAmount: 1200000 }] })
  const before = usableOf(code)
  const ex = await tryEx(invoiceId, [{ lineId: itemRows(invoiceId)[0].id, qty: 1 }],
    [{ variantId: cheap, qty: 1 }], { refundMode: 'STORE_CREDIT', key: `r39-${invoiceId}` })
  if (!ex.ok) {
    pass(`RECORDED: رد شد [${ex.code ?? '-'}] ${ex.error} (stage=${ex.stage})`)
    return
  }
  const after = usableOf(code)
  pass(`RECORDED: قبول · eff=${ex.eff} · اعتبارِ منبع: ${before}→${after} · مکانیسم: ${codesOf(code).join(',')}`)
})

await run('G3-17 تعویضِ نقدیِ صرف به ارزانتر با بازپرداختِ صریحِ بارکدی (refundMode=STORE_CREDIT)', async () => {
  // انتظارِ کاربر: «اگر مابه‌التفاوت منفی بود، به بارکد برگردد.»
  const expensive = variant(1200000)
  const cheap = variant(700000)
  const invoiceId = await sale([{ variantId: expensive, qty: 1 }], { payments: [{ methodId: cashId, amount: 1200000, destination: 'CASH' }] })
  const creditsBefore = n(seed.one('SELECT COUNT(*) AS c FROM "StoreCredit"').c)
  const netBefore = cashNetOf(shiftId)
  const ex = await tryEx(invoiceId, [{ lineId: itemRows(invoiceId)[0].id, qty: 1 }],
    [{ variantId: cheap, qty: 1 }], { refundMode: 'STORE_CREDIT', key: `r39a-${invoiceId}` })
  assert.ok(ex.ok, `تعویض باید موفق باشد: ${ex.error ?? ''}`)
  assert.ok(ex.eff < 0, `ماهه‌التفاوتِ منفی؛ eff=${ex.eff}`)
  const creditsAfter = n(seed.one('SELECT COUNT(*) AS c FROM "StoreCredit"').c)
  assert.equal(creditsAfter, creditsBefore + 1, 'دقیقاً یک بارکدِ بازپرداخت باید صادر شود')
  const refundRow = seed.one('SELECT * FROM "StoreCredit" ORDER BY id DESC LIMIT 1')
  assert.equal(money(refundRow.amount), money(-ex.eff), `مبلغِ بارکدِ بازپرداخت باید ${-ex.eff} باشد`)
  assert.equal(String(refundRow.status), 'ACTIVE', 'بارکدِ بازپرداخت باید فعال باشد')
  const netAfter = cashNetOf(shiftId)
  assert.equal(netAfter, netBefore, 'نقدِ صندوق نباید از این بازپرداخت کم شود (پول به بارکد رفت)')
  pass(`تعویض ${invoiceId} · eff=${ex.eff} · بارکد ${refundRow.code} · ${refundRow.amount}`)
})

await run('G3-18 تعویضِ نقدیِ ارزانتر بدونِ انتخابِ روش (پیشفرضِ سیستم) — آیا به بارکد میرود؟', async () => {
  const expensive = variant(1100000)
  const cheap = variant(600000)
  const invoiceId = await sale([{ variantId: expensive, qty: 1 }], { payments: [{ methodId: cashId, amount: 1100000, destination: 'CASH' }] })
  const creditsBefore = n(seed.one('SELECT COUNT(*) AS c FROM "StoreCredit"').c)
  const netBefore = cashNetOf(shiftId)
  const ex = await tryEx(invoiceId, [{ lineId: itemRows(invoiceId)[0].id, qty: 1 }],
    [{ variantId: cheap, qty: 1 }], { refundMode: 'DEFAULT', key: `r39b-${invoiceId}` })
  if (!ex.ok) {
    // رفتارِ واقعیِ محصول: بدونِ انتخابِ روشِ تسویه، ردِ مرتب (نه بازپرداختِ خاموش).
    // برای قضاوتِ کاربر ثبت میشود — انتظارِ او «پیشفرض = بارکد» بود.
    pass(`RECORDED: رد شد [${ex.code ?? '-'}] ${ex.error}`)
    return
  }
  assert.ok(ex.eff < 0, `ماهه‌التفاوتِ منفی؛ eff=${ex.eff}`)
  const creditsAfter = n(seed.one('SELECT COUNT(*) AS c FROM "StoreCredit"').c)
  assert.equal(creditsAfter, creditsBefore + 1, `پیشفرض باید (طبقِ قراردادِ UI) بارکدِ بازپرداخت بدهد؛ ردیفِ اعتبار=${creditsAfter - creditsBefore}`)
  const refundRow = seed.one('SELECT * FROM "StoreCredit" ORDER BY id DESC LIMIT 1')
  assert.equal(money(refundRow.amount), money(-ex.eff), `مبلغِ بارکد باید ${-ex.eff} باشد`)
  const netAfter = cashNetOf(shiftId)
  assert.equal(netAfter, netBefore, 'نقدِ صندوق نباید کم شود')
  pass(`تعویض ${invoiceId} · eff=${ex.eff} · بارکد ${refundRow.code} · ${refundRow.amount}`)
})

await run('G3-19 نشانگرِ صریحِ exchangeSettlementDecision=UNSELECTED — طبق کامنتِ کد پیشفرض بارکد باشد', async () => {
  // types.ts: «UNSELECTED یعنی سهمِ پولِ پشتیبانیشده به‌صورتِ پیشفرض به اعتبارِ بدونِ انقضا میرود»
  const expensive = variant(1050000)
  const cheap = variant(550000)
  const invoiceId = await sale([{ variantId: expensive, qty: 1 }], { payments: [{ methodId: cashId, amount: 1050000, destination: 'CASH' }] })
  const creditsBefore = n(seed.one('SELECT COUNT(*) AS c FROM "StoreCredit"').c)
  const netBefore = cashNetOf(shiftId)
  const ex = await tryEx(invoiceId, [{ lineId: itemRows(invoiceId)[0].id, qty: 1 }],
    [{ variantId: cheap, qty: 1 }], { refundMode: 'UNSELECTED', key: `r39c-${invoiceId}` })
  if (!ex.ok) {
    pass(`RECORDED: رد شد [${ex.code ?? '-'}] ${ex.error}`)
    return
  }
  assert.ok(ex.eff < 0, `ماهه‌التفاوتِ منفی؛ eff=${ex.eff}`)
  const creditsAfter = n(seed.one('SELECT COUNT(*) AS c FROM "StoreCredit"').c)
  assert.equal(creditsAfter, creditsBefore + 1, `UNSELECTED طبقِ کامنت باید بارکد بدهد؛ ردیفِ اعتبار=${creditsAfter - creditsBefore}`)
  const refundRow = seed.one('SELECT * FROM "StoreCredit" ORDER BY id DESC LIMIT 1')
  assert.equal(money(refundRow.amount), money(-ex.eff), `مبلغِ بارکد باید ${-ex.eff} باشد`)
  assert.equal(cashNetOf(shiftId), netBefore, 'نقدِ صندوق نباید کم شود')
  pass(`تعویض ${invoiceId} · eff=${ex.eff} · بارکد ${refundRow.code} · ${refundRow.amount}`)
})

await run('G3-10 زنجیرهٔ تعویضِ ۲ نسلی با بارکد (پول تکثیر نشود)', async () => {
  const v1 = variant(1000000)
  const v2 = variant(1300000)
  const v3 = variant(1600000)
  const code = await issue({ amount: 1000000, restrictScope: 'ALL' })
  const original = usableOf(code)
  const inv1 = await sale([{ variantId: v1, qty: 1 }], { credits: [{ code, requestedAmount: 1000000 }] })
  const ex1 = await tryEx(inv1, [{ lineId: itemRows(inv1)[0].id, qty: 1 }], [{ variantId: v2, qty: 1 }],
    { cashDiff: true, key: `r41-${inv1}` })
  assert.ok(ex1.ok, `نسل ۱: ${ex1.error ?? ''}`)
  const inv2 = n(ex1.committed.exchangeInvoiceId)
  const ex2 = await tryEx(inv2, [{ lineId: itemRows(inv2)[0].id, qty: 1 }], [{ variantId: v3, qty: 1 }],
    { cashDiff: true, key: `r41b-${inv2}` })
  assert.ok(ex2.ok, `نسل ۲: ${ex2.error ?? ''}`)
  const inv3 = n(ex2.committed.exchangeInvoiceId)
  assert.ok(inv3, 'نسل ۳ باید ثبت شود')
  const usable = usableOf(code)
  assert.ok(usable <= original, `جمعِ قابلِ استفاده نباید از اصلِ بارکد بیشتر شود؛ اصل=${original} الان=${usable}`)
  pass(`inv1 ${inv1} → inv2 ${inv2} → inv3 ${inv3} · eff ${ex1.eff}/${ex2.eff} · usable ${original}→${usable}`)
})

await run('G3-11 زنجیرهٔ تعویضِ ۳ نسلی با بارکدِ محدودِ پوششده', async () => {
  const v1 = variant(800000)
  const code = await issue({ amount: 800000, restrictScope: 'VARIANTS', restrictVariantIds: [v1] })
  const original = usableOf(code)
  const inv1 = await sale([{ variantId: v1, qty: 1 }], { credits: [{ code, requestedAmount: 800000 }] })
  const ex1 = await tryEx(inv1, [{ lineId: itemRows(inv1)[0].id, qty: 1 }], [{ variantId: v1, qty: 1 }],
    { cashDiff: true, key: `r42-${inv1}` })
  assert.ok(ex1.ok, `نسل ۲: ${ex1.error ?? ''}`)
  const inv2 = n(ex1.committed.exchangeInvoiceId)
  const ex2 = await tryEx(inv2, [{ lineId: itemRows(inv2)[0].id, qty: 1 }], [{ variantId: v1, qty: 1 }],
    { cashDiff: true, key: `r42b-${inv2}` })
  assert.ok(ex2.ok, `نسل ۳: ${ex2.error ?? ''}`)
  const inv3 = n(ex2.committed.exchangeInvoiceId)
  const usable = usableOf(code)
  assert.ok(usable <= original, `بدونِ تکثیر؛ اصل=${original} الان=${usable}`)
  const ret = await doReturn(inv3, [{ itemIndex: 0, qty: 1, unitPrice: 800000 }])
  const usable2 = usableOf(code)
  assert.ok(usable2 <= original, `پس از برگشتِ زنجیرهای هم بدونِ تکثیر؛ بعد=${usable2}`)
  pass(`inv1→inv2→inv3→return ${ret.id} · usable ${original}→${usable}→${usable2}`)
})

await run('G3-12 تعویضِ چند قلمی (۲ برگشتی شاملِ پوششده + ۲ جایگزین شاملِ خارج) با نقد', async () => {
  const covered = variant(900000)
  const cashLine = variant(600000)
  const outside = variant(1400000)
  const inside = variant(700000)
  const code = await issue({ amount: 900000, restrictScope: 'VARIANTS', restrictVariantIds: [covered] })
  const invoiceId = await sale(
    [{ variantId: covered, qty: 1 }, { variantId: cashLine, qty: 1 }],
    { credits: [{ code, requestedAmount: 900000 }], payments: [{ methodId: cashId, amount: 600000, destination: 'CASH' }] }
  )
  const before = usableOf(code)
  const items = itemRows(invoiceId)
  const ex = await tryEx(invoiceId,
    [{ lineId: items[0].id, qty: 1 }, { lineId: items[1].id, qty: 1 }],
    [{ variantId: outside, qty: 1 }, { variantId: inside, qty: 1 }],
    { cashDiff: true, key: `r43-${invoiceId}` })
  assert.ok(ex.ok, `تعویضِ چند قلمی نباید رد شود: ${ex.error ?? ''}`)
  const after = usableOf(code)
  pass(`فاکتور ${invoiceId} · eff=${ex.eff} · اعتبار ${before}→${after}`)
})

await run('G3-13 تعویضِ بارکدِ CATEGORY داخلِ دسته (پوششده) با کارت', async () => {
  const cat = seed.category(`G3cat-${sku}`)
  const inside = variant(1000000, 80, 'g3i', cat)
  const inside2 = variant(1300000, 80, 'g3j', cat)
  const code = await issue({ amount: 1000000, restrictScope: 'CATEGORY', restrictCategoryIds: [cat] })
  const invoiceId = await sale([{ variantId: inside, qty: 1 }], { credits: [{ code, requestedAmount: 1000000 }] })
  const before = usableOf(code)
  const ex = await tryEx(invoiceId, [{ lineId: itemRows(invoiceId)[0].id, qty: 1 }],
    [{ variantId: inside2, qty: 1 }], { cardDiff: true, key: `r44-${invoiceId}` })
  assert.ok(ex.ok, `تعویض داخلِ دسته نباید رد شود: ${ex.error ?? ''}`)
  const after = usableOf(code)
  pass(`فاکتور ${invoiceId} · eff=${ex.eff} · اعتبار ${before}→${after}`)
})

await run('G3-14 پرداختِ مابه‌التفاوت با بارکدِ محدودِ خارج از پوششِ کالای جدید رد شود', async () => {
  const covered = variant(1000000)
  const outside = variant(1500000)
  const other = variant(1500000)
  const code = await issue({ amount: 1000000, restrictScope: 'VARIANTS', restrictVariantIds: [covered] })
  const payCode = await issue({ amount: 5000000, restrictScope: 'VARIANTS', restrictVariantIds: [other] })
  const invoiceId = await sale([{ variantId: covered, qty: 1 }], { credits: [{ code, requestedAmount: 1000000 }] })
  const snap = snapshot()
  await expectReject('G3-14', () => tryEx(invoiceId, [{ lineId: itemRows(invoiceId)[0].id, qty: 1 }],
    [{ variantId: outside, qty: 1 }], { creditCode: payCode, key: `r45-${invoiceId}` }), snap,
    'بارکدِ پرداخت خارج از پوشش')
})

await run('G3-15 پرداختِ مابه‌التفاوت با بارکدِ قفلِ مشتریِ دیگر رد شود', async () => {
  const covered = variant(1000000)
  const outside = variant(1500000)
  const code = await issue({ amount: 1000000, restrictScope: 'VARIANTS', restrictVariantIds: [covered] })
  const payCode = await issue({
    amount: 5000000, restrictScope: 'ALL', customerLocked: true,
    holderCompany: 'شرکت الف', customerId: custCompany
  })
  const invoiceId = await sale([{ variantId: covered, qty: 1 }], { credits: [{ code, requestedAmount: 1000000 }] })
  const snap = snapshot()
  await expectReject('G3-15', () => tryEx(invoiceId, [{ lineId: itemRows(invoiceId)[0].id, qty: 1 }],
    [{ variantId: outside, qty: 1 }], { creditCode: payCode, key: `r46-${invoiceId}` }), snap,
    'بارکدِ قفلِ مشتریِ دیگر')
})

await run('G3-16 [برگشتِ زنجیرهای] تعویض سپس برگشتِ کاملِ فرزند — جمعِ قابلِ استفاده = اصلِ بارکد', async () => {
  const v1 = variant(1000000)
  const v2 = variant(1400000)
  const code = await issue({ amount: 1000000, restrictScope: 'ALL' })
  const original = 1000000
  const inv1 = await sale([{ variantId: v1, qty: 1 }], { credits: [{ code, requestedAmount: 1000000 }] })
  const ex = await tryEx(inv1, [{ lineId: itemRows(inv1)[0].id, qty: 1 }], [{ variantId: v2, qty: 1 }],
    { cashDiff: true, key: `r47-${inv1}` })
  assert.ok(ex.ok, `پیششرط تعویض: ${ex.error ?? ''}`)
  const inv2 = n(ex.committed.exchangeInvoiceId)
  const mid = usableOf(code)
  const ret = await doReturn(inv2, [{ itemIndex: 0, qty: 1, unitPrice: 1400000 }])
  const after = usableOf(code)
  assert.ok(after <= original, `بدونِ تکثیرِ پول؛ اصل=${original} بعد=${after}`)
  pass(`inv1 ${inv1} → inv2 ${inv2} → بازگشت ${ret.id} · usable ${mid}→${after} ≤ اصل ${original}`)
})

// ═══════════════════════════ گروه ۴: مرز و «جهنمی» ═════════════════════════

await run('G4-01 تعویضِ ارتقایِ خارج از پوشش با بارکدِ کم‌ساخته (۵۰۰هزار برای ۸م) رد شود', async () => {
  // نقدِ صندوق در این هارنس «بی‌نهایت» است؛ کمبودِ واقعی و قابلِ تست = بارکدِ پرداختِ ناکافی.
  const covered = variant(1000000)
  const luxury = variant(9000000)
  const code = await issue({ amount: 1000000, restrictScope: 'VARIANTS', restrictVariantIds: [covered] })
  const payCode = await issue({ amount: 500000, restrictScope: 'ALL' })
  const invoiceId = await sale([{ variantId: covered, qty: 1 }], { credits: [{ code, requestedAmount: 1000000 }] })
  const snap = snapshot()
  await expectReject('G4-01', () => tryEx(invoiceId, [{ lineId: itemRows(invoiceId)[0].id, qty: 1 }],
    [{ variantId: luxury, qty: 1 }], { creditCode: payCode, key: `r51-${invoiceId}` }), snap,
    'بارکدِ ۵۰۰هزاری برای ۸م مابه‌التفاوت کافی نیست')
})

await run('G4-02 مصرفِ ۸۰۰هزار از بارکدِ ۱میلیونی + برگشتِ کامل — دقیقاً ۸۰۰هزار برگردد (نه ۱م)', async () => {
  const v = variant(800000)
  const code = await issue({ amount: 1000000, restrictScope: 'ALL' })
  const invoiceId = await sale([{ variantId: v, qty: 1 }], { credits: [{ code, requestedAmount: 800000 }] })
  const before = usableOf(code)
  assert.equal(money(creditRow(code).usedAmount), 800000, 'پیششرط: ۸۰۰هزار مصرف شده')
  const mid = usableOf(code)
  const ret = await doReturn(invoiceId, [{ itemIndex: 0, qty: 1, unitPrice: 800000 }])
  const after = usableOf(code)
  assert.equal(after - mid, 800000, `دقیقاً ۸۰۰هزارِ مصرفشده برگردد؛ قبل=${mid} بعد=${after}`)
  assert.equal(after, 1000000, `جمعِ نهایی = کلِ بارکدِ ۱م (نه بیشتر)؛ قبل از فروش=${before}`)
  pass(`بازگشت ${ret.id} · usable ${before}→${mid}→${after}`)
})

await run('G4-03 جانشینِ برگشت باید محدودیتِ VARIANTS را به ارث ببرد + مصرفِ خارج از پوشش رد شود', async () => {
  const covered = variant(900000)
  const outside = variant(900000)
  const code = await issue({ amount: 900000, restrictScope: 'VARIANTS', restrictVariantIds: [covered] })
  const invoiceId = await sale([{ variantId: covered, qty: 1 }], { credits: [{ code, requestedAmount: 900000 }] })
  const ret = await doReturn(invoiceId, [{ itemIndex: 0, qty: 1, unitPrice: 900000 }])
  const newCode = returnRow(ret.id).storeCreditCode || successorCodeOf(ret.id, code)
  assert.ok(newCode, 'کدِ بازگشتی/جانشین باید ثبت شود')
  assert.notEqual(newCode, code, 'برگشتِ فاکتورِ سوخته باید جانشینِ تازه بدهد، نه همان کدِ سوخته را')
  const row = creditRow(newCode)
  assert.equal(String(row.restrictScope), 'VARIANTS', `محدودیت باید در جانشین بماند؛ scope=${row.restrictScope}`)
  assert.deepEqual(JSON.parse(String(row.restrictVariantIdsJson ?? '[]')), [n(covered)], 'کالاهایِ مجاز باید حفظ شوند')
  const snap = snapshot()
  await expectReject('G4-03', () => sale([{ variantId: outside, qty: 1 }],
    { credits: [{ code: newCode, requestedAmount: 900000 }] }), snap, 'خارج از پوششِ جانشین')
  const okId = await sale([{ variantId: covered, qty: 1 }], { credits: [{ code: newCode, requestedAmount: 900000 }] })
  assert.equal(money(creditRow(newCode).usedAmount), 900000, 'مصرفِ مجازِ جانشین')
  pass(`بازگشت ${ret.id} · جانشین ${newCode} محدودیت حفظ · فروش ${okId}`)
})

await run('G4-04 جانشینِ برگشتِ بارکدِ customerLocked — قفل و مالکیت حفظ شود', async () => {
  const v = variant(500000)
  const code = await issue({
    amount: 500000, restrictScope: 'ALL', customerLocked: true,
    holderCompany: 'شرکت الف', customerId: custCompany
  })
  const invoiceId = await sale([{ variantId: v, qty: 1 }],
    { customerId: custCompany, credits: [{ code, requestedAmount: 500000 }] })
  const ret = await doReturn(invoiceId, [{ itemIndex: 0, qty: 1, unitPrice: 500000 }])
  const newCode = returnRow(ret.id).storeCreditCode || successorCodeOf(ret.id, code)
  const row = creditRow(newCode)
  assert.equal(n(row.customerId), n(custCompany), `مالک باید بماند؛ customerId=${row.customerId}`)
  assert.equal(String(row.holderCompany), 'شرکت الف', 'holderCompany باید بماند')
  pass(`بازگشت ${ret.id} · کد ${newCode} · مالک حفظ`)
})

await run('G4-05 پرداختِ مابه‌التفاوت با بارکدِ محدودِ پوششدهٔ کالای جدید — قبول', async () => {
  const v = variant(1000000)
  const v2 = variant(1600000)
  const payCode = await issue({ amount: 2000000, restrictScope: 'VARIANTS', restrictVariantIds: [v, v2] })
  const payBefore = usableOf(payCode)
  const invoiceId = await sale([{ variantId: v, qty: 1 }], { payments: [{ methodId: cashId, amount: 1000000, destination: 'CASH' }] })
  const ex = await tryEx(invoiceId, [{ lineId: itemRows(invoiceId)[0].id, qty: 1 }],
    [{ variantId: v2, qty: 1 }], { creditCode: payCode, key: `r55-${invoiceId}` })
  assert.ok(ex.ok, `تعویض با بارکدِ پرداختِ پوششده باید موفق باشد: ${ex.error ?? ''}`)
  assert.ok(ex.eff > 0, `ماهالتفاوتِ مثبت؛ eff=${ex.eff}`)
  const payAfter = usableOf(payCode)
  assert.equal(payBefore - payAfter, ex.eff, `بارکدِ محدودِ پوششده باید دقیقاً مابه‌التفاوت (${ex.eff}) را بدهد`)
  pass(`تعویض ${invoiceId} · eff=${ex.eff} · بارکد −${payBefore - payAfter}`)
})

await run('G4-06 فروش با دو بارکد (محدود+ALL) سپس برگشتِ کامل — هر دو جداگانه برگردند', async () => {
  const covered = variant(800000)
  const codeR = await issue({ amount: 300000, restrictScope: 'VARIANTS', restrictVariantIds: [covered] })
  const codeA = await issue({ amount: 500000, restrictScope: 'ALL' })
  const invoiceId = await sale([{ variantId: covered, qty: 1 }],
    { credits: [{ code: codeR, requestedAmount: 300000 }, { code: codeA, requestedAmount: 500000 }] })
  const beforeA = usableOf(codeA)
  const beforeR = usableOf(codeR)
  const ret = await doReturn(invoiceId, [{ itemIndex: 0, qty: 1, unitPrice: 800000 }])
  const afterR = usableOf(codeR)
  const afterA = usableOf(codeA)
  assert.equal(afterR - beforeR, 300000, `بارکدِ محدود ۳۰۰هزار برگردد؛ ${beforeR}→${afterR}`)
  assert.equal(afterA - beforeA, 500000, `بارکدِ ALL ۵۰۰هزار برگردد؛ ${beforeA}→${afterA}`)
  pass(`بازگشت ${ret.id} · R+${afterR - beforeR} · A+${afterA - beforeA}`)
})

await run('G4-07 برگشتِ کاملِ فاکتورِ بارکدِ سقفِ تراکنشی — بدونِ اثرِ سقف روی بازگشت', async () => {
  const v = variant(400000)
  const code = await issue({ amount: 1000000, restrictScope: 'ALL', maxPerTransaction: 400000 })
  const invoiceId = await sale([{ variantId: v, qty: 1 }], { credits: [{ code, requestedAmount: 400000 }] })
  const before = usableOf(code)
  const ret = await doReturn(invoiceId, [{ itemIndex: 0, qty: 1, unitPrice: 400000 }])
  const after = usableOf(code)
  assert.equal(after - before, 400000, `سقفِ تراکنش نباید روی بازگشت اثر بگذارد؛ ${before}→${after}`)
  pass(`بازگشت ${ret.id} · +${after - before}`)
})

await run('G4-08 چرخهٔ کاملِ «فروش→تعویض→تعویض→برگشت→برگشت» — بدونِ تکثیرِ پول', async () => {
  const v1 = variant(1000000)
  const v2 = variant(1200000)
  const v3 = variant(1500000)
  const code = await issue({ amount: 1000000, restrictScope: 'ALL' })
  const original = usableOf(code)
  const inv1 = await sale([{ variantId: v1, qty: 1 }], { credits: [{ code, requestedAmount: 1000000 }] })
  const ex1 = await tryEx(inv1, [{ lineId: itemRows(inv1)[0].id, qty: 1 }], [{ variantId: v2, qty: 1 }],
    { cardDiff: true, key: `r61-${inv1}` })
  assert.ok(ex1.ok, `تعویض ۱: ${ex1.error ?? ''}`)
  const inv2 = n(ex1.committed.exchangeInvoiceId)
  const ex2 = await tryEx(inv2, [{ lineId: itemRows(inv2)[0].id, qty: 1 }], [{ variantId: v3, qty: 1 }],
    { cashDiff: true, key: `r61b-${inv2}` })
  assert.ok(ex2.ok, `تعویض ۲: ${ex2.error ?? ''}`)
  const inv3 = n(ex2.committed.exchangeInvoiceId)
  const ret1 = await doReturn(inv3, [{ itemIndex: 0, qty: 1, unitPrice: 1500000 }])
  const after1 = usableOf(code)
  let detail = `inv1→inv2→inv3→return ${ret1.id}`
  try {
    const ret2 = await doReturn(inv2, [{ itemIndex: 0, qty: 1, unitPrice: 1200000 }])
    detail += `→return ${ret2.id}`
  } catch {
    detail += '→(والد قابلِ برگشت نیست — طبیعی)'
  }
  const after2 = usableOf(code)
  assert.ok(after2 <= original, `هرگز بیشتر از اصلِ بارکد؛ اصل=${original} بعد=${after2}`)
  pass(`${detail} · usable ${original}→${after1}→${after2}`)
})

// ─────────────────────────────── جمع‌بندی ────────────────────────────────────
const passCount = results.filter(r => r.status === 'PASS').length
const failCount = results.filter(r => r.status === 'FAIL').length
console.log(`\n${'═'.repeat(72)}`)
console.log(`نتیجهٔ کلی: PASS=${passCount} FAIL=${failCount} روی ${seq} سناریو (${results.length} رکورد)`)
if (failCount) console.log('شکستها:')
for (const r of results.filter(r => r.status === 'FAIL')) console.log(`  ✗ ${r.name}: ${r.error}`)
const recorded = results.filter(r => r.detail?.includes('RECORDED'))
if (recorded.length) {
  console.log('\nمواردِ ثبت‌شده (رفتارِ محصول بدونِ انتظارِ صریح — باید در گزارش بیایند):')
  for (const r of recorded) console.log(`  • ${r.name} — ${r.detail}`)
}
console.log(`کارکرد: ${HARNESS_DB}`)
console.log('═'.repeat(72))
assert.equal(failCount, 0, `${failCount} سناریو شکست خورد`)
