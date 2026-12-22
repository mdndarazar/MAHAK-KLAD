// S18: clawback تسویه‌شده پس از برگشت هر فاکتور مصرف‌کننده، فقط همان سهم را به اعتبار عادی برمی‌گرداند؛ پاداش احیا نمی‌شود.
// node --import ./test/harness/register.mjs tests/reward-credit/reward-settled-lineage-s18.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-s18-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-s18')
const shiftId = seed.insert('Shift', { name: 'reward-s18', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'S18-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 }))
const category = seed.category('reward-s18')
const product = seed.product('reward-s18', category)
const variant = (code: string, price: number) => {
  const id = seed.variant(product, code)
  sql.prepare('UPDATE "ProductVariant" SET stock=100, salePrice=? WHERE id=?').run(price, id)
  return id
}
const a = variant('s18-a', 30_000_000)
const b = variant('s18-b', 70_000_000)
const root: any = await salesService.create({
  userId, shiftId,
  lines: [
    { variantId: a, qty: 1, unitPrice: 30_000_000, discount: 0, tax: 0 },
    { variantId: b, qty: 1, unitPrice: 70_000_000, discount: 0, tax: 0 }
  ],
  payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }]
} as any)
const grant = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(root.id) as any
assert.ok(grant, 'S18: پاداش F صادر شده باشد')
const rootCredit = sql.prepare('SELECT * FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any
const c1 = variant('s18-g1', 5_000_000)
const G1: any = await salesService.create({
  userId, shiftId,
  lines: [{ variantId: c1, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
  storeCredits: [{ code: rootCredit.code, requestedAmount: 300_000 }],
  payments: [{ methodId: cash, amount: 4_700_000, destination: 'CASH' }]
} as any)
const partialRoot = sql.prepare('SELECT * FROM "StoreCredit" WHERE id=?').get(Number(rootCredit.id)) as any
assert.equal(Number(partialRoot.usedAmount), 300_000, 'S18: اولین مصرف جزئی در بارکد پاداش ثبت شود')
assert.equal(partialRoot.status, 'PARTIALLY_USED')
assert.equal(Number(sql.prepare('SELECT usedAmount FROM "StoreCreditLineage" WHERE id=?').get(Number(grant.lineageId)).usedAmount), 300_000)
const c2 = variant('s18-g2', 5_000_000)
const G2: any = await salesService.create({
  userId, shiftId,
  lines: [{ variantId: c2, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
  storeCredits: [{ code: rootCredit.code, requestedAmount: 200_000 }],
  payments: [{ methodId: cash, amount: 4_800_000, destination: 'CASH' }]
} as any)
assert.ok(G1.id && G2.id)
assert.equal(Number(sql.prepare('SELECT usedAmount FROM "StoreCreditLineage" WHERE id=?').get(Number(grant.lineageId)).usedAmount), 500_000)
const rootLine = sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(root.id, a) as any
await salesService.createReturn({
  userId, shiftId, invoiceId: root.id, full: false,
  lines: [{ saleItemId: Number(rootLine.id), qty: 1 }], refundMethod: 'CASH', refundAmount: 30_000_000
} as any)
let currentGrant = sql.prepare('SELECT status,clawbackAmount FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)) as any
assert.equal(currentGrant.status, 'VOIDED', 'S18: پاداش F باطل شود')
assert.equal(Number(currentGrant.clawbackAmount), 500_000, 'S18: کل مصرف G1+G2 تسویه شود')
const G1line = sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?').get(G1.id) as any
await salesService.createReturn({
  userId, shiftId, invoiceId: G1.id, full: true,
  lines: [{ saleItemId: Number(G1line.id), qty: 1 }], refundMethod: 'CASH', refundAmount: 4_700_000
} as any)
currentGrant = sql.prepare('SELECT status,clawbackAmount FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)) as any
assert.equal(currentGrant.status, 'VOIDED', 'S18: برگشت G1 وضعیت تسویهٔ فاکتور منبع را عوض نکند')
assert.equal(Number(currentGrant.clawbackAmount), 500_000, 'S18: سابقهٔ clawback قبلی تغییر نکند')
assert.equal(Number(sql.prepare('SELECT usedAmount FROM "StoreCreditLineage" WHERE id=?').get(Number(grant.lineageId)).usedAmount), 500_000, 'S18: lineage پاداش باطل‌شده زنده/کم نشود')
const G1return: any = sql.prepare('SELECT id FROM "SaleReturn" WHERE invoiceId=? ORDER BY id DESC LIMIT 1').get(G1.id)
const G1restore: any = sql.prepare("SELECT * FROM \"StoreCredit\" WHERE returnId=? AND source='EXCHANGE'").get(Number(G1return.id))
assert.ok(G1restore, 'S18: clawback سهم G1 به اعتبار عادی برگردد')
assert.equal(Number(G1restore.amount), 300_000, 'S18: فقط سهم 300هزاری مصرف‌شده در G1 برگردد')
assert.notEqual(Number(G1restore.lineageId), Number(grant.lineageId), 'S18: اعتبار برگشتی lineage پاداش را احیا نکند')
assert.equal(Number(sql.prepare('SELECT COUNT(*) AS n FROM "StoreCredit" WHERE lineageId=?').get(Number(grant.lineageId)).n), 1, 'S18: reward successor صادر نشود')
assert.ok(sql.prepare('SELECT reversedAt FROM "StoreCreditRedemption" WHERE invoiceId=?').get(G1.id).reversedAt, 'S18: مصرف G1 پس از برگشت کامل علامت برگشتی بخورد')
const G1allocation: any = sql.prepare('SELECT amount,creditRestored,restoredCreditId FROM "CreditReturnAllocation" WHERE returnId=? AND sourceCreditId=? AND amount>0 ORDER BY id DESC LIMIT 1').get(Number(G1return.id), Number(rootCredit.id))
assert.equal(Number(G1allocation.amount), 300_000, 'S18: دفتر برگشت سهم 300هزاری را ثبت کند')
assert.equal(Number(G1allocation.creditRestored), 1, 'S18: دفتر، اعتبار برگشتی را تأیید کند')
assert.equal(Number(G1allocation.restoredCreditId), Number(G1restore.id), 'S18: دفتر به بارکد جانشین عادی پیوند بخورد')

const G2line: any = sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?').get(G2.id)
await salesService.createReturn({
  userId, shiftId, invoiceId: G2.id, full: true,
  lines: [{ saleItemId: Number(G2line.id), qty: 1 }], refundMethod: 'CASH', refundAmount: 4_800_000
} as any)
const G2return: any = sql.prepare('SELECT id FROM "SaleReturn" WHERE invoiceId=? ORDER BY id DESC LIMIT 1').get(G2.id)
const G2restore: any = sql.prepare("SELECT * FROM \"StoreCredit\" WHERE returnId=? AND source='EXCHANGE'").get(Number(G2return.id))
assert.ok(G2restore, 'S18: clawback سهم G2 نیز به اعتبار عادی برگردد')
assert.equal(Number(G2restore.amount), 200_000, 'S18: سهم G2 دقیقاً 200هزار باشد')
assert.equal(Number(sql.prepare('SELECT SUM(amount) AS n FROM "CreditReturnAllocation" WHERE sourceCreditId=? AND creditRestored=1').get(Number(rootCredit.id)).n), 500_000, 'S18: کل restore از 500هزار تسویه‌شده بیشتر نشود')
assert.equal(Number(sql.prepare('SELECT usedAmount FROM "StoreCreditLineage" WHERE id=?').get(Number(grant.lineageId)).usedAmount), 500_000, 'S18: برگشت فاکتورهای مصرف‌کننده lineage reward باطل‌شده را دست‌کاری نکند')
console.log('S18 settled reward returns as ordinary credit across consumer invoices PASS')
