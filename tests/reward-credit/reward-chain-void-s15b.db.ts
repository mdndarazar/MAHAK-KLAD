// S15-ب (DB) — دو تعویض روی یک زنجیره؛ N زیر آستانه ⇒ باطل (x = ۰).
// ریشه F: A (۱۰۰، تخفیف ۲۰، خالص ۸۰) + C (۷۰)؛ N = ۱۵۰، پاداش ۵۰۰ هزار.
// تعویض ۱: A ⇒ B (۹۵)، NO؛ N = ۱۶۵.
// تعویض ۲ روی B: B (۹۵) ⇒ D (۲۵)، NO؛ N = ۱۵۰ − ۸۰ + ۹۵ − ۹۵ + ۲۵ = ۹۵ < ۱۰۰ ⇒ VOID.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-chain-void-s15b.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-void-s15b-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-s15b-cashier')
const shiftId = seed.insert('Shift', { name: 'reward-s15b', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cashMethodId = seed.insert('PaymentMethod', { key: 'S15B-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(
  JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
)
const categoryId = seed.category('reward-s15b-cat')
const productId = seed.product('reward-s15b-prod', categoryId)
const mk = (code: string, price: number) => {
  const id = seed.variant(productId, code)
  sql.prepare('UPDATE "ProductVariant" SET stock=20, salePrice=? WHERE id=?').run(price, id)
  return id
}
const A = mk('S15A', 100_000_000)
const B = mk('S15B', 95_000_000)
const C = mk('S15C', 70_000_000)
const D = mk('S15D', 25_000_000)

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

// تعویض ۲: B (در فاکتور تعویض ۱) ⇒ D
const replacementInvoiceId = Number(first.exchangeInvoiceId)
// Payment of a positive exchange difference belongs to the replacement
// invoice, not the source. A future x settlement must account for this split:
// recording the same real tender again in reports or treating it as a source
// Payment would duplicate money or alter the wrong invoice's debt.
const exchangeTender = sql.prepare('SELECT invoiceId, amount, destination FROM "Payment" WHERE invoiceId=? AND destination=?').all(replacementInvoiceId, 'CASH') as any[]
assert.equal(exchangeTender.length, 1)
assert.equal(Number(exchangeTender[0].invoiceId), replacementInvoiceId)
assert.equal(Number(exchangeTender[0].amount), 15_000_000)
assert.equal(Number((sql.prepare('SELECT COUNT(*) AS n FROM "Payment" WHERE invoiceId=? AND amount=?').get(F.id, 15_000_000) as any).n), 0)
const secondPreview: any = await salesService.previewExchangeFunding({
  invoiceId: replacementInvoiceId, lines: [{ saleItemId: lineOf(replacementInvoiceId, B), qty: 1 }],
  replacements: [{ variantId: D, qty: 1, unitPrice: 25_000_000, discount: 0, tax: 0 }], discountTransferOption: 'NO'
} as any)
assert.equal(secondPreview.ok, true, secondPreview.error)
assert.deepEqual(secondPreview.reward, { basisBefore: 165_000_000, basisAfter: 95_000_000, voidCount: 1, clawback: 0 })
const second: any = await salesService.createExchange({
  userId, shiftId, invoiceId: replacementInvoiceId,
  lines: [{ saleItemId: lineOf(replacementInvoiceId, B), qty: 1 }],
  replacements: [{ variantId: D, qty: 1, unitPrice: 25_000_000, discount: 0, tax: 0 }],
  methodId: cashMethodId, discountTransferOption: 'NO', refundMode: 'STORE_CREDIT'
} as any)

const after = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
assert.equal(after.status, 'VOIDED', 'N = 95 < 100 ⇒ باطل')
assert.equal(Number(after.voidBasisN), secondPreview.reward.basisAfter)
assert.equal(Number(after.voidBasisN), 95_000_000, 'N = 150 − 80 + 95 − 95 + 25')
assert.equal(Number(after.voidReturnId), Number(second.returnId), 'سند باطل‌ساز تعویض ۲ است')
assert.equal(Number(after.clawbackAmount), 0, 'بارکد خرج نشده؛ x = ۰')
assert.equal(Number(after.voidedUnusedAmount), 500_000, 'مانده = کل بارکد')
const reward = sql.prepare('SELECT status FROM "StoreCredit" WHERE id=?').get(Number(after.storeCreditId)) as any
assert.equal(reward.status, 'CANCELED')

console.log('reward-chain-void-s15b: PASS')
