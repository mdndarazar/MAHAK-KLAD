// Regression: at zero exchange diff, returned source credit still offsets a spent-reward clawback.
// Also verify only the net cash collected enters the physical cashbox reference.
// node --import ./test/harness/register.mjs tests/reward-credit/reward-exchange-clawback-zero-diff.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-clawback-zero-diff-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { cashboxService } = await import('../../src/main/services/CashboxService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')

const db = harnessClient(), seed = makeSeeder(db), sql = db.$harness.db
const userId = seed.user('clawback-zero-diff')
const shiftId = seed.insert('Shift', { name: 'clawback-zero-diff', number: 9302, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'CZDC-CASH', label: 'Cash', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'CZDC-CARD', label: 'Card', kind: 'CARD', isActive: 1, sortOrder: 2 })
sql.prepare('INSERT INTO "Setting"(key,value) VALUES(?,?)').run('credit.reward', JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 200_000 }))
const category = seed.category('clawback-zero-diff'), product = seed.product('clawback-zero-diff', category)
let seq = 0
const variant = (price: number) => { const id = seed.variant(product, `czd-${++seq}`); sql.prepare('UPDATE "ProductVariant" SET stock=100,salePrice=? WHERE id=?').run(price, id); return id }
const line = (variantId: number, unitPrice: number) => ({ variantId, qty: 1, unitPrice, discount: 0, tax: 0 })
const issue = async (amount: number) => {
  const result: any = await storeCreditService.issueManual({ amount, multiUse: false, maxUses: 1, carryRemainder: true, days: null, userId, managerPassword: DEFAULT_MANAGER_PASSWORD, restrictScope: 'ALL', note: 'zero diff regression' } as any)
  return sql.prepare('SELECT id,code FROM "StoreCredit" WHERE id=?').get(Number(result.id)) as any
}
const physical = async () => Number((await cashboxService.expectedPhysicalTotal({ shiftId })).total)

// Ten-line root, three source barcodes; returning the first 100k line and replacing it for 1 rial.
const rootVariants = [variant(100_000), ...Array.from({ length: 9 }, () => variant(11_100_000))]
const sourceCredits = [await issue(100_000), await issue(100_000), await issue(100_000)]
const root: any = await salesService.create({
  userId, shiftId, lines: rootVariants.map((id) => line(id, Number(sql.prepare('SELECT salePrice FROM "ProductVariant" WHERE id=?').get(id)!.salePrice))),
  storeCredits: sourceCredits.map((c: any) => ({ code: c.code, requestedAmount: 100_000 })),
  payments: [{ methodId: cash, amount: 60_000_000, destination: 'CASH' }, { methodId: card, amount: 39_700_000, destination: 'CARD' }]
} as any)
const grant: any = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(Number(root.id))
assert.ok(grant)
const reward: any = sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId))
sql.prepare('UPDATE "Setting" SET value=? WHERE key=?').run(JSON.stringify({ enabled: false, thresholdX: 100_000_000, rewardY: 200_000 }), 'credit.reward')
const consumerVariants = Array.from({ length: 10 }, () => variant(50_000))
const consumer: any = await salesService.create({ userId, shiftId, lines: consumerVariants.map((id) => line(id, 50_000)), storeCredits: [{ code: reward.code, requestedAmount: 200_000 }], payments: [{ methodId: cash, amount: 300_000, destination: 'CASH' }] } as any)
assert.equal(Number(consumer.storeCreditApplied), 200_000)
const rootItem: any = sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(Number(root.id), rootVariants[0])
const replacement = variant(1)
const returnLines = [{ saleItemId: Number(rootItem.id), qty: 1 }]
const replacements = [line(replacement, 1)]
const preview: any = await salesService.previewExchangeFunding({ invoiceId: Number(root.id), lines: returnLines, replacements, discountTransferOption: 'NO' } as any)
assert.equal(preview.ok, true, preview.error)
assert.equal(Number(preview.effectiveDiff), 0)
assert.equal(Number(preview.rewardSettlement.gross), 99_999)
assert.equal(Number(preview.rewardSettlement.customerOwes), 100_001)
assert.equal(Number(preview.sourceCreditRestoration), 99_999)
const before = await physical()
const result: any = await salesService.createExchange({
  userId, shiftId, invoiceId: Number(root.id), lines: returnLines, replacements, discountTransferOption: 'NO',
  expectedSettlementDiff: Number(preview.effectiveDiff), expectedRewardClawback: Number(preview.rewardClawback),
  rewardClawbackCash: 50_001, rewardClawbackCard: 50_000
} as any)
const after = await physical()
const ledger: any = sql.prepare('SELECT clawbackAmount,offsetFromRefund,customerPaidCash,customerPaidCard FROM "RewardClawbackPayment" WHERE grantId=?').get(Number(grant.id))
assert.equal(Number(result.rewardClawbackCustomerPaidCash), 50_001)
assert.equal(Number(result.rewardClawbackCustomerPaidCard), 50_000)
assert.equal(Number(result.sourceCreditRestoredAmount), 0, 'the 99,999 eligible return is netted against clawback, not double-issued')
assert.equal(Number(ledger.clawbackAmount), 200_000)
assert.equal(Number(ledger.offsetFromRefund), 99_999)
assert.equal(Number(ledger.customerPaidCash), 50_001)
assert.equal(Number(ledger.customerPaidCard), 50_000)
assert.equal(after - before, 100_001, 'physical reference includes the actual cash plus card clawback payment')
assert.equal(sql.prepare('SELECT status FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id))!.status, 'VOIDED')
console.log('reward-exchange-clawback-zero-diff: PASS', JSON.stringify({ effectiveDiff: Number(preview.effectiveDiff), clawback: 200_000, returnOffset: 99_999, customerPaidCash: 50_001, customerPaidCard: 50_000, sourceCreditRestored: Number(result.sourceCreditRestoredAmount), physicalReferenceDelta: after - before }))
await db.$disconnect?.()
