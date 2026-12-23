// دفتر آزمون پیش‌نمایش تسویه‌ی پاداش (بخش ۹-۱): فقط‌خواندنی و هم‌عدد با ثبت.
// F = ۱۰۰ میلیون نقد (A = ۳۰، B = ۷۰)، پاداش ۵۰۰ هزار، G از آن ۳۰۰ هزار خرج می‌کند.
// پیش‌نمایش برگشت A باید x=۳۰۰ هزار و burn ماندهٔ ۲۰۰ هزار را نشان دهد؛ پیش‌نمایش نباید چیزی بنویسد.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-clawback-preview.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-preview-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-preview')
const shiftId = seed.insert('Shift', { name: 'reward-preview', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'PV-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(
  JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
)
const cat = seed.category('reward-preview-cat')
const prod = seed.product('reward-preview-prod', cat)
const mk = (code: string, price: number) => {
  const id = seed.variant(prod, code)
  sql.prepare('UPDATE "ProductVariant" SET stock=50, salePrice=? WHERE id=?').run(price, id)
  return id
}
const A = mk('pv-A', 30_000_000)
const B = mk('pv-B', 70_000_000)
const F: any = await salesService.create({
  userId, shiftId,
  lines: [
    { variantId: A, qty: 1, unitPrice: 30_000_000, discount: 0, tax: 0 },
    { variantId: B, qty: 1, unitPrice: 70_000_000, discount: 0, tax: 0 }
  ],
  payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }]
} as any)
const grant = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
const C = mk('pv-C', 5_000_000)
await salesService.create({
  userId, shiftId,
  lines: [{ variantId: C, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
  storeCredits: [{ code: (sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any).code, requestedAmount: 300_000 }],
  payments: [{ methodId: cash, amount: 4_700_000, destination: 'CASH' }]
} as any)
const lineA = Number((sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(F.id, A) as any).id)
const lineB = Number((sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(F.id, B) as any).id)

const snapshot = () => ({
  returns: (sql.prepare('SELECT COUNT(*) AS n FROM "SaleReturn"').get() as any).n,
  credits: (sql.prepare('SELECT COUNT(*) AS n FROM "StoreCredit"').get() as any).n,
  moves: (sql.prepare('SELECT COUNT(*) AS n FROM "CashMovement"').get() as any).n,
  grant: (sql.prepare('SELECT status FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)) as any).status
})

// پیش‌نمایش برگشت A: x = ۵۰۰ هزار و هیچ نوشتنی
const before = snapshot()
const p1 = await salesService.previewRewardReturnClawback({ invoiceId: F.id, lines: [{ saleItemId: lineA, qty: 1 }] })
assert.equal(p1.ok, true, 'پیش‌نمایش معتبر')
assert.equal(p1.clawback, 300_000, 'x برابر مصرف واقعیِ ۳۰۰ هزار است')
assert.equal(p1.successorAmount, 0, 'هیچ مانده‌ای به جانشین پاداش تبدیل نشود')
assert.equal(p1.burnedUnusedAmount, 200_000, 'ماندهٔ خرج‌نشده در پیش‌نمایش به‌روشنی سوخته اعلام شود')
assert.equal(p1.grantCount, 1, 'یک پاداش زنده')
assert.deepEqual(snapshot(), before, 'پیش‌نمایش هیچ ردیفی ننوشت')

// پیش‌نمایش با خطوط نامعتبر: خطا برمی‌گردد، نه استثنا؛ x = ۰
const bad = await salesService.previewRewardReturnClawback({ invoiceId: 999_999, lines: [] })
assert.equal(bad.ok, false)
assert.equal(bad.clawback, 0)

// ثبت برگشت با پرداخت کامل x از بازپرداخت (۳۰ میلیون ⇒ ۲۹٫۵ خالص)؛ پیش‌نمایش بعدی دیگر x ندارد
const ret: any = await salesService.createReturn({
  userId, shiftId, invoiceId: F.id, full: false,
  lines: [{ saleItemId: lineA, qty: 1 }], refundMethod: 'CASH', refundAmount: 30_000_000
} as any)
assert.equal(Number(ret.refundAmount), 29_700_000, 'بازپرداخت خالص = ۳۰ میلیون − x سیصد هزار')
const successor = sql.prepare('SELECT amount, source FROM "StoreCredit" WHERE returnId=? AND source=?').get(Number(ret.id), 'REWARD') as any
assert.equal(successor, undefined, 'هیچ جانشین REWARD صادر نشود')
assert.equal(Number(sql.prepare('SELECT voidedUnusedAmount FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)).voidedUnusedAmount), 200_000,
  'ماندهٔ ۲۰۰هزاری در ledger به‌عنوان سوخته ثبت شود')
const p2 = await salesService.previewRewardReturnClawback({ invoiceId: F.id, lines: [{ saleItemId: lineB, qty: 1 }] })
assert.equal(p2.ok, true)
assert.equal(p2.clawback, 0, 'بعد از VOID، پیش‌نمایش x ندارد')
console.log('preview OK')
