/**
 * دفتر آزمون ۴-۷۷ — «یک برگشت یا یک تعویض» برای فاکتور چکی یا نسیه.
 *
 *  - نسیه (مشخصات بدهکار): برگشت اول آزاد؛ برگشت یا تعویض دوم با همان پیامِ واحد رد می‌شود و
 *    هیچ نوشتنی نمی‌ماند؛ ابطال همان برگشت اول دوباره یک اجازهٔ تازه می‌دهد.
 *  - چک با هر وضعیتی (حتی باطل/جایگزین/واگذارشده) و نسیه‌ای که بعداً کامل تسویه شده نشانهٔ همیشگی‌اند.
 *  - فاکتور تعویضیِ نسیه/چکی نه برگشت دارد نه تعویض (پیام «تعویضِ فاکتور چکی یا نسیهٔ شمارهٔ …»).
 *  - نقدی: زنجیرهٔ چند برگشت و برگشتِ روی سند تعویضیِ نقدی آزاد می‌ماند.
 *  - پیامِ سد پیش از انتخاب کالا: `findByReturnCode` فیلد `singleReturnBlock` را می‌آورد و صفحهٔ
 *    «برگشت کالا» همان را در `lookupLocked` می‌گذارد (منبع، دست‌نخورده).
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-77-single-return-rule.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-77-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { DEFAULT_MANAGER_PASSWORD: PW } = await import('../../src/shared/receipt.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db

const userId = seed.user('آزمون ۴-۷۷ یک برگشت')
const today = toJalaliDate(new Date())
const shiftId = seed.insert('Shift', { name: 'صبح', number: 1, dayJalali: today, openedAt: Date.now() - 3600_000, userId })
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const pid = seed.product('کالای ۴-۷۷', seed.category('دستهٔ ۴-۷۷'))
const mkVariant = (price) => {
  const id = seed.variant(pid, `سایز ${price}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 100, salePrice = ? WHERE id = ?').run(price, id)
  return id
}
const v600 = mkVariant(600)
const v400 = mkVariant(400)
const v200 = mkVariant(200)
const v900 = mkVariant(900)
const v600b = mkVariant(600)
const itemsOf = (invoiceId) => seed.rows('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId = ? ORDER BY id', invoiceId)
const liveReturnsOf = (invoiceId) => seed.count('SaleReturn', 'invoiceId = ? AND voidedAt IS NULL', invoiceId)

const line = (variantId, price) => ({ variantId, qty: 1, unitPrice: price, discount: 0, tax: 0 })
const nasiyehSale = () => salesService.create({
  debtor: { firstName: 'مشتری', lastName: 'نسیه‌ای', phone: '09120000000' },
  userId, shiftId, deductInventory: false,
  lines: [line(v600, 600), line(v400, 400)], payments: []
})
const cashSale = () => salesService.create({
  userId, shiftId, deductInventory: false,
  lines: [line(v600, 600), line(v400, 400)],
  payments: [{ methodId: cash, amount: 1000, destination: 'CASH' }]
})
const ret = (invoiceId, itemId) => salesService.createReturn({
  invoiceId, full: false, lines: [{ saleItemId: itemId, qty: 1 }], refundMethod: 'NONE', userId
})
const retCash = (invoiceId, itemId, refundAmount) => salesService.createReturn({
  invoiceId, full: false, lines: [{ saleItemId: itemId, qty: 1 }], refundMethod: 'CASH', refundAmount, confirmOverpay: true, userId
})
const voidReturn = (id) => salesService.returnDelete({ id, userId, reason: 'برگشت اشتباه در آزمون ۴-۷۷', managerPassword: PW, overrideReason: 'اصلاح تست ۴-۷۷' })

/** پیام «(الف)» — یک سند برگشت/تعویض بیشتر ممکن نیست؛ قسمت‌های حساسِ متن با زیررشته‌های ساده سنجیده می‌شوند. */
const isBlockA = (msg) => /یک بار برگشت یا تعویض شده/.test(msg) && /\(سند شماره/.test(msg) && /در تاریخ/.test(msg) && /اصلاح\/ابطال برگشت/.test(msg)
/** پیام «(ب)» — سندِ تعویضیِ فاکتور چکی/نسیه اصلاً برگشت یا تعویض ندارد. */
const isBlockB = (msg) => /تعویض ندارد/.test(msg) && /چکی یا نسیه/.test(msg)
const rejectsA = (fn) => assert.rejects(fn, (e) => { assert.ok(isBlockA(String(e?.message ?? e)), `message A: ${e?.message}`); return true })
const rejectsB = (fn) => assert.rejects(fn, (e) => { assert.ok(isBlockB(String(e?.message ?? e)), `message B: ${e?.message}`); return true })

test('نسیه: برگشت اول آزاد، دومی رد (برگشت و تعویض)، ابطال اول اجازهٔ تازه می‌دهد', async () => {
  const sale = await nasiyehSale()
  const [a, b] = itemsOf(sale.id).map((r) => r.id)
  const r1 = await ret(sale.id, a)
  assert.ok(r1?.id, 'first return stands')
  assert.equal(liveReturnsOf(sale.id), 1)
  const n0 = seed.count('SaleReturn')
  await rejectsA(() => ret(sale.id, b))
  await rejectsA(() => salesService.createExchange({
    invoiceId: sale.id, lines: [{ saleItemId: b, qty: 1 }],
    replacements: [{ variantId: v200, qty: 1, unitPrice: 200, discount: 0, tax: 0 }], userId, shiftId
  }))
  assert.equal(seed.count('SaleReturn'), n0, 'the refusals write nothing')
  await voidReturn(r1.id)
  const r2 = await ret(sale.id, b)
  assert.ok(r2?.id, 'voiding the first return restores the one allowed return')
  assert.equal(liveReturnsOf(sale.id), 1, 'voided rows do not count')
})

test('چک با هر وضعیتی نشانه است؛ نسیهٔ تسویه‌شده هم همین‌طور', async () => {
  // فقط چک (بدون نقد، بدون بدهکار) ⇒ «چکی» است؛ باطل/واگذارشدنِ چک هم چیزی را عوض نمی‌کند
  // نسیه + چک کامل؛ بعد اسناد بدهکار پاک می‌شوند تا فقط نشانهٔ «چک» (با هر وضعیتی) بماند
  const chequeSale = await nasiyehSale()
  await salesService.addPayment({
    invoiceId: chequeSale.id, kind: 'CHEQUE', amount: 1000, chequeNo: 'CHQ-477-1',
    bankName: 'ملت', dueDateJalali: today, userId
  })
  sql.prepare('UPDATE "SaleInvoice" SET debtorFirstName = NULL, debtorLastName = NULL, debtorPhone = NULL WHERE id = ?').run(chequeSale.id)
  const [a, b] = itemsOf(chequeSale.id).map((r) => r.id)
  await salesService.createReturn({
    invoiceId: chequeSale.id, full: false, lines: [{ saleItemId: a, qty: 1 }],
    refundMethod: 'NONE', confirmOverpay: true, userId
  })
  sql.prepare('UPDATE "Payment" SET voidedAt = ?, voidReason = ? WHERE invoiceId = ? AND kind = \'CHEQUE\'')
    .run(Date.now(), 'واگذارشده به بانک (آزمون)', chequeSale.id)
  await rejectsA(() => ret(chequeSale.id, b), 'even a voided/replaced cheque keeps the invoice cheque-like forever')

  // نسیهٔ بعداً کامل تسویه‌شده ⇒ مشخصات بدهکار پابرجاست
  const settled = await nasiyehSale()
  await salesService.addPayment({ invoiceId: settled.id, amount: 1000, methodId: cash, destination: 'CASH', userId })
  const [x, y] = itemsOf(settled.id).map((r) => r.id)
  await salesService.createReturn({
    invoiceId: settled.id, full: false, lines: [{ saleItemId: x, qty: 1 }],
    refundMethod: 'NONE', confirmOverpay: true, userId
  })
  await rejectsA(() => ret(settled.id, y), 'settling the debt later does not unlock a second return')
})

test('نقدی: زنجیرهٔ چند برگشت و برگشت روی سند تعویضی‌اش آزاد می‌ماند', async () => {
  const sale = await cashSale()
  const [a, b] = itemsOf(sale.id).map((r) => r.id)
  await retCash(sale.id, a, 600)
  await retCash(sale.id, b, 400)
  assert.equal(liveReturnsOf(sale.id), 2, 'cash invoices keep their multi-return chains')

  const cash2 = await cashSale()
  const [c] = itemsOf(cash2.id).map((r) => r.id)
  // تعویضِ هم‌ارز (۶۰۰ ⇒ ۶۰۰): بدون حرکت پول؛ سند تعویضی پولی ندارد و برگشتش ساده است
  const ex = await salesService.createExchange({
    invoiceId: cash2.id, lines: [{ saleItemId: c, qty: 1 }],
    replacements: [{ variantId: v600b, qty: 1, unitPrice: 600, discount: 0, tax: 0 }],
    userId, shiftId
  })
  const exItems = itemsOf(ex.exchangeInvoiceId).map((r) => r.id)
  const back = await salesService.createReturn({
    invoiceId: ex.exchangeInvoiceId, full: false, lines: [{ saleItemId: exItems[0], qty: 1 }],
    refundMethod: 'NONE', confirmOverpay: true, userId
  })
  assert.ok(back?.id, 'an exchange invoice born from cash still takes returns')
})

test('فاکتور تعویضیِ نسیه: نه برگشت نه تعویض، با پیام ۴-۷۷', async () => {
  const sale = await nasiyehSale()
  const [a] = itemsOf(sale.id).map((r) => r.id)
  const ex = await salesService.createExchange({
    invoiceId: sale.id, lines: [{ saleItemId: a, qty: 1 }],
    replacements: [{ variantId: v200, qty: 1, unitPrice: 200, discount: 0, tax: 0 }], userId, shiftId
  })
  const exItems = itemsOf(ex.exchangeInvoiceId).map((r) => r.id)
  const n0 = seed.count('SaleReturn')
  await rejectsB(() => ret(ex.exchangeInvoiceId, exItems[0]))
  await rejectsB(() => salesService.createExchange({
    invoiceId: ex.exchangeInvoiceId, lines: [{ saleItemId: exItems[0], qty: 1 }],
    replacements: [{ variantId: v900, qty: 1, unitPrice: 900, discount: 0, tax: 0 }], userId, shiftId
  }))
  assert.equal(seed.count('SaleReturn'), n0, 'the refusals on the exchange doc write nothing')
})

test('پیام سد پیش از انتخاب کالا: Lookup و صفحهٔ برگشت', async () => {
  // فاکتور نسیهٔ برگشت‌خورده ⇒ سد دارد
  const blocked = await nasiyehSale()
  const [a] = itemsOf(blocked.id).map((r) => r.id)
  await ret(blocked.id, a)
  sql.prepare('UPDATE "SaleInvoice" SET returnCode = ?, returnCodeExpiresAt = ? WHERE id = ?')
    .run('TL477BLOCK', Date.now() + 86_400_000, blocked.id)
  const lookup1 = await salesService.findByReturnCode('TL477BLOCK')
  assert.ok(isBlockA(String(lookup1.singleReturnBlock ?? '')), 'lookup carries message A before item selection')

  // فاکتور نقدیِ بدون برگشت ⇒ راه باز
  const open = await cashSale()
  sql.prepare('UPDATE "SaleInvoice" SET returnCode = ?, returnCodeExpiresAt = ? WHERE id = ?')
    .run('TL477OPEN', Date.now() + 86_400_000, open.id)
  const lookup2 = await salesService.findByReturnCode('TL477OPEN')
  assert.equal(lookup2.singleReturnBlock ?? null, null, 'cash lookup stays open')

  // منبع صفحه: سد در lookupLocked می‌نشیند و پیام پیش از انتخاب کالا نمایش داده می‌شود
  const page = readFileSync(join(ROOT, 'src/renderer/src/pages/SalesReturn.tsx'), 'utf8')
  assert.match(page, /singleReturnBlocked = !!lookup\?\.singleReturnBlock/)
  assert.match(page, /lookupLocked = !!lookup && \(!isReturnableStatus\(lookup\.status\) \|\| deadlineBlocked\) \|\| singleReturnBlocked/)
  assert.match(page, /\{lookup && singleReturnBlocked && \(/, 'message block renders from the lookup itself')
  const types = readFileSync(join(ROOT, 'src/shared/types.ts'), 'utf8')
  assert.match(types, /singleReturnBlock\?: string \| null/)
})
