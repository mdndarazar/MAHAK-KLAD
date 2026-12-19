// دفتر آزمون R8 (بخش ۶ و ۱۵-۱): بارکد پاداش ۵۰۰ هزار؛ سه خرج ۳۰۰، ۱۰۰، ۱۰۰ هزار.
// انتظار: PARTIALLY_USED بعد از خرج اول و دوم، USED بعد از سوم؛ جمع خرج‌ها ۵۰۰ هزار.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-r8-spend-partial.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-r8-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-r8')
const shiftId = seed.insert('Shift', { name: 'reward-r8', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'M-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(
  JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
)
const categoryId = seed.category('reward-r8-cat')
const productId = seed.product('reward-r8-prod', categoryId)
let n = 0
const mk = (price: number) => {
  const id = seed.variant(productId, `r8-${++n}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=50, salePrice=? WHERE id=?').run(price, id)
  return id
}

// فاکتور F با مبلغ ۱۰۰ میلیون نقد ⇒ بارکد پاداش ۵۰۰ هزار
const A = mk(30_000_000), B = mk(70_000_000)
const F: any = await salesService.create({
  userId, shiftId,
  lines: [
    { variantId: A, qty: 1, unitPrice: 30_000_000, discount: 0, tax: 0 },
    { variantId: B, qty: 1, unitPrice: 70_000_000, discount: 0, tax: 0 }
  ],
  payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }]
} as any)
const grant = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
assert.equal(grant.status, 'ISSUED', 'R8: بارکد پاداش صادر شده')
const code = (sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any).code
const bcId = Number(grant.storeCreditId)
const amountOf = () => Number((sql.prepare('SELECT amount FROM "StoreCredit" WHERE id=?').get(bcId) as any).amount)
assert.equal(amountOf(), 500_000, 'R8: مبلغ اولیه ۵۰۰ هزار')

// خرج: فاکتور جدید ۵ میلیونی که بارکد را تا مبلغ درخواستی مصرف می‌کند
async function spend(requested: number) {
  const C = mk(5_000_000)
  return salesService.create({
    userId, shiftId,
    lines: [{ variantId: C, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
    storeCredits: [{ code, requestedAmount: requested }],
    payments: [{ methodId: cash, amount: 5_000_000 - requested, destination: 'CASH' }]
  } as any)
}
const statusOf = () => (sql.prepare('SELECT status FROM "StoreCredit" WHERE id=?').get(bcId) as any).status
const usedOf = () => Number((sql.prepare('SELECT usedAmount FROM "StoreCredit" WHERE id=?').get(bcId) as any).usedAmount)

await spend(300_000)
assert.equal(statusOf(), 'PARTIALLY_USED', 'R8: بعد از خرج ۳۰۰ هزار PARTIALLY_USED')
assert.equal(usedOf(), 300_000, 'R8: مصرف ۳۰۰ هزار')

await spend(100_000)
assert.equal(statusOf(), 'PARTIALLY_USED', 'R8: بعد از خرج دوم هنوز PARTIALLY_USED')
assert.equal(usedOf(), 400_000, 'R8: مصرف ۴۰۰ هزار')

await spend(100_000)
assert.equal(statusOf(), 'USED', 'R8: بعد از خرج سوم USED')
assert.equal(usedOf(), 500_000, 'R8: جمع خرج‌ها ۵۰۰ هزار')

// بارکد USED دیگر قابل خرج نیست
await assert.rejects(() => spend(1), /./, 'R8: خرج از بارکد USED رد شود')

console.log('R8 OK')
