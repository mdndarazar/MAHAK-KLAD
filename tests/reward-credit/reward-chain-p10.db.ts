// دفتر آزمون S7، S10، S14، N10 و S20 (بخش ۲ و ۱۵-۳/۴):
// - S7: تعویض ۱۰۰ به ۸۰ میلیون ⇒ N = ۸۰ زیر آستانه ⇒ باطل؛ تعویض ۱۰۰ به ۱۰۰ ⇒ معتبر (N ≥ X)
// - S10: برگشت اول پاداش را باطل می‌کند؛ تعویض دوم که N را بالای آستانه می‌برد، بارکد جدید نمی‌سازد (۲-۱۲)
// - S14 / N10: فاکتور بدون ردیف پاداش (قبل از فعال‌شدن تنظیم) بدون پاداش و دست‌نخورده می‌ماند
// - S20: زنجیره‌ی تعویض با بیش از ده گام؛ بدون محدودیت عمق و N درست (۲-۱۰)
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-chain-p10.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-chain-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-chain-p10')
const shiftId = seed.insert('Shift', { name: 'reward-chain-p10', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'M-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const setReward = (enabled: boolean) => sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(
  JSON.stringify({ enabled, thresholdX: 100_000_000, rewardY: 500_000 })
)
setReward(true)
const categoryId = seed.category('reward-chain-p10-cat')
const productId = seed.product('reward-chain-p10-prod', categoryId)
let n = 0
const mk = (price: number) => {
  const id = seed.variant(productId, `rc10-${++n}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=80, salePrice=? WHERE id=?').run(price, id)
  return id
}
const one = (sqlText: string, ...args: any[]) => sql.prepare(sqlText).get(...args) as any
const cnt = (sqlText: string, ...args: any[]) => Number(one(sqlText, ...args).n)
const lineOf = (invoiceId: number, variantId: number) => Number(one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?', invoiceId, variantId).id)
const grantOf = (invoiceId: number) => one('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?', invoiceId)

// ---------- S7 (الف): ۱۰۰ به ۸۰ ⇒ N = ۸۰ < ۱۰۰ ⇒ باطل ----------
{
  const A = mk(100_000_000), P = mk(80_000_000)
  const F: any = await salesService.create({
    userId, shiftId,
    lines: [{ variantId: A, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 }],
    payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }]
  } as any)
  const g = grantOf(F.id)
  assert.equal(g.status, 'ISSUED', 'S7 (الف): پاداش ISSUED پیش از تعویض')
  await salesService.createExchange({
    userId, shiftId, invoiceId: F.id,
    lines: [{ saleItemId: lineOf(F.id, A), qty: 1 }],
    replacements: [{ variantId: P, qty: 1, unitPrice: 80_000_000, discount: 0, tax: 0 }],
    methodId: cash, discountTransferOption: 'NO', refundMode: 'STORE_CREDIT'
  } as any)
  const after = grantOf(F.id)
  assert.equal(after.status, 'VOIDED', 'S7 (الف): N = ۸۰ میلیون زیر آستانه ⇒ باطل')
  assert.equal(one('SELECT status FROM "StoreCredit" WHERE id=?', Number(after.storeCreditId)).status, 'CANCELED', 'S7 (الف): بارکد CANCELED')
}

// ---------- S7 (ب): ۱۰۰ به ۱۰۰ ⇒ N = ۱۰۰ ≥ X ⇒ معتبر ----------
{
  const A = mk(100_000_000), Q = mk(100_000_000)
  const F: any = await salesService.create({
    userId, shiftId,
    lines: [{ variantId: A, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 }],
    payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }]
  } as any)
  await salesService.createExchange({
    userId, shiftId, invoiceId: F.id,
    lines: [{ saleItemId: lineOf(F.id, A), qty: 1 }],
    replacements: [{ variantId: Q, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 }],
    methodId: cash, discountTransferOption: 'NO', refundMode: 'STORE_CREDIT'
  } as any)
  assert.equal(grantOf(F.id).status, 'ISSUED', 'S7 (ب): N = X ⇒ پاداش معتبر (۲-۱۱)')
}

// ---------- S10: برگشت اول ⇒ باطل؛ تعویض دوم بالای آستانه ⇒ بارکد جدید نیست ----------
{
  const A = mk(100_000_000), C = mk(70_000_000), D = mk(110_000_000)
  const F: any = await salesService.create({
    userId, shiftId,
    lines: [
      { variantId: A, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 },
      { variantId: C, qty: 1, unitPrice: 70_000_000, discount: 0, tax: 0 }
    ],
    payments: [{ methodId: cash, amount: 170_000_000, destination: 'CASH' }]
  } as any)
  const g0 = grantOf(F.id)
  assert.equal(g0.status, 'ISSUED', 'S10: پاداش ISSUED')
  await salesService.createReturn({
    userId, shiftId, invoiceId: F.id, full: false,
    lines: [{ saleItemId: lineOf(F.id, A), qty: 1 }], refundMethod: 'CASH', refundAmount: 100_000_000
  } as any)
  assert.equal(grantOf(F.id).status, 'VOIDED', 'S10: برگشت اول N = ۷۰ ⇒ باطل')
  const grantsBefore = cnt('SELECT COUNT(*) AS n FROM "SaleRewardGrant"')
  const storeCreditsBefore = cnt('SELECT COUNT(*) AS n FROM "StoreCredit" WHERE source=\'REWARD\'')
  await salesService.createExchange({
    userId, shiftId, invoiceId: F.id,
    lines: [{ saleItemId: lineOf(F.id, C), qty: 1 }],
    replacements: [{ variantId: D, qty: 1, unitPrice: 110_000_000, discount: 0, tax: 0 }],
    methodId: cash, discountTransferOption: 'NO', refundMode: 'STORE_CREDIT'
  } as any)
  // N = ۷۰ − ۷۰ + ۱۱۰ = ۱۱۰ (بالای آستانه) اما زنجیره‌ی باطل‌شده دوباره زنده نمی‌شود
  assert.equal(grantOf(F.id).status, 'VOIDED', 'S10: باطل بماند (۲-۱۲)')
  assert.equal(cnt('SELECT COUNT(*) AS n FROM "SaleRewardGrant"'), grantsBefore, 'S10: بارکد پاداش جدید صادر نشد')
  assert.equal(cnt('SELECT COUNT(*) AS n FROM "StoreCredit" WHERE source=\'REWARD\''), storeCreditsBefore, 'S10: StoreCredit پاداش جدید نیست')
}

// ---------- S14 / N10: فاکتور بدون ردیف پاداش ----------
{
  setReward(false)
  const A = mk(100_000_000)
  const old: any = await salesService.create({
    userId, shiftId,
    lines: [{ variantId: A, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 }],
    payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }]
  } as any)
  setReward(true) // فعال‌شدن بعدی نباید برای فاکتور قدیمی ردیف بسازد
  const itemsBefore = cnt('SELECT COUNT(*) AS n FROM "SaleInvoiceItem" WHERE invoiceId=?', old.id)
  await salesService.createReturn({
    userId, shiftId, invoiceId: old.id, full: true,
    lines: sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?').all(old.id).map((r: any) => ({ saleItemId: Number(r.id), qty: 1 })),
    refundMethod: 'CASH', refundAmount: 100_000_000
  } as any)
  assert.equal(cnt('SELECT COUNT(*) AS n FROM "SaleRewardGrant" WHERE invoiceId=?', old.id), 0, 'S14: فاکتور قدیمی بدون پاداش')
  assert.equal(cnt('SELECT COUNT(*) AS n FROM "SaleInvoiceItem" WHERE invoiceId=?', old.id), itemsBefore, 'N10: ردیف‌های فاکتور دست‌نخورده')
}

// ---------- S20: زنجیره‌ی تعویض بیش از ده گام ----------
{
  setReward(true)
  const A = mk(100_000_000), B = mk(100_000_000), steps = Array.from({ length: 12 }, () => mk(100_000_000))
  const F: any = await salesService.create({
    userId, shiftId,
    lines: [
      { variantId: A, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 },
      { variantId: B, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 }
    ],
    payments: [{ methodId: cash, amount: 200_000_000, destination: 'CASH' }]
  } as any)
  const rootGrant = grantOf(F.id)
  assert.equal(rootGrant.status, 'ISSUED', 'S20: پاداش ISSUED')
  let invoiceId = F.id
  let variant = B
  for (let i = 0; i < steps.length; i++) {
    const ex: any = await salesService.createExchange({
      userId, shiftId, invoiceId,
      lines: [{ saleItemId: lineOf(invoiceId, variant), qty: 1 }],
      replacements: [{ variantId: steps[i], qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 }],
      methodId: cash, discountTransferOption: 'NO', refundMode: 'STORE_CREDIT'
    } as any)
    invoiceId = Number(ex.exchangeInvoiceId)
    variant = steps[i]
  }
  assert.equal(grantOf(F.id).status, 'ISSUED', 'S20: بعد از ۱۲ گام N = ۲۰۰ ≥ X ⇒ معتبر')
  const depth = cnt('SELECT COUNT(*) AS n FROM "SaleInvoice" WHERE orderType=\'EXCHANGE\'')
  assert.ok(depth >= 12, `S20: زنجیره‌ی تعویض عمق ${depth} دارد (باید ≥ ۱۲)`)
}

console.log('S7 / S10 / S14 / N10 / S20 OK')
