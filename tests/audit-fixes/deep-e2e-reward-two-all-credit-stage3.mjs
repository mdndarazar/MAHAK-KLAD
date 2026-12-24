import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exchangeSettlementDisplay } from '../../src/renderer/src/components/returns/exchangeSettlementDisplay.ts'

// Isolated 3-stage regression matching the seller's requested stress shape:
// two fully consumed ALL credits (200k + 300k), a fully spent reward barcode,
// then stage-3 exchange from 25m to 8.555m with reward clawback deducted.
const dir = mkdtempSync(join(tmpdir(), 'reward-two-all-stage3-'))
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
const userId = seed.user('two ALL credit reward stage3')
const shiftId = seed.insert('Shift', { name: 'two ALL credit reward stage3', number: 20261219, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'TWO-ALL-CASH', label: 'Cash', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'TWO-ALL-CARD', label: 'Card', kind: 'CARD', isActive: 1, sortOrder: 2 })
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

sql.prepare('INSERT INTO "Setting"(key,value) VALUES(?,?)').run('credit.reward', JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 200_000 }))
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

// Stage 2: spend the entire 200k reward barcode; no cash/card top-up.
sql.prepare('UPDATE "Setting" SET value=? WHERE key=?').run(JSON.stringify({ enabled: false, thresholdX: 100_000_000, rewardY: 200_000 }), 'credit.reward')
const spendVariant = variant('stage2-spend-whole-reward', 200_000)
const spend = await salesService.create({
  userId, shiftId, lines: [line(spendVariant, 200_000)],
  storeCredits: [{ code: reward.code, requestedAmount: 200_000 }],
  payments: []
})
assert.equal(n(spend.storeCreditApplied), 200_000)
assert.equal(n(spend.paidTotal), 200_000)
const rewardAfterSpend = seed.one('SELECT usedAmount,status FROM "StoreCredit" WHERE id=?', reward.id)
assert.equal(n(rewardAfterSpend.usedAmount), 200_000)
assert.equal(rewardAfterSpend.status, 'USED')

// Stage 3: exchange the 25m root line for an 8.555m item. The resulting basis
// is below the 100m threshold; x=200k offsets the actual refund, not the 16.445m
// broad diff. Both source ALL credits are restored in their own lineages.
const rootItem = seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?', root.id, rootVariants[0])
const returnedLines = [{ saleItemId: n(rootItem.id), qty: 1 }]
const replacementVariant = variant('stage3-replacement-8555000', 8_555_000)
const replacements = [line(replacementVariant, 8_555_000)]
const preview = await salesService.previewExchangeFunding({
  invoiceId: n(root.id), lines: returnedLines, replacements, discountTransferOption: 'NO'
})
assert.equal(preview.ok, true, preview.error)
console.log('STAGE3_PREVIEW', JSON.stringify({ nominalDiff: preview.nominalDiff, effectiveDiff: preview.effectiveDiff, sourceCreditRestoration: preview.sourceCreditRestoration, realMoneySurplus: preview.realMoneySurplus, rewardClawback: preview.rewardClawback, rewardSettlement: preview.rewardSettlement, basis: preview.rewardDisclosure?.basisN }, null, 2))
assert.equal(n(preview.nominalDiff), -16_445_000)
assert.equal(n(preview.rewardClawback), 200_000)
assert.equal(n(preview.rewardSettlement?.customerOwes), 0)
assert.equal(n(preview.realMoneySurplus), 15_945_000)
assert.equal(n(preview.rewardSettlement?.moneyRefund), 15_745_000)
assert.equal(n(preview.rewardSettlement?.sourceCreditRefund), 500_000)
assert.equal(n(preview.rewardSettlement?.netRefund), 16_245_000, 'aggregate net includes noncash source-credit restoration')
assert.equal(n(preview.sourceCreditRestoration), 500_000)
assert.ok(n(preview.rewardDisclosure?.basisN) < 100_000_000, 'stage-3 projected reward basis is below threshold')
const ui = exchangeSettlementDisplay({
  realMoneySurplus: n(preview.realMoneySurplus),
  rewardClawback: n(preview.rewardClawback),
  netMoneyAvailable: n(preview.rewardSettlement?.moneyRefund),
  method: 'CARD'
})
assert.equal(ui.netMoneyAvailable, 15_745_000)
assert.equal(ui.cardRefund, 15_745_000)
assert.equal(ui.newOrdinaryCredit, 0)

const exchange = await salesService.createExchange({
  userId, shiftId, invoiceId: n(root.id), lines: returnedLines, replacements,
  discountTransferOption: 'NO', expectedSettlementDiff: n(preview.effectiveDiff),
  expectedRewardClawback: n(preview.rewardClawback), refundMode: 'CARD',
  cardPosOverride: { acknowledgedNoReverse: true, reason: 'isolated stage-3 full reward clawback test', managerPassword: DEFAULT_MANAGER_PASSWORD }
})
assert.equal(n(exchange.diff), n(preview.effectiveDiff))
assert.equal(n(exchange.rewardClawback), 200_000)
assert.equal(n(exchange.cardRefunded), 15_745_000)
assert.equal(n(exchange.cashRefunded), 0)
assert.equal(n(exchange.newStoreCreditAmount ?? exchange.exchangeCreditRefundAmount), 0)
assert.equal(n(exchange.sourceCreditRestoredAmount), 500_000, 'source ALL credit restoration is distinct from new ordinary refund credit')
const finalGrant = seed.one('SELECT status,clawbackAmount FROM "SaleRewardGrant" WHERE id=?', grant.id)
assert.equal(finalGrant.status, 'VOIDED')
assert.equal(n(finalGrant.clawbackAmount), 200_000)
const ledger = seed.one('SELECT clawbackAmount,offsetFromRefund,customerPaidCash,customerPaidCard FROM "RewardClawbackPayment" WHERE grantId=?', grant.id)
assert.equal(n(ledger.clawbackAmount), 200_000)
assert.equal(n(ledger.offsetFromRefund), 200_000)
assert.equal(n(ledger.customerPaidCash), 0)
assert.equal(n(ledger.customerPaidCard), 0)
for (const credit of [c200, c300]) {
  const redemption = seed.one('SELECT amount,reversedAt FROM "StoreCreditRedemption" WHERE invoiceId=? AND creditId=?', root.id, credit.id)
  assert.equal(n(redemption.amount), n(credit.amount))
  assert.ok(redemption.reversedAt)
}
const restored = seed.rows('SELECT source,amount,restrictScope,status FROM "StoreCredit" WHERE returnId=? ORDER BY id', exchange.returnId)
const allRestored = restored.filter(row => row.source === 'MANUAL' && row.restrictScope === 'ALL')
assert.equal(allRestored.reduce((sum, row) => sum + n(row.amount), 0), 500_000)
assert.equal(allRestored.length, 2, 'both source ALL credit shares restore separately')
console.log(JSON.stringify({
  verdict: 'PASS', isolatedDatabase: process.env.HARNESS_DB,
  stage1: { total: n(root.grandTotal), allBarcode200Used: 200_000, allBarcode300Used: 300_000, earnedReward: n(grant.rewardAmount) },
  stage2: { rewardSpent: n(spend.storeCreditApplied), remaining: 0 },
  stage3: {
    returned: 25_000_000, replacement: 8_555_000, nominalDiff: n(preview.nominalDiff),
    rewardBasis: n(preview.rewardDisclosure?.basisN), clawback: n(preview.rewardClawback),
    realMoneyGross: n(preview.realMoneySurplus), netRefundPreview: n(preview.rewardSettlement?.netRefund),
    cardRefundRecorded: n(exchange.cardRefunded), sourceCreditRestored: n(exchange.sourceCreditRestoredAmount),
    restoredALLCredits: allRestored.map(row => n(row.amount)), rewardStatus: finalGrant.status
  }
}, null, 2))
await db.$disconnect?.()
