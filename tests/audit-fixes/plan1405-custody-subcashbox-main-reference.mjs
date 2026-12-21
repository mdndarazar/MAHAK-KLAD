/**
 * Deep integration regression: secondary terminals 7 and 8 belong to the main
 * custodian. Every custody boundary must reconcile the physical whole-store
 * reference (MAIN + all secondary boxes), never just MAIN or a prior variance.
 *
 * node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-custody-subcashbox-main-reference.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-custody-subbox-reference-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
process.env.HARNESS_SAFE_STORAGE = '1'
process.env.TZ = 'Asia/Tehran'

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { cashboxService } = await import('../../src/main/services/CashboxService.ts')
const { custodyService } = await import('../../src/main/services/CustodyService.ts')
const { runWithTerminalNumber } = await import('../../src/main/services/locks/callContext.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const sql = db.$harness.db
const seed = makeSeeder(db)
const today = toJalaliDate(new Date())
const manager = seed.user('مدیر مرجع کل صندوق‌های فرعی')
const custodianA = seed.user('مسئول اصلی الف')
const custodianB = seed.user('مسئول اصلی ب')
const shiftId = seed.insert('Shift', { name: 'فروش روز آزمون صندوق فرعی', number: 1, dayJalali: today, openedAt: Date.now() - 3_600_000, userId: manager })
const cash = seed.insert('PaymentMethod', { key: 'SUBBOX-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'SUBBOX-CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
const categoryId = seed.category('custody subcashbox reference')
const prices = new Map()
function variant(name, price) {
  const productId = seed.product(name, categoryId)
  const id = seed.variant(productId, name)
  sql.prepare('UPDATE "ProductVariant" SET stock=30,salePrice=? WHERE id=?').run(price, id)
  prices.set(id, price)
  return id
}
const mainCash = variant('فروش نقدی صندوق اصلی', 1_000_000)
const box7Cash = variant('فروش نقدی صندوق فرعی ۷', 2_000_000)
const box8Card = variant('فروش کارتی صندوق فرعی ۸', 3_000_000)
const crossReturnItem = variant('کالای فروش صندوق ۷ و برگشت در ۸', 800_000)
const exchangeSource = variant('کالای مبدا تعویض صندوق ۸', 500_000)
const exchangeReplacement = variant('کالای جایگزین تعویض صندوق ۸', 700_000)

async function sale(terminal, id, method, amount, destination) {
  const work = () => salesService.create({
    userId: manager,
    shiftId,
    lines: [{ variantId: id, qty: 1, unitPrice: prices.get(id), discount: 0, tax: 0 }],
    payments: [{ methodId: method, amount, destination }]
  })
  return terminal == null ? work() : runWithTerminalNumber(terminal, work)
}
const saleItemId = (invoiceId, variantId) => Number(sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE "invoiceId"=? AND "variantId"=?').get(invoiceId, variantId)?.id)

// Build actual ledger entries before custody starts. This isolates the
// authority rule: the main custodian's reference includes all terminal ledgers.
await sale(null, mainCash, cash, 1_000_000, 'CASH')
await sale(7, box7Cash, cash, 2_000_000, 'CASH')
await sale(8, box8Card, card, 3_000_000, 'CARD')

// Cross-terminal full return: subsidiary 7 made the sale, but the main-seat
// operator processes and physically refunds it at terminal 8.
const crossOriginInvoice = await sale(7, crossReturnItem, cash, 800_000, 'CASH')
await runWithTerminalNumber(8, () => salesService.createReturn({
  userId: manager, shiftId, invoiceId: crossOriginInvoice.id, full: true,
  lines: [{ saleItemId: saleItemId(crossOriginInvoice.id, crossReturnItem), qty: 1 }],
  refundDecision: 'METHOD', refundMethod: 'CASH', refundAmount: 800_000
}))

// Price-up exchange at subsidiary 8: the original 500k item is replaced with
// 700k and the 200k difference is collected in cash at that same terminal.
const exchangeInvoice = await sale(8, exchangeSource, cash, 500_000, 'CASH')
await runWithTerminalNumber(8, () => salesService.createExchange({
  userId: manager, shiftId, invoiceId: exchangeInvoice.id,
  lines: [{ saleItemId: saleItemId(exchangeInvoice.id, exchangeSource), qty: 1 }],
  replacements: [{ variantId: exchangeReplacement, qty: 1, unitPrice: 700_000, discount: 0, tax: 0 }],
  methodId: cash
}))

const range = { fromJalali: today, toJalali: today }
const refs = await cashboxService.boxReferences(range)
const official = await cashboxService.expectedPhysicalTotal(range)
const refRow = (box) => refs.rows.find((row) => row.box === box)
assert.equal(refRow('MAIN')?.total, 1_000_000, 'صندوق اصلی ردیف مستقل خودش را دارد')
assert.equal(refRow(7)?.total, 2_800_000, 'فروش‌های صندوق ۷ به همان صندوق منتسب می‌مانند؛ برگشت متقاطع از ۷ کم نمی‌شود')
assert.equal(refRow(8)?.total, 2_900_000, 'صندوق ۸ شامل فروش کارت، برگشت نقدی متقاطع و خالص تعویض ۷۰۰هزار است')
assert.equal(official.total, 6_700_000)
assert.equal(refs.total, official.total)
assert.equal(refs.attributed, official.total)
assert.equal(refs.unattributed, 0)
assert.equal(refs.balanced, true)
// Explicit owner-required invariant: the custody reference is whole-store,
// even though 7 and 8 have separate subsidiary-box detail rows.
assert.equal(official.total, refRow('MAIN').total + refRow(7).total + refRow(8).total)
// This ordinary sales shift predates custody activation; close its legacy
// session so it cannot be mistaken for an unattended legacy drawer.
await db.shift.update({ where: { id: shiftId }, data: { closedAt: new Date() } })

await custodyService.setPin({ userId: manager, newPassword: 'ManagerSubbox45!', currentPassword: '1111' })
await custodyService.setConfig({ config: { enabled: true }, managerUserId: manager, managerPassword: 'ManagerSubbox45!' })
for (const [id, temporary, permanent] of [
  [custodianA, 'CustodianA45!', 'CustodianA4545!'],
  [custodianB, 'CustodianB45!', 'CustodianB4545!']
]) {
  await custodyService.setPin({ userId: id, newPassword: temporary, managerUserId: manager, managerPassword: 'ManagerSubbox45!', reason: 'راه‌اندازی آزمون مرجع صندوق فرعی' })
  await custodyService.setPin({ userId: id, currentPassword: temporary, newPassword: permanent })
}

const firstOpen = await custodyService.open({ userId: custodianA, password: 'CustodianA4545!', operationalTotal: 5_900_000 })
const opening = await db.custodyAggregateBoundary.findFirst({ where: { toShiftId: firstOpen.shiftId }, orderBy: { id: 'desc' } })
assert.ok(opening, 'مرز افتتاح ثبت می‌شود')
assert.equal(opening.baselineSource, 'OFFICIAL_REFERENCE', 'افتتاح snapshot مرجع رسمی دارد')
assert.equal(Number(opening.theoreticalExpectedTotal), official.total, 'snapshot افتتاح مرجع کل شامل ۷ و ۸ است')
assert.equal(Number(opening.operationalExpectedTotal), official.total)
assert.equal(Number(opening.newDifference), 5_900_000 - official.total, 'افتتاح: اختلاف شمارش − مرجع کل')

const handover1 = await custodyService.handoverStart({ password: 'CustodianA4545!', operationalTotal: 5_900_000, toUserId: custodianB, idempotencyKey: 'subbox-total-boundary-1' })
await custodyService.handoverAccept({ handoverId: handover1.id, password: 'CustodianB4545!', operationalTotal: 6_200_000 })
const boundary1 = await db.custodyAggregateBoundary.findFirst({ where: { boundaryKind: 'HANDOVER' }, orderBy: { id: 'desc' } })
assert.ok(boundary1)
assert.equal(Number(boundary1.theoreticalExpectedTotal), official.total, 'تحویل اول با مرجع رسمی کل، نه فقط MAIN سنجیده می‌شود')
assert.equal(Number(boundary1.operationalExpectedTotal), official.total)
assert.equal(Number(boundary1.observedOperationalTotal), 6_200_000)
assert.equal(Number(boundary1.newDifference), 6_200_000 - official.total, 'تحویل اول: اختلاف snapshot مستقل')

const handover2 = await custodyService.handoverStart({ password: 'CustodianB4545!', operationalTotal: 6_200_000, toUserId: custodianA, idempotencyKey: 'subbox-total-boundary-2' })
await custodyService.handoverAccept({ handoverId: handover2.id, password: 'CustodianA4545!', operationalTotal: 5_800_000 })
const boundary2 = await db.custodyAggregateBoundary.findFirst({ where: { boundaryKind: 'HANDOVER' }, orderBy: { id: 'desc' } })
assert.ok(boundary2)
assert.equal(Number(boundary2.theoreticalExpectedTotal), official.total, 'تحویل دوم نیز مرجع کل رسمی خودش را دارد')
assert.equal(Number(boundary2.operationalExpectedTotal), official.total)
assert.equal(Number(boundary2.newDifference), 5_800_000 - official.total, 'تحویل دوم: شمارش − مرجع کل، بدون انتقال اختلاف قبل')
assert.notEqual(Number(boundary2.newDifference), Number(boundary2.observedOperationalTotal) - Number(boundary1.observedOperationalTotal), 'اختلاف تحویل قبلی از شمارش جدید کسر نمی‌شود')
assert.equal(await db.custodyDiscrepancyCase.count(), 3, 'افتتاح و هر دو تحویل هر کدام پرونده/مرز مستقل دارند')

console.log('✓ مرجع MAIN + صندوق ۷ + صندوق ۸؛ مغایرت‌های مستقل افتتاح و دو تحویل')
