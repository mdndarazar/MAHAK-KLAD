// بخش ۸ گام ۵ (اصلاح‌شده با تصمیم مالک) و S17 (DB):
// بارکد پاداش ۵۰۰ هزار؛ ۲۰۰ هزار خرج شده (G)؛ برگشت F ⇒ VOID.
// x = ۲۰۰ هزار از بازپرداخت کم می‌شود؛ مانده‌ی تسویه‌نشده ۳۰۰ هزار با **جانشین**
// بارکد پاداش (sourceInvoiceId = F، همان lineage) صادر می‌شود؛ voidedUnusedAmount = ۰.
// و بارکد اصلی CANCELED می‌شود.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-voided-reward-exchange-child-s26.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-successor-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const { invoiceRemaining } = await import('../../src/main/services/invoiceDebt.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-successor-cashier')
const shiftId = seed.insert('Shift', { name: 'reward-successor', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cashMethodId = seed.insert('PaymentMethod', { key: 'RS-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(
  JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
)
const categoryId = seed.category('reward-successor-cat')
const productId = seed.product('reward-successor-prod', categoryId)
const mk = (code: string, price: number) => {
  const id = seed.variant(productId, code)
  sql.prepare('UPDATE "ProductVariant" SET stock=50, salePrice=? WHERE id=?').run(price, id)
  return id
}

const A = mk('RSA', 30_000_000)
const B = mk('RSB', 70_000_000)
const F: any = await salesService.create({
  userId,
  shiftId,
  lines: [
    { variantId: A, qty: 1, unitPrice: 30_000_000, discount: 0, tax: 0 },
    { variantId: B, qty: 1, unitPrice: 70_000_000, discount: 0, tax: 0 }
  ],
  payments: [{ methodId: cashMethodId, amount: 100_000_000, destination: 'CASH' }]
} as any)
const grant = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
const rewardRow = sql.prepare('SELECT * FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any
const C = mk('RSC', 5_000_000)
const G: any = await salesService.create({
  userId,
  shiftId,
  lines: [{ variantId: C, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
  storeCredits: [{ code: rewardRow.code, requestedAmount: 200_000 }],
  payments: [{ methodId: cashMethodId, amount: 4_800_000, destination: 'CASH' }]
} as any)

const sourceLines = sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?').all(F.id) as any[]
const ret: any = await salesService.createReturn({
  userId, shiftId, invoiceId: F.id, full: true,
  lines: sourceLines.map((row) => ({ saleItemId: Number(row.id), qty: 1 })), refundMethod: 'CASH', refundAmount: 100_000_000
} as any)
const rid = Number(ret.id ?? ret.returnId)

const g = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)) as any
assert.equal(g.status, 'VOIDED', 'N = 70 < 100 ⇒ باطل')
assert.equal(Number(g.clawbackAmount), 200_000, 'x = مصرف خالص = 200 هزار')
assert.equal(Number(g.voidedUnusedAmount), 0, 'مانده با جانشین تسویه شده؛ voidedUnused صفر')

const original = sql.prepare('SELECT status, voidedAt FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any
assert.equal(original.status, 'CANCELED', 'بارکد اصلی باطل شود')
assert.ok(original.voidedAt, 'زمان ابطال ثبت شود')

// G با اعتبار پاداش پرداخت شده است؛ تعویض آن یک فرزند می‌سازد، سپس کالای فرزند برمی‌گردد.
const gItem = sql.prepare(`SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?`).get(G.id) as any
const exchange: any = await salesService.createExchange({
  userId, shiftId, invoiceId: G.id,
  lines: [{ saleItemId: Number(gItem.id), qty: 1 }],
  replacements: [{ variantId: C, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
  methodId: cashMethodId, discountTransferOption: 'NO', refundMode: 'STORE_CREDIT'
} as any)
const childId = Number(exchange.exchangeInvoiceId)
const childItem = sql.prepare(`SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?`).get(childId) as any
const childReturn: any = await salesService.createReturn({
  userId, shiftId, invoiceId: childId, full: true,
  lines: [{ saleItemId: Number(childItem.id), qty: 1 }], refundMethod: 'STORE_CREDIT', refundAmount: 5_000_000
} as any)
const childReturnId = Number(childReturn.id ?? childReturn.returnId)
assert.equal(Number(childReturn.exchangeSourceCreditClosedExpiredAmount ?? 0), 0, 'سهم REWARD باطل‌شده منقضی شمرده نشود')
assert.equal(Number(sql.prepare(`SELECT COUNT(*) AS n FROM "StoreCredit" WHERE source=? AND returnId=?`).get('REWARD', childReturnId).n), 0, 'برای REWARD باطل‌شده جانشین صادر نشود')

const successors = sql.prepare(
  "SELECT id, amount, status, source, sourceInvoiceId, lineageId, returnId FROM \"StoreCredit\" WHERE source='REWARD' AND returnId=?"
).all(rid) as any[]
assert.equal(successors.length, 1, 'یک جانشین پاداش برای مانده صادر شود')
const s = successors[0]
assert.equal(Number(s.amount), 300_000, 'جانشین = مانده‌ی ۵۰۰ − ۲۰۰ هزار')
assert.equal(s.status, 'ACTIVE', 'جانشین فعال و قابل تحویل')
assert.equal(Number(s.sourceInvoiceId), F.id, 'sourceInvoiceId = فاکتور اصلی F')
assert.equal(Number(s.lineageId), Number(rewardRow.lineageId ?? grant.lineageId), 'همان lineage')

const r = sql.prepare('SELECT refundAmount FROM "SaleReturn" WHERE id=?').get(rid) as any
assert.equal(Number(r.refundAmount), 99_800_000, 'بازپرداخت خالص = 100 − 0٫2 میلیون')
const pay = sql.prepare('SELECT * FROM "RewardClawbackPayment" WHERE grantId=?').get(Number(grant.id)) as any
assert.equal(Number(pay.clawbackAmount), 200_000)
assert.equal(Number(pay.offsetFromRefund), 200_000)

const debt = await invoiceRemaining(db, F.id, 100_000_000, 100_000_000)
assert.equal(debt.remaining, 0, 'بدهی F صفر')
assert.equal(debt.overpaid, 0, 'اضافه‌دریافت کاذب نباشد')
assert.equal(debt.payable, 200_000, 'پس از برگشت کامل F فقط بدهی x باقی است')

console.log('reward-voided-reward-exchange-child-s26: PASS')
