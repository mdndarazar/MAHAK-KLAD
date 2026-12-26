import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'zero-cash-400k-refund-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'isolated.sqlite')

const [
  { harnessClient }, { makeSeeder }, { salesService }, { storeCreditService },
  { runWithTerminalNumber }, { toJalaliDate }, { DEFAULT_MANAGER_PASSWORD }
] = await Promise.all([
  import('../../test/harness/stubs/prismaClient.mjs'),
  import('../../test/harness/seed.mjs'),
  import('../../src/main/services/SalesService.ts'),
  import('../../src/main/services/StoreCreditService.ts'),
  import('../../src/main/services/locks/callContext.ts'),
  import('../../src/shared/jalali.ts'),
  import('../../src/shared/receipt.ts')
])

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (value) => Number(value ?? 0)
const userId = seed.user('zero-cash 400k return guard')
const shiftId = seed.insert('Shift', {
  name: 'zero-cash 400k guard', number: 40400, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId
})
const cashId = seed.insert('PaymentMethod', { key: 'ZC400-CASH', label: 'Cash', kind: 'CASH', isActive: 1, sortOrder: 1 })
const categoryId = seed.category('zero-cash 400k category')
const at = (work) => runWithTerminalNumber(7, work)

function makeVariant(name, price) {
  const productId = seed.product(name, categoryId)
  const variantId = seed.variant(productId, name)
  sql.prepare('UPDATE "ProductVariant" SET stock=20,salePrice=? WHERE id=?').run(price, variantId)
  return variantId
}
const line = (variantId, unitPrice) => ({ variantId, qty: 1, unitPrice, discount: 0, tax: 0 })
const counts = () => ({
  invoices: seed.count('SaleInvoice'), returns: seed.count('SaleReturn'),
  payments: seed.count('Payment'), cashMovements: seed.count('CashMovement'),
  credits: seed.count('StoreCredit'), redemptions: seed.count('StoreCreditRedemption'),
  stock: seed.rows('SELECT id,stock FROM ProductVariant ORDER BY id')
})

const initial = await storeCreditService.issueManual({
  amount: 400_000, multiUse: false, carryRemainder: true, days: 30, restrictScope: 'ALL',
  userId, managerPassword: DEFAULT_MANAGER_PASSWORD, note: '400k all-credit zero-cash scenario'
})
const initialCode = seed.one('SELECT code FROM StoreCredit WHERE id=?', initial.id).code
const originalVariant = makeVariant('400k original item', 400_000)
const originalSale = await at(() => salesService.create({
  userId, shiftId, lines: [line(originalVariant, 400_000)],
  storeCredits: [{ code: initialCode, requestedAmount: 400_000 }], payments: []
}))
assert.equal(n(originalSale.storeCreditApplied), 400_000)
assert.equal(n(originalSale.paidTotal), 400_000)
const originalItem = seed.one('SELECT id,variantId,lineTotal FROM SaleInvoiceItem WHERE invoiceId=?', originalSale.id)

async function assertCashRefundIsRejected(invoiceId, item, label) {
  const preview = await salesService.previewReturnFunding({ invoiceId, lines: [{ saleItemId: n(item.id), qty: 1 }] })
  assert.equal(preview.ok, true, `${label}: ${preview.error ?? ''}`)
  assert.equal(n(preview.returnTotal), 400_000, `${label}: returned value`)
  assert.equal(n(preview.fourLines?.barcode), 400_000, `${label}: source-credit share`)
  assert.equal(n(preview.fourLines?.money), 0, `${label}: cash share is zero`)
  const before = counts()
  await assert.rejects(() => at(() => salesService.createReturn({
    userId, shiftId, invoiceId, full: true, lines: [{ saleItemId: n(item.id), qty: 1 }],
    refundDecision: 'METHOD', refundMethod: 'CASH', refundAmount: 400_000,
    refundNote: `${label}: attempt to pay credit share in cash`
  })), /سهم نقدی|وجه واقعی|اعتبار|نقدی|بازپرداخت/)
  assert.deepEqual(counts(), before, `${label}: rejected cash selection causes no ledger, payment, credit, or stock mutation`)
  return preview
}

// Ordinary fully credit-funded invoice: 400k barcode, zero cash; CASH must not
// convert the source-credit share into a physical cash refund.
const ordinaryPreview = await assertCashRefundIsRejected(originalSale.id, originalItem, 'ordinary return')
const ordinaryReturn = await at(() => salesService.createReturn({
  userId, shiftId, invoiceId: originalSale.id, full: true,
  lines: [{ saleItemId: n(originalItem.id), qty: 1 }],
  refundDecision: 'METHOD', refundMethod: 'STORE_CREDIT', refundAmount: 0,
  refundNote: 'restore the original 400k credit, no cash'
}))
assert.equal(n(ordinaryReturn.sourceCreditRestoredAmount), 400_000)
assert.equal(n(ordinaryReturn.refundAmount), 0)
const successor = seed.one('SELECT id,code,amount,source,usedAmount FROM StoreCredit WHERE returnId=? ORDER BY id DESC LIMIT 1', ordinaryReturn.id)
assert.ok(successor)
assert.equal(n(successor.amount), 400_000)
assert.equal(n(successor.usedAmount), 0)

// Chained case: redeem the returned successor, exchange that item for an equal
// replacement (EXCHANGE_CREDIT only), then attempt CASH against the child return.
const successorVariant = makeVariant('400k successor purchase', 400_000)
const chainedSale = await at(() => salesService.create({
  userId, shiftId, lines: [line(successorVariant, 400_000)],
  storeCredits: [{ code: successor.code, requestedAmount: 400_000 }], payments: []
}))
assert.equal(n(chainedSale.storeCreditApplied), 400_000)
const chainedItem = seed.one('SELECT id,variantId,lineTotal FROM SaleInvoiceItem WHERE invoiceId=?', chainedSale.id)
const replacementVariant = makeVariant('400k exchange replacement', 400_000)
const exchangeLines = [{ saleItemId: n(chainedItem.id), qty: 1 }]
const replacements = [line(replacementVariant, 400_000)]
const exchangePreview = await salesService.previewExchangeFunding({
  invoiceId: chainedSale.id, lines: exchangeLines, replacements, discountTransferOption: 'NO'
})
assert.equal(exchangePreview.ok, true, exchangePreview.error)
assert.equal(n(exchangePreview.effectiveDiff), 0)
const exchange = await at(() => salesService.createExchange({
  userId, shiftId, invoiceId: chainedSale.id, lines: exchangeLines, replacements,
  discountTransferOption: 'NO', expectedSettlementDiff: 0,
  expectedDiscountTransferAmount: n(exchangePreview.discountTransfer?.selectedAmount ?? 0),
  expectedRewardClawback: n(exchangePreview.rewardClawback)
}))
assert.equal(n(exchange.diff), 0)
const childItem = seed.one('SELECT id,variantId,lineTotal FROM SaleInvoiceItem WHERE invoiceId=?', exchange.exchangeInvoiceId)
const childPreview = await assertCashRefundIsRejected(exchange.exchangeInvoiceId, childItem, 'exchange-child return')
const childReturn = await at(() => salesService.createReturn({
  userId, shiftId, invoiceId: exchange.exchangeInvoiceId, full: true,
  lines: [{ saleItemId: n(childItem.id), qty: 1 }],
  refundDecision: 'METHOD', refundMethod: 'STORE_CREDIT', refundAmount: 0,
  refundNote: 'EXCHANGE_CREDIT child return; no cash'
}))
assert.equal(n(childReturn.sourceCreditRestoredAmount), 400_000)
assert.equal(n(childReturn.refundAmount), 0)
assert.equal(n(seed.one('SELECT COUNT(*) AS c FROM CashMovement').c), 0, 'zero-cash ordinary and chained cases never move physical cash')

console.log(JSON.stringify({
  verdict: 'PASS', isolatedDatabase: true,
  ordinary: { total: n(ordinaryPreview.returnTotal), barcode: n(ordinaryPreview.fourLines?.barcode), cash: n(ordinaryPreview.fourLines?.money), cashChoice: 'rejected', creditReturn: n(ordinaryReturn.sourceCreditRestoredAmount) },
  exchangeChain: { sourceSaleCredit: n(chainedSale.storeCreditApplied), exchangeDiff: n(exchange.diff), child: { total: n(childPreview.returnTotal), barcode: n(childPreview.fourLines?.barcode), cash: n(childPreview.fourLines?.money), cashChoice: 'rejected', creditReturn: n(childReturn.sourceCreditRestoredAmount) } },
  cashMovements: n(seed.one('SELECT COUNT(*) AS c FROM CashMovement').c)
}, null, 2))
await db.$disconnect?.()
