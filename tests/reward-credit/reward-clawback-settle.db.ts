// بخش ۸ گام ۶ و ۹-۱/۹-۳ (DB): تسویه‌ی x بارکد پاداش خرج‌شده در برگشت.
// ریشه F = ۱۰۰ میلیون نقد (A = ۳۰ میلیون، B = ۷۰ میلیون)، پاداش ۵۰۰ هزار.
// G = ۵ میلیون: ۴٫۵ نقد + ۵۰۰ هزار بارکد پاداش (خرج کامل).
// S2: برگشت A (۳۰ میلیون) ⇒ N = ۷۰ < ۱۰۰ ⇒ VOID؛ x = ۵۰۰ هزار؛ بازپرداخت خالص ۲۹٫۵ میلیون.
// S3: برگشت ۳۰۰ هزار (کالای C) ⇒ بازپرداخت ۳۰۰ هزار؛ x = ۵۰۰ هزار؛ مشتری ۲۰۰ هزار نقد می‌دهد.
// S4: برگشت ۶۰۰ هزار ⇒ بازپرداخت ۶۰۰ هزار؛ فروشگاه ۱۰۰ هزار خالص می‌دهد.
// S44: همان S3 با بارکد اعتباری ⇒ رد؛ هیچ ردیفی نوشته نمی‌شود.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-clawback-settle.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-clawback-'))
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
const userId = seed.user('reward-clawback-cashier')
const shiftId = seed.insert('Shift', { name: 'reward-clawback', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cashMethodId = seed.insert('PaymentMethod', { key: 'RC-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(
  JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
)
const categoryId = seed.category('reward-clawback-cat')
const productId = seed.product('reward-clawback-prod', categoryId)
const mk = (code: string, price: number) => {
  const id = seed.variant(productId, code)
  sql.prepare('UPDATE "ProductVariant" SET stock=50, salePrice=? WHERE id=?').run(price, id)
  return id
}

/** یک زنجیره‌ی کامل: F (A و B)، G با خرج پاداش، و بارکد پاداش ISSUED. */
async function chain(tag: string, spend: number) {
  const A = mk(`${tag}-A`, 30_000_000)
  const B = mk(`${tag}-B`, 70_000_000)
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
  assert.equal(grant.status, 'ISSUED', `${tag}: پاداش ریشه ISSUED باشد`)
  const rewardCode = (sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any).code
  const C = mk(`${tag}-C`, 5_000_000)
  const G: any = await salesService.create({
    userId,
    shiftId,
    lines: [{ variantId: C, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
    storeCredits: [{ code: rewardCode, requestedAmount: spend }],
    payments: [{ methodId: cashMethodId, amount: 5_000_000 - spend, destination: 'CASH' }]
  } as any)
  assert.ok(G.id, `${tag}: فاکتور خرج پاداش ثبت شود`)
  const lineA = sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(F.id, A) as any
  return { F, A, B, grant, rewardCode, lineA }
}

const cashMoves = (returnId: number) =>
  sql.prepare("SELECT amount, type FROM \"CashMovement\" WHERE refType='RewardClawbackPayment' AND refId=?").all(returnId) as any[]

// ---------- S2: بازپرداخت ۳۰ میلیون، x = ۵۰۰ هزار ⇒ خالص ۲۹٫۵ میلیون ----------
{
  const { F, lineA, grant, rewardCode } = await chain('s2', 500_000)
  const ret: any = await salesService.createReturn({
    userId, shiftId, invoiceId: F.id, full: false,
    lines: [{ saleItemId: Number(lineA.id), qty: 1 }], refundMethod: 'CASH', refundAmount: 30_000_000
  } as any)
  const g = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)) as any
  assert.equal(g.status, 'VOIDED', 'S2: N = 70 < 100 ⇒ باطل')
  assert.equal(Number(g.clawbackAmount), 500_000, 'S2: x = 500 هزار')
  assert.equal(Number(g.voidedUnusedAmount), 0, 'S2: بارکد کاملاً خرج شده؛ مانده‌ای نیست')
  const r = sql.prepare('SELECT refundAmount, refundMethod FROM "SaleReturn" WHERE id=?').get(ret.id ?? ret.returnId) as any
  assert.equal(Number(r.refundAmount), 29_500_000, 'S2: بازپرداخت خالص = 30 − 0٫5 میلیون')
  const cm = sql.prepare("SELECT amount FROM \"CashMovement\" WHERE type='RETURN_REFUND' AND refType='SaleReturn' AND refId=?").get(ret.id ?? ret.returnId) as any
  assert.equal(Number(cm.amount), 29_500_000, 'S2: از کشو فقط ۲۹٫۵ میلیون خارج شود')
  const pay = sql.prepare('SELECT * FROM "RewardClawbackPayment" WHERE grantId=?').get(Number(grant.id)) as any
  assert.equal(Number(pay.clawbackAmount), 500_000)
  assert.equal(Number(pay.offsetFromRefund), 500_000, 'S2: کل x از بازپرداخت کم شد')
  assert.equal(Number(pay.customerPaidCash) + Number(pay.customerPaidCard), 0, 'S2: مشتری چیزی نداد')
  assert.equal(cashMoves(Number(pay.returnId)).length, 0, 'S2: ورودی نقدی صندوق نداریم')
  const debt = await invoiceRemaining(db, F.id, 100_000_000, 100_000_000)
  assert.equal(debt.remaining, 0, 'S2: بدهی F صفر')
  assert.equal(debt.overpaid, 0, 'S2: اضافه‌دریافت کاذب نداشته باشد')
  assert.equal(debt.payable, 70_500_000, 'S2: payableEff = 70 + 0٫5')
  assert.equal(debt.rewardDebt, 500_000)
  void rewardCode
}

// ---------- S3: بازپرداخت ۳۰۰ هزار، مشتری ۲۰۰ هزار نقد می‌دهد ----------
{
  const A = mk('s3-small', 300_000)
  const B = mk('s3-big', 99_700_000)
  const F: any = await salesService.create({
    userId, shiftId,
    lines: [
      { variantId: B, qty: 1, unitPrice: 99_700_000, discount: 0, tax: 0 },
      { variantId: A, qty: 1, unitPrice: 300_000, discount: 0, tax: 0 }
    ],
    payments: [{ methodId: cashMethodId, amount: 100_000_000, destination: 'CASH' }]
  } as any)
  const grant = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
  const C = mk('s3-spend', 5_000_000)
  await salesService.create({
    userId, shiftId,
    lines: [{ variantId: C, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
    storeCredits: [{ code: (sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any).code, requestedAmount: 500_000 }],
    payments: [{ methodId: cashMethodId, amount: 4_500_000, destination: 'CASH' }]
  } as any)
  const lineA = sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(F.id, A) as any
  // مشتری ۲۰۰ هزار نقد می‌دهد؛ بازپرداخت ناخالص ۳۰۰ هزار با x = ۵۰۰ هزار ⇒ تفاوت مشتری
  const ret: any = await salesService.createReturn({
    userId, shiftId, invoiceId: F.id, full: false,
    lines: [{ saleItemId: Number(lineA.id), qty: 1 }], refundMethod: 'CASH', refundAmount: 300_000,
    rewardClawbackCash: 200_000
  } as any)
  const rid = Number(ret.id ?? ret.returnId)
  const g = sql.prepare('SELECT status, clawbackAmount FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)) as any
  assert.equal(g.status, 'VOIDED', 'S3: باطل')
  assert.equal(Number(g.clawbackAmount), 500_000, 'S3: x = 500 هزار')
  const pay = sql.prepare('SELECT * FROM "RewardClawbackPayment" WHERE grantId=?').get(Number(grant.id)) as any
  assert.equal(Number(pay.customerPaidCash), 200_000, 'S3: مشتری ۲۰۰ هزار نقد داده')
  assert.equal(Number(pay.offsetFromRefund), 300_000, 'S3: کل بازپرداخت ناخالص در x حل شد')
  const moves = cashMoves(rid)
  assert.equal(moves.length, 1, 'S3: یک ورودی نقد صندوق')
  assert.equal(Number(moves[0].amount), 200_000)
  assert.equal(moves[0].type, 'CASH_IN')
  const refundMove = sql.prepare("SELECT COUNT(*) AS n FROM \"CashMovement\" WHERE type='RETURN_REFUND' AND refId=?").get(rid) as any
  assert.equal(Number(refundMove.n), 0, 'S3: هیچ بازپرداخت نقدی از کشو خارج نشود')
  const debt = await invoiceRemaining(db, F.id, 100_000_000, 100_000_000)
  assert.equal(debt.remaining, 0, 'S3: بدهی صفر')
  assert.equal(debt.overpaid, 0, 'S3: اضافه‌دریافت کاذب نباشد')
  assert.equal(debt.rewardCustomerPaid, 200_000, 'S3: پول مستقیم مشتری در received است')
}

// ---------- S4: بازپرداخت ۶۰۰ هزار، فروشگاه ۱۰۰ هزار خالص می‌دهد ----------
{
  const A = mk('s4-small', 600_000)
  const B = mk('s4-big', 99_400_000)
  const F: any = await salesService.create({
    userId, shiftId,
    lines: [
      { variantId: B, qty: 1, unitPrice: 99_400_000, discount: 0, tax: 0 },
      { variantId: A, qty: 1, unitPrice: 600_000, discount: 0, tax: 0 }
    ],
    payments: [{ methodId: cashMethodId, amount: 100_000_000, destination: 'CASH' }]
  } as any)
  const grant = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
  const C = mk('s4-spend', 5_000_000)
  await salesService.create({
    userId, shiftId,
    lines: [{ variantId: C, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
    storeCredits: [{ code: (sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any).code, requestedAmount: 500_000 }],
    payments: [{ methodId: cashMethodId, amount: 4_500_000, destination: 'CASH' }]
  } as any)
  const lineA = sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(F.id, A) as any
  const ret: any = await salesService.createReturn({
    userId, shiftId, invoiceId: F.id, full: false,
    lines: [{ saleItemId: Number(lineA.id), qty: 1 }], refundMethod: 'CASH', refundAmount: 600_000
  } as any)
  const rid = Number(ret.id ?? ret.returnId)
  const r = sql.prepare('SELECT refundAmount FROM "SaleReturn" WHERE id=?').get(rid) as any
  assert.equal(Number(r.refundAmount), 100_000, 'S4: فروشگاه ۱۰۰ هزار خالص می‌دهد')
  const cm = sql.prepare("SELECT amount FROM \"CashMovement\" WHERE type='RETURN_REFUND' AND refId=?").get(rid) as any
  assert.equal(Number(cm.amount), 100_000)
  assert.equal(cashMoves(rid).length, 0, 'S4: مشتری پولی نمی‌دهد')
  const debt = await invoiceRemaining(db, F.id, 100_000_000, 100_000_000)
  assert.equal(debt.remaining, 0)
  assert.equal(debt.overpaid, 0)
}

// ---------- S44: تفاوت x با بارکد اعتباری ⇒ رد؛ هیچ ردیفی نوشته نمی‌شود ----------
{
  const A = mk('s44-small', 300_000)
  const B = mk('s44-big', 99_700_000)
  const F: any = await salesService.create({
    userId, shiftId,
    lines: [
      { variantId: B, qty: 1, unitPrice: 99_700_000, discount: 0, tax: 0 },
      { variantId: A, qty: 1, unitPrice: 300_000, discount: 0, tax: 0 }
    ],
    payments: [{ methodId: cashMethodId, amount: 100_000_000, destination: 'CASH' }]
  } as any)
  const grant = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
  const C = mk('s44-spend', 5_000_000)
  await salesService.create({
    userId, shiftId,
    lines: [{ variantId: C, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
    storeCredits: [{ code: (sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any).code, requestedAmount: 500_000 }],
    payments: [{ methodId: cashMethodId, amount: 4_500_000, destination: 'CASH' }]
  } as any)
  const lineA = sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(F.id, A) as any
  const before = (sql.prepare('SELECT COUNT(*) AS n FROM "SaleReturn" WHERE invoiceId=?').get(F.id) as any).n
  await assert.rejects(
    salesService.createReturn({
      userId, shiftId, invoiceId: F.id, full: false,
      lines: [{ saleItemId: Number(lineA.id), qty: 1 }], refundMethod: 'STORE_CREDIT', refundAmount: 300_000,
      rewardClawbackCash: 200_000
    } as any),
    /تفاوت بارکد پاداش/
  )
  const after = (sql.prepare('SELECT COUNT(*) AS n FROM "SaleReturn" WHERE invoiceId=?').get(F.id) as any).n
  assert.equal(Number(after), Number(before), 'S44: برگشت ثبت نشود')
  const g = sql.prepare('SELECT status FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)) as any
  assert.equal(g.status, 'ISSUED', 'S44: پاداش هنوز ISSUED')
  assert.equal(Number((sql.prepare('SELECT COUNT(*) AS n FROM "RewardClawbackPayment" WHERE grantId=?').get(Number(grant.id)) as any).n), 0)
}

console.log('reward-clawback-settle: PASS')
