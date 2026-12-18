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
assert.deepEqual(preview.rewardSettlement, { refundDue: 100_000_000, netRefund: 99_500_000, customerPays: 0 })
const exchangePreview = await salesService.previewExchangeFunding({ invoiceId: sale.id, lines: [{ saleItemId: line.id, qty: 1 }],
  replacements: [{ variantId: spentItem, qty: 1, unitPrice: 99_700_000, discount: 0, tax: 0 }], discountTransferOption: 'NO' } as any)
assert.equal(exchangePreview.ok, true, exchangePreview.error)
assert.deepEqual(exchangePreview.rewardExchangeSettlement, { effectiveDiff: 200_000, netRefund: 0, customerPays: 200_000 })
// Synthetic return only: verify atomic void + ledger in one real Prisma WASM
// transaction, then deliberately roll back; the operational guard remains.
const { applyRewardReturnVerdictWithSettlement } = await import('../../src/main/services/rewardChainVoid.ts')
await assert.rejects(db.$transaction(async (tx: any) => {
  const now = new Date()
  const ret = await tx.saleReturn.create({ data: { invoiceId: sale.id, kind: 'RETURN', total: 100_000_000,
    refundMethod: 'CASH', refundAmount: 99_500_000, returnedAt: now, returnedAtJalali: toJalaliDate(now), userId, shiftId } })
  await tx.saleReturnItem.create({ data: { returnId: ret.id, saleItemId: line.id, variantId: item,
    qty: 1, unitPrice: 100_000_000, lineTotal: 100_000_000 } })
  const result = await applyRewardReturnVerdictWithSettlement(tx, { invoiceId: sale.id, returnId: ret.id, userId,
    reason: 'probe', now, refundDue: 100_000_000, customerPaidCash: 0, customerPaidCard: 0 })
  assert.equal(result.clawback, 500_000)
  assert.equal(await tx.rewardClawbackPayment.count({ where: { returnId: ret.id } }), 1)
  throw new Error('WASM-ATOMIC-ROLLBACK')
}), /WASM-ATOMIC-ROLLBACK/)
assert.equal(await db.rewardClawbackPayment.count(), 0)
assert.equal((await db.saleRewardGrant.findUnique({ where: { id: grant.id } })).status, 'ISSUED')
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
// Real S32 funding path on one Prisma client, before F is voided or x settled.
const { rewardConsumptionSnapshot, parseRewardSettlementSlices } = await import('../../src/main/services/rewardConsumptionSnapshot.ts')
const root2 = await salesService.create({ userId, shiftId, deductInventory: false, lines: [{ variantId: item, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 }], payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }] } as any)
const g1 = seed.variant(product, 'WASM-S32-G1'), g2 = seed.variant(product, 'WASM-S32-G2'), h1 = seed.variant(product, 'WASM-S32-H')
for (const [id, price] of [[g1,200_000],[g2,4_800_000],[h1,50_000]]) sql.prepare('UPDATE "ProductVariant" SET stock=20, salePrice=? WHERE id=?').run(price, id)
const g: any = await salesService.create({ userId, shiftId, deductInventory: false, lines: [{ variantId: g1, qty: 1, unitPrice: 200_000, discount: 0, tax: 0 }, { variantId: g2, qty: 1, unitPrice: 4_800_000, discount: 0, tax: 0 }], payments: [{ methodId: cash, amount: 4_500_000, destination: 'CASH' }], storeCreditCode: root2.rewardCredit.code, storeCreditIdempotencyKey: 'wasm-s32-g' } as any)
const gline = await db.saleInvoiceItem.findFirst({ where: { invoiceId: g.id, variantId: g1 } })
const partial: any = await salesService.createReturn({ invoiceId: g.id, userId, shiftId, lines: [{ saleItemId: gline.id, qty: 1 }], refundDecision: 'METHOD', refundMethod: 'CASH', refundAmount: 0 } as any)
const successor = await db.storeCredit.findFirst({ where: { returnId: partial.id, source: 'REWARD' } })
assert.ok(successor)
assert.equal(Number(successor.amount), 200_000)
await salesService.create({ userId, shiftId, deductInventory: false, lines: [{ variantId: h1, qty: 1, unitPrice: 50_000, discount: 0, tax: 0 }], payments: [], storeCreditCode: successor.code, storeCreditIdempotencyKey: 'wasm-s32-h' } as any)
const gGrant = await db.saleRewardGrant.findFirst({ where: { invoiceId: root2.id } })
const slices = await db.$transaction((tx: any) => rewardConsumptionSnapshot(tx, Number(gGrant.lineageId), 350_000))
assert.deepEqual(slices.map((slice: any) => slice.amount), [300_000, 50_000])
assert.deepEqual(parseRewardSettlementSlices(JSON.stringify({ version: 1, slices }), 350_000), slices)
await assert.rejects(db.$transaction(async (tx: any) => {
  await tx.saleReturn.update({ where: { id: partial.id }, data: { voidedAt: new Date() } })
  await rewardConsumptionSnapshot(tx, Number(gGrant.lineageId), 350_000)
}), /دفتر ریزمصرف پاداش/)
assert.deepEqual(await db.$transaction((tx: any) => rewardConsumptionSnapshot(tx, Number(gGrant.lineageId), 350_000)), slices)
const rootLine2 = await db.saleInvoiceItem.findFirst({ where: { invoiceId: root2.id } })
const s32preview = await salesService.previewReturnFunding({ invoiceId: root2.id, lines: [{ saleItemId: rootLine2.id, qty: 1 }] })
assert.equal(s32preview.ok, true, s32preview.error)
assert.equal(s32preview.reward?.clawback, 350_000)
await db.$disconnect()
console.log('reward sale Prisma wasm+libsql: PASS (custody/period-lock stubbed, no inventory, x settlement not tested)')
