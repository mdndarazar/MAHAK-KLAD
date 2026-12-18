// آزمون نویسندهٔ دفتر با سند/ابطال ساختگی؛ به مسیر عملیاتی برگشت متصل نیست.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-settlement-ledger-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { recordRewardReturnSettlement } = await import('../../src/main/services/rewardReturnSettlement.ts')
const { loadVoidedRewardSettlementSlices, rewardConsumptionSnapshot } = await import('../../src/main/services/rewardConsumptionSnapshot.ts')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { invoiceRemaining, debtAdjustmentsByInvoice, adjustmentsOrEmpty } = await import('../../src/main/services/invoiceDebt.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const db = harnessClient(), seed = makeSeeder(db), now = Date.now(), day = toJalaliDate(new Date())
const user = seed.user('settlement-ledger')
const shift = seed.insert('Shift', { name: 'settlement', number: 1, dayJalali: day, openedAt: now - 3600000, userId: user })
let seq = 0
function fixture(returnTotal: number, refundMethod: string, refundAmount: number, x = 500_000) {
  seq++
  const inv = seed.invoice({ grandTotal: 100_000_000 })
  const ret = seed.insert('SaleReturn', { invoiceId: inv.id, kind: 'RETURN', total: returnTotal, refundMethod, refundAmount, returnedAt: now - 60_000, userId: user, shiftId: shift, originTerminalNumber: 2 })
  const credit = seed.insert('StoreCredit', { code: `SETTLE-${seq}`, source: 'REWARD', status: 'CANCELED', amount: 500_000, sourceInvoiceId: inv.id, voidedAt: now })
  seed.insert('StoreCreditLineage', { id: credit, issuedAmount: 500_000, usedAmount: x, usedCount: 1 })
  db.$harness.db.prepare('UPDATE "StoreCredit" SET lineageId=? WHERE id=?').run(credit, credit)
  seed.insert('StoreCreditRedemption', { creditId: credit, lineageId: credit, invoiceId: inv.id, amount: x, at: now - 120_000 })
  const grant = seed.insert('SaleRewardGrant', { invoiceId: inv.id, rootInvoiceId: inv.id, storeCreditId: credit, lineageId: credit, status: 'VOIDED', thresholdSnapshot: 100_000_000, rewardPerStepSnapshot: 500_000, basisAtIssue: 100_000_000, rewardAmount: 500_000, clawbackAmount: x, voidReturnId: ret, voidedAt: now, idempotencyKey: `grant-${seq}` })
  return { invoiceId: inv.id, returnId: ret, grantId: grant }
}
const s2 = fixture(30_000_000, 'CASH', 29_500_000)
// Two generations with a prior partial return: the persisted snapshot must
// capture only the outstanding 300k + 200k, not the raw 700k redemptions.
const s2grant = seed.one('SELECT * FROM "SaleRewardGrant" WHERE id=?', s2.grantId)
const s2use = seed.one('SELECT id FROM "StoreCreditRedemption" WHERE lineageId=?', s2grant.lineageId)
const s2prior = seed.insert('SaleReturn', { invoiceId: s2.invoiceId, kind: 'RETURN', total: 0, returnedAt: now - 100_000 })
const s2child = seed.insert('StoreCredit', { code: 'S2-SNAPSHOT-CHILD', source: 'REWARD', status: 'CANCELED', amount: 200_000, lineageId: s2grant.lineageId })
seed.insert('CreditReturnAllocation', { eventKey: 's2-snapshot-prior', invoiceId: s2.invoiceId, returnId: s2prior,
  redemptionId: s2use.id, sourceCreditId: s2grant.storeCreditId, restoredCreditId: s2child, amount: 200_000,
  creditRestored: true, settlementAdjusted: true, createdAt: now - 90_000 })
const s2childUse = seed.insert('StoreCreditRedemption', { creditId: s2child, lineageId: s2grant.lineageId, invoiceId: s2.invoiceId, amount: 200_000, at: now - 80_000 })
// A forged restored allocation can have an active, self-consistent return and
// source credit while pointing to a redemption on *another* invoice. Even when
// its forged amount exactly explains the expected net, it must fail closed.
const allocationsBefore = seed.count('CreditReturnAllocation')
await assert.rejects(db.$transaction(async (tx: any) => {
  const other = seed.invoice({ grandTotal: 1 }).id
  const ret = await tx.saleReturn.create({ data: { invoiceId: other, kind: 'RETURN', total: 1, returnedAt: new Date(), returnedAtJalali: day } })
  await tx.creditReturnAllocation.create({ data: { eventKey: 'forged-other-invoice', invoiceId: other, returnId: ret.id,
    redemptionId: Number(s2use.id), sourceCreditId: Number(s2grant.storeCreditId), amount: 1, creditRestored: true, settlementAdjusted: true } })
  await rewardConsumptionSnapshot(tx, Number(s2grant.lineageId), 499_999)
}), /دفتر ریزمصرف پاداش/)
assert.equal(seed.count('CreditReturnAllocation'), allocationsBefore)
const s2Input = { ...s2, refundDue: 30_000_000, customerPaidCash: 0, customerPaidCard: 0 }
const s2row = await db.$transaction((tx: any) => recordRewardReturnSettlement(tx, s2Input))
assert.equal(s2row.replayed, false)
const row2 = seed.one('SELECT * FROM "RewardClawbackPayment" WHERE id=?', s2row.id)
assert.equal(Number(row2.clawbackAmount), 500_000)
assert.equal(Number(row2.offsetFromRefund), 500_000)
assert.equal(Number(row2.storeRefundCash), 29_500_000)
assert.equal(Number(row2.customerPaidCash), 0)
assert.equal(Number(row2.originTerminalNumber), 2)
assert.deepEqual(JSON.parse(row2.settledSlicesJson), { version: 1, slices: [{ id: Number(s2use.id), amount: 300_000 }, { id: Number(s2childUse), amount: 200_000 }] })
assert.equal((await db.$transaction((tx: any) => recordRewardReturnSettlement(tx, s2Input))).replayed, true)
assert.equal(seed.count('RewardClawbackPayment', 'returnId=?', s2.returnId), 1)
const expectedSlices = [{ id: Number(s2use.id), amount: 300_000 }, { id: Number(s2childUse), amount: 200_000 }]
assert.deepEqual(await db.$transaction((tx: any) => loadVoidedRewardSettlementSlices(tx, Number(s2grant.lineageId))),
  { grantId: s2.grantId, returnId: s2.returnId, clawback: 500_000, slices: expectedSlices })
assert.equal(await db.$transaction((tx: any) => loadVoidedRewardSettlementSlices(tx, 999999)), null)
for (const mutation of [
  async (tx: any) => tx.saleReturn.update({ where: { id: s2.returnId }, data: { voidedAt: new Date() } }),
  async (tx: any) => tx.saleRewardGrant.update({ where: { id: s2.grantId }, data: { voidReturnId: s2prior } }),
  async (tx: any) => tx.rewardClawbackPayment.update({ where: { id: s2row.id }, data: { clawbackAmount: 499_999 } }),
  async (tx: any) => tx.rewardClawbackPayment.update({ where: { id: s2row.id }, data: { settledSlicesJson: null } }),
]) {
  await assert.rejects(db.$transaction(async (tx: any) => { await mutation(tx); await loadVoidedRewardSettlementSlices(tx, Number(s2grant.lineageId)) }), /دفتر تسویهٔ پاداش|جزئیات سهم‌های تسویه/)
}
// Existing null/corrupt snapshots and slices pointing to another lineage cannot
// be accepted by an idempotent replay; all tampering is rolled back in test DB.
for (const invalid of [null, '{"version":99,"slices":[]}', JSON.stringify({version:1,slices:[{id:999999,amount:500_000}]})]) {
  await assert.rejects(db.$transaction(async (tx: any) => {
    await tx.rewardClawbackPayment.update({ where: { id: s2row.id }, data: { settledSlicesJson: invalid } })
    return recordRewardReturnSettlement(tx, s2Input)
  }), /جزئیات سهم‌های تسویه|منشأ ریزمصرف/)
}
// Changing only creditId leaves the redemption's lineage apparently valid;
// reject both a missing source and an existing non-reward / foreign source.
for (const creditId of [999999, seed.insert('StoreCredit', { code: 'WRONG-SOURCE', source: 'EXCHANGE', status: 'CANCELED', amount: 500_000, lineageId: 999999 })]) {
  await assert.rejects(db.$transaction(async (tx: any) => {
    await tx.storeCreditRedemption.update({ where: { id: Number(s2childUse) }, data: { creditId } })
    return recordRewardReturnSettlement(tx, s2Input)
  }), /منشأ بارکد ریزمصرف/)
}
await assert.rejects(db.$transaction(async (tx: any) => {
  await tx.storeCreditRedemption.update({ where: { id: Number(s2childUse) }, data: { lineageId: 999999 } })
  return recordRewardReturnSettlement(tx, s2Input)
}), /منشأ ریزمصرف/)
await assert.rejects(db.$transaction(async (tx: any) => {
  await tx.rewardClawbackPayment.update({ where: { id: s2row.id }, data: { settledSlicesJson: JSON.stringify({version:1,slices:[{id:Number(s2use.id),amount:200_000},{id:Number(s2childUse),amount:300_000}]}) } })
  return recordRewardReturnSettlement(tx, s2Input)
}), /منشأ ریزمصرف/)
assert.equal((await db.$transaction((tx: any) => recordRewardReturnSettlement(tx, s2Input))).replayed, true)
// A voided zero-x grant has no payment row; a positive grant without its
// ledger must never be treated as a zero settlement.
const zero = fixture(0, 'NONE', 0, 0)
const zeroGrant = seed.one('SELECT * FROM "SaleRewardGrant" WHERE id=?', zero.grantId)
assert.deepEqual(await db.$transaction((tx: any) => loadVoidedRewardSettlementSlices(tx, Number(zeroGrant.lineageId))),
  { grantId: zero.grantId, returnId: zero.returnId, clawback: 0, slices: [] })
const s3 = fixture(300_000, 'NONE', 0)
const s3grant = seed.one('SELECT * FROM "SaleRewardGrant" WHERE id=?', s3.grantId)
await assert.rejects(db.$transaction((tx: any) => loadVoidedRewardSettlementSlices(tx, Number(s3grant.lineageId))), /دفتر تسویهٔ پاداش/)
await assert.rejects(db.$transaction(async (tx: any) => {
  await tx.saleRewardGrant.update({ where: { id: s2.grantId }, data: { rootInvoiceId: s3.invoiceId } })
  await loadVoidedRewardSettlementSlices(tx, Number(s2grant.lineageId))
}), /دفتر تسویهٔ پاداش/)
await assert.rejects(db.$transaction(async (tx: any) => {
  await tx.saleRewardGrant.update({ where: { id: s3.grantId }, data: { lineageId: Number(s2grant.lineageId) } })
  await loadVoidedRewardSettlementSlices(tx, Number(s2grant.lineageId))
}), /دفتر تسویهٔ پاداش/)
const s3Input = { ...s3, refundDue: 300_000, customerPaidCash: 120_000, customerPaidCard: 80_000 }
await assert.rejects(db.$transaction((tx: any) => recordRewardReturnSettlement(tx, { ...s3Input, customerPaidCash: 119_999 })), /دقیقاً برابر کسری/)
assert.equal(seed.count('RewardClawbackPayment', 'returnId=?', s3.returnId), 0)
const s3row = await db.$transaction((tx: any) => recordRewardReturnSettlement(tx, s3Input))
const row3 = seed.one('SELECT * FROM "RewardClawbackPayment" WHERE id=?', s3row.id)
assert.equal(Number(row3.offsetFromRefund), 300_000)
assert.equal(Number(row3.customerPaidCash), 120_000)
assert.equal(Number(row3.customerPaidCard), 80_000)
assert.equal(row3.method, 'MIXED')
const debt = await invoiceRemaining(db, s3.invoiceId, 100_000_000, 100_000_000)
assert.equal(debt.remaining, 0)
assert.equal(debt.overpaid, 0)
const historical = adjustmentsOrEmpty(await debtAdjustmentsByInvoice(db, [s3.invoiceId], new Date(now - 30_000)), s3.invoiceId)
assert.equal(historical.returnedValue, 300_000)
assert.equal(historical.rewardClawback ?? 0, 0, 'ثبت دیرتر دفتر نباید گزارش قبل را تغییر دهد')
const report = await salesService.reportRows({ fromJalali: day, toJalali: day, shiftId: shift })
assert.equal(report.accounting!.cash.cashReceived, 120_000)
assert.equal(report.accounting!.cash.cardReceived, 80_000)
assert.equal(report.accounting!.bridge.rows.find((entry: any) => entry.key === 'rewardClawbackSettled')?.amount, 1_000_000)

await assert.rejects(db.$transaction((tx: any) => recordRewardReturnSettlement(tx, { ...s3Input, customerPaidCash: 100_000, customerPaidCard: 100_000 })), /درخواست تکراری یکسان نیست/)
// Snapshot and ledger are a single transactional write, not independently
// persisted if a later step aborts.
const rolled = fixture(600_000, 'CASH', 100_000)
await assert.rejects(db.$transaction(async (tx: any) => {
  await recordRewardReturnSettlement(tx, { ...rolled, refundDue: 600_000, customerPaidCash: 0, customerPaidCard: 0 })
  throw new Error('ROLLBACK-AFTER-SNAPSHOT')
}), /ROLLBACK-AFTER-SNAPSHOT/)
assert.equal(seed.count('RewardClawbackPayment', 'returnId=?', rolled.returnId), 0)
const s4 = fixture(600_000, 'CARD', 100_000)
const s4row = await db.$transaction((tx: any) => recordRewardReturnSettlement(tx, { ...s4, refundDue: 600_000, customerPaidCash: 0, customerPaidCard: 0 }))
assert.equal(Number(seed.one('SELECT storeRefundCard FROM "RewardClawbackPayment" WHERE id=?', s4row.id).storeRefundCard), 100_000)
const s5 = fixture(9_000_000, 'CASH', 6_500_000)
seed.insert('CreditReturnAllocation', { eventKey: 's5-old-credit', invoiceId: s5.invoiceId, returnId: s5.returnId, redemptionId: 1, sourceCreditId: 1, amount: 2_000_000, creditRestored: true, settlementAdjusted: true, createdAt: now })
const s5row = await db.$transaction((tx: any) => recordRewardReturnSettlement(tx, { ...s5, refundDue: 7_000_000, customerPaidCash: 0, customerPaidCard: 0 }))
assert.equal(Number(seed.one('SELECT previousBarcodeOffset FROM "RewardClawbackPayment" WHERE id=?', s5row.id).previousBarcodeOffset), 2_000_000)
const bad = fixture(300_000, 'NONE', 0)
const before = seed.count('RewardClawbackPayment')
// Corrupt detail rows must not be accepted merely because the aggregate
// lineage counter still matches the voided grant. Every write rolls back.
const badGrantForDetail = seed.one('SELECT * FROM "SaleRewardGrant" WHERE id=?', bad.grantId)
const badUse = seed.one('SELECT * FROM "StoreCreditRedemption" WHERE lineageId=?', badGrantForDetail.lineageId)
await assert.rejects(db.$transaction(async (tx: any) => {
  await tx.storeCreditRedemption.update({ where: { id: badUse.id }, data: { creditId: Number(s2grant.storeCreditId) } })
  await recordRewardReturnSettlement(tx, { ...bad, refundDue: 300_000, customerPaidCash: 200_000, customerPaidCard: 0 })
}), /منشأ بارکد ریزمصرف/)
await assert.rejects(db.$transaction(async (tx: any) => {
  await tx.storeCreditRedemption.update({ where: { id: badUse.id }, data: { amount: 499_999 } })
  await recordRewardReturnSettlement(tx, { ...bad, refundDue: 300_000, customerPaidCash: 200_000, customerPaidCard: 0 })
}), /دفتر ریزمصرف پاداش/)
assert.equal(Number(seed.one('SELECT amount FROM "StoreCreditRedemption" WHERE id=?', badUse.id).amount), 500_000)
assert.equal(seed.count('RewardClawbackPayment'), before)
await assert.rejects(db.$transaction(async (tx: any) => {
  await tx.saleReturn.update({ where: { id: bad.returnId }, data: { note: 'rollback sentinel' } })
  await recordRewardReturnSettlement(tx, { ...bad, refundDue: 300_000, customerPaidCash: 0, customerPaidCard: 0 })
}), /دقیقاً برابر کسری/)
assert.equal(seed.count('RewardClawbackPayment'), before)
assert.notEqual(seed.one('SELECT note FROM "SaleReturn" WHERE id=?', bad.returnId).note, 'rollback sentinel')
await assert.rejects(db.$transaction((tx: any) => recordRewardReturnSettlement(tx, { ...s3Input, grantId: s4.grantId })), /تطبیق ندارند/)
await assert.rejects(db.$transaction((tx: any) => recordRewardReturnSettlement(tx, { ...s3Input, customerPaidCash: -1 })), /معتبر نیست/)
const badGrant = seed.one('SELECT * FROM "SaleRewardGrant" WHERE id=?', bad.grantId)
const live = seed.insert('StoreCredit', { code: 'LIVE-UNSAFE', source: 'REWARD', status: 'ACTIVE', amount: 1, lineageId: badGrant.lineageId })
await assert.rejects(db.$transaction((tx: any) => recordRewardReturnSettlement(tx, { ...bad, refundDue: 300_000, customerPaidCash: 200_000, customerPaidCard: 0 })), /وضعیت بارکدهای زنجیره/)
// رشتهٔ وضعیت ناشناخته نباید به‌اشتباه «غیرزنده» فرض شود.
db.$harness.db.prepare('UPDATE "StoreCredit" SET status=? WHERE id=?').run('CORRUPT', live)
await assert.rejects(db.$transaction((tx: any) => recordRewardReturnSettlement(tx, { ...bad, refundDue: 300_000, customerPaidCash: 200_000, customerPaidCard: 0 })), /وضعیت بارکدهای زنجیره/)
db.$harness.db.prepare('UPDATE "StoreCredit" SET status=? WHERE id=?').run('CANCELED', live)
db.$harness.db.prepare('UPDATE "StoreCreditLineage" SET usedAmount=? WHERE id=?').run(499_999, badGrant.lineageId)
await assert.rejects(db.$transaction((tx: any) => recordRewardReturnSettlement(tx, { ...bad, refundDue: 300_000, customerPaidCash: 200_000, customerPaidCard: 0 })), /دفتر مصرف/)
db.$harness.db.prepare('UPDATE "StoreCreditLineage" SET usedAmount=? WHERE id=?').run(500_000, badGrant.lineageId)
db.$harness.db.prepare('UPDATE "StoreCreditLineage" SET issuedAmount=? WHERE id=?').run(600_000, badGrant.lineageId)
await assert.rejects(db.$transaction((tx: any) => recordRewardReturnSettlement(tx, { ...bad, refundDue: 300_000, customerPaidCash: 200_000, customerPaidCard: 0 })), /دفتر مصرف/)
db.$harness.db.prepare('UPDATE "StoreCreditLineage" SET issuedAmount=? WHERE id=?').run(500_000, badGrant.lineageId)
db.$harness.db.prepare('UPDATE "StoreCredit" SET amount=? WHERE id=?').run(499_999, badGrant.storeCreditId)
await assert.rejects(db.$transaction((tx: any) => recordRewardReturnSettlement(tx, { ...bad, refundDue: 300_000, customerPaidCash: 200_000, customerPaidCard: 0 })), /دفتر مصرف/)
db.$harness.db.prepare('UPDATE "StoreCredit" SET amount=? WHERE id=?').run(500_000, badGrant.storeCreditId)
const otherInvoice = seed.invoice({ grandTotal: 1 }).id
const otherCredit = seed.insert('StoreCredit', { code: 'MULTI-UNSAFE', source: 'REWARD', status: 'CANCELED', amount: 1 })
seed.insert('SaleRewardGrant', { invoiceId: otherInvoice, rootInvoiceId: bad.invoiceId, storeCreditId: otherCredit, lineageId: otherCredit, status: 'VOIDED', thresholdSnapshot: 1, rewardPerStepSnapshot: 1, basisAtIssue: 1, rewardAmount: 1, clawbackAmount: 1, voidReturnId: bad.returnId, idempotencyKey: 'multi-unsafe' })
await assert.rejects(db.$transaction((tx: any) => recordRewardReturnSettlement(tx, { ...bad, refundDue: 300_000, customerPaidCash: 200_000, customerPaidCard: 0 })), /چند پاداش/)
assert.equal(seed.count('RewardClawbackPayment'), before)

console.log('reward-return-settlement-ledger.db: PASS (سند ساختگی)')
