// Hell-chain case: reward 1m, spend 200k, void the grant with an upstream
// return (burning unused 800k), then at Stage 3 return the consumer invoice.
// Only the actually spent 200k must come back as ordinary source credit.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'mahak-v7-s3-spent-reward-return-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const db = harnessClient(), seed = makeSeeder(db), sql = db.$harness.db
const userId = seed.user('v7-stage3-spent-reward-return')
const shiftId = seed.insert('Shift', { name: 'v7-stage3-spent-reward-return', number: 9302, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'V7S3R-CASH', label: 'Cash', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 1_000_000 }))
const cat = seed.category('v7-stage3-spent-reward'), product = seed.product('v7-stage3-spent-reward', cat)
const item = (code: string, price: number) => { const id = seed.variant(product, code); sql.prepare('UPDATE "ProductVariant" SET stock=50,salePrice=? WHERE id=?').run(price,id); return id }
const A = item('source-a-30m', 30_000_000), B = item('source-b-70m', 70_000_000)
const root: any = await salesService.create({ userId, shiftId, lines: [
  { variantId: A, qty: 1, unitPrice: 30_000_000, discount: 0, tax: 0 },
  { variantId: B, qty: 1, unitPrice: 70_000_000, discount: 0, tax: 0 }
], payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }] } as any)
const grant: any = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(Number(root.id))
assert.ok(grant)
const reward: any = sql.prepare('SELECT * FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId))
assert.equal(Number(reward.amount), 1_000_000)
const purchased = item('consumer-500k', 500_000)
const consumer: any = await salesService.create({ userId, shiftId, lines: [{ variantId: purchased, qty: 1, unitPrice: 500_000, discount: 0, tax: 0 }], storeCredits: [{ code: String(reward.code), requestedAmount: 200_000 }], payments: [{ methodId: cash, amount: 300_000, destination: 'CASH' }] } as any)
const spent: any = sql.prepare('SELECT usedAmount,status FROM "StoreCredit" WHERE id=?').get(Number(reward.id))
assert.equal(Number(spent.usedAmount), 200_000)
assert.equal(Number(reward.amount) - Number(spent.usedAmount), 800_000)
assert.equal(spent.status, 'PARTIALLY_USED')

// Stage 2: return source merchandise, crossing below reward threshold.
const rootA: any = sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(Number(root.id), A)
const rootReturn: any = await salesService.createReturn({ userId, shiftId, invoiceId: Number(root.id), full: false, lines: [{ saleItemId: Number(rootA.id), qty: 1 }], refundMethod: 'CASH', refundAmount: 30_000_000 } as any)
const grantAfterVoid: any = sql.prepare('SELECT status,clawbackAmount,voidedUnusedAmount FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id))
assert.equal(grantAfterVoid.status, 'VOIDED')
assert.equal(Number(grantAfterVoid.clawbackAmount), 200_000, 'only spent 200k is clawed back')
assert.equal(Number(grantAfterVoid.voidedUnusedAmount), 800_000, 'unused 800k is burned')
assert.equal(Number(sql.prepare('SELECT COUNT(*) n FROM "StoreCredit" WHERE lineageId=? AND id<>?').get(Number(grant.lineageId), Number(reward.id)).n), 0, 'no reward successor for unused value')

// Stage 3: refund the consumer invoice which was partly paid with the now-void
// reward. Its spent share returns only as ordinary EXCHANGE credit.
const consumerLine: any = sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?').get(Number(consumer.id))
const consumerLines = [{ saleItemId: Number(consumerLine.id), qty: 1 }]
const settlementPreview: any = await salesService.previewReturnFunding({ invoiceId: Number(consumer.id), full: true, lines: consumerLines } as any)
assert.equal(Number(settlementPreview.fourLines.money), 300_000, 'Stage 3 preview shows only the actual 300k cash share under cash/card choices')
assert.equal(Number(settlementPreview.fourLines.barcode), 200_000, 'Stage 3 preview keeps 200k barcode restoration separate from payout')
const consumerReturn: any = await salesService.createReturn({ userId, shiftId, invoiceId: Number(consumer.id), full: true, lines: consumerLines, refundMethod: 'CASH' } as any)
const returnId = Number(consumerReturn.id ?? consumerReturn.returnId)
const ordinarySuccessor: any = sql.prepare("SELECT * FROM \"StoreCredit\" WHERE returnId=? AND source='EXCHANGE'").get(returnId)
assert.ok(ordinarySuccessor, 'Stage 3 should issue a successor credit for the settled, spent reward share')
assert.equal(Number(ordinarySuccessor.amount), 200_000, 'successor equals the 200k actually spent, not the full 1m grant')
assert.notEqual(Number(ordinarySuccessor.lineageId), Number(grant.lineageId), 'successor does not revive the voided reward lineage')
assert.equal(String(ordinarySuccessor.source), 'EXCHANGE', 'restoration is ordinary source credit, not reward credit')
assert.equal(Number(sql.prepare("SELECT COUNT(*) n FROM \"StoreCredit\" WHERE returnId=? AND source='REWARD'").get(returnId).n), 0, 'no reward barcode is reissued at Stage 3')
assert.equal(Number(sql.prepare('SELECT SUM(amount) n FROM "CreditReturnAllocation" WHERE returnId=? AND sourceCreditId=? AND creditRestored=1').get(returnId, Number(reward.id)).n), 200_000, 'allocation ledger restores only the spent 200k')
const returnSettlement: any = sql.prepare('SELECT refundAmount,refundStoreCreditAmount,refundMethod FROM "SaleReturn" WHERE id=?').get(returnId)
assert.equal(Number(returnSettlement.refundAmount), 300_000, 'stage 3 defaults to the actual cash-funded 300k without an explicit refundAmount input')
assert.equal(Number(ordinarySuccessor.amount) + Number(returnSettlement.refundAmount), 500_000, 'stage 3 accounts for the full 500k return value')
console.log('V7 Stage 3 spent-reward return PASS', JSON.stringify({ stage2: { clawback: 200_000, unusedBurned: 800_000 }, stage3: { previewMoney: Number(settlementPreview.fourLines.money), previewBarcode: Number(settlementPreview.fourLines.barcode), ordinarySuccessor: Number(ordinarySuccessor.amount), source: ordinarySuccessor.source, rewardSuccessors: 0, cashRefund: 300_000 } }))
await db.$disconnect?.()
