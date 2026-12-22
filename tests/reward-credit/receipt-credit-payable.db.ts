// Verify the persisted invoice's actual credit redemption reaches the printed receipt without changing ledger totals.
// node --import ./test/harness/register.mjs tests/reward-credit/receipt-credit-payable.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-receipt-credit-payable-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { issueStoreCredit } = await import('../../src/main/services/StoreCreditService.ts')
const { printService } = await import('../../src/main/services/PrintService.ts')
const { receiptHtml } = await import('../../src/main/print/templates.ts')
const { money, toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('receipt-credit-payable')
const shiftId = seed.insert('Shift', { name: 'receipt-credit-payable', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'RCP-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const category = seed.category('receipt-credit-payable')
const product = seed.product('receipt-credit-payable', category)
const variantId = seed.variant(product, 'receipt-credit-payable-item')
sql.prepare('UPDATE "ProductVariant" SET stock=10,salePrice=? WHERE id=?').run(5_000_000, variantId)
const credit = await issueStoreCredit(db as any, {
  amount: 2_000_000, source: 'MANUAL', userId, status: 'ACTIVE', issuedAt: new Date(), days: null,
  multiUse: false, maxUses: 1, carryRemainder: true, restrictScope: 'ALL', note: 'receipt credit payable test'
} as any)
const sale: any = await salesService.create({
  userId, shiftId,
  lines: [{ variantId, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
  storeCredits: [{ code: credit.code, requestedAmount: 2_000_000 }],
  payments: [{ methodId: cash, amount: 3_000_000, destination: 'CASH' }]
} as any)
const persisted = sql.prepare('SELECT grandTotal,paidTotal FROM "SaleInvoice" WHERE id=?').get(Number(sale.id)) as any
assert.equal(Number(persisted.grandTotal), 5_000_000)
assert.equal(Number(persisted.paidTotal), 5_000_000)

const receipt = await printService.receiptDataFor(Number(sale.id))
assert.equal(receipt.grandTotal, 5_000_000, 'the recorded invoice total is preserved')
assert.equal(receipt.storeCreditApplied, 2_000_000, 'credit is derived from persisted, non-voided credit tender rows')
assert.equal(receipt.paidTotal, 5_000_000, 'ledger paid total is not rewritten for display')
assert.equal(receipt.remaining, 0, 'no balance is introduced by the receipt-only calculation')
const html = receiptHtml(receipt)
assert.ok(html.includes('جمع کل فاکتور'))
assert.ok(html.includes(money(5_000_000)))
assert.ok(html.includes(money(2_000_000)))
assert.ok(html.includes('قابل پرداخت پس از کسر اعتبار'))
assert.ok(html.includes(money(3_000_000)))
console.log('receipt-credit-payable.db: PASS')
await db.$disconnect?.()
