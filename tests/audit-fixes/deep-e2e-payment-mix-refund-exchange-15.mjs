/**
 * کمپین ۱۵ ترکیبِ پرداخت × برگشت/تعویض × تک/چند قلم (دفتر آزمون ۴-۱۵۳):
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/deep-e2e-payment-mix-refund-exchange-15.mjs
 *
 * هر ترکیب (۱۵ زیرمجموعهٔ نقد/کارت/چک/نسیه روی فاکتور ۲,۰۰۰,۰۰۰ = دو قلمِ
 * ۱,۰۰۰,۰۰۰) چهار فاکتورِ تازه میزند:
 *   R1 — برگشتِ «تک قلم» با مسیرِ امن (بدون بازپرداخت + دلیل): باید قبول شود؛
 *        انبار +۱، پولِ خروجی صفر، بدهی هرگز زیاد نمیشود.
 *   R2 — برگشتِ «چند قلم» (کامل) با مسیرِ پولی (نقد/کارت تا سقفِ دریافتی) یا
 *        مسیرِ امن وقتی پولِ واقعی نیست: قبول با سقفها، یا ردِ مرتب (BusinessError)؛
 *        هیچ خطای دیگری مجاز نیست.
 *   X1 — «تعویضِ تک قلم» با کالای هم‌قیمت (مازاد صفر): باید قبول شود؛ انبارها درست.
 *   X2 — «تعویضِ چند قلم» (هر دو قلم با هم، دو کالای جایگزینِ هم‌قیمت): باید
 *        قبول شود؛ هر چهار انبار (۲ برگشتی +۱، ۲ جایگزین −۱) و مازاد صفر.
 *   G  — گیتِ «فقط یک بار» برای ترکیبهای دارای چک/نسیه: برگشتِ دوم باید رد شود.
 *
 * قواعدِ پولِ سنجیدهشده در همهجا: خروجِ نقدِ ثبتی هرگز از نقدِ دریافتیِ همان
 * فاکتور بیشتر نمیشود؛ بدهی هرگز زیاد نمیشود؛ بارکدِ تازه در مسیرِ NONE صادر نمیشود.
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-paymix-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { invoiceRemaining } = await import('../../src/main/services/invoiceDebt.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('paymix-campaign')
const today = toJalaliDate(new Date())
const cashMethod = seed.insert('PaymentMethod', { key: 'PMX-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const cardMethod = seed.insert('PaymentMethod', { key: 'PMX-CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
const categoryId = seed.category('paymix')
const shiftId = seed.insert('Shift', { name: 'pmx', number: 1, dayJalali: today, openedAt: Date.now() - 3600_000, userId })
const debtor = { firstName: 'مشتری', lastName: 'کمپین', phone: '09120000000' }

const asNum = (x) => Number(x ?? 0)
let vseq = 0
function variant(price, stock = 50) {
  const productId = seed.product(`PMX ${++vseq}`, categoryId)
  const id = seed.variant(productId, `PMX-V${vseq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=?, salePrice=? WHERE id=?').run(stock, price, id)
  return id
}
const line = (variantId, unitPrice) => ({ variantId, qty: 1, unitPrice, discount: 0, tax: 0 })
const stockOf = (id) => asNum(seed.one('SELECT stock FROM "ProductVariant" WHERE id=?', id).stock)
const itemsOf = (invoiceId) => seed.rows('SELECT id,variantId,lineTotal FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', invoiceId)
async function debtOf(invoiceId) {
  const inv = seed.one('SELECT grandTotal,paidTotal FROM "SaleInvoice" WHERE id=?', invoiceId)
  const r = await invoiceRemaining(db, invoiceId, asNum(inv.grandTotal), asNum(inv.paidTotal))
  return Math.max(0, asNum(r.remaining))
}
function cashReceivedOf(invoiceId) {
  const row = seed.one(`SELECT COALESCE(SUM(p.amount),0) s FROM "Payment" p
    JOIN "PaymentMethod" m ON m.id=p.methodId
    WHERE p.invoiceId=? AND p.kind='CASH' AND p.voidedAt IS NULL AND m.kind='CASH'`, invoiceId)
  return asNum(row.s)
}
function cashRefundedTotal() {
  const row = seed.one(`SELECT COALESCE(SUM(amount),0) s FROM "CashMovement"
    WHERE type IN ('RETURN_REFUND','EXCHANGE_REFUND')`)
  return asNum(row.s)
}
const asBusiness = async (fn) => {
  try { return { ok: true, out: await fn() } }
  catch (e) {
    if (e?.isBusinessError) return { ok: false, message: String(e.message ?? e).split('\n')[0] }
    throw e
  }
}

/** هر ترکیب: نام + لیستِ پرداختهای نقدی/کارتی + سهمِ چک + سهمِ نسیه (مجموع = ۲,۰۰۰,۰۰۰) */
const TOTAL = 2_000_000
const COMBOS = [
  { name: 'نقد', cash: 2_000_000, card: 0, cheque: 0, debt: 0 },
  { name: 'کارت', cash: 0, card: 2_000_000, cheque: 0, debt: 0 },
  { name: 'چک', cash: 0, card: 0, cheque: 2_000_000, debt: 0 },
  { name: 'نسیه', cash: 0, card: 0, cheque: 0, debt: 2_000_000 },
  { name: 'نقد+کارت', cash: 1_000_000, card: 1_000_000, cheque: 0, debt: 0 },
  { name: 'نقد+چک', cash: 1_000_000, card: 0, cheque: 1_000_000, debt: 0 },
  { name: 'نقد+نسیه', cash: 1_000_000, card: 0, cheque: 0, debt: 1_000_000 },
  { name: 'کارت+چک', cash: 0, card: 1_000_000, cheque: 1_000_000, debt: 0 },
  { name: 'کارت+نسیه', cash: 0, card: 1_000_000, cheque: 0, debt: 1_000_000 },
  { name: 'چک+نسیه', cash: 0, card: 0, cheque: 1_000_000, debt: 1_000_000 },
  { name: 'نقد+کارت+چک', cash: 700_000, card: 600_000, cheque: 700_000, debt: 0 },
  { name: 'نقد+کارت+نسیه', cash: 700_000, card: 600_000, cheque: 0, debt: 700_000 },
  { name: 'نقد+چک+نسیه', cash: 700_000, card: 0, cheque: 600_000, debt: 700_000 },
  { name: 'کارت+چک+نسیه', cash: 0, card: 700_000, cheque: 600_000, debt: 700_000 },
  { name: 'نقد+کارت+چک+نسیه', cash: 600_000, card: 500_000, cheque: 500_000, debt: 400_000 }
]
assert.equal(COMBOS.length, 15)
for (const c of COMBOS) assert.equal(c.cash + c.card + c.cheque + c.debt, TOTAL, c.name)

async function buildInvoice(combo) {
  const vA = variant(1_000_000)
  const vB = variant(1_000_000)
  const payments = []
  if (combo.cash) payments.push({ methodId: cashMethod, amount: combo.cash, destination: 'CASH' })
  if (combo.card) payments.push({ methodId: cardMethod, amount: combo.card, destination: 'CARD' })
  const inv = await salesService.create({
    userId, shiftId,
    lines: [line(vA, 1_000_000), line(vB, 1_000_000)],
    payments,
    // هر جا نقد/کارتِ لحظهٔ ساخت کمتر از کل باشد (چک یا نسیه)، فاکتور لحظهای
    // بدهی میسازد و S223-D4 بدهکارِ هویتدار میخواهد (چک همانجا پاک میشود).
    ...(combo.cash + combo.card < TOTAL ? { debtor } : {})
  })
  if (combo.cheque) {
    await salesService.addPayment({
      invoiceId: inv.id, kind: 'CHEQUE', amount: combo.cheque,
      chequeNo: `PMX-${combo.name}-${inv.id}`, bankName: 'ملت', dueDateJalali: today, userId
    })
  }
  return { inv, vA, vB }
}

const results = []
function record(combo, caseName, verdict, detail) {
  results.push({ combo, caseName, verdict })
  const mark = verdict === 'PASS' ? '✅' : '❌'
  console.log(`${mark} ${combo} · ${caseName} — ${verdict}${detail ? ` · ${detail}` : ''}`)
}

let failures = 0
function fail(msg) {
  failures++
  console.error(`  ✗ ${msg}`)
}

for (const combo of COMBOS) {
  const cashLike = combo.cash + combo.card
  const hasOneShot = combo.cheque > 0 || combo.debt > 0

  // ---------------- R1: برگشتِ تک قلم با مسیرِ امن (NONE) ----------------
  {
    const { inv, vA } = await buildInvoice(combo)
    const it = itemsOf(inv.id)[0]
    const debtBefore = await debtOf(inv.id)
    const cashBefore = cashRefundedTotal()
    const stockBefore = stockOf(vA)
    const creditsBefore = asNum(seed.one('SELECT COUNT(*) c FROM "StoreCredit"').c)
    const r = await asBusiness(() => salesService.createReturn({
      userId, shiftId, invoiceId: inv.id, full: false,
      lines: [{ saleItemId: it.id, qty: 1 }],
      refundMethod: 'NONE', refundDecision: 'DECLINED', refundNote: 'کمپین ۴-۱۵۳',
      confirmOverpay: true
    }))
    if (!r.ok) {
      record(combo.name, 'R1 برگشت تک قلم (امن)', 'FAIL', `رد شد: ${r.message}`)
      fail(`${combo.name}/R1: مسیرِ امن باید قبول شود — ${r.message}`)
      continue
    }
    const problems = []
    if (stockOf(vA) !== stockBefore + 1) problems.push(`انبار ${stockBefore}→${stockOf(vA)}`)
    if (cashRefundedTotal() !== cashBefore) problems.push('پولی از مسیرِ NONE خارج شد')
    if ((await debtOf(inv.id)) > debtBefore) problems.push('بدهی زیاد شد')
    if (asNum(seed.one('SELECT COUNT(*) c FROM "StoreCredit"').c) !== creditsBefore) problems.push('بارکدِ تازه صادر شد')
    if (problems.length) {
      record(combo.name, 'R1 برگشت تک قلم (امن)', 'FAIL', problems.join(' · '))
      fail(`${combo.name}/R1: ${problems.join(' · ')}`)
    } else {
      record(combo.name, 'R1 برگشت تک قلم (امن)', 'PASS', `بدهی ${debtBefore}→${await debtOf(inv.id)}`)
    }

    // ---------------- G: گیتِ فقط یک بار (چک/نسیه) ----------------
    if (hasOneShot) {
      const itB = itemsOf(inv.id)[1]
      const g = await asBusiness(() => salesService.createReturn({
        userId, shiftId, invoiceId: inv.id, full: false,
        lines: [{ saleItemId: itB.id, qty: 1 }],
        refundMethod: 'NONE', refundDecision: 'DECLINED', refundNote: 'کمپین ۴-۱۵۳ دروازه',
        confirmOverpay: true
      }))
      if (g.ok) {
        record(combo.name, 'G برگشتِ دوم رد میشود', 'FAIL', 'برگشتِ دوم قبول شد!')
        fail(`${combo.name}/G: فاکتورِ چکی/نسیه باید فقط یک بار برگشت بگیرد`)
      } else if (!/یک بار برگشت|دوباره ممکن نیست|تعویض ندارد/.test(g.message)) {
        record(combo.name, 'G برگشتِ دوم رد میشود', 'FAIL', `پیامِ نامرتبط: ${g.message}`)
        fail(`${combo.name}/G: پیامِ گیت نامرتبط است — ${g.message}`)
      } else {
        record(combo.name, 'G برگشتِ دوم رد میشود', 'PASS', 'دروزهٔ یک‌بار بسته شد')
      }
    }
  }

  // ---------------- R2: برگشتِ چند قلم (کامل) با مسیرِ پولی ----------------
  {
    const { inv, vA, vB } = await buildInvoice(combo)
    const items = itemsOf(inv.id)
    const debtBefore = await debtOf(inv.id)
    const cashRecv = cashReceivedOf(inv.id)
    const cashBefore = cashRefundedTotal()
    const sA = stockOf(vA); const sB = stockOf(vB)
    const ask = Math.min(TOTAL, cashLike) // سقفِ پولِ واقعی (نقد+کارت)
    const useCash = combo.cash >= ask && ask > 0
    const input = {
      userId, shiftId, invoiceId: inv.id, full: true,
      lines: items.map((i) => ({ saleItemId: i.id, qty: 1 })),
      refundDecision: 'METHOD'
    }
    if (cashLike > 0 && ask > 0) {
      // نقد فقط وقتی خودِ نقد سقف را میپوشد؛ وگرنه کارت با تأیید مدیر (همیشه مجاز).
      input.refundMethod = useCash ? 'CASH' : 'CARD'
      input.refundAmount = ask
      if (!useCash) {
        input.cardPosOverride = {
          acknowledgedNoReverse: true, reason: `کمپین ۴-۱۵۳ ${combo.name}`, managerPassword: DEFAULT_MANAGER_PASSWORD
        }
      }
    } else {
      input.refundMethod = 'NONE'
      input.refundDecision = 'DECLINED'
      input.refundNote = 'کمپین ۴-۱۵۳ — بدون پولِ واقعی'
      input.confirmOverpay = true
    }
    const r = await asBusiness(() => salesService.createReturn(input))
    if (!r.ok) {
      // ردِ مرتب هم قابل قبول است (سقف/بدهی/اضافه‌دریافت)؛ فقط پیام باید فارسی و روشن باشد
      if (String(r.message).length < 10) {
        record(combo.name, 'R2 برگشت کامل (پولی)', 'FAIL', `پیامِ نامشخص: ${r.message}`)
        fail(`${combo.name}/R2: پیامِ رد نامشخص`)
      } else {
        // در رد، انبار نباید جابهجا شده باشد (rollback کامل)
        const rolledBack = stockOf(vA) === sA && stockOf(vB) === sB
        if (!rolledBack) {
          record(combo.name, 'R2 برگشت کامل (پولی)', 'FAIL', 'rollback ناقص: انبار جابهجا ماند')
          fail(`${combo.name}/R2: در رد، انبار باید برگردد`)
        } else {
          record(combo.name, 'R2 برگشت کامل (پولی)', 'PASS', `ردِ مرتب: ${r.message.slice(0, 70)}`)
        }
      }
      continue
    }
    const ret = seed.one('SELECT refundMethod,refundAmount FROM "SaleReturn" WHERE invoiceId=? AND voidedAt IS NULL ORDER BY id DESC LIMIT 1', inv.id)
    const cashDelta = cashRefundedTotal() - cashBefore
    const problems = []
    if (stockOf(vA) !== sA + 1 || stockOf(vB) !== sB + 1) problems.push('انبارِ برگشت کامل نشد')
    if (cashDelta > cashLike) problems.push(`خروج نقد ${cashDelta} > پولِ دریافتی ${cashLike}`)
    if (useCash && cashDelta !== asNum(ret.refundAmount)) problems.push('مغایرت CashMovement با سندِ نقدی')
    if ((await debtOf(inv.id)) > debtBefore) problems.push('بدهی زیاد شد')
    if (problems.length) {
      record(combo.name, 'R2 برگشت کامل (پولی)', 'FAIL', problems.join(' · '))
      fail(`${combo.name}/R2: ${problems.join(' · ')}`)
    } else {
      record(combo.name, 'R2 برگشت کامل (پولی)', 'PASS',
        `روش=${ret.refundMethod} بازپرداخت=${asNum(ret.refundAmount)} خروج_نقد=${cashDelta}`)
    }
  }

  // ---------------- X1: تعویضِ تک قلم با کالای هم‌قیمت ----------------
  {
    const { inv, vA } = await buildInvoice(combo)
    const it = itemsOf(inv.id)[0]
    const vNew = variant(1_000_000)
    const sA = stockOf(vA); const sNew = stockOf(vNew)
    const x = await asBusiness(() => salesService.createExchange({
      userId, shiftId, invoiceId: inv.id,
      lines: [{ saleItemId: it.id, qty: 1 }],
      replacements: [line(vNew, 1_000_000)]
    }))
    if (!x.ok) {
      record(combo.name, 'X1 تعویض تک قلم', 'FAIL', `رد شد: ${x.message}`)
      fail(`${combo.name}/X1: تعویضِ هم‌قیمت باید قبول شود — ${x.message}`)
      continue
    }
    const problems = []
    if (stockOf(vA) !== sA + 1) problems.push('کالای برگشتی به انبار نرفت')
    if (stockOf(vNew) !== sNew - 1) problems.push('کالای جایگزین از انبار نرفت')
    if (problems.length) {
      record(combo.name, 'X1 تعویض تک قلم', 'FAIL', problems.join(' · '))
      fail(`${combo.name}/X1: ${problems.join(' · ')}`)
    } else {
      record(combo.name, 'X1 تعویض تک قلم', 'PASS', `مازاد=${asNum(x.out?.diff ?? 0)}`)
    }
  }

  // ---------------- X2: تعویضِ چند قلم (هر دو قلم با هم) با کالای هم‌قیمت ----------------
  {
    const { inv, vA, vB } = await buildInvoice(combo)
    const items = itemsOf(inv.id)
    const vNewA = variant(1_000_000)
    const vNewB = variant(1_000_000)
    const sA = stockOf(vA); const sB = stockOf(vB)
    const sNA = stockOf(vNewA); const sNB = stockOf(vNewB)
    const x = await asBusiness(() => salesService.createExchange({
      userId, shiftId, invoiceId: inv.id,
      lines: items.map((i) => ({ saleItemId: i.id, qty: 1 })),
      replacements: [line(vNewA, 1_000_000), line(vNewB, 1_000_000)]
    }))
    if (!x.ok) {
      record(combo.name, 'X2 تعویض چند قلم', 'FAIL', `رد شد: ${x.message}`)
      fail(`${combo.name}/X2: تعویضِ هر دو قلمِ هم‌قیمت باید قبول شود — ${x.message}`)
      continue
    }
    const problems = []
    if (stockOf(vA) !== sA + 1 || stockOf(vB) !== sB + 1) problems.push('کالاهای برگشتی به انبار نرفت')
    if (stockOf(vNewA) !== sNA - 1 || stockOf(vNewB) !== sNB - 1) problems.push('کالاهای جایگزین از انبار نرفت')
    if (asNum(x.out?.diff ?? 0) !== 0) problems.push(`مازادِ صفر نشد: ${asNum(x.out?.diff)}`)
    if (problems.length) {
      record(combo.name, 'X2 تعویض چند قلم', 'FAIL', problems.join(' · '))
      fail(`${combo.name}/X2: ${problems.join(' · ')}`)
    } else {
      record(combo.name, 'X2 تعویض چند قلم', 'PASS', 'هر چهار انبار درست · مازاد=0')
    }
  }
}

console.log('\n══ خلاصهٔ کمپین ۴-۱۵۳ ══')
const pass = results.filter((r) => r.verdict === 'PASS').length
const failCount = results.filter((r) => r.verdict === 'FAIL').length
console.log(`ترکیبها: ${COMBOS.length} · سناریوها: ${results.length} · PASS=${pass} · FAIL=${failCount}`)
assert.equal(failCount, 0, `${failCount} سناریو شکست خورد`)
console.log('PAY-MIX-15 PASS — هر ۱۵ ترکیبِ پرداخت با {برگشت تک/چند قلم، تعویض تک/چند قلم} + دروازهٔ یک‌بار بدون هیچ خرابکاری سبز شد.')
