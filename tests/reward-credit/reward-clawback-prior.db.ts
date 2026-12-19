// دفتر آزمون S5، S6، S16 و S33 (بخش ۹-۲ و ۱۵-۳): x با بارکد قبلی و پرداخت کسری مشتری.
// X = ۱۰ میلیون، Y = ۵۰۰ هزار. پیش‌فرض: بارکد قبلی (EXCHANGE) ۲ یا ۸ میلیون کاملاً خرج‌شده.
// G = ۱ یا ۵ میلیون با خرج کامل پاداش ۵۰۰ هزار.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-clawback-prior.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-prior-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { issueStoreCredit } = await import('../../src/main/services/StoreCreditService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const { invoiceRemaining } = await import('../../src/main/services/invoiceDebt.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-prior')
const shiftId = seed.insert('Shift', { name: 'reward-prior', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'P-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(
  JSON.stringify({ enabled: true, thresholdX: 10_000_000, rewardY: 500_000 })
)
const categoryId = seed.category('reward-prior-cat')
const productId = seed.product('reward-prior-prod', categoryId)
let n = 0
const mk = (price: number) => {
  const id = seed.variant(productId, `p-${++n}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=50, salePrice=? WHERE id=?').run(price, id)
  return id
}
const lineOf = (invoiceId: number, variantId: number) =>
  Number((sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(invoiceId, variantId) as any).id)

/** بارکد قبلی (EXCHANGE) با مبلغ داده‌شده؛ همان نوع بارکد برگشت/تعویض عادی. */
async function priorCredit(amount: number): Promise<string> {
  const c: any = await issueStoreCredit(db as any, {
    amount, source: 'EXCHANGE', userId, issuedAt: new Date(), days: null,
    multiUse: false, maxUses: 1, carryRemainder: true, restrictScope: 'ALL', status: 'ACTIVE'
  } as any)
  return c.code
}

/** فاکتور F: دو قلم (A و B) با پرداخت داده‌شده. پاداش روی N ≥ X صادر می‌شود. */
async function makeF(tag: string, priceA: number, priceB: number, payments: any[], storeCredits: any[] = []) {
  const A = mk(priceA), B = mk(priceB)
  const F: any = await salesService.create({
    userId, shiftId,
    lines: [
      { variantId: A, qty: 1, unitPrice: priceA, discount: 0, tax: 0 },
      { variantId: B, qty: 1, unitPrice: priceB, discount: 0, tax: 0 }
    ],
    storeCredits, payments
  } as any)
  const grant = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
  return { F, A, B, grant, tag }
}

async function spendReward(grant: any, spend: number) {
  const rewardCode = (sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any).code
  const C = mk(5_000_000)
  return salesService.create({
    userId, shiftId,
    lines: [{ variantId: C, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
    storeCredits: [{ code: rewardCode, requestedAmount: spend }],
    payments: [{ methodId: cash, amount: 5_000_000 - spend, destination: 'CASH' }]
  } as any)
}

// ---------- S5: F = ۸ میلیون بارکد قبلی + ۲ میلیون نقد؛ برگشت ۹ میلیون؛ پاداش خرج‌شده ----------
{
  const code = await priorCredit(2_000_000)
  const { F, A, B, grant } = await makeF('s5', 9_000_000, 1_000_000,
    [{ methodId: cash, amount: 8_000_000, destination: 'CASH' }], [{ code, requestedAmount: 2_000_000 }])
  assert.equal(grant.status, 'ISSUED', 'S5: پاداش ISSUED')
  await spendReward(grant, 500_000)
  const ret: any = await salesService.createReturn({
    userId, shiftId, invoiceId: F.id, full: false,
    lines: [{ saleItemId: lineOf(F.id, A), qty: 1 }], refundMethod: 'CASH', refundAmount: 7_000_000,
    rewardClawbackCash: 0
  } as any)
  const rid = Number(ret.id)
  const g = sql.prepare('SELECT status, clawbackAmount FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)) as any
  assert.equal(g.status, 'VOIDED', 'S5: N = ۱ میلیون < ۱۰ ⇒ باطل')
  assert.equal(Number(g.clawbackAmount), 500_000, 'S5: x = ۵۰۰ هزار')
  const sr = sql.prepare('SELECT refundAmount FROM "SaleReturn" WHERE id=?').get(rid) as any
  assert.equal(Number(sr.refundAmount), 6_500_000, 'S5: بازپرداخت = ۷ − ۰٫۵ میلیون')
  const prior = sql.prepare("SELECT COUNT(*) AS n FROM \"StoreCredit\" WHERE returnId=? AND source='EXCHANGE'").get(rid) as any
  assert.equal(Number(prior.n), 1, 'S5: ۲ میلیون به بارکد قبلی برمی‌گردد')
  const debt = await invoiceRemaining(db, F.id, 10_000_000, 10_000_000)
  assert.equal(debt.overpaid, 0, 'S5: اضافه‌دریافت کاذب نباشد')
  assert.equal(debt.remaining, 0, 'S5: بدهی صفر')
  void B
}

// ---------- S6: مثل S5 بدون خرج پاداش ⇒ x = ۰ و ۷ میلیون نقد ----------
{
  const code = await priorCredit(2_000_000)
  const { F, A, grant } = await makeF('s6', 9_000_000, 1_000_000,
    [{ methodId: cash, amount: 8_000_000, destination: 'CASH' }], [{ code, requestedAmount: 2_000_000 }])
  const ret: any = await salesService.createReturn({
    userId, shiftId, invoiceId: F.id, full: false,
    lines: [{ saleItemId: lineOf(F.id, A), qty: 1 }], refundMethod: 'CASH', refundAmount: 7_000_000
  } as any)
  const g = sql.prepare('SELECT status, clawbackAmount, voidedUnusedAmount FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)) as any
  assert.equal(g.status, 'VOIDED', 'S6: باطل (N = ۱ میلیون)')
  assert.equal(Number(g.clawbackAmount), 0, 'S6: x = ۰')
  assert.equal(Number(g.voidedUnusedAmount), 500_000, 'S6: بارکد خرج‌نشده کامل باطل')
  const sr = sql.prepare('SELECT refundAmount FROM "SaleReturn" WHERE id=?').get(Number(ret.id)) as any
  assert.equal(Number(sr.refundAmount), 7_000_000, 'S6: ۷ میلیون نقد')
}

// ---------- S16: F = ۱۰ میلیون نقد؛ G با ۵۰۰ هزار پاداش؛ برگشت ۴۰۰ هزار ⇒ مشتری ۱۰۰ هزار می‌دهد ----------
{
  const { F, B, grant } = await makeF('s16', 9_600_000, 400_000, [{ methodId: cash, amount: 10_000_000, destination: 'CASH' }])
  assert.equal(grant.status, 'ISSUED')
  await spendReward(grant, 500_000)
  const ret: any = await salesService.createReturn({
    userId, shiftId, invoiceId: F.id, full: false,
    lines: [{ saleItemId: lineOf(F.id, B), qty: 1 }], refundMethod: 'CASH', refundAmount: 400_000,
    rewardClawbackCash: 100_000
  } as any)
  const rid = Number(ret.id)
  const g = sql.prepare('SELECT status, clawbackAmount FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)) as any
  assert.equal(g.status, 'VOIDED', 'S16: N = ۹٫۶ میلیون < ۱۰')
  assert.equal(Number(g.clawbackAmount), 500_000, 'S16: x = ۵۰۰ هزار')
  const pay = sql.prepare('SELECT customerPaidCash FROM "RewardClawbackPayment" WHERE returnId=?').get(rid) as any
  assert.equal(Number(pay.customerPaidCash), 100_000, 'S16: مشتری ۱۰۰ هزار نقد داده')
  const sr = sql.prepare('SELECT refundAmount FROM "SaleReturn" WHERE id=?').get(rid) as any
  assert.equal(Number(sr.refundAmount), 0, 'S16: بازپرداخت خالص صفر')
  const debt = await invoiceRemaining(db, F.id, 10_000_000, 10_000_000)
  assert.equal(debt.remaining, 0)
  assert.equal(debt.overpaid, 0)
}
// ---------- S33: F = ۸ میلیون بارکد قبلی + ۲ میلیون نقد؛ برگشت ۱ میلیون که کامل به بارکد قبلی می‌رود ----------
{
  const code = await priorCredit(8_000_000)
  const { F, A, grant } = await makeF('s33', 1_000_000, 9_000_000,
    [{ methodId: cash, amount: 2_000_000, destination: 'CASH' }], [{ code, requestedAmount: 8_000_000 }])
  assert.equal(grant.status, 'ISSUED', 'S33: N = ۱۰ میلیون ⇒ پاداش ISSUED')
  await spendReward(grant, 500_000)
  const ret: any = await salesService.createReturn({
    userId, shiftId, invoiceId: F.id, full: false,
    lines: [{ saleItemId: lineOf(F.id, A), qty: 1 }], refundMethod: 'CASH', refundAmount: 0,
    rewardClawbackCash: 500_000
  } as any)
  const rid = Number(ret.id)
  const g = sql.prepare('SELECT status, clawbackAmount FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)) as any
  assert.equal(g.status, 'VOIDED', 'S33: N = ۹ میلیون < ۱۰')
  assert.equal(Number(g.clawbackAmount), 500_000, 'S33: x = ۵۰۰ هزار')
  const pay = sql.prepare('SELECT customerPaidCash FROM "RewardClawbackPayment" WHERE returnId=?').get(rid) as any
  assert.equal(Number(pay.customerPaidCash), 500_000, 'S33: مشتری ۵۰۰ هزار نقد داده')
  const debt = await invoiceRemaining(db, F.id, 10_000_000, 10_000_000)
  assert.equal(debt.remaining, 0, 'S33: بدهی F صفر')
  assert.equal(debt.overpaid, 0, 'S33: اضافه‌دریافت صفر')
}
console.log('S5/S6/S16/S33 OK')
