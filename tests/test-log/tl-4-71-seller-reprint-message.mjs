/**
 * دفتر آزمون ۴-۷۱ — پیام «چاپ دوبارهٔ فروشنده» برای بارکدی که بخشی از آن خرج شده.
 *
 *  - قاعده همان: فروشنده فقط بارکدِ خرج‌نشده را دوباره چاپ می‌کند (هیچ ردیف رزرو و چاپی برای بقیه).
 *  - پیام می‌گوید بارکد در چه حالی است: بخشی خرج‌شده با مانده، کامل خرج‌شده، باطل یا منقضی؛ بقیهٔ حالت‌ها پیام قبلی.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-71-seller-reprint-message.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-71-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { reserveSellerReprint } = await import('../../src/main/services/storeCreditSellerReprint.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('فروشنده ۴-۷۱')
const shiftId = seed.insert('Shift', { name: 'شیفت ۴-۷۱', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'TL471-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const cat = seed.category('پوشاک ۴-۷۱')
const variantOf = (name, price) => {
  const id = seed.variant(seed.product(name, cat), name)
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ? WHERE id = ?').run(price, id)
  return { id, price }
}
const COAT = variantOf('کت ۴-۷۱', 120000)
const SOCK = variantOf('جوراب ۴-۷۱', 50000)
const BELT = variantOf('کمربند ۴-۷۱', 70000)

/** گواهی بارکد برگشت: فروش نقدی، برگشت کامل به «بارکد اعتبار»، و چاپ نخست گواهی (printCount = ۱) */
const returnCredit = async () => {
  const sale = await salesService.create({ userId, shiftId, lines: [{ variantId: COAT.id, qty: 1, unitPrice: COAT.price, discount: 0, tax: 0 }], payments: [{ methodId: cash, amount: COAT.price }] })
  const item = seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId = ?', Number(sale.id))
  const ret = await salesService.createReturn({
    userId, shiftId, invoiceId: Number(sale.id), full: true, lines: [{ saleItemId: Number(item.id), qty: 1 }], refundMethod: 'STORE_CREDIT', refundAmount: COAT.price, creditDays: 30
  })
  const row = seed.one('SELECT id, code FROM "StoreCredit" WHERE returnId = ?', Number(ret.return?.id ?? ret.id))
  sql.prepare('UPDATE "StoreCredit" SET printCount = 1 WHERE id = ?').run(Number(row.id))
  return { id: Number(row.id), code: String(row.code) }
}
const spend = (code, v) =>
  salesService.create({ userId, shiftId, lines: [{ variantId: v.id, qty: 1, unitPrice: v.price, discount: 0, tax: 0 }], payments: [], storeCredits: [{ code, requestedAmount: v.price }] })
const reservations = (id) => Number(seed.one('SELECT COUNT(*) AS n FROM "AuditLog" WHERE action = ? AND entity = ? AND entityId = ?', 'CREDIT_REPRINT', 'StoreCredit', id).n)
const refusedWith = async (id, text) => {
  const before = Number(seed.one('SELECT printCount FROM "StoreCredit" WHERE id = ?', id).printCount)
  await assert.rejects(reserveSellerReprint({ creditId: id, userId, reasonCode: 'INCOMPLETE' }), (e) => e.message === text || assert.fail(e.message))
  assert.equal(reservations(id), 0, 'no reservation row')
  assert.equal(Number(seed.one('SELECT printCount FROM "StoreCredit" WHERE id = ?', id).printCount), before, 'no print')
}
const PARTIAL = 'این بارکد بخشی خرج شده است (ماندهٔ ۷۰٬۰۰۰ ریال). چاپ دوبارهٔ فروشنده فقط برای بارکدِ خرج‌نشده است؛ برای نسخهٔ دیگر از مدیر بخواهید از «مدیریت اعتبار» چاپ کند.'

test('a 120,000 return barcode with 50,000 spent: «partly spent (70,000 left) … ask the manager», and nothing is reserved or printed (owner device test)', async () => {
  const c = await returnCredit()
  await spend(c.code, SOCK)
  assert.equal(seed.one('SELECT status FROM "StoreCredit" WHERE id = ?', c.id).status, 'PARTIALLY_USED')
  await refusedWith(c.id, PARTIAL)
  await spend(c.code, BELT)
  await refusedWith(c.id, 'این بارکد کامل خرج شده است؛ چاپ دوباره ممکن نیست.')
})

test('cancelled and expired barcodes say which; any other state keeps the earlier message', async () => {
  for (const [status, text] of [
    ['CANCELED', 'این بارکد باطل شده است؛ چاپ دوباره ممکن نیست.'],
    ['EXPIRED', 'مهلت این بارکد تمام شده است؛ چاپ دوباره ممکن نیست.'],
    ['SUSPENDED', 'این اعتبار دیگر قابل مصرف نیست؛ چاپ دوباره ممکن نیست.']
  ]) {
    const c = await returnCredit()
    sql.prepare('UPDATE "StoreCredit" SET status = ? WHERE id = ?').run(status, c.id)
    await refusedWith(c.id, text)
  }
})

test('the rule is unchanged: an untouched barcode is reserved once, as today', async () => {
  const c = await returnCredit()
  const r = await reserveSellerReprint({ creditId: c.id, userId, reasonCode: 'INCOMPLETE' })
  assert.equal(r.creditId, c.id)
  assert.equal(reservations(c.id), 1)
})
