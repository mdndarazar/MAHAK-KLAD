import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exchangeSettlementDisplay } from '../../src/renderer/src/components/returns/exchangeSettlementDisplay.ts'

// Isolated hell regression: two consumed ALL sources plus a partially spent
// reward. The first below-threshold operation must void only the unused reward
// remainder and claw back exactly the already-spent amount.
const dir = mkdtempSync(join(tmpdir(), 'reward-partial-under-threshold-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'isolated.sqlite')
const [
  { harnessClient }, { makeSeeder }, { salesService }, { storeCreditService },
  { toJalaliDate }, { DEFAULT_MANAGER_PASSWORD }
] = await Promise.all([
  import('../../test/harness/stubs/prismaClient.mjs'),
  import('../../test/harness/seed.mjs'),
  import('../../src/main/services/SalesService.ts'),
  import('../../src/main/services/StoreCreditService.ts'),
  import('../../src/shared/jalali.ts'),
  import('../../src/shared/receipt.ts')
])
const db = harnessClient(), seed = makeSeeder(db), sql = db.$harness.db
const n = value => Number(value ?? 0)
const userId = seed.user('partial reward under threshold stress')
const shiftId = seed.insert('Shift', { name: 'partial reward under threshold stress', number: 20261219, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'PARTIAL-REWARD-CASH', label: 'Cash', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'PARTIAL-REWARD-CARD', label: 'Card', kind: 'CARD', isActive: 1, sortOrder: 2 })
const category = seed.category('two ALL credit category')
function variant(tag, price) {
  const product = seed.product(tag, category)
  const id = seed.variant(product, tag)
  sql.prepare('UPDATE "ProductVariant" SET stock=100,salePrice=? WHERE id=?').run(price, id)
  return id
}
const line = (variantId, unitPrice) => ({ variantId, qty: 1, unitPrice, discount: 0, tax: 0 })

// The store credits are modeled as already-existing unrestricted ALL codes.
// No restricted barcode and no credit is issued by the test after setup.
const all200 = await storeCreditService.issueManual({ amount: 200_000, multiUse: false, carryRemainder: true, restrictScope: 'ALL', userId, managerPassword: DEFAULT_MANAGER_PASSWORD, note: 'isolated fixture: existing ALL 200k' })
const all300 = await storeCreditService.issueManual({ amount: 300_000, multiUse: false, carryRemainder: true, restrictScope: 'ALL', userId, managerPassword: DEFAULT_MANAGER_PASSWORD, note: 'isolated fixture: existing ALL 300k' })
const c200 = seed.one('SELECT id,code,amount,source,restrictScope FROM "StoreCredit" WHERE id=?', all200.id)
const c300 = seed.one('SELECT id,code,amount,source,restrictScope FROM "StoreCredit" WHERE id=?', all300.id)
assert.equal(n(c200.amount), 200_000); assert.equal(c200.restrictScope, 'ALL')
assert.equal(n(c300.amount), 300_000); assert.equal(c300.restrictScope, 'ALL')

sql.prepare('INSERT INTO "Setting"(key,value) VALUES(?,?)').run('credit.reward', JSON.stringify({ enabled: true, thresholdX: 101_995_000, rewardY: 200_000 }))
// Stage 1: ten-item 101.995m qualifying sale; both ALL barcodes are consumed in full.
const prices = [25_000_000, ...Array(9).fill(8_555_000)]
const rootVariants = prices.map((price, i) => variant(`stage1-${i + 1}`, price))
const root = await salesService.create({
  userId, shiftId,
  lines: rootVariants.map((variantId, i) => line(variantId, prices[i])),
  storeCredits: [
    { code: c200.code, requestedAmount: 200_000 },
    { code: c300.code, requestedAmount: 300_000 }
  ],
  payments: [
    { methodId: cash, amount: 61_300_000, destination: 'CASH' },
    { methodId: card, amount: 40_195_000, destination: 'CARD' }
  ]
})
assert.equal(n(root.grandTotal), 101_995_000)
assert.equal(n(root.storeCreditApplied), 500_000)
assert.equal(n(root.paidTotal), 101_995_000)
for (const credit of [c200, c300]) {
  const used = seed.one('SELECT usedAmount,status FROM "StoreCredit" WHERE id=?', credit.id)
  assert.equal(n(used.usedAmount), n(credit.amount), `${credit.amount} ALL barcode fully consumed`)
  assert.equal(used.status, 'USED')
}
const grant = seed.one('SELECT id,storeCreditId,rewardAmount,status,basisAtIssue FROM "SaleRewardGrant" WHERE invoiceId=?', root.id)
assert.ok(grant)
assert.equal(n(grant.rewardAmount), 200_000)
assert.equal(grant.status, 'ISSUED')
const reward = seed.one('SELECT id,code,amount,source,status FROM "StoreCredit" WHERE id=?', grant.storeCreditId)
assert.equal(reward.source, 'REWARD')
assert.equal(n(reward.amount), 200_000)

// Stage 2: spend only 75k from the 200k reward; 125k remains unused.
sql.prepare('UPDATE "Setting" SET value=? WHERE key=?').run(JSON.stringify({ enabled: false, thresholdX: 101_995_000, rewardY: 200_000 }), 'credit.reward')
const spendVariant = variant('stage2-spend-partial-reward', 75_000)
const spend = await salesService.create({
  userId, shiftId, lines: [line(spendVariant, 75_000)],
  storeCredits: [{ code: reward.code, requestedAmount: 75_000 }],
  payments: []
})
assert.equal(n(spend.storeCreditApplied), 75_000)
assert.equal(n(spend.paidTotal), 75_000)
const rewardAfterSpend = seed.one('SELECT usedAmount,status FROM "StoreCredit" WHERE id=?', reward.id)
assert.equal(n(rewardAfterSpend.usedAmount), 75_000)
assert.equal(rewardAfterSpend.status, 'PARTIALLY_USED')

// Exchange generations 1-3 carry one source-funded item at equal value. Each
// must preserve the qualifying basis and partial reward; generation 4 changes
// 8.555m to 8.500m and is the first operation below threshold.
let familyInvoiceId = n(root.id)
let familyItemId = n(seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?', root.id, rootVariants[1]).id)
for (let stage = 1; stage <= 3; stage++) {
  const source = seed.one('SELECT id,lineTotal FROM "SaleInvoiceItem" WHERE id=? AND invoiceId=?', familyItemId, familyInvoiceId)
  const amount = n(source.lineTotal)
  const neutralVariant = variant(`neutral-stage-${stage}`, amount)
  const lines = [{ saleItemId: n(source.id), qty: 1 }]
  const replacements = [line(neutralVariant, amount)]
  const neutralPreview = await salesService.previewExchangeFunding({ invoiceId: familyInvoiceId, lines, replacements, discountTransferOption: 'NO' })
  assert.equal(neutralPreview.ok, true, `neutral generation ${stage}: ${neutralPreview.error ?? ''}`)
  assert.equal(n(neutralPreview.effectiveDiff), 0, `neutral generation ${stage} is exactly value-neutral`)
  assert.equal(n(neutralPreview.rewardClawback), 0, `neutral generation ${stage} remains above threshold`)
  assert.equal(n(neutralPreview.rewardDisclosure?.basisN), 101_995_000, `neutral generation ${stage} preserves reward basis`)
  const neutralExchange = await salesService.createExchange({
    userId, shiftId, invoiceId: familyInvoiceId, lines, replacements, discountTransferOption: 'NO',
    expectedSettlementDiff: 0, expectedRewardClawback: 0
  })
  assert.equal(n(neutralExchange.diff), 0)
  assert.equal(n(neutralExchange.rewardClawback), 0)
  familyInvoiceId = n(neutralExchange.exchangeInvoiceId)
  familyItemId = n(seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?', familyInvoiceId).id)
  assert.equal(seed.one('SELECT status FROM "SaleRewardGrant" WHERE id=?', grant.id).status, 'ISSUED')
  assert.equal(seed.one('SELECT status FROM "StoreCredit" WHERE id=?', reward.id).status, 'PARTIALLY_USED')
}
const returnedLines = [{ saleItemId: familyItemId, qty: 1 }]
const replacementVariant = variant('stage4-replacement-8500000', 8_500_000)
const replacements = [line(replacementVariant, 8_500_000)]
const preview = await salesService.previewExchangeFunding({
  invoiceId: familyInvoiceId, lines: returnedLines, replacements, discountTransferOption: 'NO'
})
assert.equal(preview.ok, true, preview.error)
console.log('STAGE4_PREVIEW', JSON.stringify({ nominalDiff: preview.nominalDiff, effectiveDiff: preview.effectiveDiff, sourceCreditRestoration: preview.sourceCreditRestoration, realMoneySurplus: preview.realMoneySurplus, rewardClawback: preview.rewardClawback, rewardSettlement: preview.rewardSettlement, basis: preview.rewardDisclosure?.basisN }, null, 2))
assert.equal(n(preview.nominalDiff), -55_000)
assert.equal(n(preview.rewardClawback), 75_000)
assert.equal(n(preview.rewardSettlement?.customerOwes), 20_000, '75k clawback exceeds 55k money refund by 20k')
assert.equal(n(preview.realMoneySurplus), 0)
assert.equal(n(preview.rewardSettlement?.moneyRefund), 0)
assert.equal(n(preview.rewardSettlement?.sourceCreditRefund), 0)
assert.equal(n(preview.rewardSettlement?.netRefund), n(preview.rewardSettlement?.sourceCreditRefund), 'no money refund remains after clawback')
assert.equal(n(preview.sourceCreditRestoration), 55_000)
assert.ok(n(preview.rewardDisclosure?.basisN) < 101_995_000, 'stage-3 projected reward basis is below threshold')
const ui = exchangeSettlementDisplay({
  realMoneySurplus: n(preview.realMoneySurplus),
  rewardClawback: n(preview.rewardClawback),
  netMoneyAvailable: n(preview.rewardSettlement?.moneyRefund),
  method: 'CARD'
})
assert.equal(ui.netMoneyAvailable, 0)
assert.equal(ui.cardRefund, 0)
assert.equal(ui.newOrdinaryCredit, 0)

const exchange = await salesService.createExchange({
  userId, shiftId, invoiceId: familyInvoiceId, lines: returnedLines, replacements,
  discountTransferOption: 'NO', expectedSettlementDiff: n(preview.effectiveDiff),
  expectedRewardClawback: n(preview.rewardClawback), refundMode: 'CARD', rewardClawbackCard: 20_000,
  cardPosOverride: { acknowledgedNoReverse: true, reason: 'isolated stage-4 partial reward clawback chain test', managerPassword: DEFAULT_MANAGER_PASSWORD }
})
assert.equal(n(exchange.diff), n(preview.effectiveDiff))
assert.equal(n(exchange.rewardClawback), 75_000)
assert.equal(n(exchange.cardRefunded), 0)
assert.equal(n(exchange.cashRefunded), 0)
assert.equal(n(exchange.newStoreCreditAmount ?? exchange.exchangeCreditRefundAmount), 0)
assert.equal(n(exchange.sourceCreditRestoredAmount), 0, 'the 55k eligible source-credit return is fully offset against the 75k reward clawback')
const finalGrant = seed.one('SELECT status,clawbackAmount,voidedUnusedAmount FROM "SaleRewardGrant" WHERE id=?', grant.id)
assert.equal(finalGrant.status, 'VOIDED')
assert.equal(n(finalGrant.voidedUnusedAmount), 125_000, 'only the unspent remainder is voided')
assert.equal(n(finalGrant.clawbackAmount), 75_000)
const rewardAfterClawback = seed.one('SELECT status,amount,usedAmount FROM "StoreCredit" WHERE id=?', reward.id)
assert.equal(rewardAfterClawback.status, 'CANCELED', 'the partly spent reward barcode is voided below threshold')
assert.equal(n(rewardAfterClawback.amount) - n(rewardAfterClawback.usedAmount), 125_000, 'only the unused 125k balance is extinguished')
const ledger = seed.one('SELECT clawbackAmount,offsetFromRefund,customerPaidCash,customerPaidCard FROM "RewardClawbackPayment" WHERE grantId=?', grant.id)
assert.equal(n(ledger.clawbackAmount), 75_000)
assert.equal(n(ledger.offsetFromRefund), 55_000)
assert.equal(n(ledger.customerPaidCash), 0)
assert.equal(n(ledger.customerPaidCard), 20_000, 'customer pays the 20k shortfall by card at exchange time')
for (const credit of [c200, c300]) {
  const redemption = seed.one('SELECT amount,reversedAt FROM "StoreCreditRedemption" WHERE invoiceId=? AND creditId=?', root.id, credit.id)
  assert.ok(n(redemption.amount) <= n(credit.amount), 'partial source allocations never exceed the redemption face')
  assert.equal(redemption.reversedAt, null, 'only a 55k slice of the 500k pooled ALL source was returned')
}
const restored = seed.rows('SELECT source,amount,restrictScope,status FROM "StoreCredit" WHERE returnId=? ORDER BY id', exchange.returnId)
const allRestored = restored.filter(row => row.source === 'MANUAL' && row.restrictScope === 'ALL')
assert.equal(allRestored.reduce((sum, row) => sum + n(row.amount), 0), 0, 'clawback consumes the available source-credit return before refunding customer')
assert.equal(allRestored.length, 0, 'no successor is issued for value already offset against clawback')
console.log(JSON.stringify({
  verdict: 'PASS', isolatedDatabase: process.env.HARNESS_DB,
  stage1: { total: n(root.grandTotal), allBarcode200Used: 200_000, allBarcode300Used: 300_000, earnedReward: n(grant.rewardAmount) },
  stage2: { rewardSpent: n(spend.storeCreditApplied), unusedRemainderVoidedAtExchangeStage4: 125_000 },
  exchangeStage4: {
    returned: 8_555_000, replacement: 8_500_000, nominalDiff: n(preview.nominalDiff),
    rewardBasis: n(preview.rewardDisclosure?.basisN), clawback: n(preview.rewardClawback),
    realMoneyGross: n(preview.realMoneySurplus), netRefundPreview: n(preview.rewardSettlement?.netRefund),
    cardRefundRecorded: n(exchange.cardRefunded), customerPaidCard: n(ledger.customerPaidCard), sourceCreditRestored: n(exchange.sourceCreditRestoredAmount),
    restoredALLCredits: allRestored.map(row => n(row.amount)), rewardStatus: finalGrant.status
  }
}, null, 2))
await db.$disconnect?.()
