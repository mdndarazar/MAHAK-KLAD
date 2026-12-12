/**
 * Multi-line CARD_TO_CARD regression coverage using the real SalesService and
 * an isolated SQLite harness. The UI stale-callback guard is in
 * fix-c2c-stale-customer-details-callback.mjs.
 *
 * Run: node --import ./test/harness/register.mjs tests/audit-fixes/deep-e2e-c2c-multiline-return-exchange.mjs
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-c2c-multiline-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('C2C multi-line regression')
const today = toJalaliDate(new Date())
const shiftId = seed.insert('Shift', { name: 'C2C multi-line', number: 1, dayJalali: today, openedAt: Date.now() - 3_600_000, userId })
const cash = seed.insert('PaymentMethod', { key: 'C2CMR-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'C2CMR-CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
const categoryId = seed.category('C2C multi-line regression')
let seq = 0
const prices = new Map()
function variant(price) {
  const name = `کالای آزمون ${++seq}`
  const productId = seed.product(name, categoryId)
  const id = seed.variant(productId, name)
  sql.prepare('UPDATE "ProductVariant" SET stock=30,salePrice=? WHERE id=?').run(price, id)
  prices.set(id, price)
  return id
}
const a = variant(900_000)
const b = variant(600_000)
const c = variant(500_000)
const replacement = variant(1_200_000)
const customer = {
  customerFullName: 'آرمان رضایی',
  customerPhone: '۰۹۱۲۳۴۵۶۷۸۹',
  customerCardNumber: '۶۰۳۷۹۹۱۲۳۴۵۶۷۸۹۳',
  customerAccountNo: '۱۲۳۴۵۶'
}
const makeSale = (lines, payments) => salesService.create({
  userId,
  shiftId,
  lines: lines.map(({ id, qty = 1 }) => ({ variantId: id, qty, unitPrice: prices.get(id), discount: 0, tax: 0 })),
  payments
})
const itemsOf = (invoiceId) => seed.rows('SELECT id,variantId,qty FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', invoiceId)
async function assertTransfer(result, expectedAmount, label) {
  assert.ok(result.cardTransfer, `${label}: transfer exists`)
  const row = await db.cardTransferRequest.findUnique({ where: { id: Number(result.cardTransfer.id) } })
  assert.equal(Number(row.amount), expectedAmount, `${label}: amount`)
  assert.equal(row.customerFullName, 'آرمان رضایی', `${label}: name saved`)
  assert.equal(row.customerPhone, '09123456789', `${label}: Persian phone normalized and saved`)
  assert.equal(row.customerAccountNo, '123456', `${label}: account normalized and saved`)
}

test('single item control: full details survive C2C return', async () => {
  const invoice = await makeSale([{ id: a }], [{ methodId: cash, amount: 900_000, destination: 'CASH' }])
  const item = itemsOf(invoice.id)[0]
  const result = await salesService.createReturn({
    userId, shiftId, invoiceId: invoice.id, full: true,
    lines: [{ saleItemId: Number(item.id), qty: 1 }],
    refundDecision: 'METHOD', refundMethod: 'CARD_TO_CARD', refundAmount: 900_000,
    ...customer
  })
  await assertTransfer(result, 900_000, 'single item')
})

test('reported case: two-item invoice, one returned item, C2C details preserved', async () => {
  const invoice = await makeSale([{ id: a }, { id: b }], [{ methodId: card, amount: 1_500_000, destination: 'CARD' }])
  const item = itemsOf(invoice.id)[0]
  const result = await salesService.createReturn({
    userId, shiftId, invoiceId: invoice.id, full: false,
    lines: [{ saleItemId: Number(item.id), qty: 1 }],
    refundDecision: 'METHOD', refundMethod: 'CARD_TO_CARD', refundAmount: 900_000,
    ...customer
  })
  await assertTransfer(result, 900_000, 'two-item, one returned')
})

test('two-item invoice, both items returned together', async () => {
  const invoice = await makeSale([{ id: a }, { id: b }], [{ methodId: cash, amount: 1_500_000, destination: 'CASH' }])
  const items = itemsOf(invoice.id)
  const result = await salesService.createReturn({
    userId, shiftId, invoiceId: invoice.id, full: true,
    lines: items.map((item) => ({ saleItemId: Number(item.id), qty: 1 })),
    refundDecision: 'METHOD', refundMethod: 'CARD_TO_CARD', refundAmount: 1_500_000,
    ...customer
  })
  await assertTransfer(result, 1_500_000, 'two-item, both returned')
})

test('multi-quantity line, partial quantity returned', async () => {
  const invoice = await makeSale([{ id: c, qty: 2 }], [{ methodId: cash, amount: 1_000_000, destination: 'CASH' }])
  const item = itemsOf(invoice.id)[0]
  const result = await salesService.createReturn({
    userId, shiftId, invoiceId: invoice.id, full: false,
    lines: [{ saleItemId: Number(item.id), qty: 1 }],
    refundDecision: 'METHOD', refundMethod: 'CARD_TO_CARD', refundAmount: 500_000,
    ...customer
  })
  await assertTransfer(result, 500_000, 'partial quantity')
})

test('mixed cash/card source payment, one line returned by C2C', async () => {
  const invoice = await makeSale([{ id: a }, { id: b }], [
    { methodId: cash, amount: 500_000, destination: 'CASH' },
    { methodId: card, amount: 1_000_000, destination: 'CARD' }
  ])
  const item = itemsOf(invoice.id)[1]
  const result = await salesService.createReturn({
    userId, shiftId, invoiceId: invoice.id, full: false,
    lines: [{ saleItemId: Number(item.id), qty: 1 }],
    refundDecision: 'METHOD', refundMethod: 'CARD_TO_CARD', refundAmount: 600_000,
    ...customer
  })
  await assertTransfer(result, 600_000, 'mixed source tender')
})

test('multi-item exchange with negative delta, C2C details preserved', async () => {
  const invoice = await makeSale([{ id: a }, { id: b }], [{ methodId: cash, amount: 1_500_000, destination: 'CASH' }])
  const items = itemsOf(invoice.id)
  const result = await salesService.createExchange({
    userId, shiftId, invoiceId: invoice.id,
    lines: items.map((item) => ({ saleItemId: Number(item.id), qty: 1 })),
    replacements: [{ variantId: replacement, qty: 1, unitPrice: prices.get(replacement), discount: 0, tax: 0 }],
    refundMode: 'CARD_TO_CARD', exchangeSettlementDecision: 'METHOD',
    idempotencyKey: 'c2c-multi-line-exchange-regression',
    ...customer
  })
  await assertTransfer(result, 300_000, 'multi-item exchange')
})

console.log(`C2C multi-line return/exchange integration: ${6} scenarios; isolated DB=${process.env.HARNESS_DB}`)
