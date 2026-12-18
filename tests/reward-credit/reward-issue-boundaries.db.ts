// صدور واقعی پله‌های پاداش روی SQLite ایزوله؛ همهٔ مبلغ‌ها ریال.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-boundaries-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { printService } = await import('../../src/main/services/PrintService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-boundary-cashier')
const shiftId = seed.insert('Shift', { name: 'reward-boundary', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cashMethodId = seed.insert('PaymentMethod', { key: 'RB-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare('INSERT INTO "Setting"(key,value) VALUES(?,?)').run('credit.reward', JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 }))
const categoryId = seed.category('reward-boundary-category')
const productId = seed.product('reward-boundary-product', categoryId)
const variantId = seed.variant(productId, 'REWARD-BOUNDARY')
sql.prepare('UPDATE "ProductVariant" SET stock=100 WHERE id=?').run(variantId)

const cases: Array<[number, number]> = [
  [99_999_999, 0], [100_000_000, 500_000], [100_000_001, 500_000],
  [199_000_000, 500_000], [199_999_999, 500_000], [200_000_000, 1_000_000],
  [200_000_001, 1_000_000], [299_999_999, 1_000_000], [300_000_000, 1_500_000],
  [400_000_000, 2_000_000]
]
for (const [price, expected] of cases) {
  const sale: any = await salesService.create({
    userId, shiftId,
    lines: [{ variantId, qty: 1, unitPrice: price, discount: 0, tax: 0 }],
    payments: [{ methodId: cashMethodId, amount: price, destination: 'CASH' }]
  } as any)
  const grants: any[] = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').all(sale.id)
  assert.equal(grants.length, expected ? 1 : 0, `تعداد پاداش برای ${price}`)
  if (!expected) {
    assert.equal(sale.rewardCredit, null)
    continue
  }
  const grant = grants[0]
  assert.equal(Number(grant.basisAtIssue), price)
  assert.equal(Number(grant.rewardAmount), expected)
  assert.equal(Number(sale.rewardCredit.amount), expected)
  const credit: any = sql.prepare('SELECT * FROM "StoreCredit" WHERE id=?').get(grant.storeCreditId)
  assert.equal(Number(credit.amount), expected)
  assert.equal(credit.source, 'REWARD')
  assert.equal(sale.rewardCredit.code, credit.code)
  const html = await printService.creditHtml(Number(credit.id))
  assert.ok(html.includes(credit.code), `کد روی گواهی جدا برای ${price}`)
  const persianAmount = new Intl.NumberFormat('fa-IR').format(expected)
  assert.ok(html.includes(persianAmount), `مبلغ ${persianAmount} روی گواهی جدا برای ${price}`)
}
// سرریز ضرب پله‌ها: نه پاداش گرد شده صادر شود و نه فروش نیمه‌کاره بماند.
seed.setting('credit.reward', { enabled: true, thresholdX: 1, rewardY: Number.MAX_SAFE_INTEGER })
sql.prepare('UPDATE "ProductVariant" SET salePrice=2 WHERE id=?').run(variantId)
const invoiceCount = seed.count('SaleInvoice'), grantCount = seed.count('SaleRewardGrant')
const stockBefore = seed.one('SELECT stock FROM "ProductVariant" WHERE id=?', variantId).stock
await assert.rejects(salesService.create({
  userId, shiftId,
  lines: [{ variantId, qty: 1, unitPrice: 2, discount: 0, tax: 0 }],
  payments: [{ methodId: cashMethodId, amount: 2, destination: 'CASH' }]
} as any), /محدوده.*امن/)
assert.equal(seed.count('SaleInvoice'), invoiceCount)
assert.equal(seed.count('SaleRewardGrant'), grantCount)
assert.equal(seed.one('SELECT stock FROM "ProductVariant" WHERE id=?', variantId).stock, stockBefore)
console.log('reward-issue-boundaries.db: PASS')
