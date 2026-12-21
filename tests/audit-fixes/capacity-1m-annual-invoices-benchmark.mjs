/*
 * Capacity benchmark for 1,000,000 invoices/year.
 *
 * Measures (a) real sequential SalesService.create throughput for a one-line cash
 * sale, then (b) whether the harness DB schema can hold exactly 1M invoice rows
 * with one item and one payment each, and (c) bounded list/report query latency.
 * Bulk rows are synthetic SQL inserts, not SalesService transactions; the report
 * must keep that distinction. All files live in a temporary directory outside Git.
 * Override with CAPACITY_TOTAL and CAPACITY_SERVICE_SAMPLES only for probes.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'

const TOTAL = Number(process.env.CAPACITY_TOTAL ?? 1_000_000)
const SERVICE_SAMPLES = Number(process.env.CAPACITY_SERVICE_SAMPLES ?? 500)
assert.equal(TOTAL, 1_000_000, 'canonical benchmark is exactly one million invoices')
assert.ok(SERVICE_SAMPLES > 0 && SERVICE_SAMPLES < TOTAL)
const dir = mkdtempSync(join(tmpdir(), 'mahak-capacity-million-invoices-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'capacity.sqlite')
const [{ harnessClient }, { makeSeeder }, { salesService }, { toJalaliDate }] = await Promise.all([
  import('../../test/harness/stubs/prismaClient.mjs'),
  import('../../test/harness/seed.mjs'),
  import('../../src/main/services/SalesService.ts'),
  import('../../src/shared/jalali.ts')
])
const db = harnessClient(), seed = makeSeeder(db), sql = db.$harness.db
const userId = seed.user('annual million invoice capacity benchmark')
const category = seed.category('capacity benchmark')
const product = seed.product('capacity benchmark product', category)
const variantId = seed.variant(product, 'one-line SKU')
sql.prepare('UPDATE "ProductVariant" SET stock=?,salePrice=? WHERE id=?').run(TOTAL + 10, 1000, variantId)
const methodId = seed.insert('PaymentMethod', { key: 'CAPACITY-MILLION-CASH', label: 'Capacity cash', kind: 'CASH', isActive: 1, sortOrder: 1 })

// Real application service path: every sample creates invoice, item, payment,
// inventory movement, and service audit using normal SalesService behavior.
const serviceStart = performance.now()
for (let i = 0; i < SERVICE_SAMPLES; i++) {
  await salesService.create({
    userId,
    lines: [{ variantId, qty: 1, unitPrice: 1000, discount: 0, tax: 0 }],
    payments: [{ methodId, amount: 1000, destination: 'CASH' }]
  })
}
const serviceMs = performance.now() - serviceStart
const serviceRows = seed.count('SaleInvoice')
assert.equal(serviceRows, SERVICE_SAMPLES)

// Add the remaining records in bounded batches. One invoice, one item and one
// cash payment per row is a deliberately simple, low-cardinality workload.
// This validates the actual SQLite schema/index/storage volume, not every
// service-side audit/stock/custody side effect of 1M calls.
const startDate = new Date(2026, 2, 21, 12, 0, 0) // beginning of Jalali 1405
const epoch = startDate.getTime()
const invoiceInsert = db.$harness.db.prepare(`INSERT INTO "SaleInvoice"
  (receiptNo, issuedAt, issuedAtJalali, status, orderType, goodsTotal, grandTotal, paidTotal, userId, shiftId, deductInventory)
  VALUES (?, ?, ?, 'SETTLED', 'INTERNAL', 1000, 1000, 1000, ?, ?, 1)`)
const itemInsert = db.$harness.db.prepare(`INSERT INTO "SaleInvoiceItem"
  (invoiceId, variantId, variantName, qty, unitPrice, discount, tax, lineTotal)
  VALUES (?, ?, 'one-line SKU', 1, 1000, 0, 0, 1000)`)
const paymentInsert = db.$harness.db.prepare(`INSERT INTO "Payment"
  (invoiceId, methodId, amount, paidAt, createdAt, createdByUserId, createdShiftId, kind, seq)
  VALUES (?, ?, 1000, ?, ?, ?, ?, 'CASH', 1)`)
const bulkStart = performance.now()
let inserted = 0
for (let first = SERVICE_SAMPLES; first < TOTAL; first += 10_000) {
  const last = Math.min(TOTAL, first + 10_000)
  db.$harness.db.exec('BEGIN IMMEDIATE')
  try {
    for (let i = first; i < last; i++) {
      const dayIndex = Math.floor((i * 365) / TOTAL)
      const at = epoch + dayIndex * 86_400_000 + (i % 3_600) * 1000
      const dayJalali = toJalaliDate(new Date(at))
      const info = invoiceInsert.run(i + 1, at, dayJalali, userId, null)
      const invoiceId = Number(info.lastInsertRowid)
      itemInsert.run(invoiceId, variantId)
      paymentInsert.run(invoiceId, methodId, at, at, userId, null)
      inserted++
    }
    db.$harness.db.exec('COMMIT')
  } catch (error) {
    db.$harness.db.exec('ROLLBACK')
    throw error
  }
}
const bulkMs = performance.now() - bulkStart

const [invoiceCount, itemCount, paymentCount] = [
  seed.count('SaleInvoice'), seed.count('SaleInvoiceItem'), seed.count('Payment')
]
assert.equal(invoiceCount, TOTAL)
assert.equal(itemCount, TOTAL)
assert.equal(paymentCount, TOTAL)
const yearly = seed.one(`SELECT COUNT(*) AS n, COALESCE(SUM(grandTotal),0) AS gross
  FROM "SaleInvoice" WHERE issuedAtJalali >= ? AND issuedAtJalali <= ?`, '1405/01/01', '1405/12/29')

// Read service-side bounded pages at newest and oldest positions, and full-range
// aggregation/report query. Timeouts are not hard-coded as pass criteria; record
// timings so the operator can judge target hardware.
const listStart = performance.now()
const newest = await salesService.list({ fromJalali: '1405/01/01', toJalali: '1405/12/29', take: 100, skip: 0 })
const newestMs = performance.now() - listStart
const oldestStart = performance.now()
const oldest = await salesService.list({ fromJalali: '1405/01/01', toJalali: '1405/12/29', take: 100, skip: TOTAL - 100 })
const oldestMs = performance.now() - oldestStart
const reportStart = performance.now()
const report = await salesService.reportRows({ fromJalali: '1405/01/01', toJalali: '1405/12/29', take: 100, skip: 0 })
const reportMs = performance.now() - reportStart
assert.equal(newest.page.totalCount, TOTAL)
assert.equal(oldest.page.totalCount, TOTAL)
assert.equal(report.page.totalCount, Number(yearly.n))
assert.ok(newest.length === 100 && oldest.length === 100 && report.rows.length <= 100)

// Verify that ordinary service writes still succeed after the DB has reached
// the million-invoice mark; this small tail sample is measured separately.
const postLoadSamples = 100
const postLoadStart = performance.now()
for (let i = 0; i < postLoadSamples; i++) {
  await salesService.create({
    userId,
    lines: [{ variantId, qty: 1, unitPrice: 1000, discount: 0, tax: 0 }],
    payments: [{ methodId, amount: 1000, destination: 'CASH' }]
  })
}
const postLoadMs = performance.now() - postLoadStart
const finalInvoiceCount = seed.count('SaleInvoice')
assert.equal(finalInvoiceCount, TOTAL + postLoadSamples)
const dbBytes = statSync(process.env.HARNESS_DB).size
const seconds = (serviceMs / 1000)
const servicePerSecond = SERVICE_SAMPLES / seconds
const fullThroughputSeconds = TOTAL / servicePerSecond
const output = {
  verdict: 'CAPACITY_BENCHMARK_COMPLETE',
  database: 'temporary harness SQLite; isolated from application/user data',
  databasePath: process.env.HARNESS_DB,
  totalInvoicesAtScaleCheck: TOTAL,
  totalInvoicesAfterPostLoadServiceWrites: finalInvoiceCount,
  annualRate: { perCalendarDay: TOTAL / 365, per8HourBusinessDay: TOTAL / 365 / 8, averageSecondsBetweenInvoicesOver8Hours: 8 * 3600 / (TOTAL / 365) },
  servicePath: { realSalesServiceCalls: SERVICE_SAMPLES, elapsedMs: Math.round(serviceMs), invoicesPerSecond: Number(servicePerSecond.toFixed(2)), extrapolatedSecondsForOneMillionSequentialCalls: Math.round(fullThroughputSeconds), includes: ['invoice','one line','cash payment','inventory movement','audit through SalesService'] },
  postLoadServiceWritePath: { invoicesCreatedAfterMillionRows: postLoadSamples, elapsedMs: Math.round(postLoadMs), invoicesPerSecond: Number((postLoadSamples / (postLoadMs / 1000)).toFixed(2)), finalInvoiceCount: finalInvoiceCount },
  syntheticBulk: { invoicesAdded: inserted, elapsedMs: Math.round(bulkMs), rowsPerSecond: Number((inserted / (bulkMs / 1000)).toFixed(0)), insertsPerTransaction: 10_000, includedPerInvoice: ['SaleInvoice','SaleInvoiceItem','Payment'], omitted: ['SalesService business validation','AuditLog','StockMovement','reward/credit issuance','custody evidence'] },
  databaseRows: { SaleInvoice: invoiceCount, SaleInvoiceItem: itemCount, Payment: paymentCount, yearlyInvoicesIn1405: Number(yearly.n), yearlyGrossRial: Number(yearly.gross) },
  boundedQueriesMs: { newest100: Math.round(newestMs), oldest100: Math.round(oldestMs), fullYearReportFirst100: Math.round(reportMs) },
  databaseBytes: dbBytes,
  observations: 'Throughput is from this sandbox/harness only. Synthetic storage proves schema/index capacity at 1M linked invoice-item-payment triples, not 1M complete SalesService transactions or production-hardware readiness.'
}
console.log(JSON.stringify(output, null, 2))
await db.$disconnect?.()
