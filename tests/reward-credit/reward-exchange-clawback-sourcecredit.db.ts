// End-to-end source-credit netting examples: 150-200, 200-200, and 250-200.
// node --import ./test/harness/register.mjs tests/reward-credit/reward-exchange-clawback-sourcecredit.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-credit-netting-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { issueStoreCredit } = await import('../../src/main/services/StoreCreditService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-credit-netting')
const shiftId = seed.insert('Shift', { name: 'reward-credit-netting', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'NC-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 1_000_000 }))
const category = seed.category('credit-netting')
const product = seed.product('credit-netting', category)
let serial = 0
const variant = (price: number) => {
  const id = seed.variant(product, `net-${++serial}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=20, salePrice=? WHERE id=?').run(price, id)
  return id
}

for (const gross of [150_000, 200_000, 250_000]) {
  const sourceItem = variant(100_000_000)
  const replacementPrice = 100_000_000 - gross
  const replacement = variant(replacementPrice)
  const sourceCredit = await issueStoreCredit(db as any, {
    amount: 98_000_000, source: 'MANUAL', userId, status: 'ACTIVE', issuedAt: new Date(), days: null,
    multiUse: false, maxUses: 1, carryRemainder: true, restrictScope: 'VARIANTS',
    restrictVariantIds: [sourceItem, replacement], note: `restricted source credit for G=${gross}`
  } as any)
  const root: any = await salesService.create({
    userId, shiftId,
    lines: [{ variantId: sourceItem, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 }],
    storeCredits: [{ code: sourceCredit.code, requestedAmount: 98_000_000 }],
    payments: [{ methodId: cash, amount: 2_000_000, destination: 'CASH' }]
  } as any)
  const grant: any = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(Number(root.id))
  assert.ok(grant, 'source invoice earns a reward')
  const rewardCode = String((sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any).code)
  const spendItem = variant(500_000)
  await salesService.create({
    userId, shiftId,
    lines: [{ variantId: spendItem, qty: 1, unitPrice: 500_000, discount: 0, tax: 0 }],
    storeCredits: [{ code: rewardCode, requestedAmount: 200_000 }],
    payments: [{ methodId: cash, amount: 300_000, destination: 'CASH' }]
  } as any)
  const saleItemId = Number((sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?').get(Number(root.id)) as any).id)
  const preview: any = await salesService.previewExchangeFunding({
    invoiceId: Number(root.id), lines: [{ saleItemId, qty: 1 }],
    replacements: [{ variantId: replacement, qty: 1, unitPrice: replacementPrice, discount: 0, tax: 0 }],
    discountTransferOption: 'NO'
  } as any)
  assert.equal(preview.ok, true, preview.error)
  assert.equal(Number(preview.sourceCreditRestoration), gross, `G=${gross}: source credit is the eligible return value`)
  assert.equal(Number(preview.rewardClawback), 200_000)
  assert.equal(Number(preview.rewardSettlement.gross), gross)
  assert.equal(Number(preview.rewardSettlement.netRefund), Math.max(0, gross - 200_000))
  assert.equal(Number(preview.rewardSettlement.customerOwes), Math.max(0, 200_000 - gross))

  const result: any = await salesService.createExchange({
    userId, shiftId, invoiceId: Number(root.id), lines: [{ saleItemId, qty: 1 }],
    replacements: [{ variantId: replacement, qty: 1, unitPrice: replacementPrice, discount: 0, tax: 0 }],
    discountTransferOption: 'NO', expectedSettlementDiff: preview.effectiveDiff,
    expectedRewardClawback: preview.rewardClawback,
    rewardClawbackCash: Math.max(0, 200_000 - gross), rewardClawbackCard: 0
  } as any)
  assert.equal(Number(result.finalRefundValue), Math.max(0, gross - 200_000), `G=${gross}: committed refund is net value`)
  assert.equal(Number(result.sourceCreditRestoredAmount), Math.max(0, gross - 200_000), `G=${gross}: only net source credit is returned`)
  assert.equal(Number(result.rewardClawbackCustomerPaidCash), Math.max(0, 200_000 - gross))
  const ledger: any = sql.prepare('SELECT offsetFromRefund,customerPaidCash FROM "RewardClawbackPayment" WHERE grantId=?').get(Number(grant.id))
  assert.equal(Number(ledger.offsetFromRefund), Math.min(gross, 200_000))
  assert.equal(Number(ledger.customerPaidCash), Math.max(0, 200_000 - gross))
  const successor: any = sql.prepare('SELECT amount,source,restrictScope,restrictVariantIdsJson FROM "StoreCredit" WHERE returnId=?').get(Number(result.returnId))
  if (gross > 200_000) {
    assert.ok(successor, 'positive net refund returns a successor barcode')
    assert.equal(Number(successor.amount), gross - 200_000)
    assert.notEqual(String(successor.source), 'REWARD', 'it remains nonreward credit with its source type preserved')
    assert.equal(String(successor.restrictScope), 'VARIANTS', 'restricted source-credit scope is preserved')
    assert.deepEqual(JSON.parse(String(successor.restrictVariantIdsJson)), [sourceItem, replacement], 'the source restriction ids are preserved')
  } else {
    assert.equal(successor, undefined, 'no source-credit barcode is issued when all return value offsets clawback')
  }
}

console.log('reward-exchange-clawback-sourcecredit.db: PASS — 150−200=50 owed; 200−200=0; 250−200=50 source credit back')
await db.$disconnect?.()
