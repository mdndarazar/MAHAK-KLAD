// دفتر آزمون S1، S19، S21 و S37 (بخش ۹ و ۱۵-۳): روش‌های پرداخت تفاوت x و ترتیب G/F.
// X = ۱۰۰ میلیون، Y = ۵۰۰ هزار. F = ۱۰۰ میلیون نقد (A = ۳۰، B = ۷۰).
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-clawback-methods.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-methods-'))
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
const userId = seed.user('reward-methods')
const shiftId = seed.insert('Shift', { name: 'reward-methods', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'M-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'M-CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(
  JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
)
const categoryId = seed.category('reward-methods-cat')
const productId = seed.product('reward-methods-prod', categoryId)
let n = 0
const mk = (price: number) => {
  const id = seed.variant(productId, `m-${++n}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=50, salePrice=? WHERE id=?').run(price, id)
  return id
}
const lineOf = (invoiceId: number, variantId: number) =>
  Number((sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(invoiceId, variantId) as any).id)

async function chain(tag: string) {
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
  assert.equal(grant.status, 'ISSUED', `${tag}: پاداش ISSUED`)
  return { F, A, grant }
}
async function spend(grant: any, spendAmt: number) {
  const code = (sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any).code
  const C = mk(5_000_000)
  await salesService.create({
    userId, shiftId,
    lines: [{ variantId: C, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
    storeCredits: [{ code, requestedAmount: spendAmt }],
    payments: [{ methodId: cash, amount: 5_000_000 - spendAmt, destination: 'CASH' }]
  } as any)
}

// ---------- S1: پاداش خرج‌نشده؛ برگشت ۳۰ میلیون ⇒ باطل، x = ۰، کل ۵۰۰ هزار باطل ----------
{
  const { F, A, grant } = await chain('s1')
  const ret: any = await salesService.createReturn({
    userId, shiftId, invoiceId: F.id, full: false,
    lines: [{ saleItemId: lineOf(F.id, A), qty: 1 }], refundMethod: 'CASH', refundAmount: 30_000_000
  } as any)
  const g = sql.prepare('SELECT status, clawbackAmount, voidedUnusedAmount FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)) as any
  assert.equal(g.status, 'VOIDED', 'S1: باطل')
  assert.equal(Number(g.clawbackAmount), 0, 'S1: x = ۰')
  assert.equal(Number(g.voidedUnusedAmount), 500_000, 'S1: کل بارکد باطل')
  const bc = sql.prepare("SELECT status FROM \"StoreCredit\" WHERE id=?").get(Number(grant.storeCreditId)) as any
  assert.equal(bc.status, 'CANCELED', 'S1: بارکد CANCELED')
  const sr = sql.prepare('SELECT refundAmount FROM "SaleReturn" WHERE id=?').get(Number(ret.id)) as any
  assert.equal(Number(sr.refundAmount), 30_000_000, 'S1: بازپرداخت کامل ۳۰ میلیون')
  assert.equal(Number(sql.prepare('SELECT COUNT(*) AS n FROM "RewardClawbackPayment" WHERE grantId=?').get(Number(grant.id)).n), 0, 'S1: بدون ردیف تسویه')
}

// ---------- S19: برگشت G (خرج‌کننده) پیش از F ⇒ x = ۰ هنگام برگشت F ----------
{
  const { F, A, grant } = await chain('s19')
  const C = mk(5_000_000)
  const G: any = await salesService.create({
    userId, shiftId,
    lines: [{ variantId: C, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
    storeCredits: [{ code: (sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any).code, requestedAmount: 500_000 }],
    payments: [{ methodId: cash, amount: 4_500_000, destination: 'CASH' }]
  } as any)
  await salesService.createReturn({
    userId, shiftId, invoiceId: G.id, full: true, refundMethod: 'CASH', refundAmount: 4_500_000
  } as any)
  const lineage = sql.prepare('SELECT usedAmount FROM "StoreCreditLineage" WHERE id=?').get(Number(grant.lineageId)) as any
  assert.equal(Number(lineage.usedAmount), 0, 'S19: برگشت کامل G مصرف را صفر کرد')
  await salesService.createReturn({
    userId, shiftId, invoiceId: F.id, full: false,
    lines: [{ saleItemId: lineOf(F.id, A), qty: 1 }], refundMethod: 'CASH', refundAmount: 30_000_000
  } as any)
  const g = sql.prepare('SELECT status, clawbackAmount FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)) as any
  assert.equal(g.status, 'VOIDED', 'S19: باطل')
  assert.equal(Number(g.clawbackAmount), 0, 'S19: x = ۰ هنگام برگشت F')
}

/** فاکتور کوچک (مثل S3): برگشت A = ۳۰۰ هزار، بازپرداخت کمتر از x (۵۰۰ هزار) ⇒ تفاوت را مشتری می‌دهد. */
async function smallChain(tag: string) {
  const A = mk(300_000), B = mk(99_700_000)
  const F: any = await salesService.create({
    userId, shiftId,
    lines: [
      { variantId: B, qty: 1, unitPrice: 99_700_000, discount: 0, tax: 0 },
      { variantId: A, qty: 1, unitPrice: 300_000, discount: 0, tax: 0 }
    ],
    payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }]
  } as any)
  const grant = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
  assert.equal(grant.status, 'ISSUED', `${tag}: پاداش ISSUED`)
  await spend(grant, 500_000)
  return { F, A, grant }
}
const counts = () => ({
  returns: (sql.prepare('SELECT COUNT(*) AS n FROM "SaleReturn"').get() as any).n,
  moves: (sql.prepare('SELECT COUNT(*) AS n FROM "CashMovement"').get() as any).n,
  payments: (sql.prepare('SELECT COUNT(*) AS n FROM "RewardClawbackPayment"').get() as any).n
})

// ---------- S21: مشتری تفاوت x را نمی‌دهد ⇒ تراکنش کامل رد؛ هیچ ردیفی نیست ----------
{
  const { F, A, grant } = await smallChain('s21')
  const before = counts()
  await assert.rejects(
    salesService.createReturn({
      userId, shiftId, invoiceId: F.id, full: false,
      lines: [{ saleItemId: lineOf(F.id, A), qty: 1 }], refundMethod: 'CASH', refundAmount: 300_000
    } as any),
    /تسویه|بارکد پاداش/
  )
  assert.deepEqual(counts(), before, 'S21: هیچ برگشت، حرکت صندوقی یا تسویه ثبت نشود')
  const g = sql.prepare('SELECT status FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)) as any
  assert.equal(g.status, 'ISSUED', 'S21: پاداش همچنان ISSUED')
}

// ---------- S37 الف: نقد (همان S3 در reward-clawback-settle؛ اینجا فقط مقایسه‌ی مسیر) ----------
// ---------- S37 ب: کارت ۲۰۰ هزار ⇒ فقط customerPaidCard؛ هیچ ورودی نقدی صندوق ----------
{
  const { F, A, grant } = await smallChain('s37b')
  const ret: any = await salesService.createReturn({
    userId, shiftId, invoiceId: F.id, full: false,
    lines: [{ saleItemId: lineOf(F.id, A), qty: 1 }], refundMethod: 'CASH', refundAmount: 300_000,
    rewardClawbackCard: 200_000
  } as any)
  const pay = sql.prepare('SELECT customerPaidCash, customerPaidCard FROM "RewardClawbackPayment" WHERE grantId=?').get(Number(grant.id)) as any
  assert.equal(Number(pay.customerPaidCash), 0, 'S37-ب: نقدی صفر')
  assert.equal(Number(pay.customerPaidCard), 200_000, 'S37-ب: کارتی ۲۰۰ هزار')
  const cashIn = sql.prepare("SELECT COUNT(*) AS n FROM \"CashMovement\" WHERE refType='RewardClawbackPayment' AND refId=?").get(Number(ret.id)) as any
  assert.equal(Number(cashIn.n), 0, 'S37-ب: ورودی نقدی صندوق نباشد (فقط عدد مرجع کارت)')
  const debt = await invoiceRemaining(db, F.id, 100_000_000, 100_000_000)
  assert.equal(debt.remaining, 0, 'S37-ب: بدهی صفر')
  assert.equal(debt.overpaid, 0, 'S37-ب: اضافه‌دریافت صفر')
}

// ---------- S37 ج: ترکیبی نقد ۱۰۰ هزار + کارت ۱۰۰ هزار ----------
{
  const { F, A, grant } = await smallChain('s37c')
  const ret: any = await salesService.createReturn({
    userId, shiftId, invoiceId: F.id, full: false,
    lines: [{ saleItemId: lineOf(F.id, A), qty: 1 }], refundMethod: 'CASH', refundAmount: 300_000,
    rewardClawbackCash: 100_000, rewardClawbackCard: 100_000
  } as any)
  const pay = sql.prepare('SELECT customerPaidCash, customerPaidCard FROM "RewardClawbackPayment" WHERE grantId=?').get(Number(grant.id)) as any
  assert.equal(Number(pay.customerPaidCash), 100_000, 'S37-ج: نقد ۱۰۰ هزار')
  assert.equal(Number(pay.customerPaidCard), 100_000, 'S37-ج: کارت ۱۰۰ هزار')
  void ret
}

// ---------- S37 د: بارکد اعتباری برای تفاوت x ⇒ رد؛ هیچ ردیفی ----------
{
  const { F, A, grant } = await smallChain('s37d')
  const before = counts()
  await assert.rejects(
    salesService.createReturn({
      userId, shiftId, invoiceId: F.id, full: false,
      lines: [{ saleItemId: lineOf(F.id, A), qty: 1 }], refundMethod: 'STORE_CREDIT', refundAmount: 300_000
    } as any)
  )
  assert.deepEqual(counts(), before, 'S37-د: هیچ ردیفی')
  const g = sql.prepare('SELECT status FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)) as any
  assert.equal(g.status, 'ISSUED')
}
console.log('S1/S19/S21/S37 OK')
