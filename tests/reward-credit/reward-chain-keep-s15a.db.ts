// S15-الف (DB) — دو تعویض روی یک زنجیره؛ N بالای آستانه ⇒ پاداش معتبر (بارکد جدید نیست).
// ریشه F: A (۱۰۰، تخفیف ۲۰، خالص ۸۰) + C (۷۰)؛ N = ۱۵۰، پاداش ۵۰۰ هزار.
// تعویض ۱: A ⇒ B (۹۵)، NO؛ N = ۱۶۵.
// تعویض ۲ روی B: B (۹۵) ⇒ D (۶۰)، NO؛ N = ۱۵۰ − ۸۰ + ۹۵ − ۹۵ + ۶۰ = ۱۳۰ ≥ ۱۰۰ ⇒ KEEP.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-chain-keep-s15a.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-keep-s15a-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { chainNetValue } = await import('../../src/main/services/rewardChainVoid.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-s15a-cashier')
const shiftId = seed.insert('Shift', { name: 'reward-s15a', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cashMethodId = seed.insert('PaymentMethod', { key: 'S15A-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(
  JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
)
const categoryId = seed.category('reward-s15a-cat')
const productId = seed.product('reward-s15a-prod', categoryId)
const mk = (code: string, price: number) => {
  const id = seed.variant(productId, code)
  sql.prepare('UPDATE "ProductVariant" SET stock=20, salePrice=? WHERE id=?').run(price, id)
  return id
}
const A = mk('S15A', 100_000_000)
const B = mk('S15B', 95_000_000)
const C = mk('S15C', 70_000_000)
const D = mk('S15D', 60_000_000)

const F = await salesService.create({
  userId,
  shiftId,
  lines: [
    { variantId: A, qty: 1, unitPrice: 100_000_000, discount: 20_000_000, tax: 0 },
    { variantId: C, qty: 1, unitPrice: 70_000_000, discount: 0, tax: 0 }
  ],
  payments: [{ methodId: cashMethodId, amount: 150_000_000, destination: 'CASH' }]
} as any)

const grant = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
assert.equal(Number(grant.basisAtIssue), 150_000_000, 'N ریشه = 150 میلیون')

const lineOf = (invoiceId: number, variantId: number) =>
  Number((sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(invoiceId, variantId) as any).id)

// تعویض ۱: پیش‌بینی باید با N دفتر پس از ثبت برابر باشد.
const firstPreview: any = await salesService.previewExchangeFunding({
  invoiceId: F.id, lines: [{ saleItemId: lineOf(F.id, A), qty: 1 }],
  replacements: [{ variantId: B, qty: 1, unitPrice: 95_000_000, discount: 0, tax: 0 }], discountTransferOption: 'NO'
} as any)
assert.equal(firstPreview.ok, true, firstPreview.error)
assert.equal(firstPreview.reward.basisAfter, 165_000_000)
// تعویض ۱: A ⇒ B
const first: any = await salesService.createExchange({
  userId, shiftId, invoiceId: F.id,
  lines: [{ saleItemId: lineOf(F.id, A), qty: 1 }],
  replacements: [{ variantId: B, qty: 1, unitPrice: 95_000_000, discount: 0, tax: 0 }],
  methodId: cashMethodId, discountTransferOption: 'NO', refundMode: 'STORE_CREDIT'
} as any)
assert.equal(
  (sql.prepare('SELECT status FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any).status,
  'ISSUED',
  'بعد از تعویض ۱، N = 165 ≥ 100 ⇒ هنوز معتبر'
)

assert.equal(await chainNetValue(db, F.id), firstPreview.reward.basisAfter)
// تعویض ۲: B (در فاکتور تعویض ۱) ⇒ D
const replacementInvoiceId = Number(first.exchangeInvoiceId)
const secondPreview: any = await salesService.previewExchangeFunding({
  invoiceId: replacementInvoiceId, lines: [{ saleItemId: lineOf(replacementInvoiceId, B), qty: 1 }],
  replacements: [{ variantId: D, qty: 1, unitPrice: 60_000_000, discount: 0, tax: 0 }], discountTransferOption: 'NO'
} as any)
assert.equal(secondPreview.ok, true, secondPreview.error)
assert.equal(secondPreview.reward.basisAfter, 130_000_000)
const second: any = await salesService.createExchange({
  userId, shiftId, invoiceId: replacementInvoiceId,
  lines: [{ saleItemId: lineOf(replacementInvoiceId, B), qty: 1 }],
  replacements: [{ variantId: D, qty: 1, unitPrice: 60_000_000, discount: 0, tax: 0 }],
  methodId: cashMethodId, discountTransferOption: 'NO', refundMode: 'STORE_CREDIT'
} as any)

assert.equal(await chainNetValue(db, F.id), secondPreview.reward.basisAfter)
const after = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
assert.equal(after.status, 'ISSUED', 'N = 130 ≥ 100 ⇒ پاداش معتبر می‌ماند')
assert.equal(after.voidedAt, null)
assert.equal(after.voidReturnId, null)
const reward = sql.prepare('SELECT status FROM "StoreCredit" WHERE id=?').get(Number(after.storeCreditId)) as any
assert.equal(reward.status, 'ACTIVE', 'بارکد پاداش فعال بماند')

console.log('reward-chain-keep-s15a: PASS')
