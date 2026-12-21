/*
 * Independent reproduction for the remaining unchunked ProductVariant lookup
 * in exchange funding. The harness deliberately caps IN lists at the same 500
 * IDs used by reportIdChunks. The source-credit + 501-line scenario is built
 * through the real SalesService, then exchange preview is run with all 501 rows.
 * Current expected finding: preview fails on a direct, unchunked lookup.
 * This is separate from the historical-redemption preview/commit finding.
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-501-exchange-variant-chunk-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'isolated.sqlite')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const { DEFAULT_CREDIT_SETTINGS } = await import('../../src/shared/credit.ts')

const db = harnessClient(), seed = makeSeeder(db), sql = db.$harness.db
const userId = seed.user('501-line exchange source-credit chunk probe')
seed.creditSettings(DEFAULT_CREDIT_SETTINGS)
const category = seed.category('501-line source-credit category')
const product = seed.product('501-line source-credit products', category)
const sourceVariants = []
for (let i = 0; i < 501; i++) {
  const id = seed.variant(product, `source-${i + 1}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=5,salePrice=1000 WHERE id=?').run(id)
  sourceVariants.push(id)
}
const replacementProduct = seed.product('501-line replacement', category)
const replacementVariant = seed.variant(replacementProduct, 'replacement')
sql.prepare('UPDATE "ProductVariant" SET stock=5,salePrice=1000 WHERE id=?').run(replacementVariant)
const issued = await storeCreditService.issueManual({
  amount: 501_000,
  multiUse: true,
  maxUses: 5,
  days: 30,
  userId,
  managerPassword: DEFAULT_MANAGER_PASSWORD,
  note: 'isolated 501-line lookup probe'
})
const code = seed.one('SELECT code FROM "StoreCredit" WHERE id=?', issued.id).code
const sale = await salesService.create({
  userId,
  lines: sourceVariants.map((variantId) => ({ variantId, qty: 1, unitPrice: 1000, discount: 0, tax: 0 })),
  storeCredits: [{ code, requestedAmount: 501_000 }],
  payments: []
})
const items = seed.rows('SELECT id,variantId FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', sale.id)
assert.equal(items.length, 501)
assert.equal(Number(sale.storeCreditApplied), 501_000)

// Match the service's explicit 500-ID chunk contract. Transaction clients in
// this harness share the same delegate instance, so this guards the exact query.
const originalFindMany = db.productVariant.findMany.bind(db)
db.productVariant.findMany = async (args = {}) => {
  const ids = args?.where?.id?.in
  if (Array.isArray(ids) && ids.length > 500)
    throw new Error(`HARNESS_IN_LIMIT_500:${ids.length}`)
  return originalFindMany(args)
}

const before = {
  invoices: seed.count('SaleInvoice'),
  returns: seed.count('SaleReturn'),
  payments: seed.count('Payment'),
  credits: seed.count('StoreCredit'),
  stock: seed.rows('SELECT id,stock FROM "ProductVariant" ORDER BY id')
}
const preview = await salesService.previewExchangeFunding({
  invoiceId: Number(sale.id),
  lines: items.map((item) => ({ saleItemId: Number(item.id), qty: 1 })),
  replacements: [{ variantId: replacementVariant, qty: 1, unitPrice: 1000, discount: 0, tax: 0 }]
})
const after = {
  invoices: seed.count('SaleInvoice'),
  returns: seed.count('SaleReturn'),
  payments: seed.count('Payment'),
  credits: seed.count('StoreCredit'),
  stock: seed.rows('SELECT id,stock FROM "ProductVariant" ORDER BY id')
}
assert.equal(preview.ok, false)
assert.match(String(preview.error), /HARNESS_IN_LIMIT_500:501/)
assert.deepEqual(after, before, 'failed read-only preview must not mutate state')
console.log(JSON.stringify({
  verdict: 'FINDING_REPRODUCED',
  issue: 'exchange funding preview sends 501 source variant IDs through a direct, unchunked lookup',
  sourceLineCount: items.length,
  sourceCreditApplied: Number(sale.storeCreditApplied),
  previewError: preview.error,
  noMutation: true,
  relationToHistoricalRedemptionFinding: 'independent; no exchange chain or reversed redemption is involved'
}, null, 2))
await db.$disconnect?.()
