// Optional isolated real-service probe; Prisma WASM/libSQL, NOT the native engine.
// Sales run without inventory; custody and period-lock checks are stubbed below.
// These stubs avoid nested global reads on libSQL’s serialized transaction connection;
// the probe does not validate those policies, physical inventory or settlement of x.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-wasm-sale-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient, setHarnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const seedDb = harnessClient(), seed = makeSeeder(seedDb), sql = seedDb.$harness.db
const require = createRequire(import.meta.url)
const { PrismaClient } = require('../../node_modules/.cache/prisma-wasm-probe/client/wasm')
const { PrismaLibSQL } = require('../../node_modules/.cache/prisma-wasm-probe/deps/node_modules/@prisma/adapter-libsql')
const { createClient } = require('../../node_modules/.cache/prisma-wasm-probe/deps/node_modules/@libsql/client')
const db = new PrismaClient({ adapter: new PrismaLibSQL(createClient({ url: 'file:' + process.env.HARNESS_DB })) })
setHarnessClient(db)
const { salesService } = await import('../../src/main/services/SalesService.ts')
// The libSQL adapter serializes the connection; prevent its nested global custody read from deadlocking the transaction.
const { custodyService } = await import('../../src/main/services/CustodyService.ts')
custodyService.isGoverned = async () => false
const { periodLockService } = await import('../../src/main/services/PeriodLockService.ts')
periodLockService.recordNewDoc = async () => ({ closedDay: false, dayJalali: '', backdated: false })
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const userId = seed.user('wasm-sale')
const shiftId = seed.insert('Shift', { name: 'wasm', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'WASM-CASH', label: 'نقد', kind: 'CASH', isActive: 1 })
seed.setting('credit.reward', { enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
const product = seed.product('wasm-sale', seed.category('wasm-sale'))
const item = seed.variant(product, 'WASM-ITEM')
sql.prepare('UPDATE "ProductVariant" SET stock=20, salePrice=? WHERE id=?').run(100_000_000, item)
const sale: any = await salesService.create({ userId, shiftId, deductInventory: false, lines: [{ variantId: item, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 }], payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }] } as any)
assert.ok(sale.rewardCredit)
const grant = await db.saleRewardGrant.findFirst({ where: { invoiceId: sale.id } })
assert.equal(Number(grant.rewardAmount), 500_000)
const spentItem = seed.variant(product, 'WASM-SPENT')
sql.prepare('UPDATE "ProductVariant" SET stock=20, salePrice=? WHERE id=?').run(5_000_000, spentItem)
await salesService.create({ userId, shiftId, deductInventory: false, lines: [{ variantId: spentItem, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }], payments: [{ methodId: cash, amount: 4_500_000, destination: 'CASH' }], storeCreditCode: sale.rewardCredit.code, storeCreditIdempotencyKey: 'wasm-spend-01' } as any)
const line = await db.saleInvoiceItem.findFirst({ where: { invoiceId: sale.id } })
const preview = await salesService.previewReturnFunding({ invoiceId: sale.id, lines: [{ saleItemId: line.id, qty: 1 }] })
assert.equal(preview.ok, true, preview.error)
assert.equal(preview.reward?.clawback, 500_000)
const before = await db.saleReturn.count()
await assert.rejects(salesService.createReturn({ invoiceId: sale.id, userId, shiftId, lines: [{ saleItemId: line.id, qty: 1 }], refundDecision: 'METHOD', refundMethod: 'CASH', refundAmount: 100_000_000 } as any), /تسویه.*فعال نیست/)
assert.equal(await db.saleReturn.count(), before)
assert.equal((await db.saleRewardGrant.findUnique({ where: { id: grant.id } })).status, 'ISSUED')
const report: any = await salesService.reportRows({ shiftId })
assert.equal(report.accounting.bridge.rows.find((r: any) => r.key === 'realCash')?.amount, 104_500_000)
assert.equal(report.accounting.bridge.rows.find((r: any) => r.key === 'storeCreditUsed')?.amount, 500_000)
assert.equal(report.accounting.bridge.unexplained, 0, 'real sale and reward spending reconcile before settlement')
const other = await salesService.create({ userId, shiftId, deductInventory: false, lines: [{ variantId: item, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 }], payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }] } as any)
const otherLine = await db.saleInvoiceItem.findFirst({ where: { invoiceId: other.id } })
await salesService.createReturn({ invoiceId: other.id, userId, shiftId, lines: [{ saleItemId: otherLine.id, qty: 1 }], refundDecision: 'METHOD', refundMethod: 'CASH', refundAmount: 100_000_000 } as any)
const otherGrant = await db.saleRewardGrant.findFirst({ where: { invoiceId: other.id } })
assert.equal(otherGrant.status, 'VOIDED')
assert.equal(Number(otherGrant.voidedUnusedAmount), 500_000)
const afterReport: any = await salesService.reportRows({ shiftId })
assert.equal(afterReport.accounting.bridge.rows.find((r: any) => r.key === 'cashRefunds')?.amount, 100_000_000)
assert.equal(afterReport.accounting.bridge.unexplained, 0)
await db.$disconnect()
console.log('reward sale Prisma wasm+libsql: PASS (custody/period-lock stubbed, no inventory, x settlement not tested)')
