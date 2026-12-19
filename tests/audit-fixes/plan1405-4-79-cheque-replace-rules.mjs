/**
 * دفتر آزمون ۴-۷۹ — قاعدهٔ مبلغ جایگزینی چک، راه «با نقد یا کارت»، رمز ابطال در جریان
 * و فیلتر «عودت‌شده»ی تب «چک‌ها».
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-79-cheque-replace-rules.mjs
 *
 * آزمون تازهٔ ریز اجرا (مالک ۴-۷۹): چک ۸۰۰٬۰۰۰ پس از برگشت ۴۰۰٬۰۰۰ ⇐ جایگزینی ۴۰۰٬۰۰۰ ثبت و
 * چک قدیمی «عودت به مشتری»؛ جایگزینی ۵۰۰٬۰۰۰ ⇐ رد؛ با نقد ۴۰۰٬۰۰۰ ⇐ ثبت؛ ابطال بی رمز ⇐ رد
 * بی هیچ نوشتنی؛ با رمز دوم «نسیه» ⇐ ثبت؛ فیلتر «عودت‌شده» همان چک‌ها.
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-479-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'isolated.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { authService } = await import('../../src/main/services/AuthService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const { DEFAULT_MANAGER_PASSWORD: PW, SETTING_KEYS } = await import('../../src/shared/receipt.ts')
const { PANEL_KEYS } = await import('../../src/shared/panels.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (v) => Number(v ?? 0)
let ok = 0
let bad = 0
const check = (label, fn) => {
  try {
    fn()
    ok++
    console.log(`  ✓ ${label}`)
  } catch (error) {
    bad++
    console.log(`  ✗ ${label} — ${String(error?.message ?? error).split('\n')[0]}`)
  }
}
const eq = (label, actual, expected) => check(label, () => assert.equal(actual, expected))
const rejectsWith = async (label, fn, pattern) => {
  try {
    await fn()
    bad++
    console.log(`  ✗ ${label} — هیچ خطایی پرتاب نشد`)
  } catch (error) {
    const message = String(error?.message ?? error)
    if (pattern.test(message)) {
      ok++
      console.log(`  ✓ ${label} (${message.split('\n')[0].slice(0, 90)}…`)
    } else {
      bad++
      console.log(`  ✗ ${label} — پیام نامنتظره: ${message.split('\n')[0]}`)
    }
  }
}

const userId = seed.user('تست ۴-۷۹')
const shiftId = seed.insert('Shift', {
  name: 'صبح', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now() - 3600_000, userId
})
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const category = seed.category('دستهٔ ۴-۷۹')
const productId = seed.product('کالای ۴-۷۹', category)
let seq = 0
const variant = (price) => {
  const id = seed.variant(productId, `سایز ${++seq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 10, salePrice = ? WHERE id = ?').run(price, id)
  return id
}
const paymentRow = (id) => seed.one('SELECT * FROM "Payment" WHERE id = ?', id)
const paymentCount = () => n(seed.count('Payment'))
const auditCount = () => n(seed.count('AuditLog', "entity = 'Payment'"))
const remainingOf = async (id) => Number((await salesService.payments({ invoiceId: id })).remaining ?? -1)
const itemsOf = (id) => seed.rows('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId = ? ORDER BY id', id)

const addCheque = async (invoiceId, amount, chequeNo) => {
  const res = await salesService.addPayment({
    userId, invoiceId, kind: 'CHEQUE', amount, chequeNo, dueDateJalali: toJalaliDate(new Date())
  })
  return Number(res?.payment?.id ?? res?.id ?? seed.one('SELECT id FROM "Payment" WHERE invoiceId = ? ORDER BY id DESC LIMIT 1', invoiceId).id)
}

console.log('\n۰) سیم‌کشی: فاکتور ۱٬۰۰۰٬۰۰۰ با ۲۰۰٬۰۰۰ نقد و چک ۸۰۰٬۰۰۰')
const v400 = variant(400_000)
const v600 = variant(600_000)
const sale = await salesService.create({
  userId,
  shiftId,
  debtor: { firstName: 'رضا', lastName: 'نادری', phone: '09123330000' },
  lines: [
    { variantId: v400, qty: 1, unitPrice: 400_000, discount: 0, tax: 0 },
    { variantId: v600, qty: 1, unitPrice: 600_000, discount: 0, tax: 0 }
  ],
  payments: [{ methodId: cash, amount: 200_000, destination: 'CASH' }],
  allowPartial: true,
  saleRequestIdempotencyKey: 'b479-base-sale'
})
const chequeA = await addCheque(Number(sale.id), 800_000, 'CHQ-479-A')
eq('مانده اولیه ۸۰۰٬۰۰۰ (چک در جریان پول دریافتی نیست)', await remainingOf(sale.id), 800_000)

console.log('\n۱) برگشت کالای ۴۰۰٬۰۰۰ ⇒ مانده ۴۰۰٬۰۰۰ می‌شود')
{
  const first = itemsOf(Number(sale.id))[0]
  await salesService.createReturn({
    invoiceId: Number(sale.id), full: false, lines: [{ saleItemId: first.id, qty: 1 }], refundMethod: 'CASH', userId
  })
  eq('مانده بعد از برگشت ۴۰۰٬۰۰۰', await remainingOf(sale.id), 400_000)
}

console.log('\n۲) جایگزینی ۴۰۰٬۰۰۰ ثبت می‌شود؛ ۵۰۰٬۰۰۰ رد (سقف = بدهی آزاد)')
let chequeB = null
{
  // پیام تازهٔ addPayment: نقد بیشتر از سقفِ رزروشده در چک در جریان ⇒ اشاره به دکمهٔ «جایگزینی چک»
  await rejectsWith('پیام نقد بیشتر از سقف به دکمهٔ جایگزینی اشاره می‌کند', () => salesService.addPayment({
    userId, invoiceId: Number(sale.id), kind: 'CASH', amount: 100_000, methodId: cash, destination: 'CASH'
  }), /دکمهٔ «جایگزینی چک» کنار همین چک/)

  const before = paymentCount()
  const replaced = await salesService.replaceCheque({
    id: chequeA, amount: 400_000, chequeNo: 'CHQ-479-B', bankName: 'ملت',
    dueDateJalali: toJalaliDate(new Date()), managerPassword: PW, userId,
    overrideReason: 'چک مشتری پاره شد؛ چک کمتر داد'
  })
  chequeB = n(replaced.paymentId)
  const newRow = paymentRow(chequeB)
  check('چک ۴۰۰٬۰۰۰ای جایگزین ثبت شد', () => {
    assert.equal(n(newRow.amount), 400_000)
    assert.equal(newRow.chequeStatus, 'PENDING')
    assert.equal(n(newRow.replacedChequeId), chequeA)
    assert.equal(newRow.chequeNo, 'CHQ-479-B')
  })
  check('چک قدیمی با «عودت به مشتری» باطل شد', () => {
    const old = paymentRow(chequeA)
    assert.ok(old.voidedAt)
    assert.match(String(old.voidReason), /^عودت به مشتری/)
    assert.match(String(old.voidReason), /CHQ-479-B/)
  })
  eq('یک ردیف تازه اضافه شد', paymentCount(), before + 1)

  await rejectsWith('جایگزینی ۵۰۰٬۰۰۰ رد می‌شود (بیشتر از بدهی آزاد)', () => salesService.replaceCheque({
    id: chequeB, amount: 500_000, chequeNo: 'CHQ-479-C', managerPassword: PW, userId,
    overrideReason: 'بیشتر از سقف'
  }), /بیشتر است/)
  eq('هیچ ردیفی ساخته نشد', paymentCount(), before + 1)
  check('چک ۴۰۰٬۰۰۰ای دست‌نخورده ماند', () => {
    const row = paymentRow(chequeB)
    assert.equal(row.voidedAt, null)
    assert.equal(row.chequeStatus, 'PENDING')
  })
}

console.log('\n۳) ابطال چک در جریان: بی رمز رد (بی هیچ نوشتنی)، با رمز دوم «نسیه» ثبت')
{
  const chequeC = await addCheque(Number(sale.id), 400_000, 'CHQ-479-C')
  const before = paymentCount()
  const audits = auditCount()
  await rejectsWith('ابطال بی رمز رد می‌شود', () => salesService.deletePayment({
    id: chequeC, userId, reason: 'ثبت اشتباه'
  }), /رمز/)
  eq('بی هیچ نوشتنی: شمار پرداختی‌ها همان', paymentCount(), before)
  eq('بی هیچ نوشتنی: Audit همان', auditCount(), audits)
  check('چک دست‌نخورده ماند', () => {
    const row = paymentRow(chequeC)
    assert.equal(row.voidedAt, null)
    assert.equal(row.chequeStatus, 'PENDING')
  })

  // رمز دوم بخش «نسیه» (کلید act-cheque-replace / act-cheque-void-pending یکی)
  await authService.setPanelPassword({ panel: PANEL_KEYS.salesCredit, managerPassword: PW, password: 'second-479' })
  await salesService.deletePayment({ id: chequeC, userId, reason: 'ثبت اشتباه', managerPassword: 'second-479' })
  check('با رمز دوم «نسیه» ثبت شد', () => {
    const row = paymentRow(chequeC)
    assert.ok(row.voidedAt)
    assert.match(String(row.voidReason), /ثبت اشتباه/)
  })
  // چکی که کاغذش برنگشته در فیلتر «عودت‌شده» نیست
  const returned = await salesService.chequeList({ status: 'CHEQUE_RETURNED', take: 100 })
  const returnedIds = (returned.rows ?? returned).map((r) => n(r.id))
  check('فیلتر «عودت‌شده» چکِ «اشتباه ثبت» را ندارد', () => assert.ok(!returnedIds.includes(chequeC)))
}

console.log('\n۴) راه «با نقد یا کارت»: چک ۴۰۰٬۰۰۰ای با ۴۰۰٬۰۰۰ نقد جایگزین می‌شود')
{
  const before = paymentCount()
  const replaced = await salesService.replaceCheque({
    id: chequeB, amount: 400_000, destination: 'CASH', managerPassword: PW, userId,
    overrideReason: 'مشتری نقد آورد'
  })
  const cashId = n(replaced.paymentId)
  const cashRow = paymentRow(cashId)
  check('پول نقد ثبت شد و به چک قدیمی وصل است', () => {
    assert.equal(cashRow.kind, 'CASH')
    assert.equal(n(cashRow.amount), 400_000)
    assert.equal(n(cashRow.replacedChequeId), chequeB)
    assert.equal(cashRow.voidedAt, null)
  })
  check('چک ۴۰۰٬۰۰۰ای با «عودت به مشتری» کنار رفت', () => {
    const old = paymentRow(chequeB)
    assert.ok(old.voidedAt)
    assert.match(String(old.voidReason), /^عودت به مشتری/)
  })
  eq('یک ردیف تازه (پول)', paymentCount(), before + 1)
  eq('مانده صفر شد', await remainingOf(sale.id), 0)
}

console.log('\n۵) فیلتر «عودت‌شده»: همان چک‌هایی که کاغذشان به مشتری برگشته')
{
  const returned = await salesService.chequeList({ status: 'CHEQUE_RETURNED', take: 100 })
  const rows = returned.rows ?? returned
  const ids = rows.map((r) => n(r.id))
  check('چک ۸۰۰٬۰۰۰ای قدیمی در فیلتر است', () => assert.ok(ids.includes(chequeA)))
  check('چک ۴۰۰٬۰۰۰ای جایگزینشده در فیلتر است', () => assert.ok(ids.includes(chequeB)))
  const rowA = rows.find((r) => n(r.id) === chequeA)
  check('ردیف فیلتر: تاریخ عودت و دلیل دارد', () => {
    assert.ok(rowA.voidedAtJalali || rowA.paidAtJalali)
    assert.match(String(rowA.voidReason ?? rowA.chequeHistoryText ?? ''), /عودت به مشتری|جایگزین/)
  })
  const active = await salesService.chequeList({ status: 'PENDING', take: 100 })
  const activeIds = (active.rows ?? active).map((r) => n(r.id))
  check('چک‌های عودت‌شده در فیلتر «در جریان» نیستند', () => {
    assert.ok(!activeIds.includes(chequeA))
    assert.ok(!activeIds.includes(chequeB))
  })
}

console.log(`\nنتیجه: ${ok} موفق · ${bad} ناموفق`)
if (bad > 0) process.exitCode = 1
