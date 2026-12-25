// Regression: a live reward from another invoice is part of the eligible source-credit
// refund while this invoice's own spent reward is clawed back. Preview and commit must
// use the same net return; the external reward remains its own live lineage.
// node --import ./test/harness/register.mjs tests/reward-credit/reward-exchange-clawback-external-reward-mixed-source.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-external-reward-mixed-source-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (value: unknown) => Number(value ?? 0)
const userId = seed.user('external reward mixed-source regression')
const shiftId = seed.insert('Shift', {
  name: 'external reward mixed-source regression', number: 77684,
  dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId
})
const cash = seed.insert('PaymentMethod', { key: 'ERMS-CASH', label: 'Cash', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'ERMS-CARD', label: 'Card', kind: 'CARD', isActive: 1, sortOrder: 2 })
const categoryA = seed.category('external reward category A')
const categoryB = seed.category('external reward category B')
const productA = seed.product('external reward product A', categoryA)
const productB = seed.product('external reward product B', categoryB)
sql.prepare('INSERT INTO "Setting"(key,value) VALUES(?,?)').run(
  'credit.reward', JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 200_000 })
)
let serial = 0
const variant = (price: number, product = productA) => {
  const id = seed.variant(product, `erms-${++serial}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=100,salePrice=? WHERE id=?').run(price, id)
  return id
}
const line = (variantId: number, unitPrice: number) => ({ variantId, qty: 1, unitPrice, discount: 0, tax: 0 })
const saleItemId = (invoiceId: number, variantId: number) => n(
  seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?', invoiceId, variantId).id
)
const issueManual = async (amount: number, scope: 'ALL' | 'CATEGORY' | 'VARIANTS', extra: Record<string, unknown> = {}) => {
  const result: any = await storeCreditService.issueManual({
    amount, multiUse: false, maxUses: 1, carryRemainder: true, days: null,
    userId, managerPassword: DEFAULT_MANAGER_PASSWORD, restrictScope: scope,
    ...extra, note: 'external reward mixed-source regression'
  } as any)
  return seed.one('SELECT * FROM "StoreCredit" WHERE id=?', Number(result.id))
}

// Another invoice earns an active 200k reward; 100k is used as source tender below.
const originVariant = variant(100_000_000)
const origin: any = await salesService.create({
  userId, shiftId, lines: [line(originVariant, 100_000_000)],
  payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }]
} as any)
const originGrant: any = seed.one('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?', Number(origin.id))
const originReward: any = seed.one('SELECT * FROM "StoreCredit" WHERE id=?', Number(originGrant.storeCreditId))
assert.equal(Number(originGrant.rewardAmount), 200_000)

// An ordinary EXCHANGE-source barcode is created from an actual store-credit refund.
const smallVariant = variant(100_000)
const smallSale: any = await salesService.create({
  userId, shiftId, lines: [line(smallVariant, 100_000)],
  payments: [{ methodId: cash, amount: 100_000, destination: 'CASH' }]
} as any)
const smallReturn: any = await salesService.createReturn({
  userId, shiftId, invoiceId: Number(smallSale.id), full: true,
  lines: [{ saleItemId: saleItemId(Number(smallSale.id), smallVariant), qty: 1 }],
  refundMethod: 'STORE_CREDIT', refundAmount: 100_000
} as any)
const exchangeCredit: any = seed.one('SELECT * FROM "StoreCredit" WHERE returnId=?', Number(smallReturn.id ?? smallReturn.returnId))
assert.equal(exchangeCredit.source, 'EXCHANGE')

const rootVariants = Array.from({ length: 20 }, (_, i) => variant(5_000_000, i % 2 ? productB : productA))
const replacementVariants = [4_500_000, 4_500_000, 5_000_000, 5_000_000].map((price) => variant(price))
const variantCredit = await issueManual(50_000, 'VARIANTS', { restrictVariantIds: [rootVariants[0], ...replacementVariants] })
const categoryCredit = await issueManual(50_000, 'CATEGORY', { restrictCategoryIds: [categoryA] })
const allCredit = await issueManual(60_000, 'ALL')
const target: any = await salesService.create({
  userId, shiftId, lines: rootVariants.map((id) => line(id, 5_000_000)),
  storeCredits: [
    { code: String(originReward.code), requestedAmount: 100_000 },
    { code: String(exchangeCredit.code), requestedAmount: 100_000 },
    { code: String(variantCredit.code), requestedAmount: 50_000 },
    { code: String(categoryCredit.code), requestedAmount: 50_000 },
    { code: String(allCredit.code), requestedAmount: 60_000 }
  ],
  payments: [
    { methodId: cash, amount: 60_000_000, destination: 'CASH' },
    { methodId: card, amount: 39_640_000, destination: 'CARD' }
  ]
} as any)
assert.equal(Number(target.grandTotal), 100_000_000)
assert.equal(Number(target.storeCreditApplied), 360_000)
const targetGrant: any = seed.one('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?', Number(target.id))
const targetReward: any = seed.one('SELECT * FROM "StoreCredit" WHERE id=?', Number(targetGrant.storeCreditId))
assert.equal(Number(targetGrant.rewardAmount), 200_000)

// Spend 120k of the target invoice's reward; keep 80k unspent to be burned on void.
sql.prepare('UPDATE "Setting" SET value=? WHERE key=?').run(
  JSON.stringify({ enabled: false, thresholdX: 100_000_000, rewardY: 200_000 }), 'credit.reward'
)
for (const amount of [80_000, 40_000]) {
  const spendVariant = variant(amount)
  const spend: any = await salesService.create({
    userId, shiftId, lines: [line(spendVariant, amount)],
    storeCredits: [{ code: String(targetReward.code), requestedAmount: amount }], payments: []
  } as any)
  assert.equal(Number(spend.storeCreditApplied), amount)
}
assert.equal(Number(seed.one('SELECT usedAmount FROM "StoreCredit" WHERE id=?', Number(targetReward.id)).usedAmount), 120_000)

// Four returned lines lose 1m of basis: target reward is clawed back, while
// the other invoice's live reward source is still refundable and must be counted.
const returnedLines = [0, 1, 2, 3].map((i) => ({ saleItemId: saleItemId(Number(target.id), rootVariants[i]), qty: 1 }))
const replacementPrices = [4_500_000, 4_500_000, 5_000_000, 5_000_000]
const replacements = replacementVariants.map((id, i) => line(id, replacementPrices[i]))
const preview: any = await salesService.previewExchangeFunding({
  invoiceId: Number(target.id), lines: returnedLines, replacements, discountTransferOption: 'NO'
} as any)
assert.equal(preview.ok, true, preview.error)
assert.equal(Number(preview.rewardDisclosure.basisN), 99_000_000)
assert.equal(Number(preview.rewardClawback), 120_000)
assert.equal(Number(preview.rewardSettlement.gross), 1_000_000)
assert.equal(Number(preview.rewardSettlement.sourceCreditRefund), 360_000)
assert.equal(Number(preview.rewardSettlement.moneyRefund), 520_000)
assert.equal(Number(preview.rewardSettlement.netRefund), 880_000)
assert.equal(Number(preview.rewardSettlement.customerOwes), 0)

const result: any = await salesService.createExchange({
  userId, shiftId, invoiceId: Number(target.id), lines: returnedLines, replacements,
  discountTransferOption: 'NO', refundMode: 'STORE_CREDIT',
  expectedSettlementDiff: Number(preview.effectiveDiff), expectedRewardClawback: Number(preview.rewardClawback)
} as any)
assert.equal(Number(result.diff), Number(preview.effectiveDiff))
assert.equal(Number(result.finalRefundValue), Number(preview.rewardSettlement.netRefund))
assert.equal(Number(result.sourceCreditRestoredAmount), Number(preview.rewardSettlement.sourceCreditRefund))
assert.equal(Number(result.newStoreCreditAmount), 520_000)
assert.equal(Number(result.cashRefunded), 0)
assert.equal(seed.one('SELECT status FROM "SaleRewardGrant" WHERE id=?', Number(targetGrant.id)).status, 'VOIDED')
assert.equal(Number(seed.one('SELECT clawbackAmount FROM "SaleRewardGrant" WHERE id=?', Number(targetGrant.id)).clawbackAmount), 120_000)
assert.equal(Number(seed.one('SELECT voidedUnusedAmount FROM "SaleRewardGrant" WHERE id=?', Number(targetGrant.id)).voidedUnusedAmount), 80_000)
assert.equal(seed.one('SELECT status FROM "SaleRewardGrant" WHERE id=?', Number(originGrant.id)).status, 'ISSUED')
const restoredOrigin: any = seed.one('SELECT amount,usedAmount,status FROM "StoreCredit" WHERE id=?', Number(originReward.id))
assert.equal(Number(restoredOrigin.usedAmount), 0, '100k returned from active external reward restores its original barcode')
assert.equal(restoredOrigin.status, 'ACTIVE')
const ledger: any = seed.one('SELECT clawbackAmount,offsetFromRefund,customerPaidCash,customerPaidCard FROM "RewardClawbackPayment" WHERE grantId=?', Number(targetGrant.id))
assert.equal(Number(ledger.clawbackAmount), 120_000)
assert.equal(Number(ledger.offsetFromRefund), 120_000)
assert.equal(Number(ledger.customerPaidCash) + Number(ledger.customerPaidCard), 0)
assert.equal(seed.rows("SELECT id FROM \"StoreCredit\" WHERE returnId=? AND source='REWARD'", Number(result.returnId)).length, 0)
console.log('reward-exchange-clawback-external-reward-mixed-source: PASS', JSON.stringify({
  preview: { basis: Number(preview.rewardDisclosure.basisN), clawback: 120_000, gross: 1_000_000, sourceCredit: 360_000, money: 640_000, net: 880_000 },
  commit: { finalRefund: Number(result.finalRefundValue), sourceCreditRestored: Number(result.sourceCreditRestoredAmount), moneyCredit: Number(result.newStoreCreditAmount), cashRefund: Number(result.cashRefunded) },
  targetReward: seed.one('SELECT status,clawbackAmount,voidedUnusedAmount FROM "SaleRewardGrant" WHERE id=?', Number(targetGrant.id)),
  externalReward: { status: restoredOrigin.status, usedAmount: Number(restoredOrigin.usedAmount), originalGrant: 'ISSUED' }
}))
await db.$disconnect?.()
