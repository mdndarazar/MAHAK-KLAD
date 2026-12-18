// S9-ب (DB) — YES_ZERO روی حالت S8-ب: انتقال ۰ (Δ = −۳۵ منفی) ⇒ N = ۷۵، باطل؛ مثل NO.
// ریشه F: A (قیمت ۱۰۰، تخفیف ردیف ۲۰، خالص ۸۰) + C (۳۰). N ریشه = ۱۱۰ میلیون، پاداش ۵۰۰ هزار.
// تعویض A ⇒ B (۴۵)، گزینه YES_ZERO. N جدید = ۳۰ + ۴۵ = ۷۵ < ۱۰۰ ⇒ VOID، x = ۰، مانده ۵۰۰ هزار.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-chain-void-s9b.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-s9b-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-s9b-cashier')
const shiftId = seed.insert('Shift', { name: 'reward-s9b', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cashMethodId = seed.insert('PaymentMethod', { key: 'S9B-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(
  JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
)
const categoryId = seed.category('reward-s9b-cat')
const productId = seed.product('reward-s9b-prod', categoryId)
const mk = (code: string, price: number) => {
  const id = seed.variant(productId, code)
  sql.prepare('UPDATE "ProductVariant" SET stock=20, salePrice=? WHERE id=?').run(price, id)
  return id
}
const CP = 30_000_000
const BP = 45_000_000
const A = mk('S9BA', 100_000_000)
const B = mk('S9BB', BP)
const C = mk('S9BC', CP)

const F = await salesService.create({
  userId,
  shiftId,
  lines: [
    { variantId: A, qty: 1, unitPrice: 100_000_000, discount: 20_000_000, tax: 0 },
    { variantId: C, qty: 1, unitPrice: CP, discount: 0, tax: 0 }
  ],
  payments: [{ methodId: cashMethodId, amount: 80_000_000 + CP, destination: 'CASH' }]
} as any)

const grantBefore = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
assert.equal(grantBefore.status, 'ISSUED', 'پاداش ریشه باید ISSUED باشد')
assert.equal(Number(grantBefore.basisAtIssue), 110_000_000, 'N ریشه = 110 میلیون')

const items = sql.prepare('SELECT id, variantId FROM "SaleInvoiceItem" WHERE invoiceId=?').all(F.id) as any[]
const lineA = items.find((i) => Number(i.variantId) === A)
const exchange: any = await salesService.createExchange({
  userId,
  shiftId,
  invoiceId: F.id,
  lines: [{ saleItemId: Number(lineA.id), qty: 1 }],
  replacements: [{ variantId: B, qty: 1, unitPrice: BP, discount: 0, tax: 0 }],
  methodId: cashMethodId,
  discountTransferOption: 'YES_ZERO',
  refundMode: 'STORE_CREDIT'
} as any)

assert.equal(Number(exchange.diff), -35_000_000, 'مابه‌التفاوت = 45 − 80 = −35 میلیون')

const grant = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
assert.equal(grant.status, 'VOIDED', 'N = 75 < 100 ⇒ پاداش باطل')
assert.equal(Number(grant.voidBasisN), 75_000_000, 'N جدید = 30 + 45')
assert.equal(Number(grant.voidReturnId), Number(exchange.returnId), 'سند باطل‌ساز همان تعویض است')
assert.equal(Number(grant.clawbackAmount), 0, 'بارکد خرج نشده؛ x = ۰')
assert.equal(Number(grant.voidedUnusedAmount), 500_000, 'مانده‌ی باطل‌شده = کل بارکد')
assert.ok(grant.voidedAt, 'زمان ابطال ثبت شود')

const reward = sql.prepare('SELECT * FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any
assert.equal(reward.status, 'CANCELED', 'بارکد پاداش CANCELED شود')
assert.ok(reward.voidedAt, 'بارکد پاداش voidedAt داشته باشد')

const auditRows = sql.prepare("SELECT action, entity FROM \"AuditLog\" WHERE entity='SaleRewardGrant' AND entityId=?").all(Number(grant.id)) as any[]
assert.ok(auditRows.length >= 1, 'ابطال پاداش در AuditLog ثبت شود')

// بارکد EXCHANGE جدید (منشأ تعویض) نباید باطل شود؛ فقط بارکد پاداش.
const exchangeCredits = sql.prepare("SELECT status FROM \"StoreCredit\" WHERE source='EXCHANGE' AND returnId=?").all(Number(exchange.returnId)) as any[]
assert.equal(exchangeCredits.length, 1, 'اعتبار مابه‌التفاوت تعویض باید یک ردیف باشد')
assert.notEqual(exchangeCredits[0].status, 'CANCELED', 'اعتبار تعویض نباید باطل شود')

console.log('reward-chain-void-s9b: PASS')
