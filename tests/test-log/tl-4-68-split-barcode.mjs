/**
 * دفتر آزمون ۴-۶۸ — پرداخت ترکیبی «بارکد اعتبار + نقد + کارت» در یک فاکتور (هستهٔ `create` در `SalesService.ts`):
 *  - ترکیبی با بارکد: «نقد + کارت + بارکد = مبلغ فاکتور» ثبت می‌شود؛ بررسی «جمع کمتر از فاکتور» پس از اعمال بارکدها و داخل
 *    همان تراکنش است. کسریِ بی پرچم صریح نسیه ⇐ برگشت کل تراکنش (مصرف بارکدها هم) با دلیل همان بارکد؛ بدهی ساخته نمی‌شود.
 *  - منطق بارکد همان امروز (ترتیب مصرف، سقف، یک‌بار خرج، کلید تکرار)؛ ترکیبیِ بی بارکد همان قاعدهٔ امروز (fix-s341)؛
 *    نسیهٔ روشن (allowPartial + بدهکار، طرح ۴-۵۶) و پرداخت قدیمیِ بی پرچم ترکیبی همان امروز.
 *  - گزارش فروش، انتظار صندوق و صندوق امانی (بستن نهایی) با ردیف‌های پرداخت یکی؛ محمولهٔ عمده با یک بارکد هم ثبت می‌شود.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-68-split-barcode.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-68-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService, attachVerifiedCustodySaleOperator } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { cashboxService } = await import('../../src/main/services/CashboxService.ts')
const { custodyService } = await import('../../src/main/services/CustodyService.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const { toJalaliDate, money } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (v) => Number(v ?? 0)
const userId = seed.user('فروشنده ۴-۶۸')
const categoryId = seed.category('دستهٔ ۴-۶۸')
const productId = seed.product('کالای ۴-۶۸', categoryId)
const V = seed.variant(productId, 'TL468-V')
const W = seed.variant(productId, 'TL468-W')
sql.prepare('UPDATE "ProductVariant" SET stock=100, salePrice=100000 WHERE id IN (?,?)').run(V, W)
const shiftId = seed.insert('Shift', { name: 'شیفت ۴-۶۸', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cashMethod = seed.insert('PaymentMethod', { key: 'TL468-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const cardMethod = seed.insert('PaymentMethod', { key: 'TL468-CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
const DEBTOR = { firstName: 'مشتری', lastName: 'تستی', phone: '09120000000' }

const resetCodeGate = () => sql.prepare('DELETE FROM "AuthLockout" WHERE gate = ?').run('__credit_code__')
const issue = async (amount, extra = {}) => {
  const safe = await storeCreditService.issueManual({
    amount, multiUse: false, carryRemainder: true, userId, managerPassword: DEFAULT_MANAGER_PASSWORD, ...extra
  })
  return { id: safe.id, code: seed.one('SELECT code FROM "StoreCredit" WHERE id=?', safe.id).code }
}
const credit = (id) => {
  const row = seed.one('SELECT usedAmount, status FROM "StoreCredit" WHERE id=?', id)
  return { used: n(row.usedAmount), status: row.status }
}
const redemptions = (id) => seed.rows('SELECT id, invoiceId, amount FROM "StoreCreditRedemption" WHERE creditId=? AND reversedAt IS NULL ORDER BY id', id)
  .map((row) => ({ id: n(row.id), invoiceId: n(row.invoiceId), amount: n(row.amount) }))
/** همان محمولهٔ پنل فروش در «پرداخت ترکیبی»: دو سهم نقد و کارت، بارکدها با requestedAmount تهی، پرچم splitPayment */
const split = (cash, card, codes, extra = {}) => ({
  userId,
  shiftId,
  lines: [{ variantId: V, qty: 1, unitPrice: 100000, discount: 0, tax: 0 }],
  payments: [
    { methodId: cashMethod, amount: cash, destination: 'CASH' },
    { methodId: cardMethod, amount: card, destination: 'CARD' }
  ],
  storeCredits: codes.map((code) => ({ code, requestedAmount: null })),
  splitPayment: true,
  ...extra
})
const paymentRows = (invoiceId) => seed.rows('SELECT methodId, amount, destination FROM "Payment" WHERE invoiceId=? ORDER BY id', invoiceId)
  .map((row) => [n(row.methodId), n(row.amount), row.destination ?? null])
/** هر نوشتنی که یک فروش می‌کند؛ ردِ کامل یعنی همهٔ این‌ها بی‌تغییر */
const snapshot = () => ({
  invoices: seed.count('SaleInvoice'),
  items: seed.count('SaleInvoiceItem'),
  payments: seed.count('Payment'),
  redemptions: seed.count('StoreCreditRedemption'),
  stockMovements: seed.count('StockMovement'),
  cashMovements: seed.count('CashMovement'),
  stock: n(seed.one('SELECT stock FROM "ProductVariant" WHERE id=?', V).stock),
  credits: seed.rows('SELECT id, usedAmount, status FROM "StoreCredit" ORDER BY id').map((r) => `${r.id}:${n(r.usedAmount)}:${r.status}`).join(','),
  lineages: seed.rows('SELECT id, usedAmount FROM "StoreCreditLineage" ORDER BY id').map((r) => `${r.id}:${n(r.usedAmount)}`).join(',')
})
const sumRows = (kind, shift = shiftId) => n(seed.one(
  'SELECT COALESCE(SUM(p.amount),0) a FROM "Payment" p JOIN "PaymentMethod" m ON m.id=p.methodId WHERE p.createdShiftId=? AND m.kind=? AND p.voidedAt IS NULL',
  shift, kind
).a)
const rejectsWith = async (input, patterns, label) => {
  await assert.rejects(() => salesService.create(input), (error) => {
    for (const pattern of patterns) assert.match(error.message, pattern, `${label}: ${error.message}`)
    return true
  }, label)
}

let spentCode = null
let spentId = null

test('۱۰۰٬۰۰۰ = بارکد ۳۰٬۰۰۰ + نقد ۳۵٬۰۰۰ + کارت ۳۵٬۰۰۰ ⇐ ثبت؛ صندوق ۳۵٬۰۰۰، کارت‌خوان ۳۵٬۰۰۰، بی بدهی', async () => {
  const c = await issue(30000)
  const cashBefore = n((await cashboxService.expected({ shiftId })).expectedCash)
  const reportBefore = await salesService.summary({ shiftId })
  const sale = await salesService.create(split(35000, 35000, [c.code]))
  assert.equal(n(sale.grandTotal), 100000)
  assert.equal(n(sale.paidTotal), 100000)
  assert.equal(n(sale.storeCreditApplied), 30000)
  assert.equal(n(sale.remaining), 0)
  assert.equal(sale.settled, true)
  assert.equal(sale.idempotentReplay, false)
  assert.deepEqual(sale.storeCreditOutcomes.map((o) => [o.status, n(o.amount)]), [['APPLIED', 30000]])
  const rows = paymentRows(sale.id)
  assert.deepEqual(rows.slice(0, 2), [[cashMethod, 35000, 'CASH'], [cardMethod, 35000, 'CARD']], 'نقد به صندوق و کارت به کارت‌خوان، هر کدام همان سهم')
  assert.equal(rows.length, 3, 'سومین ردیف همان سهم بارکد است')
  assert.equal(rows[2][1], 30000)
  const invoice = seed.one('SELECT grandTotal, paidTotal, status, debtorFirstName, debtorPhone FROM "SaleInvoice" WHERE id=?', sale.id)
  assert.equal(invoice.status, 'SETTLED')
  assert.equal(invoice.debtorFirstName, null, 'هیچ بدهکاری روی فاکتور تسویه‌شده نوشته نمی‌شود')
  assert.equal(invoice.debtorPhone, null)
  assert.deepEqual(credit(c.id), { used: 30000, status: 'USED' })
  assert.deepEqual(redemptions(c.id).map((r) => [r.invoiceId, r.amount]), [[sale.id, 30000]])
  const cashAfter = n((await cashboxService.expected({ shiftId })).expectedCash)
  const reportAfter = await salesService.summary({ shiftId })
  assert.equal(cashAfter - cashBefore, 35000, 'انتظار صندوق فقط سهم نقد')
  assert.equal(n(reportAfter.cashTotal) - n(reportBefore.cashTotal), 35000, 'گزارش: نقد ۳۵٬۰۰۰')
  assert.equal(n(reportAfter.cardTotal) - n(reportBefore.cardTotal), 35000, 'گزارش: کارت ۳۵٬۰۰۰')
  assert.equal(n(reportAfter.grandTotal) - n(reportBefore.grandTotal), 100000)
  spentCode = c.code
  spentId = c.id
})

test('همین با دو و سه بارکد ⇐ ثبت؛ هر بارکد همان سهم خودش', async () => {
  const two = [await issue(20000), await issue(20000)]
  const s2 = await salesService.create(split(30000, 30000, two.map((c) => c.code)))
  assert.equal(n(s2.paidTotal), 100000)
  assert.equal(n(s2.storeCreditApplied), 40000)
  assert.deepEqual(paymentRows(s2.id).slice(0, 2), [[cashMethod, 30000, 'CASH'], [cardMethod, 30000, 'CARD']])
  for (const c of two) assert.deepEqual(credit(c.id), { used: 20000, status: 'USED' })
  const three = [await issue(10000), await issue(10000), await issue(10000)]
  const s3 = await salesService.create(split(35000, 35000, three.map((c) => c.code)))
  assert.equal(n(s3.paidTotal), 100000)
  assert.equal(n(s3.storeCreditApplied), 30000)
  assert.deepEqual(s3.storeCreditOutcomes.map((o) => o.status), ['APPLIED', 'APPLIED', 'APPLIED'])
  for (const c of three) assert.deepEqual(redemptions(c.id).map((r) => [r.invoiceId, r.amount]), [[s3.id, 10000]])
})

test('منطق بارکد همان: ترتیب مصرف (زودانقضاتر اول)، سهم جزئی، و بارکدِ غیرلازم مصرف نمی‌شود', async () => {
  const later = await issue(20000)
  const sooner = await issue(20000)
  sql.prepare('UPDATE "StoreCredit" SET expiresAt=? WHERE id=?').run('2099-03-01T00:00:00.000Z', later.id)
  sql.prepare('UPDATE "StoreCredit" SET expiresAt=? WHERE id=?').run('2099-01-01T00:00:00.000Z', sooner.id)
  const sale = await salesService.create(split(35000, 35000, [later.code, sooner.code]))
  assert.equal(n(sale.paidTotal), 100000)
  assert.equal(n(sale.storeCreditApplied), 30000)
  const [first] = redemptions(sooner.id)
  const [second] = redemptions(later.id)
  assert.equal(first.amount, 20000, 'زودانقضاتر کامل')
  assert.equal(second.amount, 10000, 'دیرانقضاتر فقط باقیِ لازم')
  assert.ok(first.id < second.id, 'ترتیب مصرف همان ترتیب انقضا، نه ترتیب ورود')
  const unneeded = await issue(30000)
  const full = await salesService.create(split(50000, 50000, [unneeded.code]))
  assert.equal(n(full.paidTotal), 100000)
  assert.equal(n(full.storeCreditApplied), 0)
  assert.deepEqual(full.storeCreditOutcomes.map((o) => o.status), ['UNUSED'])
  assert.deepEqual(credit(unneeded.id), { used: 0, status: 'ACTIVE' })
})

test('بارکدِ خرج‌شده یا ردشده هنگام ثبت ⇐ رد با دلیل همان بارکد؛ هیچ نوشتنی؛ بی بدهی؛ خرج دوباره نه', async () => {
  assert.ok(spentCode, 'آزمون اول باید پیش‌تر بارکد را خرج کرده باشد')
  resetCodeGate()
  // الف) همان بارکدِ آزمون اول، این بار در صندوقی دیگر (پیش‌تر خرج شده) ⇐ رد پیش از تراکنش
  let before = snapshot()
  await rejectsWith(split(35000, 35000, [spentCode]), [/کامل مصرف شده/, new RegExp(`${money(30000)} ریال`), /ثبت نشد/], 'بارکد خرج‌شده')
  assert.deepEqual(snapshot(), before, 'رد کامل: فاکتور، ردیف، پرداخت، مصرف، موجودی و اعتبار بی‌تغییر')
  assert.deepEqual(credit(spentId), { used: 30000, status: 'USED' })
  assert.equal(redemptions(spentId).length, 1, 'بارکد دوباره خرج نشد')
  // ب) یک بارکد درست مصرف می‌شود و دومی داخل تراکنش رد می‌شود ⇐ مصرف اولی هم برمی‌گردد
  resetCodeGate()
  const ok = await issue(20000)
  const restricted = await issue(20000, { restrictScope: 'VARIANTS', restrictVariantIds: [W] })
  before = snapshot()
  await rejectsWith(split(30000, 30000, [ok.code, restricted.code]), [/نمی‌خواند/, new RegExp(`${money(20000)} ریال`), /ثبت نشد/], 'بارکد ردشده داخل تراکنش')
  assert.deepEqual(snapshot(), before, 'برگشت کل تراکنش')
  assert.deepEqual(credit(ok.id), { used: 0, status: 'ACTIVE' }, 'مصرف بارکد درست هم برگشت')
  assert.equal(redemptions(ok.id).length, 0)
  // ج) بدهکار فرستاده شده ولی نسیه روشن نیست ⇐ باز هم رد؛ بدهی ساخته نمی‌شود
  await rejectsWith(split(30000, 30000, [ok.code, restricted.code], { debtor: DEBTOR }), [/نمی‌خواند/, /ثبت نشد/], 'بدهکار بی نسیه')
  assert.deepEqual(snapshot(), before)
  // د) تکرار همان درخواست با همان کلید ⇐ همان رد، هیچ نوشتنی
  const key = 'tl-4-68-retry'
  await rejectsWith(split(30000, 30000, [ok.code, restricted.code], { saleRequestIdempotencyKey: key }), [/نمی‌خواند/], 'تلاش اول با کلید')
  await rejectsWith(split(30000, 30000, [ok.code, restricted.code], { saleRequestIdempotencyKey: key }), [/نمی‌خواند/], 'تکرار با همان کلید')
  assert.deepEqual(snapshot(), before)
  assert.equal(seed.count('SaleInvoice', 'saleRequestKey = ?', key), 0)
  // هـ) بارکد ردشده برداشته و مبلغش نقد و کارت گرفته شد ⇐ ثبت؛ بارکد درست یک بار خرج شد و بار دوم رد می‌شود
  resetCodeGate()
  const fixed = await salesService.create(split(40000, 40000, [ok.code]))
  assert.equal(n(fixed.paidTotal), 100000)
  assert.deepEqual(credit(ok.id), { used: 20000, status: 'USED' })
  before = snapshot()
  await rejectsWith(split(40000, 40000, [ok.code]), [/کامل مصرف شده/, /ثبت نشد/], 'خرج دوباره')
  assert.deepEqual(snapshot(), before)
  assert.equal(redemptions(ok.id).length, 1)
  resetCodeGate()
})

test('قاعده‌های امروز همان: ترکیبیِ بی بارکد، نسیهٔ روشن (۴-۵۶)، و پرداخت قدیمیِ بی پرچم ترکیبی', async () => {
  const before = snapshot()
  await rejectsWith(split(30000, 30000, []), [/^جمع نقد و کارت از مبلغ فاکتور کمتر است\./], 'ترکیبی بی بارکد با کسری')
  assert.deepEqual(snapshot(), before)
  const a = await issue(20000)
  const debt = await salesService.create(split(30000, 30000, [a.code], { allowPartial: true, debtor: DEBTOR }))
  const inv = seed.one('SELECT grandTotal, paidTotal, debtorFirstName FROM "SaleInvoice" WHERE id=?', debt.id)
  assert.equal(n(inv.paidTotal), 80000, 'نسیهٔ روشن: نقد، کارت و بارکد پرداخت، بقیه بدهی')
  assert.equal(inv.debtorFirstName, 'مشتری')
  await rejectsWith(split(30000, 30000, [(await issue(20000)).code], { allowPartial: true }), [/بدهکار الزامی است/], 'نسیهٔ روشن بی بدهکار')
  const b = await issue(20000)
  const legacy = await salesService.create({ ...split(30000, 30000, [b.code], { debtor: DEBTOR }), splitPayment: undefined })
  assert.equal(n(seed.one('SELECT paidTotal FROM "SaleInvoice" WHERE id=?', legacy.id).paidTotal), 80000, 'محمولهٔ قدیمی همان رفتار امروز')
})

test('محمولهٔ عمده با یک بارکد ثبت می‌شود؛ دو بارکد مثل امروز رد', async () => {
  const c = await issue(30000)
  const sale = await salesService.create({ ...split(35000, 35000, [c.code]), orderType: 'WHOLESALE' })
  assert.equal(n(sale.paidTotal), 100000)
  assert.equal(n(sale.storeCreditApplied), 30000)
  assert.equal(seed.one('SELECT orderType FROM "SaleInvoice" WHERE id=?', sale.id).orderType, 'WHOLESALE')
  const pair = [await issue(25000), await issue(25000)]
  const before = snapshot()
  await rejectsWith({ ...split(25000, 25000, pair.map((x) => x.code)), orderType: 'WHOLESALE' }, [/فقط یک بارکد/], 'عمده با دو بارکد')
  assert.deepEqual(snapshot(), before)
})

test('گزارش فروش و انتظار صندوق با ردیف‌های پرداخت یکی', async () => {
  const report = await salesService.summary({ shiftId })
  assert.equal(n(report.cashTotal), sumRows('CASH'))
  assert.equal(n(report.cardTotal), sumRows('CARD'))
  assert.equal(n((await cashboxService.expected({ shiftId })).expectedCash), sumRows('CASH'))
})

test('صندوق امانی: همان فروش ترکیبی با بارکد؛ بستن نهایی با شمارش ۳۵٬۰۰۰ ⇐ اختلاف صفر', async () => {
  sql.prepare('UPDATE "Shift" SET closedAt=? WHERE id=?').run(Date.now(), shiftId)
  const manager = seed.user('مدیر ۴-۶۸')
  const custodian = seed.user('مسئول کشو ۴-۶۸')
  sql.prepare('UPDATE "User" SET role=? WHERE id=?').run('CASHIER', custodian)
  await custodyService.setPin({ userId: manager, newPassword: 'Manager468!', currentPassword: '1111' })
  await custodyService.setConfig({ config: { enabled: true }, managerUserId: manager, managerPassword: 'Manager468!' })
  await custodyService.setPin({ userId: custodian, newPassword: 'Temp468!x', managerUserId: manager, managerPassword: 'Manager468!', reason: 'راه‌اندازی آزمون ۴-۶۸' })
  await custodyService.setPin({ userId: custodian, currentPassword: 'Temp468!x', newPassword: 'Final468!x' })
  const opened = await custodyService.open({ userId: custodian, password: 'Final468!x', countedCash: 0 })
  const fence = await custodyService.actorForFinancialOperation()
  const c = await issue(30000)
  const sale = await salesService.create(attachVerifiedCustodySaleOperator(
    { ...split(35000, 35000, [c.code]), userId: fence.expectedActorUserId, shiftId: fence.expectedShiftId, custodyFence: fence },
    { custodyShiftId: opened.shiftId, custodianUserId: custodian, operatorKind: 'MANAGER_SESSION', operatorUserId: null, authMethod: 'MANAGER_SESSION' }
  ))
  assert.equal(n(sale.paidTotal), 100000)
  const report = await salesService.summary({ shiftId: opened.shiftId })
  assert.equal(n(report.cashTotal), 35000)
  assert.equal(n(report.cardTotal), 35000)
  assert.equal(sumRows('CASH', opened.shiftId), 35000)
  assert.equal(sumRows('CARD', opened.shiftId), 35000)
  await custodyService.finalClose({ password: 'Final468!x', countedCash: 35000 })
  const closing = seed.one('SELECT countedCash, expectedCash, differenceCash FROM "CustodyCount" WHERE shiftId=? AND kind=?', opened.shiftId, 'CLOSING')
  assert.equal(n(closing.expectedCash), 35000, 'انتظار صندوق امانی همان سهم نقد')
  assert.equal(n(closing.differenceCash), 0)
})
