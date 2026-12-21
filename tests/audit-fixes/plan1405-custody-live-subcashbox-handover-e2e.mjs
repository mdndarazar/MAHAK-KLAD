/**
 * Live-session end-to-end: the main custodian is active while POS operators sell
 * through terminals 7 and 8. Main's official custody count must see both boxes;
 * each succeeding handover count is a fresh independent variance.
 *
 * node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-custody-live-subcashbox-handover-e2e.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-custody-live-subbox-e2e-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
process.env.HARNESS_SAFE_STORAGE = '1'
process.env.TZ = 'Asia/Tehran'

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { custodyService } = await import('../../src/main/services/CustodyService.ts')
const { attachVerifiedCustodySaleOperator, salesService } = await import('../../src/main/services/SalesService.ts')
const { cashboxService } = await import('../../src/main/services/CashboxService.ts')
const { runWithTerminalNumber } = await import('../../src/main/services/locks/callContext.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const sql = db.$harness.db
const seed = makeSeeder(db)
const manager = seed.user('مدیر آزمون حضانت زنده')
const custodianA = seed.user('مسئول اصلی حضانت زنده الف')
const custodianB = seed.user('مسئول اصلی حضانت زنده ب')
const operator = seed.user('اپراتور صندوق فرعی')
sql.prepare('UPDATE "User" SET role=? WHERE id IN (?,?,?)').run('CASHIER', custodianA, custodianB, operator)

await custodyService.setPin({ userId: manager, newPassword: 'ManagerLive45!', currentPassword: '1111' })
await custodyService.setConfig({ config: { enabled: true }, managerUserId: manager, managerPassword: 'ManagerLive45!' })
for (const [id, temporary, permanent] of [
  [custodianA, 'LiveA-temp45!', 'LiveA-final4545!'],
  [custodianB, 'LiveB-temp45!', 'LiveB-final4545!'],
  [operator, 'LiveOp-temp45!', 'LiveOp-final4545!']
]) {
  await custodyService.setPin({ userId: id, newPassword: temporary, managerUserId: manager, managerPassword: 'ManagerLive45!', reason: 'راه‌اندازی آزمون فروش زنده صندوق فرعی' })
  await custodyService.setPin({ userId: id, currentPassword: temporary, newPassword: permanent })
}

const opened = await custodyService.open({ userId: custodianA, password: 'LiveA-final4545!', operationalTotal: 0 })
const fence = await custodyService.actorForFinancialOperation()
assert.equal(fence.expectedShiftId, opened.shiftId)
const verified = await custodyService.verifySaleOperator(operator, 'LiveOp-final4545!')
const cash = seed.insert('PaymentMethod', { key: 'LIVE-SUBBOX-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'LIVE-SUBBOX-CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
const category = seed.category('فروش زنده صندوق فرعی')
function variant(name, price) {
  const product = seed.product(name, category)
  const id = seed.variant(product, name)
  sql.prepare('UPDATE "ProductVariant" SET salePrice=?, stock=? WHERE id=?').run(price, 30, id)
  return id
}
const v7 = variant('فروش نقدی صندوق ۷ در حضانت زنده', 700_000)
const v8 = variant('فروش کارتی صندوق ۸ در حضانت زنده', 900_000)

async function liveSale(terminal, variantId, method, amount, destination) {
  const input = attachVerifiedCustodySaleOperator({
    userId: fence.expectedActorUserId,
    shiftId: fence.expectedShiftId,
    custodyFence: fence,
    deductInventory: false,
    lines: [{ variantId, qty: 1, unitPrice: amount, discount: 0, tax: 0 }],
    payments: [{ methodId: method, amount, destination }]
  }, {
    custodyShiftId: fence.expectedShiftId,
    custodianUserId: custodianA,
    operatorKind: 'OPERATOR_PIN',
    operatorUserId: verified.userId,
    authMethod: 'CUSTODY_PIN'
  })
  return runWithTerminalNumber(terminal, () => salesService.create(input))
}

const invoice7 = await liveSale(7, v7, cash, 700_000, 'CASH')
const invoice8 = await liveSale(8, v8, card, 900_000, 'CARD')
assert.equal(Number(sql.prepare('SELECT "custodianUserId" AS id FROM "CustodySaleEvidence" WHERE invoiceId=?').get(invoice7.id)?.id), custodianA)
assert.equal(Number(sql.prepare('SELECT "custodianUserId" AS id FROM "CustodySaleEvidence" WHERE invoiceId=?').get(invoice8.id)?.id), custodianA)
assert.equal(Number(sql.prepare('SELECT "originTerminalNumber" AS n FROM "SaleInvoice" WHERE id=?').get(invoice7.id)?.n), 7)
assert.equal(Number(sql.prepare('SELECT "originTerminalNumber" AS n FROM "SaleInvoice" WHERE id=?').get(invoice8.id)?.n), 8)

const today = toJalaliDate(new Date())
const rows = await cashboxService.boxReferences({ fromJalali: today, toJalali: today })
const official = await cashboxService.expectedPhysicalTotal({ fromJalali: today, toJalali: today })
const boxTotal = (box) => Number(rows.rows.find((row) => row.box === box)?.total)
assert.equal(boxTotal('MAIN'), 0)
assert.equal(boxTotal(7), 700_000)
assert.equal(boxTotal(8), 900_000)
assert.equal(official.total, 1_600_000)
assert.equal(official.total, boxTotal('MAIN') + boxTotal(7) + boxTotal(8), 'مسئول اصلی باید مرجع کلِ نمایش‌داده‌شده در Main را ببیند')
assert.equal(rows.balanced, true)

// A real active-custody handover is the measurement point. The incoming
// responsible person counts the whole governed drawer, not only terminal MAIN.
const handover1 = await custodyService.handoverStart({ password: 'LiveA-final4545!', operationalTotal: 1_500_000, toUserId: custodianB, idempotencyKey: 'live-subbox-boundary-1' })
await custodyService.handoverAccept({ handoverId: handover1.id, password: 'LiveB-final4545!', operationalTotal: 1_700_000 })
const boundary1 = await db.custodyAggregateBoundary.findFirst({ where: { boundaryKind: 'HANDOVER' }, orderBy: { id: 'desc' } })
assert.ok(boundary1)
assert.equal(Number(boundary1.operationalExpectedTotal), official.total)
assert.equal(Number(boundary1.theoreticalExpectedTotal), official.total)
assert.equal(Number(boundary1.newDifference), 1_700_000 - official.total, 'مغایرت اول = شمارش کل صندوق‌ها − مرجع رسمی کل')

const handover2 = await custodyService.handoverStart({ password: 'LiveB-final4545!', operationalTotal: 1_700_000, toUserId: custodianA, idempotencyKey: 'live-subbox-boundary-2' })
await custodyService.handoverAccept({ handoverId: handover2.id, password: 'LiveA-final4545!', operationalTotal: 1_500_000 })
const boundary2 = await db.custodyAggregateBoundary.findFirst({ where: { boundaryKind: 'HANDOVER' }, orderBy: { id: 'desc' } })
assert.ok(boundary2)
assert.equal(Number(boundary2.operationalExpectedTotal), official.total)
assert.equal(Number(boundary2.theoreticalExpectedTotal), official.total)
assert.equal(Number(boundary2.newDifference), 1_500_000 - official.total, 'مغایرت دوم = شمارش تازه − مرجع کل؛ نه اختلاف قبلی')
assert.notEqual(Number(boundary2.newDifference), Number(boundary2.observedOperationalTotal) - Number(boundary1.observedOperationalTotal))
assert.equal(await db.custodyDiscrepancyCase.count(), 2, 'دو تحویل مغایرت‌دار دو پرونده مستقل دارند؛ افتتاح صفر اختلاف داشت')

console.log('✓ فروش زنده در ۷/۸ زیر حضانت مسئول اصلی؛ مرجع کل و دو تحویل مستقل PASS')
