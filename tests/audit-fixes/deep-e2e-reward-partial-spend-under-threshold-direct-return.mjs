import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Direct-return counterpart to the exchange clawback stress test. A 50k return
// crosses the exact reward threshold; the 75k already-spent reward must first
// consume that 50k refund, then collect the remaining 25k from the customer.
const dir = mkdtempSync(join(tmpdir(), 'reward-partial-direct-return-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'isolated.sqlite')
const [{ harnessClient }, { makeSeeder }, { salesService }, { toJalaliDate }] = await Promise.all([
  import('../../test/harness/stubs/prismaClient.mjs'),
  import('../../test/harness/seed.mjs'),
  import('../../src/main/services/SalesService.ts'),
  import('../../src/shared/jalali.ts')
])
const db = harnessClient(), seed = makeSeeder(db), sql = db.$harness.db
const n = value => Number(value ?? 0)
const userId = seed.user('partial reward direct return threshold test')
const shiftId = seed.insert('Shift', { name: 'partial reward direct return', number: 20261220, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'PRD-CASH', label: 'Cash', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'PRD-CARD', label: 'Card', kind: 'CARD', isActive: 1, sortOrder: 2 })
const category = seed.category('partial reward return category')
function variant(tag, price) {
  const product = seed.product(tag, category)
  const id = seed.variant(product, tag)
  sql.prepare('UPDATE "ProductVariant" SET stock=100,salePrice=? WHERE id=?').run(price, id)
  return id
}
const line = (variantId, unitPrice) => ({ variantId, qty: 1, unitPrice, discount: 0, tax: 0 })
const tinyPrice = 50_000
const otherPrices = [11_327_222, 11_327_222, 11_327_222, 11_327_222, 11_327_222, 11_327_222, 11_327_222, 11_327_222, 11_327_224]
const rootTotal = tinyPrice + otherPrices.reduce((sum, value) => sum + value, 0)
assert.equal(rootTotal, 101_995_000)
sql.prepare('INSERT INTO "Setting"(key,value) VALUES(?,?)').run(
  'credit.reward', JSON.stringify({ enabled: true, thresholdX: rootTotal, rewardY: 200_000 })
)
const prices = [tinyPrice, ...otherPrices]
const variants = prices.map((price, i) => variant(`PRD-root-${i + 1}`, price))
const root = await salesService.create({
  userId, shiftId,
  lines: variants.map((variantId, i) => line(variantId, prices[i])),
  payments: [
    { methodId: cash, amount: 50_997_500, destination: 'CASH' },
    { methodId: card, amount: 50_997_500, destination: 'CARD' }
  ]
})
assert.equal(n(root.grandTotal), rootTotal)
assert.equal(n(root.paidTotal), rootTotal)
const grant = seed.one('SELECT id,storeCreditId,rewardAmount,status,thresholdSnapshot FROM "SaleRewardGrant" WHERE invoiceId=?', root.id)
assert.ok(grant)
assert.equal(n(grant.rewardAmount), 200_000)
assert.equal(n(grant.thresholdSnapshot), rootTotal)
const reward = seed.one('SELECT id,code,amount,source,status FROM "StoreCredit" WHERE id=?', grant.storeCreditId)
assert.equal(reward.source, 'REWARD')

// Consume 75k, leaving a real 125k unused reward balance.
sql.prepare('UPDATE "Setting" SET value=? WHERE key=?').run(
  JSON.stringify({ enabled: false, thresholdX: rootTotal, rewardY: 200_000 }), 'credit.reward'
)
const spendVariant = variant('PRD-partial-reward-spend', 75_000)
const spend = await salesService.create({
  userId, shiftId, lines: [line(spendVariant, 75_000)],
  storeCredits: [{ code: reward.code, requestedAmount: 75_000 }], payments: []
})
assert.equal(n(spend.storeCreditApplied), 75_000)
const afterSpend = seed.one('SELECT amount,usedAmount,status FROM "StoreCredit" WHERE id=?', reward.id)
assert.equal(n(afterSpend.usedAmount), 75_000)
assert.equal(afterSpend.status, 'PARTIALLY_USED')

// Three neutral exchange generations keep the family at the exact threshold;
// stage four returns the 50k child item and is the first operation below it.
let familyInvoiceId = n(root.id)
let familyItemId = n(seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?', root.id, variants[0]).id)
for (let stage = 1; stage <= 3; stage++) {
  const source = seed.one('SELECT id,lineTotal FROM "SaleInvoiceItem" WHERE id=? AND invoiceId=?', familyItemId, familyInvoiceId)
  const replacementVariant = variant(`PRD-neutral-stage-${stage}`, n(source.lineTotal))
  const lines = [{ saleItemId: n(source.id), qty: 1 }]
  const replacements = [line(replacementVariant, n(source.lineTotal))]
  const preview = await salesService.previewExchangeFunding({ invoiceId: familyInvoiceId, lines, replacements, discountTransferOption: 'NO' })
  assert.equal(preview.ok, true, `neutral stage ${stage}: ${preview.error ?? ''}`)
  assert.equal(n(preview.effectiveDiff), 0, `neutral stage ${stage} stays value-neutral`)
  assert.equal(n(preview.rewardClawback), 0, `neutral stage ${stage} does not yet cross threshold`)
  assert.equal(n(preview.rewardDisclosure?.basisN), rootTotal, `neutral stage ${stage} preserves exact qualifying basis`)
  const exchange = await salesService.createExchange({
    userId, shiftId, invoiceId: familyInvoiceId, lines, replacements,
    discountTransferOption: 'NO', expectedSettlementDiff: 0, expectedRewardClawback: 0
  })
  assert.equal(n(exchange.diff), 0)
  assert.equal(n(exchange.rewardClawback), 0)
  familyInvoiceId = n(exchange.exchangeInvoiceId)
  familyItemId = n(seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?', familyInvoiceId).id)
  assert.equal(seed.one('SELECT status FROM "SaleRewardGrant" WHERE id=?', grant.id).status, 'ISSUED')
  assert.equal(seed.one('SELECT status FROM "StoreCredit" WHERE id=?', reward.id).status, 'PARTIALLY_USED')
}
const returnLines = [{ saleItemId: familyItemId, qty: 1 }]
const returnPreview = await salesService.previewReturnFunding({ invoiceId: familyInvoiceId, lines: returnLines })
assert.equal(returnPreview.ok, true, returnPreview.error)
assert.equal(n(returnPreview.returnTotal), 50_000)
assert.equal(n(returnPreview.fourLines?.money), 50_000)
assert.equal(n(returnPreview.fourLines?.barcode), 0)
const rewardPreview = await salesService.previewRewardReturnClawback({ invoiceId: familyInvoiceId, lines: returnLines })
assert.equal(rewardPreview.ok, true, rewardPreview.error)
assert.equal(n(rewardPreview.basisN), rootTotal - 50_000)
assert.ok(n(rewardPreview.basisN) < rootTotal)
assert.equal(n(rewardPreview.clawback), 75_000)
const amountCustomerOwes = n(rewardPreview.clawback) - n(returnPreview.fourLines?.money)
assert.equal(amountCustomerOwes, 25_000)

const returnInput = {
  userId, shiftId, invoiceId: familyInvoiceId, full: false, lines: returnLines,
  refundDecision: 'METHOD', refundMethod: 'CASH', refundAmount: 50_000,
  rewardClawbackCash: amountCustomerOwes,
  refundNote: 'selected cash refund offset plus exact reward clawback shortfall'
}
const returnsBeforeBadAttempt = seed.count('SaleReturn', 'invoiceId=?', familyInvoiceId)
await assert.rejects(
  salesService.createReturn({ ...returnInput, rewardClawbackCash: amountCustomerOwes - 1 }),
  /دقیقاً|برابر نیست/,
  'one-rial short payment must reject the entire return before any write'
)
assert.equal(seed.count('SaleReturn', 'invoiceId=?', familyInvoiceId), returnsBeforeBadAttempt)
assert.equal(seed.one('SELECT status FROM "SaleRewardGrant" WHERE id=?', grant.id).status, 'ISSUED')
assert.equal(seed.one('SELECT status FROM "StoreCredit" WHERE id=?', reward.id).status, 'PARTIALLY_USED')
const result = await salesService.createReturn(returnInput)
assert.equal(n(result.total), 50_000)
assert.equal(n(result.refundAmount), 0, '50k selected card refund is fully offset by the 75k reward clawback')
assert.equal(n(result.rewardClawback?.amount), 75_000)
assert.equal(n(result.rewardClawback?.customerPaidCash), 25_000)
const finalGrant = seed.one('SELECT status,clawbackAmount,voidedUnusedAmount FROM "SaleRewardGrant" WHERE id=?', grant.id)
assert.equal(finalGrant.status, 'VOIDED')
assert.equal(n(finalGrant.clawbackAmount), 75_000)
assert.equal(n(finalGrant.voidedUnusedAmount), 125_000)
const finalReward = seed.one('SELECT status,amount,usedAmount FROM "StoreCredit" WHERE id=?', reward.id)
assert.equal(finalReward.status, 'CANCELED')
assert.equal(n(finalReward.amount) - n(finalReward.usedAmount), 125_000)
const clawback = seed.one('SELECT clawbackAmount,offsetFromRefund,customerPaidCash,customerPaidCard FROM "RewardClawbackPayment" WHERE grantId=?', grant.id)
assert.equal(n(clawback.clawbackAmount), 75_000)
assert.equal(n(clawback.offsetFromRefund), 50_000)
assert.equal(n(clawback.customerPaidCard), 0)
assert.equal(n(clawback.customerPaidCash), 25_000)
assert.equal(n(spend.paidTotal), 75_000)

console.log(JSON.stringify({
  verdict: 'PASS three neutral exchanges then partial reward direct-return clawback at stage four', isolatedDatabase: process.env.HARNESS_DB,
  reward: { issued: 200_000, spent: 75_000, voidedUnused: 125_000 },
  neutralExchangeGenerations: 3, finalInvoiceId: familyInvoiceId,
  return: { total: 50_000, selectedCashRefund: 50_000, cashRefundAfterOffset: n(result.refundAmount), clawback: 75_000, customerPaidCash: 25_000 }
}, null, 2))
await db.$disconnect?.()
