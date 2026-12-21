/** Server-side regression: a return cannot silently default to NONE. */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-refund-choice-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('refund-choice-cashier')
const today = toJalaliDate(new Date())
const shiftId = seed.insert('Shift', { name: 'refund-choice', number: 1, dayJalali: today, openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'RF-CHOICE-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const categoryId = seed.category('refund-choice')
const productId = seed.product('refund-choice-item', categoryId)
const variantId = seed.variant(productId)
sql.prepare('UPDATE "ProductVariant" SET stock=10, salePrice=100000 WHERE id=?').run(variantId)
const sale = await salesService.create({
  userId, shiftId,
  lines: [{ variantId, qty: 1, unitPrice: 100_000, discount: 0, tax: 0 }],
  payments: [{ methodId: cash, amount: 100_000, destination: 'CASH' }]
})
const item = seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?', sale.id)
const before = {
  returns: seed.count('SaleReturn'),
  invoices: seed.count('SaleInvoice'),
  stock: Number(seed.one('SELECT stock FROM "ProductVariant" WHERE id=?', variantId).stock),
  cashMoves: seed.count('CashMovement')
}
let missingChoice
try {
  await salesService.createReturn({
    invoiceId: sale.id, full: true, lines: [{ saleItemId: item.id, qty: 1 }], userId
  })
} catch (error) { missingChoice = error }
assert.ok(missingChoice?.isBusinessError, 'missing refund choice must be a business rejection')
assert.match(String(missingChoice.message), /روش بازپرداخت را صریح انتخاب کند/)
const stateAfterMissing = {
  returns: seed.count('SaleReturn'),
  invoices: seed.count('SaleInvoice'),
  stock: Number(seed.one('SELECT stock FROM "ProductVariant" WHERE id=?', variantId).stock),
  cashMoves: seed.count('CashMovement')
}
assert.deepEqual(stateAfterMissing, before, 'rejection is before every return/invoice/stock/cash mutation')

let unselectedChoice
try {
  await salesService.createReturn({
    invoiceId: sale.id, full: true, lines: [{ saleItemId: item.id, qty: 1 }],
    refundDecision: 'UNSELECTED', userId
  })
} catch (error) { unselectedChoice = error }
assert.ok(unselectedChoice?.isBusinessError, 'explicit UNSELECTED must also be rejected')
assert.match(String(unselectedChoice.message), /روش بازپرداخت را صریح انتخاب کند/)
assert.deepEqual({
  returns: seed.count('SaleReturn'),
  invoices: seed.count('SaleInvoice'),
  stock: Number(seed.one('SELECT stock FROM "ProductVariant" WHERE id=?', variantId).stock),
  cashMoves: seed.count('CashMovement')
}, before, 'explicit UNSELECTED rejection is mutation-free too')

const acceptedCash = await salesService.createReturn({
  invoiceId: sale.id, full: true, lines: [{ saleItemId: item.id, qty: 1 }],
  refundMethod: 'CASH', refundDecision: 'METHOD', userId
})
assert.ok(acceptedCash?.id, 'explicit selected CASH method commits')
assert.equal(seed.count('SaleReturn'), before.returns + 1)
assert.equal(Number(seed.one('SELECT stock FROM "ProductVariant" WHERE id=?', variantId).stock), before.stock + 1)
assert.equal(seed.count('CashMovement'), before.cashMoves + 1, 'selected CASH is recorded as a refund movement')
console.log('PASS: missing method rejected without mutation; explicit CASH selection commits and records the payout')
