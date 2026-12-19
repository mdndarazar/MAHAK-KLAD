/**
 * دفتر آزمون ۴-۸۰ — «تسویهٔ چک»: پول به جای چک برگشتی یا در جریان.
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-80-cheque-settle.mjs
 *
 * آزمون تازهٔ ریز اجرا (مالک ۴-۸۰): تسویهٔ نقد چک برگشتی ۸۰۰٬۰۰۰ ⇐ باقی‌مانده ۰ و چک
 * «تسویه شد» و در «تسویه‌شده» و صندوق امانیِ نوبت جاری ۸۰۰٬۰۰۰ بالاتر؛ کارت مدیر ⇐ صندوق همان،
 * بی رمز رد و با رمز دوم «نسیه» ثبت؛ بخشی ۳۰۰٬۰۰۰ ⇐ چک باز با خط «۳۰۰٬۰۰۰ پرداخت شد» و
 * ۵۰۰٬۰۰۰ بعدی ⇐ بسته؛ چک در جریان با «کاغذ در فروشگاه نیست» ⇐ هیچ نوشتنی؛ بخشیِ زودتر ⇐
 * چک تازهٔ ۵۰۰٬۰۰۰؛ ابطال پرداخت تسویه ⇐ چک دوباره باز؛ بستن چکِ پولِ جدا؛ قفل خاموش ⇐ بی رمز.
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-480-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'isolated.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { authService } = await import('../../src/main/services/AuthService.ts')
const { physicalMovementForCustodyShift } = await import('../../src/main/services/CustodyAggregateService.ts')
// دروازه فقط در بافت IPC تصمیم می‌گیرد (§۳-۸)؛ قفل خاموش را باید مثل IPC پیچاند
const { runInGateCall } = await import('../../src/main/services/locks/callContext.ts')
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

const userId = seed.user('تست ۴-۸۰')
const shiftId = seed.insert('Shift', {
  name: 'صبح', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now() - 3600_000, userId
})
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'CARD480', label: 'کارت‌خوان', kind: 'CARD', isActive: 1, sortOrder: 2 })
const category = seed.category('دستهٔ ۴-۸۰')
const productId = seed.product('کالای ۴-۸۰', category)
let vseq = 0
const variant = (price) => {
  const id = seed.variant(productId, `سایز ${++vseq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 10, salePrice = ? WHERE id = ?').run(price, id)
  return id
}
const paymentRow = (id) => seed.one('SELECT * FROM "Payment" WHERE id = ?', id)
const paymentCount = () => n(seed.count('Payment'))
const remainingOf = async (id) => Number((await salesService.payments({ invoiceId: id })).remaining ?? -1)
const reportCash = async () => {
  const report = await salesService.reportRows({ shiftId })
  return n(report.totals.cashTotal)
}
const blue = async () => n(await physicalMovementForCustodyShift(shiftId))
const setLocks = (obj) => seed.setting(SETTING_KEYS.panelLocks, obj)

const addCheque = async (invoiceId, amount, chequeNo) => {
  const res = await salesService.addPayment({
    userId, invoiceId, kind: 'CHEQUE', amount, chequeNo, dueDateJalali: toJalaliDate(new Date())
  })
  return Number(res?.payment?.id ?? res?.id ?? seed.one('SELECT id FROM "Payment" WHERE invoiceId = ? ORDER BY id DESC LIMIT 1', invoiceId).id)
}
/** فاکتور چکیِ ساده: فقط چک ۸۰۰٬۰۰۰ (یا مبلغ دلخواه) با بدهکار */
const chequeSale = async (key, amount, chequeNo) => {
  const v = variant(amount)
  const sale = await salesService.create({
    userId,
    shiftId,
    debtor: { firstName: 'نازنین', lastName: 'کاظمی', phone: '09124440000' },
    lines: [{ variantId: v, qty: 1, unitPrice: amount, discount: 0, tax: 0 }],
    payments: [],
    allowPartial: true,
    saleRequestIdempotencyKey: key
  })
  const chq = await addCheque(Number(sale.id), amount, chequeNo)
  return { saleId: Number(sale.id), chq }
}
const bounce = (id) => salesService.setChequeStatus({ id, status: 'BOUNCED', managerPassword: PW, userId })

console.log('\n۱) چک برگشتی ۸۰۰٬۰۰۰ ⇐ تسویهٔ کامل نقد ⇐ صندوق/گزارش/فیلتر')
const s1 = await chequeSale('b480-bounced-full', 800_000, 'CHQ-480-1')
await bounce(s1.chq)
const before1 = { cash: await reportCash(), blue: await blue(), pays: paymentCount() }
await salesService.settleCheque({
  id: s1.chq, amount: 800_000, destination: 'CASH', methodId: cash, managerPassword: PW, userId,
  overrideReason: 'مشتری نقد آورد'
})
{
  const row = paymentRow(s1.chq)
  check('چک «تسویه شد» و کاغذ پس داده شود', () => {
    assert.ok(row.voidedAt)
    assert.match(String(row.voidReason), /^تسویه شد/)
    assert.match(String(row.voidReason), /پس بدهید/)
  })
  eq('مانده صفر', await remainingOf(s1.saleId), 0)
  eq('گزارشِ نقدِ نوبت ۸۰۰٬۰۰۰ بالاتر', await reportCash(), before1.cash + 800_000)
  eq('عدد آبی (صندوق امانی) ۸۰۰٬۰۰۰ بالاتر', await blue(), before1.blue + 800_000)
  const settled = await salesService.chequeList({ status: 'CHEQUE_SETTLED', take: 100 })
  const ids = (settled.rows ?? settled).map((r) => n(r.id))
  check('در فیلتر «تسویه‌شده» است', () => assert.ok(ids.includes(s1.chq)))
  const rowInList = (settled.rows ?? settled).find((r) => n(r.id) === s1.chq)
  check('ردیف فیلتر: تاریخ تسویه و دلیل دارد', () => {
    assert.ok(rowInList.voidedAtJalali)
    assert.match(String(rowInList.voidReason ?? ''), /تسویه شد/)
  })
}

console.log('\n۲) کارت مدیر: صندوق همان می‌ماند؛ بی رمز رد، با رمز دوم «نسیه» ثبت')
const s2 = await chequeSale('b480-manager-card', 500_000, 'CHQ-480-2')
await bounce(s2.chq)
const before2 = { cash: await reportCash(), blue: await blue() }
await rejectsWith('بی رمز رد می‌شود', () => salesService.settleCheque({
  id: s2.chq, amount: 500_000, destination: 'MANAGER', methodId: card, userId, overrideReason: 'بدون رمز'
}), /رمز/)
eq('بی هیچ نوشتنی: چک باز ماند', paymentRow(s2.chq).voidedAt, null)
await authService.setPanelPassword({ panel: PANEL_KEYS.salesCredit, managerPassword: PW, password: 'second-480' })
await salesService.settleCheque({
  id: s2.chq, amount: 500_000, destination: 'MANAGER', methodId: card, managerPassword: 'second-480', userId,
  overrideReason: 'واریز به کارت مدیر'
})
check('با رمز دوم «نسیه» ثبت شد', () => {
  const row = paymentRow(s2.chq)
  assert.ok(row.voidedAt)
  assert.match(String(row.voidReason), /^تسویه شد/)
})
eq('صندوق (نقد گزارش) همان ماند', await reportCash(), before2.cash)
eq('عدد آبی همان ماند', await blue(), before2.blue)

console.log('\n۳) پرداخت بخشی چک برگشتی: ۳۰۰٬۰۰۰ ⇐ چک باز + خط «۳۰۰٬۰۰۰ پرداخت شد»؛ ۵۰۰٬۰۰۰ بعدی ⇐ بسته')
const s3 = await chequeSale('b480-bounced-partial', 800_000, 'CHQ-480-3')
await bounce(s3.chq)
await salesService.settleCheque({
  id: s3.chq, amount: 300_000, destination: 'CASH', methodId: cash, managerPassword: PW, userId,
  overrideReason: 'پرداخت اول'
})
{
  const row = paymentRow(s3.chq)
  check('چک «برگشت خورد» ماند و باز است', () => {
    assert.equal(row.voidedAt, null)
    assert.equal(row.chequeStatus, 'BOUNCED')
  })
  const linked = seed.rows('SELECT id, amount, replacedChequeId FROM "Payment" WHERE invoiceId = ? AND voidedAt IS NULL', s3.saleId)
  const settlePay = linked.find((r) => n(r.replacedChequeId) === s3.chq)
  check('پرداخت ۳۰۰٬۰۰۰ای به چک وصل است (خط X از Y)', () => {
    assert.ok(settlePay)
    assert.equal(n(settlePay.amount), 300_000)
  })
  eq('مانده ۵۰۰٬۰۰۰', await remainingOf(s3.saleId), 500_000)

  await salesService.settleCheque({
    id: s3.chq, amount: 500_000, destination: 'CASH', methodId: cash, managerPassword: PW, userId,
    overrideReason: 'پرداخت دوم'
  })
  const closed = paymentRow(s3.chq)
  check('با ۵۰۰٬۰۰۰ بعدی بسته شد', () => {
    assert.ok(closed.voidedAt)
    assert.match(String(closed.voidReason), /^تسویه شد/)
  })
  eq('مانده صفر', await remainingOf(s3.saleId), 0)
}

console.log('\n۴) چک در جریان: «کاغذ در فروشگاه نیست» ⇐ هیچ نوشتنی')
const s4 = await chequeSale('b480-inflight-no-paper', 800_000, 'CHQ-480-4')
{
  const before = paymentCount()
  await rejectsWith('بی تأیید کاغذ رد می‌شود', () => salesService.settleCheque({
    id: s4.chq, amount: 800_000, destination: 'CASH', methodId: cash, managerPassword: PW, userId,
    overrideReason: 'کاغذ نیست', paperConfirmed: false
  }), /پس بگیرید/)
  eq('هیچ نوشتنی: شمار پرداختی‌ها همان', paymentCount(), before)
  check('چک دست‌نخورده ماند', () => {
    const row = paymentRow(s4.chq)
    assert.equal(row.voidedAt, null)
    assert.equal(row.chequeStatus, 'PENDING')
  })
}

console.log('\n۵) چک در جریان، پرداخت زودتر: کامل ⇐ «تسویه شد پیش از سررسید»؛ بخشی ⇐ چک تازهٔ ۵۰۰٬۰۰۰')
{
  await salesService.settleCheque({
    id: s4.chq, amount: 800_000, destination: 'CASH', methodId: cash, managerPassword: PW, userId,
    overrideReason: 'زودتر آمد', paperConfirmed: true
  })
  const row = paymentRow(s4.chq)
  check('کامل: «تسویه شد پیش از سررسید»', () => {
    assert.ok(row.voidedAt)
    assert.match(String(row.voidReason), /پیش از سررسید/)
    assert.match(String(row.voidReason), /پس بدهید/)
  })

  // بخشیِ زودتر: چک ۸۰۰٬۰۰۰ + ۳۰۰٬۰۰۰ نقد ⇒ چک قدیمی عودت + چک تازهٔ ۵۰۰٬۰۰۰
  const s5 = await chequeSale('b480-inflight-partial', 800_000, 'CHQ-480-5')
  await salesService.settleCheque({
    id: s5.chq, amount: 300_000, destination: 'CASH', methodId: cash, managerPassword: PW, userId,
    overrideReason: 'بخشی زودتر', paperConfirmed: true,
    newCheque: { chequeNo: 'CHQ-480-6', bankName: 'ملت', dueDateJalali: toJalaliDate(new Date(Date.now() + 86_400_000)) }
  })
  const old = paymentRow(s5.chq)
  check('چک قدیمی با «عودت به مشتری» عودت داده شد', () => {
    assert.ok(old.voidedAt)
    assert.match(String(old.voidReason), /^عودت به مشتری/)
    assert.match(String(old.voidReason), /پرداخت بخشی/)
  })
  const fresh = seed.one('SELECT * FROM "Payment" WHERE invoiceId = ? AND voidedAt IS NULL AND kind = ?', s5.saleId, 'CHEQUE')
  check('چک تازهٔ ۵۰۰٬۰۰۰ «در جریان» ساخته شد', () => {
    assert.ok(fresh)
    assert.equal(n(fresh.amount), 500_000)
    assert.equal(fresh.chequeStatus, 'PENDING')
    assert.equal(fresh.chequeNo, 'CHQ-480-6')
    assert.equal(n(fresh.replacedChequeId), s5.chq)
  })
  eq('مانده ۵۰۰٬۰۰۰ (چک تازه رزرو)', await remainingOf(s5.saleId), 500_000)
}

console.log('\n۶) ابطال پرداخت تسویه ⇐ چک دوباره باز می‌شود')
{
  const settlePay = seed.one('SELECT * FROM "Payment" WHERE invoiceId = ? AND kind = ? AND replacedChequeId IS NOT NULL ORDER BY id DESC LIMIT 1', s1.saleId, 'CASH')
  check('پرداخت تسویهٔ سند ۱ پیدا شد', () => assert.ok(settlePay))
  await salesService.deletePayment({ id: n(settlePay.id), userId, reason: 'ثبت اشتباه', managerPassword: PW })
  const reopened = paymentRow(s1.chq)
  check('چک دوباره باز شد (برگشتی به وضع پیشین)', () => {
    assert.equal(reopened.voidedAt, null)
    assert.equal(reopened.chequeStatus, 'BOUNCED')
  })
  eq('مانده برگشت', await remainingOf(s1.saleId), 800_000)
}

console.log('\n۷) پول جدا ثبت‌شده ⇐ «بستن چک» وصل می‌کند، پول تازه‌ای نمی‌سازد')
const s6 = await chequeSale('b480-close', 600_000, 'CHQ-480-7')
await bounce(s6.chq)
await salesService.addPayment({
  userId, invoiceId: s6.saleId, kind: 'CASH', amount: 600_000, methodId: cash, destination: 'CASH'
})
eq('بدهی صفر شد (پول جدا)', await remainingOf(s6.saleId), 0)
const paysBefore = paymentCount()
await rejectsWith('تسویه روی پولِ جدا اول «بستن چک» را راهنمایی می‌کند', () => salesService.settleCheque({
  id: s6.chq, amount: 600_000, destination: 'CASH', methodId: cash, managerPassword: PW, userId,
  overrideReason: 'پول جدا ثبت شد'
}), /بستن چک/)
await salesService.closeCheque({ id: s6.chq, managerPassword: PW, userId, overrideReason: 'پول جدا ثبت شد' })
{
  const row = paymentRow(s6.chq)
  check('چک بسته شد و به پرداخت وصل', () => {
    assert.ok(row.voidedAt)
    assert.match(String(row.voidReason), /^تسویه شد با پول جدا ثبت‌شده/)
  })
  const cashPay = seed.one('SELECT replacedChequeId FROM "Payment" WHERE invoiceId = ? AND kind = ? AND voidedAt IS NULL', s6.saleId, 'CASH')
  eq('پرداخت جدا به چک وصل شد', n(cashPay.replacedChequeId), s6.chq)
  eq('پول تازه‌ای ثبت نشد', paymentCount(), paysBefore)
}

console.log('\n۸) قفل خاموش ⇐ بی رمز (قاعدهٔ همیشگی)')
{
  const s7 = await chequeSale('b480-lock-off', 300_000, 'CHQ-480-8')
  await bounce(s7.chq)
  // کلید قفلِ «تسویهٔ چک» همان «جایگزینی چک» است (قاعدهٔ «ج» ۴-۸۱)
  setLocks({ 'act-cheque-replace': false })
  await runInGateCall(1, () => salesService.settleCheque({
    id: s7.chq, amount: 300_000, destination: 'CASH', methodId: cash, userId,
    overrideReason: 'قفل خاموش'
  }))
  check('با قفل خاموش بی رمز ثبت شد', () => {
    const row = paymentRow(s7.chq)
    assert.ok(row.voidedAt)
    assert.match(String(row.voidReason), /^تسویه شد/)
  })
  setLocks({ 'act-cheque-replace': true })
}

console.log(`\nنتیجه: ${ok} موفق · ${bad} ناموفق`)
if (bad > 0) process.exitCode = 1
