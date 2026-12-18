// Internal atomic building block only. Sales/spend are real services, while
// SaleReturn/lines are synthetic: this is NOT operational x settlement e2e.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-atomic-void-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { applyRewardChainVerdicts, applyRewardReturnVerdictWithSettlement } = await import('../../src/main/services/rewardChainVoid.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const db = harnessClient(), seed = makeSeeder(db), sql = db.$harness.db
const userId = seed.user('atomic-reward'), day = toJalaliDate(new Date())
const shiftId = seed.insert('Shift', { name: 'atomic', number: 1, dayJalali: day, openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'ATOMIC-CASH', label: 'نقد', kind: 'CASH', isActive: 1 })
seed.setting('credit.reward', { enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
const product = seed.product('atomic-reward', seed.category('atomic-reward'))
let seq = 0
const variant = (price: number) => { const id = seed.variant(product, `ATOMIC-${++seq}`); sql.prepare('UPDATE "ProductVariant" SET stock=20, salePrice=? WHERE id=?').run(price, id); return id }
const spend = variant(5_000_000)
async function makeSale(amount: number) {
  const a = variant(amount), b = variant(100_000_000 - amount)
  const f: any = await salesService.create({ userId, shiftId, lines: [
    { variantId: a, qty: 1, unitPrice: amount, discount: 0, tax: 0 },
    { variantId: b, qty: 1, unitPrice: 100_000_000 - amount, discount: 0, tax: 0 }
  ], payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }] } as any)
  await salesService.create({ userId, shiftId, lines: [{ variantId: spend, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
    payments: [{ methodId: cash, amount: 4_500_000, destination: 'CASH' }], storeCreditCode: f.rewardCredit.code,
    storeCreditIdempotencyKey: `atomic-spend-${f.id}` } as any)
  const grant = seed.one('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?', f.id)
  const line = seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?', f.id, a)
  return { f, grant, line, variantId: a, amount }
}
async function createSyntheticReturn(tx: any, fixture: any, method: string, refund: number) {
  const now = new Date()
  const ret = await tx.saleReturn.create({ data: { invoiceId: fixture.f.id, kind: 'RETURN', total: fixture.amount,
    refundMethod: method, refundAmount: refund, returnedAt: now, returnedAtJalali: day, userId, shiftId } })
  await tx.saleReturnItem.create({ data: { returnId: ret.id, saleItemId: Number(fixture.line.id), variantId: fixture.variantId,
    qty: 1, unitPrice: fixture.amount, lineTotal: fixture.amount } })
  return ret
}
for (const [amount, method, net, paidCash, paidCard] of [
  [30_000_000, 'CASH', 29_500_000, 0, 0],
  [300_000, 'NONE', 0, 120_000, 80_000],
  [600_000, 'CARD', 100_000, 0, 0]
] as const) {
  const f = await makeSale(amount)
  const before = { returns: seed.count('SaleReturn'), ledger: seed.count('RewardClawbackPayment'), audit: seed.count('AuditLog') }
  const invoke = async (tx: any, delta = 0) => {
    const ret = await createSyntheticReturn(tx, f, method, net)
    const input = { invoiceId: Number(f.f.id), returnId: Number(ret.id), userId, reason: 'atomic test', now: new Date(),
      refundDue: amount, customerPaidCash: paidCash + delta, customerPaidCard: paidCard }
    return { ret, result: await applyRewardReturnVerdictWithSettlement(tx, input) }
  }
  await assert.rejects(db.$transaction((tx: any) => invoke(tx, 1)), /دقیقاً برابر کسری/)
  assert.deepEqual({ returns: seed.count('SaleReturn'), ledger: seed.count('RewardClawbackPayment'), audit: seed.count('AuditLog') }, before)
  assert.equal(seed.one('SELECT status FROM "SaleRewardGrant" WHERE id=?', f.grant.id).status, 'ISSUED')
  // The original entry point remains guarded even with an otherwise valid return.
  await assert.rejects(db.$transaction(async (tx: any) => {
    const ret = await createSyntheticReturn(tx, f, method, net)
    await applyRewardChainVerdicts(tx, { invoiceId: f.f.id, returnId: ret.id, userId, reason: 'guard', now: new Date() })
  }), /تسویه.*فعال نیست/)
  const { ret, result } = await db.$transaction((tx: any) => invoke(tx))
  assert.equal(result.clawback, 500_000)
  assert.deepEqual(result.voidedGrantIds, [Number(f.grant.id)])
  const ledger = seed.one('SELECT * FROM "RewardClawbackPayment" WHERE grantId=? AND returnId=?', f.grant.id, ret.id)
  assert.equal(Number(ledger.clawbackAmount), 500_000)
  assert.equal(Number(ledger.customerPaidCash), paidCash)
  assert.equal(Number(ledger.customerPaidCard), paidCard)
  assert.equal(JSON.parse(ledger.settledSlicesJson).slices[0].amount, 500_000)
  assert.equal(seed.one('SELECT status FROM "SaleRewardGrant" WHERE id=?', f.grant.id).status, 'VOIDED')
}
console.log('reward-atomic-void-settlement.db: PASS (synthetic return, not operational x settlement)')
// A partially spent live barcode must be canceled together with its delivery
// only if the ledger commits; an abort after the ledger restores everything.
const partialF = await makeSale(300_000)
// Keep the first fixture intact; make another independently funded partial use.
const pA = variant(300_000), pB = variant(99_700_000), pG = variant(200_000)
const p: any = await salesService.create({ userId, shiftId, lines: [
  { variantId: pA, qty: 1, unitPrice: 300_000, discount: 0, tax: 0 },
  { variantId: pB, qty: 1, unitPrice: 99_700_000, discount: 0, tax: 0 }
], payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }] } as any)
await salesService.create({ userId, shiftId, lines: [{ variantId: pG, qty: 1, unitPrice: 200_000, discount: 0, tax: 0 }],
  payments: [], storeCreditCode: p.rewardCredit.code, storeCreditIdempotencyKey: 'atomic-partial-use' } as any)
const pGrant = seed.one('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?', p.id)
const pLine = seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?', p.id, pA)
const pFixture = { f: p, grant: pGrant, line: pLine, variantId: pA, amount: 300_000 }
const pBefore = { returns: seed.count('SaleReturn'), ledgers: seed.count('RewardClawbackPayment'), audits: seed.count('AuditLog'),
  credit: seed.one('SELECT status,voidedAt FROM "StoreCredit" WHERE id=?', pGrant.storeCreditId),
  delivery: seed.one('SELECT status FROM "StoreCreditDelivery" WHERE creditId=?', pGrant.storeCreditId) }
await assert.rejects(db.$transaction(async (tx: any) => {
  const ret = await createSyntheticReturn(tx, pFixture, 'CASH', 100_000)
  const verdict = await applyRewardReturnVerdictWithSettlement(tx, { invoiceId: p.id, returnId: ret.id, userId, reason: 'test', now: new Date(),
    refundDue: 300_000, customerPaidCash: 0, customerPaidCard: 0 })
  assert.equal(verdict.voidedUnused, 300_000)
  throw new Error('ABORT-AFTER-LEDGER')
}), /ABORT-AFTER-LEDGER/)
assert.deepEqual({ returns: seed.count('SaleReturn'), ledgers: seed.count('RewardClawbackPayment'), audits: seed.count('AuditLog'),
  credit: seed.one('SELECT status,voidedAt FROM "StoreCredit" WHERE id=?', pGrant.storeCreditId),
  delivery: seed.one('SELECT status FROM "StoreCreditDelivery" WHERE creditId=?', pGrant.storeCreditId) }, pBefore)
assert.equal(seed.one('SELECT status FROM "SaleRewardGrant" WHERE id=?', pGrant.id).status, 'ISSUED')
const partialResult = await db.$transaction(async (tx: any) => {
  const ret = await createSyntheticReturn(tx, pFixture, 'CASH', 100_000)
  return applyRewardReturnVerdictWithSettlement(tx, { invoiceId: p.id, returnId: ret.id, userId, reason: 'test', now: new Date(),
    refundDue: 300_000, customerPaidCash: 0, customerPaidCard: 0 })
})
assert.equal(partialResult.voidedUnused, 300_000)
assert.equal(seed.one('SELECT status FROM "StoreCredit" WHERE id=?', pGrant.storeCreditId).status, 'CANCELED')
assert.equal(seed.one('SELECT status FROM "StoreCreditDelivery" WHERE creditId=?', pGrant.storeCreditId).status, 'CANCELED')
// A database write failure at the ledger itself must undo prior mutation too.
const faultBefore = { returns: seed.count('SaleReturn'), ledgers: seed.count('RewardClawbackPayment'), audits: seed.count('AuditLog') }
db.$harness.breakNext('RewardClawbackPayment', 'create')
await assert.rejects(db.$transaction(async (tx: any) => {
  const ret = await createSyntheticReturn(tx, partialF, 'NONE', 0)
  await applyRewardReturnVerdictWithSettlement(tx, { invoiceId: partialF.f.id, returnId: ret.id, userId, reason: 'test', now: new Date(),
    refundDue: 300_000, customerPaidCash: 200_000, customerPaidCard: 0 })
}), /HARNESS-FAULT/)
assert.deepEqual({ returns: seed.count('SaleReturn'), ledgers: seed.count('RewardClawbackPayment'), audits: seed.count('AuditLog') }, faultBefore)
assert.equal(seed.one('SELECT status FROM "SaleRewardGrant" WHERE id=?', partialF.grant.id).status, 'ISSUED')
// Reject unrelated and same-lineage sibling documents, as well as an exchange,
// before a grant can be voided. Roll back the whole caller transaction.
const mismatchBefore = { returns: seed.count('SaleReturn'), ledgers: seed.count('RewardClawbackPayment'), audits: seed.count('AuditLog') }
for (const mode of ['OTHER_INVOICE', 'SAME_LINEAGE', 'EXCHANGE'] as const) {
  await assert.rejects(db.$transaction(async (tx: any) => {
    if (mode !== 'EXCHANGE') await createSyntheticReturn(tx, partialF, 'NONE', 0)
    const ret = await createSyntheticReturn(tx, mode === 'OTHER_INVOICE' ? pFixture : partialF, 'NONE', 0)
    if (mode === 'SAME_LINEAGE') {
      const sibling = seed.invoice({ grandTotal: 0 }).id
      await tx.saleInvoice.update({ where: { id: sibling }, data: { sourceInvoiceId: partialF.f.id } })
      await tx.saleReturn.update({ where: { id: ret.id }, data: { invoiceId: sibling } })
    }
    if (mode === 'EXCHANGE') await tx.saleReturn.update({ where: { id: ret.id }, data: { kind: 'EXCHANGE' } })
    await applyRewardReturnVerdictWithSettlement(tx, { invoiceId: partialF.f.id, returnId: ret.id, userId, reason: 'test', now: new Date(),
      refundDue: 300_000, customerPaidCash: 200_000, customerPaidCard: 0 })
  }), /زنجیره|تطبیق/)
  assert.deepEqual({ returns: seed.count('SaleReturn'), ledgers: seed.count('RewardClawbackPayment'), audits: seed.count('AuditLog') }, mismatchBefore)
  assert.equal(seed.one('SELECT status FROM "SaleRewardGrant" WHERE id=?', partialF.grant.id).status, 'ISSUED')
}
// Two voids must be rejected before either grant is mutated.
await assert.rejects(db.$transaction(async (tx: any) => {
  const ret = await createSyntheticReturn(tx, partialF, 'NONE', 0)
  const otherInvoice = seed.invoice({ grandTotal: 1 }).id
  const otherCredit = seed.insert('StoreCredit', { code: 'ATOMIC-EXTRA-GRANT', source: 'REWARD', status: 'CANCELED', amount: 1 })
  seed.insert('SaleRewardGrant', { invoiceId: otherInvoice, rootInvoiceId: partialF.f.id, storeCreditId: otherCredit, lineageId: otherCredit,
    status: 'ISSUED', thresholdSnapshot: 100_000_000, rewardPerStepSnapshot: 1, basisAtIssue: 100_000_000, rewardAmount: 1, idempotencyKey: 'atomic-extra-grant' })
  await applyRewardReturnVerdictWithSettlement(tx, { invoiceId: partialF.f.id, returnId: ret.id, userId, reason: 'test', now: new Date(),
    refundDue: 300_000, customerPaidCash: 200_000, customerPaidCard: 0 })
}), /فقط برای یک پاداش/)
assert.equal(seed.one('SELECT status FROM "SaleRewardGrant" WHERE id=?', partialF.grant.id).status, 'ISSUED')
console.log('reward-atomic-void-settlement-partial.db: PASS (synthetic return)')
