/**
 * دفتر آزمون ۴-۸۲ — رسید پرداخت نسیه: «چاپ رسید» همیشه، چاپ خودکار پیش‌فرض روشن، و ریز کامل‌تر روی کاغذ.
 *
 *  - عنوان «رسید پرداخت نسیه»؛ بدهکار (نام و تلفن)، جمع فاکتور، مبلغ این پرداخت با مقصد پول («نقد»، «کارت‌خوان فروشگاه»،
 *    «کارت‌به‌کارت به حساب مدیر»)، پرداخت‌شده تا امروز، کم شده با برگشت کالا، چک در جریان، باقی‌مانده، دریافت‌کننده و خط مهر و امضا.
 *  - عددها مال لحظهٔ همان پرداخت‌اند و جمع‌های کاغذ جورند (جمع − پرداخت‌شده − کم شده با برگشت = باقی‌مانده).
 *  - تیک چاپ خودکار: نصب تازه روشن، «خاموش» ذخیره‌شده خاموش؛ «چاپ رسید» کنار هر پرداختی، چه تیک روشن باشد چه خاموش.
 *  - فقط چاپ: ثبت پرداخت، بدهی و عددهای پول همان امروز.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-82-debt-receipt.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-82-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
register('../audit-fixes/support/s129-hooks.mjs', import.meta.url)

await import('../audit-fixes/support/s129-electron-mock.mjs')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { printService } = await import('../../src/main/services/PrintService.ts')
const { settingsService } = await import('../../src/main/services/SettingsService.ts')
const { debtPaymentReceiptHtml } = await import('../../src/main/print/templates.ts')
const { parseSaleDefaults, DEFAULT_SALE_DEFAULTS } = await import('../../src/shared/receipt.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('سارا فروشنده')
const shiftId = seed.insert('Shift', { name: 'شیفت ۴-۸۲', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
const cat = seed.category('پوشاک ۴-۸۲')
let seq = 0
const item = (price) => {
  const id = seed.variant(seed.product(`کالای ۴-۸۲ ${++seq}`, cat), `کالای ۴-۸۲ ${seq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ? WHERE id = ?').run(price, id)
  return id
}
const lines = (html) =>
  html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<br\s*\/?>/g, '\n').replace(/<\/(div|h1|tr|p|section)>/g, '\n')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').split('\n').map((x) => x.trim()).filter(Boolean)
const paper = async (paymentId) => lines(await printService.debtPaymentHtml(paymentId))
const debtSale = async (items, payments = []) => {
  const inv = await salesService.create({
    userId, shiftId, debtor: { firstName: 'رضا', lastName: 'احمدی', phone: '09121234567' },
    lines: items.map((p) => ({ variantId: item(p), qty: 1, unitPrice: p, discount: 0, tax: 0 })),
    payments, allowPartial: true, splitPayment: payments.length > 1 || undefined, saleRequestIdempotencyKey: `tl-4-82-${++seq}`
  })
  return Number(inv.id)
}
const pay = async (invoiceId, amount, destination, methodId = destination === 'CARD' ? card : cash) =>
  salesService.addPayment({ userId, invoiceId, amount, methodId, destination })

test('a 1,000,000 debt with the debtor\'s details, then 300,000 cash ⇒ «رسید پرداخت نسیه» with every line, and the totals add up (owner device test)', async () => {
  const id = await debtSale([1000000])
  const r = await pay(id, 300000, 'CASH')
  assert.equal(Number(r.remaining), 700000, 'the money path is today\'s')
  const p = await paper(Number(r.payment.id))
  for (const line of ['رسید پرداخت نسیه', 'بدهکار رضا احمدی — ۰۹۱۲۱۲۳۴۵۶۷', 'جمع فاکتور ۱٬۰۰۰٬۰۰۰', 'مبلغ این پرداخت ۳۰۰٬۰۰۰ (نقد)',
    'پرداخت‌شده تا امروز ۳۰۰٬۰۰۰', 'باقی‌مانده ۷۰۰٬۰۰۰', 'دریافت‌کننده سارا فروشنده', 'مهر و امضای فروشگاه: ............'])
    assert.ok(p.includes(line), `«${line}» in:\n${p.join('\n')}`)
  assert.ok(!p.includes('فیش پرداخت نسیه'))
})

test('the card reader and a transfer to the manager\'s card say so; each receipt keeps the numbers of its own moment', async () => {
  const id = await debtSale([1000000])
  const a = await pay(id, 300000, 'CASH')
  const b = await pay(id, 100000, 'CARD')
  const c = await pay(id, 300000, 'MANAGER', card)
  const pb = await paper(Number(b.payment.id)), pc = await paper(Number(c.payment.id)), pa = await paper(Number(a.payment.id))
  assert.ok(pb.includes('مبلغ این پرداخت ۱۰۰٬۰۰۰ (کارت‌خوان فروشگاه)') && pb.includes('پرداخت‌شده تا امروز ۴۰۰٬۰۰۰') && pb.includes('باقی‌مانده ۶۰۰٬۰۰۰'), pb.join(' | '))
  assert.ok(pc.includes('مبلغ این پرداخت ۳۰۰٬۰۰۰ (کارت‌به‌کارت به حساب مدیر)') && pc.includes('پرداخت‌شده تا امروز ۷۰۰٬۰۰۰') && pc.includes('باقی‌مانده ۳۰۰٬۰۰۰'), pc.join(' | '))
  assert.ok(pa.includes('پرداخت‌شده تا امروز ۳۰۰٬۰۰۰') && pa.includes('باقی‌مانده ۷۰۰٬۰۰۰'), 'the first receipt reprinted later still shows its own moment')
})

test('a return that lowered the debt has its own line, and a cheque in progress is not counted as paid', async () => {
  const id = await debtSale([250000, 250000], [{ methodId: cash, amount: 100000, destination: 'CASH' }])
  const rit = seed.rows('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId = ? ORDER BY id', id)[0]
  await salesService.createReturn({ userId, shiftId, invoiceId: id, lines: [{ saleItemId: Number(rit.id), qty: 1 }], refundMethod: 'NONE' })
  const r = await pay(id, 50000, 'CASH')
  const p = await paper(Number(r.payment.id))
  assert.ok(p.includes('جمع فاکتور ۵۰۰٬۰۰۰') && p.includes('کم شده با برگشت کالا ۲۵۰٬۰۰۰') && p.includes('پرداخت‌شده تا امروز ۱۵۰٬۰۰۰'), p.join(' | '))
  assert.ok(p.includes('باقی‌مانده ۱۰۰٬۰۰۰'), '500,000 − 150,000 − 250,000 = 100,000')
  assert.equal(Number(r.remaining), 100000, 'the same remaining as the money path')

  const id2 = await debtSale([400000])
  await salesService.addPayment({ userId, invoiceId: id2, kind: 'CHEQUE', amount: 150000, chequeNo: 'CHQ-82', bankName: 'ملت', dueDateJalali: '1405/10/04' })
  const r2 = await pay(id2, 100000, 'CASH')
  const p2 = await paper(Number(r2.payment.id))
  assert.ok(p2.includes('چک در جریان ۱۵۰٬۰۰۰') && p2.includes('پس از وصول از باقی‌مانده کم می‌شود'), p2.join(' | '))
  assert.ok(p2.includes('پرداخت‌شده تا امروز ۱۰۰٬۰۰۰') && p2.includes('باقی‌مانده ۳۰۰٬۰۰۰'), p2.join(' | '))
  const chequeRow = seed.one('SELECT id FROM "Payment" WHERE invoiceId = ? AND kind = ? ORDER BY id DESC LIMIT 1', id2, 'CHEQUE')
  const pc = await paper(Number(chequeRow.id))
  assert.ok(pc.some((l) => l.includes('تا پاس شدن از باقی‌مانده کم نمی‌شود')) && !pc.includes('تسویه شد'), 'the cheque receipt keeps today\'s wording')
  assert.ok(!pc.some((l) => l.startsWith('چک در جریان ')), 'the cheque of this receipt is not listed again as «in progress»')
  // چک تازه‌ای پس از این پرداخت ⇐ رسید همین پرداخت همان ۱۵۰٬۰۰۰ را دارد
  await salesService.addPayment({ userId, invoiceId: id2, kind: 'CHEQUE', amount: 50000, chequeNo: 'CHQ-82b', bankName: 'ملت', dueDateJalali: '1405/11/04' })
  assert.ok((await paper(Number(r2.payment.id))).includes('چک در جریان ۱۵۰٬۰۰۰'), 'a cheque registered later is not on an earlier receipt')
})

test('a return made after a payment does not change that payment\'s receipt', async () => {
  const id = await debtSale([250000, 250000])
  const a = await pay(id, 50000, 'CASH')
  const rit = seed.rows('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId = ? ORDER BY id', id)[0]
  await salesService.createReturn({ userId, shiftId, invoiceId: id, lines: [{ saleItemId: Number(rit.id), qty: 1 }], refundMethod: 'NONE' })
  const p = await paper(Number(a.payment.id))
  assert.ok(p.includes('پرداخت‌شده تا امروز ۵۰٬۰۰۰') && p.includes('باقی‌مانده ۴۵۰٬۰۰۰') && !p.some((l) => l.startsWith('کم شده با برگشت')), p.join(' | '))
})

test('no debtor details on the invoice (old data) ⇒ the registered customer\'s name and phone; the default customer never', async () => {
  const id = await debtSale([200000])
  const r = await pay(id, 20000, 'CASH')
  const cust = seed.insert('Customer', { code: `C482-${++seq}`, name: 'مهسا کریمی', phone: '09351112233', isDefault: 0 })
  sql.prepare('UPDATE "SaleInvoice" SET debtorFirstName = NULL, debtorLastName = NULL, debtorPhone = NULL, customerId = ? WHERE id = ?').run(cust, id)
  assert.ok((await paper(Number(r.payment.id))).includes('بدهکار مهسا کریمی — ۰۹۳۵۱۱۱۲۲۳۳'))
  const def = seed.insert('Customer', { code: `C482-${++seq}`, name: 'مشتری عمومی', phone: null, isDefault: 1 })
  sql.prepare('UPDATE "SaleInvoice" SET customerId = ? WHERE id = ?').run(def, id)
  assert.ok(!(await paper(Number(r.payment.id))).some((l) => l.startsWith('بدهکار')))
})

test('the auto-print tick: on for a fresh install and an untouched device, and a saved «off» stays off (turning it off with the manager password: fix-s196)', async () => {
  assert.equal(DEFAULT_SALE_DEFAULTS.debtPaymentReceiptPrint, true)
  assert.equal(parseSaleDefaults(null).debtPaymentReceiptPrint, true)
  assert.equal(parseSaleDefaults({ cashierName: 'x' }).debtPaymentReceiptPrint, true, 'never saved ⇒ on after the update')
  assert.equal(parseSaleDefaults({ debtPaymentReceiptPrint: false }).debtPaymentReceiptPrint, false, 'a saved «off» stays')
  assert.equal((await settingsService.saleDefaults()).debtPaymentReceiptPrint, true)
})

test('the window: «چاپ رسید» beside every payment whatever the tick; only the automatic print after saving needs it', () => {
  const modal = readFileSync(new URL('../../src/renderer/src/components/InvoicePaymentsModal.tsx', import.meta.url), 'utf8')
  assert.match(modal, /const printDebtReceipt = async \(paymentId: number, reprint = false\) => \{\n\s+\/\/ دفتر آزمون ۴-۸۲[^\n]*\n\s+if \(!paymentId \|\| receiptPrintingRef\.current\) return\n/)
  assert.match(modal, /<span className="opacity-40 px-1">\|<\/span>\n\s+<button\n\s+className="text-brand"\n\s+onClick=\{\(\) => void printDebtReceipt\(r\.id, true\)\}\n[^\n]*\n\s+>\n\s+چاپ رسید\n/)
  assert.doesNotMatch(modal, /\{debtReceiptPrint && \(\n\s+<>\n\s+<span className="opacity-40 px-1">/, 'the button is not behind the tick')
  assert.match(modal, /if \(debtReceiptPrint && printedPaymentId\) void printDebtReceipt\(printedPaymentId\)/)
  assert.match(modal, /\n\s+\{receipt && \(\n/, 'the print status shows for a manual print too')
  const settings = readFileSync(new URL('../../src/renderer/src/pages/Settings.tsx', import.meta.url), 'utf8')
  assert.ok(settings.includes('بعد از ثبت وصول نسیه، رسید پرداخت برای مشتری چاپ شود') && settings.includes('پیش‌فرض روشن است'))
})

test('old receipt data without the new fields prints as before, with the new title and the signature line only', () => {
  const html = debtPaymentReceiptHtml({ paymentId: 1, invoiceId: 1, receiptNo: 9, seq: 2, shopName: 'فروشگاه', customerName: 'علی', dateJalali: '1405/09/05', time: '11:13',
    amount: 300000, methodLabel: 'نقدی', kind: 'CASH', chequeNo: null, bankName: null, dueDateJalali: null, remainingAfter: 700000, remainingSource: 'SNAPSHOT',
    settled: false, laterChange: null, reprint: false })
  const l = lines(html)
  assert.ok(l.includes('مشتری علی') && l.includes('مبلغ این پرداخت ۳۰۰٬۰۰۰') && l.includes('باقی‌مانده ۷۰۰٬۰۰۰') && l.includes('مهر و امضای فروشگاه: ............'))
  for (const missing of ['جمع فاکتور', 'پرداخت‌شده تا امروز', 'دریافت‌کننده', 'بدهکار']) assert.ok(!l.some((x) => x.startsWith(missing)), missing)
})
