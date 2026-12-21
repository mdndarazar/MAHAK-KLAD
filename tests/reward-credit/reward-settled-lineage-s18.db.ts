// S18: x که در F تسویه شد، حتی با مصرف پخش‌شده بین G1/G2 و برگشت G1 برنمی‌گردد.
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
assert.equal(currentGrant.status, 'VOIDED', 'S18: برگشت G1 وضعیت تسویهٔ F را عوض نکند')
assert.equal(Number(currentGrant.clawbackAmount), 500_000, 'S18: x تسویه‌شده به مشتری برنگردد')
assert.equal(Number(sql.prepare('SELECT usedAmount FROM "StoreCreditLineage" WHERE id=?').get(Number(grant.lineageId)).usedAmount), 500_000, 'S18: سهم تسویه‌شده از lineage خارج نشود')
assert.equal(Number(sql.prepare('SELECT COUNT(*) AS n FROM "StoreCredit" WHERE lineageId=?').get(Number(grant.lineageId)).n), 1, 'S18: برای سهم کاملاً تسویه‌شده جانشین تازه صادر نشود')
assert.equal(sql.prepare('SELECT reversedAt FROM "StoreCreditRedemption" WHERE invoiceId=?').get(G1.id).reversedAt, null, 'S18: مصرفِ سهمی که تسویه شده، مصرف معتبر باقی بماند')
assert.equal(Number(sql.prepare('SELECT amount FROM "CreditReturnAllocation" WHERE returnId=(SELECT id FROM "SaleReturn" WHERE invoiceId=? ORDER BY id DESC LIMIT 1) AND creditRestored=0').get(G1.id)?.amount ?? 0), 0, 'S18: روی سند برگشت G1 اعتبار تسویه‌شده جایگزین نشود')
console.log('S18 settled reward across successor lineage PASS')
