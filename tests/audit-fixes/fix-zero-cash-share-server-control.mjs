/**
 * آزمون — کنترل سمت سرور برای «سهم نقدی صفر» (شرط مالک).
 *
 * قاعده: وقتی برای یک برگشت یا مابه‌التفاوت تعویض، پول واقعی (نقد/کارت/چک پاس‌شده)
 * باقی نمانده، بازپرداخت نقدی، کارتی و کارت‌به‌کارت رد می‌شود؛ بارکد اعتباری و
 * «بدون بازپرداخت» (با دلیل) مجازند. مدیر هم این روش‌ها را باز نمی‌کند. رد شدن
 * هیچ تغییری ثبت نمی‌کند (نه برگشت، نه حرکت صندوق، نه اعتبار).
 *
 * Run: node --import ./test/harness/register.mjs tests/audit-fixes/fix-zero-cash-share-server-control.mjs
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-zero-cash-share-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'isolated.db')
register('./support/s129-hooks.mjs', import.meta.url)

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const { RefundMethod } = await import('../../src/shared/enums.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const { ZERO_CASH_SHARE_REASON } = await import('../../src/shared/returnGuidance.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('zero-cash-share')
const cashId = seed.insert('PaymentMethod', { key: 'ZCS-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const category = seed.category('zero-cash-share-cat')
const shiftId = seed.insert('Shift', { name: 'zcs', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now() - 3600_000, userId })

const n = (x) => Number(x ?? 0)
let seq = 0
function variant(price) {
  const product = seed.product(`ZCS-${++seq}`, category.id ?? category)
  const id = seed.variant(product, `ZCS-${seq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=?, salePrice=? WHERE id=?').run(50, price, id)
  return { id, price }
}
const line = (v) => ({ variantId: v.id, qty: 1, unitPrice: v.price, discount: 0, tax: 0 })
const itemsOf = (invoiceId) => seed.rows('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', invoiceId)
const cashOut = () => n(seed.one(`SELECT COALESCE(SUM(amount),0) s FROM "CashMovement" WHERE type IN ('RETURN_REFUND','EXCHANGE_REFUND')`).s)
const snapshot = () => ({
  returns: n(seed.one('SELECT COUNT(*) c FROM "SaleReturn"').c),
  invoices: n(seed.one('SELECT COUNT(*) c FROM "SaleInvoice"').c),
  cashOut: cashOut(),
  credits: n(seed.one('SELECT COUNT(*) c FROM "StoreCredit"').c),
  creditUsed: n(seed.one('SELECT COALESCE(SUM(usedAmount),0) s FROM "StoreCredit"').s)
})
const log = []
const say = (label, obj) => { log.push([label, obj]); console.log(`  ${label}: ${JSON.stringify(obj)}`) }

async function issue(amount) {
  const issued = await storeCreditService.issueManual({
    amount, multiUse: false, maxUses: 1, carryRemainder: true, days: 30, userId,
    managerPassword: DEFAULT_MANAGER_PASSWORD
  })
  const row = seed.one('SELECT code FROM "StoreCredit" WHERE id=?', issued.id)
  return { id: n(issued.id), code: row.code }
}

async function sell({ items, credits = [], cash = 0 }) {
  return salesService.create({
    userId, shiftId, lines: items.map(line),
    debtor: { firstName: 'مشتری', lastName: 'آزمون', phone: '09121234567' },
    payments: cash > 0 ? [{ methodId: cashId, amount: cash, destination: 'CASH' }] : [],
    storeCredits: credits.map((c) => ({ code: c.code, requestedAmount: c.spend })),
    saleRequestIdempotencyKey: `zcs-${++seq}-${Date.now()}`.slice(0, 160)
  })
}

const returnInput = (sale, idxs, extra) => ({
  userId, shiftId, invoiceId: sale.id, full: idxs.length === itemsOf(sale.id).length,
  lines: idxs.map((i) => ({ saleItemId: itemsOf(sale.id)[i].id, qty: 1 })),
  ...extra
})

/** باید رد شود؛ پیام همان شرط را داشته باشد و هیچ تغییری ثبت نشود. */
async function expectZeroShareRejection(label, run) {
  const before = snapshot()
  let message = null
  try { await run() } catch (error) { message = String(error?.message ?? error) }
  assert.ok(message, `${label}: باید رد شود`)
  assert.ok(message.includes(ZERO_CASH_SHARE_REASON), `${label}: پیام باید همان شرط باشد؛ پیام: ${message}`)
  assert.deepEqual(snapshot(), before, `${label}: رد شدن نباید چیزی ثبت کند`)
  say(`رد شد (درست) — ${label}`, message.split('\n')[0].slice(0, 90))
}

// ---------------------------------------------------------------------------
console.log('۱) فاکتور کاملاً با بارکد پرداخت‌شده: نقد/کارت/کارت‌به‌کارت رد (حتی با رمز مدیر)؛ بارکد و بدون بازپرداخت پذیرفته')
{
  const v = variant(100_000)
  const B = await issue(100_000)
  const sale = await sell({ items: [v], credits: [{ code: B.code, spend: 100_000 }] })
  await expectZeroShareRejection('برگشت کامل بارکدی با نقد', () =>
    salesService.createReturn(returnInput(sale, [0], { refundMethod: RefundMethod.CASH, refundDecision: 'METHOD' })))
  await expectZeroShareRejection('برگشت کامل بارکدی با کارت‌خوان', () =>
    salesService.createReturn(returnInput(sale, [0], { refundMethod: RefundMethod.CARD, refundDecision: 'METHOD', cardPosOverride: { acknowledgedNoReverse: true, reason: 'x', managerPassword: DEFAULT_MANAGER_PASSWORD } })))
  await expectZeroShareRejection('برگشت کامل بارکدی با کارت‌به‌کارت', () =>
    salesService.createReturn(returnInput(sale, [0], { refundMethod: RefundMethod.CARD_TO_CARD, refundDecision: 'METHOD' })))
  await expectZeroShareRejection('برگشت کامل بارکدی با نقد + باز کردن مدیر', () =>
    salesService.createReturn(returnInput(sale, [0], { refundMethod: RefundMethod.CASH, refundDecision: 'METHOD', managerFullRefund: true, overrideReason: 'آزمون باز کردن توسط مدیر', managerPassword: DEFAULT_MANAGER_PASSWORD })))
  // کنترل مثبت: بارکد اعتباری پذیرفته می‌شود و بدون خروج نقد است
  const before = cashOut()
  const ok = await salesService.createReturn(returnInput(sale, [0], { refundMethod: RefundMethod.STORE_CREDIT, refundDecision: 'METHOD' }))
  assert.ok(ok, 'بارکد اعتباری برای برگشت بارکدی باید پذیرفته شود')
  assert.equal(cashOut(), before, 'بارکد اعتباری نقد خارج نمی‌کند')
  say('پذیرفته شد (درست) — بارکد اعتباری', { cashOut: cashOut() - before })
}

// ---------------------------------------------------------------------------
console.log('۲) فاکتور نسیه (بدون هیچ پرداختی): برگشت با نقد رد؛ «بدون بازپرداخت» با دلیل پذیرفته')
{
  const v = variant(100_000)
  const sale = await sell({ items: [v] })
  await expectZeroShareRejection('نسیه با نقد', () =>
    salesService.createReturn(returnInput(sale, [0], { refundMethod: RefundMethod.CASH, refundDecision: 'METHOD' })))
  await salesService.createReturn(returnInput(sale, [0], { refundMethod: RefundMethod.NONE, refundDecision: 'DECLINED', refundNote: 'نسیه بود، بدهی کم شد' }))
  say('پذیرفته شد (درست) — نسیه بدون بازپرداخت', 'ok')
}

// ---------------------------------------------------------------------------
console.log('۳) فاکتور نقدی سالم: نقد پذیرفته می‌شود (کنترل مثبت؛ منطق قبلی دست‌نخورده)')
{
  const v = variant(70_000)
  const sale = await sell({ items: [v], cash: 70_000 })
  const before = cashOut()
  await salesService.createReturn(returnInput(sale, [0], { refundMethod: RefundMethod.CASH, refundDecision: 'METHOD' }))
  assert.equal(cashOut() - before, 70_000, 'برگشت نقدی سالم باید ۷۰٬۰۰۰ خارج کند')
  say('پذیرفته شد (درست) — نقد سالم', { cashOut: cashOut() - before })
}

// ---------------------------------------------------------------------------
console.log('۴) فاکتور ترکیبی (بارکد + نقد): برگشت قلم نقدی Y پذیرفته؛ برگشت قلم X (بارکدی) با نقد')
{
  const vX = variant(40_000)
  const vY = variant(60_000)
  const B = await issue(40_000)
  const sale = await sell({ items: [vX, vY], credits: [{ code: B.code, spend: 40_000 }], cash: 60_000 })
  // کنترل مثبت: قلم Y سهم نقدی واقعی دارد (طبق سیاست فعلی ۲۰٬۰۰۰ نقد و ۴۰٬۰۰۰ به بارکد)
  const beforeY = cashOut()
  await salesService.createReturn(returnInput(sale, [1], { refundMethod: RefundMethod.CASH, refundDecision: 'METHOD' }))
  assert.equal(cashOut() - beforeY, 20_000, 'قلم Y طبق سیاست فعلی، سهم نقدی واقعی‌اش ۲۰٬۰۰۰ است')
  say('پذیرفته شد (درست) — قلم دارای سهم نقدی همان فاکتور', { cashOut: cashOut() - beforeY })
  // [OPEN] فاکتور هنوز پول نقد دارد، پس با تعریف «سهم نقدی فاکتور» رد نمی‌شود.
  // سیاست فعلی بازپرداخت، ارزش برگشتی را از کل پول فاکتور (نقد + بارکد) می‌گیرد و جمع پول
  // درست می‌ماند؛ ولی برچسب نقد/بارکد بین قلم‌ها جابه‌جا می‌شود. این تصمیم مالک است و اینجا تغییر داده نشده.
  const beforeX = cashOut()
  await salesService.createReturn(returnInput(sale, [0], { refundMethod: RefundMethod.CASH, refundDecision: 'METHOD' }))
  console.log(`  [OPEN] برگشت قلم بارکدی X با نقد در فاکتور دارای پول نقد: خروج نقد = ${cashOut() - beforeX} (جمع پول درست؛ برچسب بین قلم‌ها جابه‌جاست؛ تصمیم مالک لازم)`)
}

// ---------------------------------------------------------------------------
console.log('۵) تعویض با مابه‌التفاوت منفی از فاکتور کاملاً بارکدی: نقد رد؛ بارکد پذیرفته')
{
  const vA = variant(100_000)
  const vA1 = variant(60_000)
  const B = await issue(100_000)
  const sale = await sell({ items: [vA], credits: [{ code: B.code, spend: 100_000 }] })
  const exchangeBase = {
    userId, shiftId, invoiceId: sale.id,
    lines: [{ saleItemId: itemsOf(sale.id)[0].id, qty: 1 }],
    replacements: [{ variantId: vA1.id, qty: 1, unitPrice: vA1.price, discount: 0, tax: 0 }],
    discountTransferOption: 'NO'
  }
  await expectZeroShareRejection('تعویض کالای بارکدی با نقد', () =>
    salesService.createExchange({ ...exchangeBase, refundMode: RefundMethod.CASH, idempotencyKey: 'zcs-exch-cash-1' }))
  const cashBeforeCredit = cashOut()
  const ex = await salesService.createExchange({ ...exchangeBase, refundMode: RefundMethod.STORE_CREDIT, idempotencyKey: 'zcs-exch-credit-1' })
  assert.ok(ex, 'تعویض با بارکد اعتباری باید پذیرفته شود')
  assert.equal(cashOut() - cashBeforeCredit, 0, 'بدون خروج نقد')
  say('پذیرفته شد (درست) — تعویض با بارکد اعتباری', { cashOut: cashOut() - cashBeforeCredit })
}

// ---------------------------------------------------------------------------
console.log('۶) تعویض با مابه‌التفاوت منفی از کالای نقدی: نقد پذیرفته می‌شود (کنترل مثبت)')
{
  const vA = variant(100_000)
  const vA1 = variant(60_000)
  const sale = await sell({ items: [vA], cash: 100_000 })
  const before = cashOut()
  const ex = await salesService.createExchange({
    userId, shiftId, invoiceId: sale.id,
    lines: [{ saleItemId: itemsOf(sale.id)[0].id, qty: 1 }],
    replacements: [{ variantId: vA1.id, qty: 1, unitPrice: vA1.price, discount: 0, tax: 0 }],
    discountTransferOption: 'NO', refundMode: RefundMethod.CASH, idempotencyKey: 'zcs-exch-cash-ok-1'
  })
  assert.ok(ex, 'تعویض نقدی سالم باید پذیرفته شود')
  assert.equal(cashOut() - before, 40_000, 'مابه‌التفاوت ۴۰٬۰۰۰ نقد برگردد')
  say('پذیرفته شد (درست) — تعویض نقدی سالم', { cashOut: cashOut() - before })
}

console.log(`\nنتیجه: ${log.length} بررسی گزارش‌شده؛ همه‌ی assertها گذشتند.`)
console.log('done')
