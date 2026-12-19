// S8-YES (DB) — گزینه‌ی YES در مسیر واقعی: انتقال کامل بازپرداخت را بالا می‌برد ⇒ YES خاموش
// (قاعده‌ی مالک: YES فقط وقتی بازپرداخت بالا نمی‌رود). تعویض ثبت نمی‌شود.
// ریشه F: A (۱۰۰، تخفیف ردیف ۲۰، خالص ۸۰) + C (۷۰)؛ N = ۱۵۰. تعویض A ⇒ B (۹۵)، گزینه YES_ZERO.
// N جدید = ۷۰ + ۹۵ = ۱۶۵ ≥ ۱۰۰ ⇒ KEEP. Δ = +۱۵ ⇒ diff = ۰، بدون اعتبار مابه‌التفاوت.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-chain-yes-disabled-s8.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-yes-s8-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-yes-cashier')
const shiftId = seed.insert('Shift', { name: 'reward-yes', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cashMethodId = seed.insert('PaymentMethod', { key: 'RY-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(
  JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
)
const categoryId = seed.category('reward-yes-cat')
const productId = seed.product('reward-yes-prod', categoryId)
const mk = (code: string, price: number) => {
  const id = seed.variant(productId, code)
  sql.prepare('UPDATE "ProductVariant" SET stock=20, salePrice=? WHERE id=?').run(price, id)
  return id
}
const CP = 70_000_000
const BP = 95_000_000
const A = mk('RYA', 100_000_000)
const B = mk('RYB', BP)
const C = mk('RYC', CP)

const F = await salesService.create({
  userId,
  shiftId,
  lines: [
    { variantId: A, qty: 1, unitPrice: 100_000_000, discount: 20_000_000, tax: 0 },
    { variantId: C, qty: 1, unitPrice: CP, discount: 0, tax: 0 }
  ],
  payments: [{ methodId: cashMethodId, amount: 80_000_000 + CP, destination: 'CASH' }]
} as any)

const items = sql.prepare('SELECT id, variantId FROM "SaleInvoiceItem" WHERE invoiceId=?').all(F.id) as any[]
const lineA = items.find((i) => Number(i.variantId) === A)
let refusal: unknown = null
try {
  await salesService.createExchange({
    userId,
    shiftId,
    invoiceId: F.id,
    lines: [{ saleItemId: Number(lineA.id), qty: 1 }],
    replacements: [{ variantId: B, qty: 1, unitPrice: BP, discount: 0, tax: 0 }],
    methodId: cashMethodId,
    discountTransferOption: 'YES',
    refundMode: 'STORE_CREDIT'
  } as any)
} catch (err) {
  refusal = err
}
assert.ok(refusal instanceof Error, 'YES باید رد شود')
assert.match(String((refusal as Error).message), /بازپرداخت|ارزش نهایی برگشتی/, 'توضیح کوتاه فارسی نشان داده شود')
assert.equal(Number(sql.prepare('SELECT COUNT(*) AS n FROM "SaleReturn" WHERE invoiceId=?').get(F.id).n), 0, 'هیچ برگشتی نباید ثبت شود')
const grant = sql.prepare('SELECT status FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
assert.equal(grant.status, 'ISSUED', 'پاداش دست نخورده بماند')

console.log('reward-chain-yes-disabled-s8: PASS')
