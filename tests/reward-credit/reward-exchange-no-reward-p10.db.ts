// دفتر آزمون S45 (بخش ۱۵-۳): سند تعویض با N بالای آستانه بارکد پاداش صادر نمی‌کند (گارد !== EXCHANGE).
// F = ۱۰۰ میلیون نقد با پاداش ۵۰۰ هزار. تعویض قلم A (۳۰) با C (۱۱۰): جمع سند تعویض ۱۱۰ میلیون (بالای X).
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-exchange-no-reward-p10.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-s45-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-s45')
const shiftId = seed.insert('Shift', { name: 'reward-s45', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'M-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(
  JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
)
const categoryId = seed.category('reward-s45-cat')
const productId = seed.product('reward-s45-prod', categoryId)
let n = 0
const mk = (price: number) => {
  const id = seed.variant(productId, `s45-${++n}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=50, salePrice=? WHERE id=?').run(price, id)
  return id
}
const A = mk(30_000_000), B = mk(70_000_000), C = mk(110_000_000)
const F: any = await salesService.create({
  userId, shiftId,
  lines: [
    { variantId: A, qty: 1, unitPrice: 30_000_000, discount: 0, tax: 0 },
    { variantId: B, qty: 1, unitPrice: 70_000_000, discount: 0, tax: 0 }
  ],
  payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }]
} as any)
assert.equal(Number(sql.prepare('SELECT COUNT(*) AS n FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id).n), 1, 'F: پاداش صادر شده')
const grantsBefore = Number((sql.prepare('SELECT COUNT(*) AS n FROM "SaleRewardGrant"').get() as any).n)

const lineA = sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(F.id, A) as any
const ex: any = await salesService.createExchange({
  userId, shiftId,
  invoiceId: F.id,
  lines: [{ saleItemId: Number(lineA.id), qty: 1 }],
  replacements: [{ variantId: C, qty: 1, unitPrice: 110_000_000, discount: 0, tax: 0 }],
  methodId: cash,
  discountTransferOption: 'NO',
  refundMode: 'STORE_CREDIT'
} as any)

const exInv = sql.prepare("SELECT id, orderType FROM \"SaleInvoice\" WHERE orderType='EXCHANGE' ORDER BY id DESC LIMIT 1").get() as any
assert.ok(exInv, 'سند تعویض ساخته شده')
assert.equal(String(exInv.orderType), 'EXCHANGE', 'نوع سند EXCHANGE')
assert.ok(Number((sql.prepare('SELECT grandTotal FROM "SaleInvoice" WHERE id=?').get(Number(exInv.id)) as any).grandTotal) >= 100_000_000, 'جمع سند تعویض بالای آستانه است')
const exGrants = sql.prepare('SELECT COUNT(*) AS n FROM "SaleRewardGrant" WHERE invoiceId=?').get(Number(exInv.id)) as any
assert.equal(Number(exGrants.n), 0, 'S45: سند تعویض با N بالای آستانه پاداش صادر نکند')
const grantsAfter = Number((sql.prepare('SELECT COUNT(*) AS n FROM "SaleRewardGrant"').get() as any).n)
assert.equal(grantsAfter, grantsBefore, 'S45: هیچ SaleRewardGrant جدیدی')
void ex

console.log('S45 OK')
