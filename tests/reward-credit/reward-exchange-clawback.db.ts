// Exchange reward-clawback integration: x offsets a real-money refund, or is received as a separate tender without inflating the exchange invoice payment.
// node --import ./test/harness/register.mjs tests/reward-credit/reward-exchange-clawback.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-exchange-clawback-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-exchange-clawback')
const shiftId = seed.insert('Shift', { name: 'reward-exchange-clawback', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'X-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 }))
const cat = seed.category('reward-ex-clawback')
const product = seed.product('reward-ex-clawback', cat)
let serial = 0
const variant = (price: number) => {
  const id = seed.variant(product, `x-${++serial}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=100, salePrice=? WHERE id=?').run(price, id)
  return id
}
async function issuedSpentChain(tag: string) {
  const A = variant(30_000_000), B = variant(70_000_000), replacement = variant(10_000_000)
  const F: any = await salesService.create({
    userId, shiftId,
    lines: [
      { variantId: A, qty: 1, unitPrice: 30_000_000, discount: 0, tax: 0 },
      { variantId: B, qty: 1, unitPrice: 70_000_000, discount: 0, tax: 0 }
    ], payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }]
  } as any)
  const grant: any = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id)
  assert.equal(grant.status, 'ISSUED', `${tag}: reward issued`)
  const code = String((sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any).code)
  const spendVariant = variant(5_000_000)
  await salesService.create({
    userId, shiftId,
    lines: [{ variantId: spendVariant, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
    storeCredits: [{ code, requestedAmount: 500_000 }],
    payments: [{ methodId: cash, amount: 4_500_000, destination: 'CASH' }]
  } as any)
  const line = Number((sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(F.id, A) as any).id)
  return { F, A, replacement, line, grant }
}

// X=500,000 is netted from the 20,000,000 backed refund; no extra cash movement and no fake invoice payment.
{
  const { F, replacement, line, grant } = await issuedSpentChain('refund-offset')
  const preview: any = await salesService.previewExchangeFunding({
    invoiceId: F.id, lines: [{ saleItemId: line, qty: 1 }],
    replacements: [{ variantId: replacement, qty: 1, unitPrice: 10_000_000, discount: 0, tax: 0 }],
    discountTransferOption: 'NO'
  } as any)
  assert.equal(preview.ok, true, preview.error)
  assert.equal(Number(preview.rewardClawback), 500_000, 'preview includes spent reward x')
  const beforeCash = Number((sql.prepare("SELECT COALESCE(SUM(amount),0) AS n FROM \"CashMovement\" WHERE type='EXCHANGE_REFUND'").get() as any).n)
  const ex: any = await salesService.createExchange({
    userId, shiftId, invoiceId: F.id, lines: [{ saleItemId: line, qty: 1 }],
    replacements: [{ variantId: replacement, qty: 1, unitPrice: 10_000_000, discount: 0, tax: 0 }],
    discountTransferOption: 'NO', expectedSettlementDiff: preview.effectiveDiff,
    expectedRewardClawback: preview.rewardClawback, refundMode: 'CASH'
  } as any)
  const grantAfter: any = sql.prepare('SELECT status, clawbackAmount FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id))
  assert.equal(grantAfter.status, 'VOIDED')
  assert.equal(Number(grantAfter.clawbackAmount), 500_000)
  const ledger: any = sql.prepare('SELECT clawbackAmount, offsetFromRefund, customerPaidCash, customerPaidCard FROM "RewardClawbackPayment" WHERE grantId=?').get(Number(grant.id))
  assert.equal(Number(ledger.clawbackAmount), 500_000)
  assert.equal(Number(ledger.offsetFromRefund), 500_000)
  assert.equal(Number(ledger.customerPaidCash), 0)
  assert.equal(Number(ledger.customerPaidCard), 0)
  const ret: any = sql.prepare('SELECT refundAmount FROM "SaleReturn" ORDER BY id DESC LIMIT 1').get()
  assert.equal(Number(ret.refundAmount), 19_500_000, 'SaleReturn stores the x-net refund')
  const afterCash = Number((sql.prepare("SELECT COALESCE(SUM(amount),0) AS n FROM \"CashMovement\" WHERE type='EXCHANGE_REFUND'").get() as any).n)
  assert.equal(afterCash - beforeCash, 19_500_000, 'cash refund is reduced by x exactly once')
}

// When the x is larger than the backed refund, only the remainder is collected separately.
{
  const A = variant(300_000), B = variant(99_700_000), replacement = variant(100_000)
  const F: any = await salesService.create({
    userId, shiftId,
    lines: [
      { variantId: A, qty: 1, unitPrice: 300_000, discount: 0, tax: 0 },
      { variantId: B, qty: 1, unitPrice: 99_700_000, discount: 0, tax: 0 }
    ], payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }]
  } as any)
  const grant: any = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id)
  const code = String((sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any).code)
  const spendItem = variant(5_000_000)
  await salesService.create({
    userId, shiftId,
    lines: [{ variantId: spendItem, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
    storeCredits: [{ code, requestedAmount: 500_000 }],
    payments: [{ methodId: cash, amount: 4_500_000, destination: 'CASH' }]
  } as any)
  const line = Number((sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(F.id, A) as any).id)
  const preview: any = await salesService.previewExchangeFunding({
    invoiceId: F.id, lines: [{ saleItemId: line, qty: 1 }],
    replacements: [{ variantId: replacement, qty: 1, unitPrice: 100_000, discount: 0, tax: 0 }],
    discountTransferOption: 'NO'
  } as any)
  assert.equal(preview.ok, true, preview.error)
  assert.equal(Number(preview.rewardClawback), 500_000)
  const ex: any = await salesService.createExchange({
    userId, shiftId, invoiceId: F.id, lines: [{ saleItemId: line, qty: 1 }],
    replacements: [{ variantId: replacement, qty: 1, unitPrice: 100_000, discount: 0, tax: 0 }],
    discountTransferOption: 'NO', expectedSettlementDiff: preview.effectiveDiff,
    expectedRewardClawback: preview.rewardClawback, rewardClawbackCash: 200_000, rewardClawbackCard: 100_000
  } as any)
  const ledger: any = sql.prepare('SELECT clawbackAmount, offsetFromRefund, customerPaidCash, customerPaidCard FROM "RewardClawbackPayment" WHERE grantId=?').get(Number(grant.id))
  assert.equal(Number(ledger.clawbackAmount), 500_000)
  assert.equal(Number(ledger.offsetFromRefund), 200_000)
  assert.equal(Number(ledger.customerPaidCash), 200_000)
  assert.equal(Number(ledger.customerPaidCard), 100_000)
  const cashIn = sql.prepare("SELECT amount FROM \"CashMovement\" WHERE refType='RewardClawbackPayment' AND refId=?").get(Number(ex.returnId)) as any
  assert.equal(Number(cashIn.amount), 200_000, 'only cash share enters the drawer')
}

// Stale/malicious expected x or underpaid direct difference must reject atomically.
{
  const { F, replacement, line, grant } = await issuedSpentChain('reject')
  const beforeReturns = Number((sql.prepare('SELECT COUNT(*) AS n FROM "SaleReturn"').get() as any).n)
  const preview: any = await salesService.previewExchangeFunding({
    invoiceId: F.id, lines: [{ saleItemId: line, qty: 1 }],
    replacements: [{ variantId: replacement, qty: 1, unitPrice: 10_000_000, discount: 0, tax: 0 }],
    discountTransferOption: 'NO'
  } as any)
  assert.equal(preview.ok, true, preview.error)
  await assert.rejects(() => salesService.createExchange({
    userId, shiftId, invoiceId: F.id, lines: [{ saleItemId: line, qty: 1 }],
    replacements: [{ variantId: replacement, qty: 1, unitPrice: 10_000_000, discount: 0, tax: 0 }],
    discountTransferOption: 'NO', expectedSettlementDiff: preview.effectiveDiff,
    expectedRewardClawback: preview.rewardClawback, rewardClawbackCash: 1, refundMode: 'CASH'
  } as any), /باید دقیقاً ۰ ریال نقد\/کارت ثبت شود/)
  await assert.rejects(() => salesService.createExchange({
    userId, shiftId, invoiceId: F.id, lines: [{ saleItemId: line, qty: 1 }],
    replacements: [{ variantId: replacement, qty: 1, unitPrice: 10_000_000, discount: 0, tax: 0 }],
    discountTransferOption: 'NO', expectedSettlementDiff: preview.effectiveDiff,
    expectedRewardClawback: preview.rewardClawback, rewardClawbackCash: 0.5, refundMode: 'CASH'
  } as any), /عدد صحیح ریالیِ نامنفی/)
  assert.equal(Number((sql.prepare('SELECT COUNT(*) AS n FROM "SaleReturn"').get() as any).n), beforeReturns, 'invalid collection rolled back return row')
  await assert.rejects(() => salesService.createExchange({
    userId, shiftId, invoiceId: F.id, lines: [{ saleItemId: line, qty: 1 }],
    replacements: [{ variantId: replacement, qty: 1, unitPrice: 10_000_000, discount: 0, tax: 0 }],
    discountTransferOption: 'NO', expectedSettlementDiff: preview.effectiveDiff,
    expectedRewardClawback: 0, refundMode: 'CASH'
  } as any), /مبلغ تسویهٔ پاداش از زمان پیش‌نمایش تغییر کرده است/)
  assert.equal(Number((sql.prepare('SELECT COUNT(*) AS n FROM "SaleReturn"').get() as any).n), beforeReturns, 'stale preview rolled back return row')
  const stillIssued: any = sql.prepare('SELECT status FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id))
  assert.equal(stillIssued.status, 'ISSUED')
}

console.log('Exchange reward-clawback DB cases passed')
