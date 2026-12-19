// دفتر آزمون گاردهای بخش ۱۰ روی داده‌ی واقعی پاداش: S12، S13، S23، S29، R11 و N7.
// هر عمل تغییر روی فاکتور منبع، برگشت پاداش‌دار، پرداخت بارکد پاداش یا خود بارکد باید رد شود
// و هیچ ردیفی تغییر نکند.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-guards-p10.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-guards-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { deleteCredit } = await import('../../src/main/services/StoreCreditService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('@shared/receipt')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-guards')
const shiftId = seed.insert('Shift', { name: 'reward-guards', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'M-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(
  JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
)
const categoryId = seed.category('reward-guards-cat')
const productId = seed.product('reward-guards-prod', categoryId)
let n = 0
const mk = (price: number) => {
  const id = seed.variant(productId, `g-${++n}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=50, salePrice=? WHERE id=?').run(price, id)
  return id
}
const lineOf = (invoiceId: number, variantId: number) =>
  Number((sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(invoiceId, variantId) as any).id)

async function chain() {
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
  assert.equal(grant.status, 'ISSUED', 'پاداش صادر شده')
  const code = (sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any).code
  return { F, A, grant, code }
}
const expectReject = async (label: string, fn: () => Promise<unknown>, re: RegExp) => {
  let err: any = null
  try { await fn() } catch (e) { err = e }
  assert.ok(err, `${label}: باید رد شود`)
  assert.match(String(err.message), re, `${label}: پیام رد باید به پاداش اشاره کند`)
}

// ---------- S12: ویرایش فاکتور پاداش‌دار رد ----------
{
  const { F } = await chain()
  const before = sql.prepare('SELECT COUNT(*) AS n FROM "SaleInvoiceItem" WHERE invoiceId=?').get(F.id) as any
  const A = Number(sql.prepare('SELECT variantId FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id LIMIT 1').get(F.id).variantId)
  await expectReject(
    'S12',
    () => salesService.update({
      id: F.id, userId, shiftId,
      lines: [{ variantId: A, qty: 1, unitPrice: 30_000_000, discount: 0, tax: 0 }],
      payments: [{ methodId: cash, amount: 30_000_000, destination: 'CASH' }]
    } as any),
    /پاداش/
  )
  const after = sql.prepare('SELECT COUNT(*) AS n FROM "SaleInvoiceItem" WHERE invoiceId=?').get(F.id) as any
  assert.equal(Number(after.n), Number(before.n), 'S12: هیچ ردیفی تغییر نکند')
}

// ---------- S13: ابطال برگشت پاداش‌دار رد با دلیل ----------
{
  const { F, A } = await chain()
  const ret: any = await salesService.createReturn({
    userId, shiftId, invoiceId: F.id, full: false,
    lines: [{ saleItemId: lineOf(F.id, A), qty: 1 }], refundMethod: 'CASH', refundAmount: 30_000_000
  } as any)
  await expectReject('S13', () => salesService.returnReconcileVoid({ id: Number(ret.id) } as any), /پاداش/)
  const r = sql.prepare('SELECT voidedAt FROM "SaleReturn" WHERE id=?').get(Number(ret.id)) as any
  assert.equal(r.voidedAt, null, 'S13: برگشت باطل نشده')
}

// ---------- S23: ویرایش/حذف بارکد پاداش رد ----------
{
  const { grant } = await chain()
  const bcId = Number(grant.storeCreditId)
  // بدون رمز مدیر، قفل جدای حذف اعتبار جلوی کار را می‌گیرد؛ با رمز مدیر، گارد پاداش باید برسد.
  await expectReject('S23 حذف بدون رمز', () => deleteCredit({ id: bcId, reason: 'تست', userId } as any), /قفل|رمز/)
  await expectReject('S23 حذف با رمز', () => deleteCredit({ id: bcId, reason: 'تست', userId, managerPassword: DEFAULT_MANAGER_PASSWORD } as any), /پاداش/)
  const bc = sql.prepare('SELECT status, deletedAt FROM "StoreCredit" WHERE id=?').get(bcId) as any
  assert.equal(bc.deletedAt, null, 'S23: بارکد حذف نشده')
  assert.equal(bc.status, 'ACTIVE', 'S23: بارکد فعال مانده')
}

// ---------- R11 / N7: خرج بارکد پاداش در همان فاکتور منبع رد ----------
{
  const { F, code } = await chain()
  await expectReject(
    'R11/N7',
    () => salesService.addPayment({ invoiceId: F.id, methodId: cash, amount: 1_000, storeCreditCode: code } as any),
    /پاداش|فاکتور/
  )
  const pays = sql.prepare('SELECT COUNT(*) AS n FROM "Payment" WHERE invoiceId=? AND storeCreditId IS NOT NULL').get(F.id) as any
  assert.equal(Number(pays.n), 0, 'R11/N7: پرداخت بارکدی ثبت نشود')
}

// ---------- S29: ویرایش پرداختِ بارکد پاداش رد ----------
{
  const { F, code } = await chain()
  // فاکتور جداگانه‌ای که بارکد را خرج می‌کند تا ردیف Payment با storeCreditId پاداش داشته باشیم
  const C = mk(5_000_000)
  const G: any = await salesService.create({
    userId, shiftId,
    lines: [{ variantId: C, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
    storeCredits: [{ code, requestedAmount: 300_000 }],
    payments: [{ methodId: cash, amount: 4_700_000, destination: 'CASH' }]
  } as any)
  const payRow = sql.prepare('SELECT id FROM "Payment" WHERE invoiceId=? AND storeCreditId IS NOT NULL').get(G.id) as any
  assert.ok(payRow, 'S29: ردیف پرداخت بارکد روی G وجود دارد')
  await expectReject('S29 ویرایش پرداخت', () => salesService.updatePayment({ id: Number(payRow.id), amount: 1 } as any), /پاداش/)
  const unchanged = sql.prepare('SELECT amount FROM "Payment" WHERE id=?').get(Number(payRow.id)) as any
  assert.equal(Number(unchanged.amount), 300_000, 'S29: مبلغ پرداخت تغییر نکند')
  void F
}

console.log('reward guards OK')
