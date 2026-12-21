// Integrated live rehearsal for Reward v6: root threshold -> partial reward spend ->
// three linked exchanges across the threshold boundary -> stale original barcode
// must fail; non-expiring manual/gift credits are then partially consumed together.
// Also pins the cash + card physical reference after each actual tender.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-v6-live-rehearsal.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-v6-live-rehearsal-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { issueStoreCredit } = await import('../../src/main/services/StoreCreditService.ts')
const { cashboxService } = await import('../../src/main/services/CashboxService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-v6-live-rehearsal')
const today = toJalaliDate(new Date())
const shiftId = seed.insert('Shift', { name: 'reward-v6-live-rehearsal', number: 1, dayJalali: today, openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'RV6-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'RV6-CARD', label: 'کارت‌خوان', kind: 'CARD', isActive: 1, sortOrder: 2 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(
  JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
)
const cat = seed.category('reward-v6-live-cat')
const product = seed.product('reward-v6-live-product', cat)
let n = 0
const item = (price: number) => {
  const id = seed.variant(product, `rv6-${++n}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=100, salePrice=? WHERE id=?').run(price, id)
  return id
}
const lineId = (invoiceId: number, variantId: number) => Number((sql.prepare(
  'SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?'
).get(invoiceId, variantId) as any).id)
const grantFor = (invoiceId: number) => sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(invoiceId) as any
const cashRef = async () => {
  const r = await cashboxService.expectedPhysicalTotal({ shiftId })
  return Number(r.total)
}

// Root invoice: net eligible basis 150m = (100m - 20m discount) + 70m.
// Cash tender 140m + card tender 10m => physical reference 150m.
const A = item(100_000_000), C = item(70_000_000)
const F: any = await salesService.create({
  userId, shiftId,
  lines: [
    { variantId: A, qty: 1, unitPrice: 100_000_000, discount: 20_000_000, tax: 0 },
    { variantId: C, qty: 1, unitPrice: 70_000_000, discount: 0, tax: 0 }
  ],
  payments: [
    { methodId: cash, amount: 140_000_000, destination: 'CASH' },
    { methodId: card, amount: 10_000_000, destination: 'CARD' }
  ]
} as any)
const g0 = grantFor(Number(F.id))
assert.ok(g0, 'root F issues the reward barcode')
assert.equal(Number(g0.basisAtIssue), 150_000_000)
assert.equal(Number(g0.rewardAmount), 500_000)
assert.equal(g0.status, 'ISSUED')
const rewardCredit = sql.prepare('SELECT * FROM "StoreCredit" WHERE id=?').get(Number(g0.storeCreditId)) as any
const rewardCode = String(rewardCredit.code)
assert.equal(rewardCredit.expiresAt, null, 'reward barcode has no expiry')
assert.equal(await cashRef(), 150_000_000, 'checkpoint 0 physical cash+card reference = 150m')

// Partial use: consume 200k of the 500k reward on a 5m purchase; 4.8m is cash.
const spendItem = item(5_000_000)
const spendInvoice: any = await salesService.create({
  userId, shiftId,
  lines: [{ variantId: spendItem, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
  storeCredits: [{ code: rewardCode, requestedAmount: 200_000 }],
  payments: [{ methodId: cash, amount: 4_800_000, destination: 'CASH' }]
} as any)
const rewardAfterSpend = sql.prepare('SELECT status, amount, usedAmount, expiresAt FROM "StoreCredit" WHERE id=?').get(Number(g0.storeCreditId)) as any
assert.equal(rewardAfterSpend.status, 'PARTIALLY_USED')
assert.equal(Number(rewardAfterSpend.amount) - Number(rewardAfterSpend.usedAmount), 300_000)
assert.equal(rewardAfterSpend.expiresAt, null)
assert.equal(await cashRef(), 154_800_000, 'checkpoint 1 adds only 4.8m physical cash; reward tender is noncash')

// Stage 1 (exchange is a return + replacement): A net 80m -> B 95m.
// Reward basis: 150m - 80m + 95m = 165m, still above threshold.
const B = item(95_000_000)
const ex1Lines = [{ saleItemId: lineId(Number(F.id), A), qty: 1 }]
const ex1Replacements = [{ variantId: B, qty: 1, unitPrice: 95_000_000, discount: 0, tax: 0 }]
const ex1Preview: any = await salesService.previewExchangeFunding({ invoiceId: Number(F.id), lines: ex1Lines, replacements: ex1Replacements, discountTransferOption: 'NO' } as any)
assert.equal(ex1Preview.ok, true, ex1Preview.error)
const ex1: any = await salesService.createExchange({
  userId, shiftId, invoiceId: Number(F.id), lines: ex1Lines, replacements: ex1Replacements,
  methodId: cash, discountTransferOption: 'NO', refundMode: 'CASH',
  expectedSettlementDiff: ex1Preview.effectiveDiff, expectedRewardClawback: ex1Preview.rewardClawback
} as any)
assert.equal(grantFor(Number(F.id)).status, 'ISSUED', 'stage 1 remains above X: 165m')
assert.equal(await cashRef(), 169_800_000, 'checkpoint 2 adds 15m cash settlement; reference = 169.8m')

// Stage 2: B 95m -> D 50m; basis 165m - 95m + 50m = 120m, still above X.
const D = item(50_000_000)
const child1 = Number(ex1.exchangeInvoiceId)
const ex2Lines = [{ saleItemId: lineId(child1, B), qty: 1 }]
const ex2Replacements = [{ variantId: D, qty: 1, unitPrice: 50_000_000, discount: 0, tax: 0 }]
const ex2Preview: any = await salesService.previewExchangeFunding({ invoiceId: child1, lines: ex2Lines, replacements: ex2Replacements, discountTransferOption: 'NO' } as any)
assert.equal(ex2Preview.ok, true, ex2Preview.error)
const ex2: any = await salesService.createExchange({
  userId, shiftId, invoiceId: child1, lines: ex2Lines, replacements: ex2Replacements,
  methodId: cash, discountTransferOption: 'NO', refundMode: 'STORE_CREDIT',
  expectedSettlementDiff: ex2Preview.effectiveDiff, expectedRewardClawback: ex2Preview.rewardClawback
} as any)
assert.equal(grantFor(Number(F.id)).status, 'ISSUED', 'stage 2 remains above X: 120m')
assert.equal(await cashRef(), 169_800_000, 'store-credit settlement is not physical cash')

// Stage 3: D 50m -> E 25m; basis 120m - 50m + 25m = 95m, now below X.
const E = item(25_000_000)
const child2 = Number(ex2.exchangeInvoiceId)
const ex3Lines = [{ saleItemId: lineId(child2, D), qty: 1 }]
const ex3Replacements = [{ variantId: E, qty: 1, unitPrice: 25_000_000, discount: 0, tax: 0 }]
const ex3Preview: any = await salesService.previewExchangeFunding({ invoiceId: child2, lines: ex3Lines, replacements: ex3Replacements, discountTransferOption: 'NO' } as any)
assert.equal(ex3Preview.ok, true, ex3Preview.error)
assert.equal(Number(ex3Preview.rewardClawback), 200_000)
const ex3: any = await salesService.createExchange({
  userId, shiftId, invoiceId: child2, lines: ex3Lines, replacements: ex3Replacements,
  methodId: cash, discountTransferOption: 'NO', refundMode: 'STORE_CREDIT',
  expectedSettlementDiff: ex3Preview.effectiveDiff, expectedRewardClawback: ex3Preview.rewardClawback
} as any)
const g3 = grantFor(Number(F.id))
assert.equal(g3.status, 'VOIDED', 'stage 3 falls below X: 95m')
assert.equal(Number(g3.voidBasisN), 95_000_000)
assert.equal(Number(g3.clawbackAmount), 200_000, 'only the consumed 200k is clawed back')
assert.equal(Number(g3.voidedUnusedAmount), 0, 'unspent 300k is transferred to a successor')
assert.equal(sql.prepare('SELECT status FROM "StoreCredit" WHERE id=?').get(Number(g0.storeCreditId)).status, 'CANCELED',
  'the original barcode must no longer be redeemable')
const successor = sql.prepare(
  "SELECT * FROM \"StoreCredit\" WHERE source='REWARD' AND returnId=? ORDER BY id DESC LIMIT 1"
).get(Number(ex3.returnId)) as any
assert.ok(successor, '300k unspent amount is represented by a successor barcode')
assert.equal(Number(successor.amount), 300_000)
assert.equal(successor.status, 'ACTIVE')
assert.equal(Number(successor.sourceInvoiceId), Number(F.id))
assert.equal(await cashRef(), 169_800_000, 'checkpoint 3 has no additional physical payment/refund')

// Trying the remaining 300k using the OLD barcode must fail; use the successor
// barcode only if business rules deliver it to the customer.
const blockedItem = item(300_000)
await assert.rejects(() => salesService.create({
  userId, shiftId,
  lines: [{ variantId: blockedItem, qty: 1, unitPrice: 300_000, discount: 0, tax: 0 }],
  storeCredits: [{ code: rewardCode, requestedAmount: 300_000 }], payments: []
} as any), /./, 'old canceled reward barcode cannot be spent')
assert.equal(Number((sql.prepare('SELECT usedAmount FROM "StoreCredit" WHERE id=?').get(Number(successor.id)) as any).usedAmount), 0,
  'rejecting the original code does not consume the successor')

// A separate zero-expiry MANUAL gift/credit card, used only partially.
const gift: any = await issueStoreCredit(db as any, {
  amount: 500_000, source: 'MANUAL', userId, status: 'ACTIVE', issuedAt: new Date(), days: null,
  multiUse: true, maxUses: 5, carryRemainder: true, restrictScope: 'ALL', note: 'RV6 non-expiring gift rehearsal'
} as any)
const giftItem = item(1_000_000)
await salesService.create({
  userId, shiftId,
  lines: [{ variantId: giftItem, qty: 1, unitPrice: 1_000_000, discount: 0, tax: 0 }],
  storeCredits: [{ code: gift.code, requestedAmount: 200_000 }],
  payments: [{ methodId: cash, amount: 800_000, destination: 'CASH' }]
} as any)
const giftAfter = sql.prepare('SELECT amount, usedAmount, status, expiresAt FROM "StoreCredit" WHERE id=?').get(Number(gift.id)) as any
assert.equal(giftAfter.expiresAt, null, 'gift/manager barcode has no expiry')
assert.equal(Number(giftAfter.usedAmount), 200_000)
assert.equal(Number(giftAfter.amount) - Number(giftAfter.usedAmount), 300_000)
assert.equal(giftAfter.status, 'PARTIALLY_USED')
assert.equal(await cashRef(), 170_600_000, 'checkpoint 4 adds 800k physical cash; reference = 170.6m')

// Split-credit exercise: two separate non-expiring credit barcodes fund one sale;
// only the 1.5m cash remainder increases the physical reference.
const shareA: any = await issueStoreCredit(db as any, {
  amount: 300_000, source: 'MANUAL', userId, status: 'ACTIVE', issuedAt: new Date(), days: null,
  multiUse: false, maxUses: 1, carryRemainder: true, restrictScope: 'ALL', note: 'RV6 split A'
} as any)
const shareB: any = await issueStoreCredit(db as any, {
  amount: 200_000, source: 'MANUAL', userId, status: 'ACTIVE', issuedAt: new Date(), days: null,
  multiUse: false, maxUses: 1, carryRemainder: true, restrictScope: 'ALL', note: 'RV6 split B'
} as any)
const splitItem = item(2_000_000)
await salesService.create({
  userId, shiftId,
  lines: [{ variantId: splitItem, qty: 1, unitPrice: 2_000_000, discount: 0, tax: 0 }],
  storeCredits: [
    { code: shareA.code, requestedAmount: 300_000 },
    { code: shareB.code, requestedAmount: 200_000 }
  ],
  payments: [{ methodId: cash, amount: 1_500_000, destination: 'CASH' }]
} as any)
assert.equal(Number((sql.prepare('SELECT usedAmount FROM "StoreCredit" WHERE id=?').get(Number(shareA.id)) as any).usedAmount), 300_000)
assert.equal(Number((sql.prepare('SELECT usedAmount FROM "StoreCredit" WHERE id=?').get(Number(shareB.id)) as any).usedAmount), 200_000)
assert.equal(await cashRef(), 172_100_000, 'checkpoint 5 adds only 1.5m cash from a 2m split-credit sale')

console.log('reward-v6-live-rehearsal: PASS — root + partial spend + 3 exchanges + threshold clawback + no-expiry/gift/split credit + physical references')
