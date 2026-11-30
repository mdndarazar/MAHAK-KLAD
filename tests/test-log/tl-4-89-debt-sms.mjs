/**
 * دفتر آزمون ۴-۸۹ — پیامک بدهی «فقط دستی»: دو قالب «یادآوری بدهی» و «رسید
 * پرداخت نسیه»، ارسال فقط با دکمه (با نمایش متن نهایی قبل از ارسال)، تیک
 * «وصول نسیه» پیش‌فرض خاموش، و بدون هیچ اثری روی پول.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-89-debt-sms.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-89-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { debtorStatementService } = await import('../../src/main/services/DebtorStatementService.ts')
const { smsService } = await import('../../src/main/services/sms/SmsService.ts')
const { smsTemplateService } = await import('../../src/main/services/sms/SmsTemplates.ts')
const { smsCredentialService } = await import('../../src/main/services/sms/SmsCredentials.ts')
const { money, toJalaliDate } = await import('../../src/shared/jalali.ts')
const { SMS_PLACEHOLDERS } = await import('../../src/shared/sms.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('فروشنده ۴-۸۹')
const shiftId = seed.insert('Shift', { name: 'شیفت ۴-۸۹', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now() - 3_600_000, userId })
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const cat = seed.category('کالای ۴-۸۹')
let seq = 0

/** فاکتور نسیه با تلفنِ بدهکار (یا بدون تلفن، برای خطای «بدون شماره») */
const debt = async (price, phone, paid = 0) => {
  const vid = seed.variant(seed.product(`کالای ۴-۸۹ ${++seq}`, cat), `کالای ۴-۸۹ ${seq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ? WHERE id = ?').run(price, vid)
  const inv = await salesService.create({
    userId,
    shiftId,
    // بدونِ بلوکِ بدهکار ⇐ فاکتوری بدون تلفن (برای خطای «بدون شماره»)
    ...(phone ? { debtor: { firstName: 'بدهکار', lastName: 'آزمون', phone } } : {}),
    lines: [{ variantId: vid, qty: 1, unitPrice: price, discount: 0, tax: 0 }],
    payments: paid ? [{ methodId: cash, amount: paid, destination: 'CASH' }] : [],
    allowPartial: true,
    saleRequestIdempotencyKey: `tl-4-89-${seq}`
  })
  return Number(inv.id)
}

const outboxCount = (where) => db.smsOutbox.count({ where })
const bodies = async (eventType) =>
  (await db.smsOutbox.findMany({ where: { eventType }, orderBy: { id: 'asc' }, select: { bodySnapshot: true } })).map(
    (r) => String(r.bodySnapshot ?? '')
  )
const src = (rel) => readFileSync(join(ROOT, rel), 'utf8')

test('۴-۸۹ — قالب‌ها، گیت‌ها، پیش‌نمایش، ارسال دستی، تیکِ خاموش/روشن؛ پول بی‌تغییر', async () => {
  // --- ماژول در ابتدا خاموش است (هر تستِ قبلی نباید اثری گذاشته باشد) ---
  await db.smsProviderConfig.updateMany({ data: { isActive: false } })
  await smsService.saveSettings({ debtReceiptAuto: false })
  await smsTemplateService.ensureDefaults()

  // (۱) دو قالب سیستمی با متن‌های نمونهٔ سند + پذیرش متغیر تازهٔ due_date
  const reminder = await smsTemplateService.get('DEBT_REMINDER')
  const receipt = await smsTemplateService.get('DEBT_PAYMENT_RECEIPT')
  assert.ok(reminder && !reminder.isDeleted, 'قالب «یادآوری بدهی» هست')
  assert.ok(receipt && !receipt.isDeleted, 'قالب «رسید پرداخت نسیه» هست')
  assert.equal(reminder.category, 'DEBT')
  assert.equal(receipt.category, 'DEBT')
  assert.ok(reminder.body.includes('{remaining_amount}') && reminder.body.includes('{due_date}'), 'یادآوری: مانده + موعد')
  assert.ok(receipt.body.includes('{paid_amount}') && receipt.body.includes('{remaining_amount}'), 'رسید: دریافتی + مانده')
  assert.ok(SMS_PLACEHOLDERS.includes('due_date'), 'due_date در فهرست متغیرهای مجاز')
  const rendered = (await smsTemplateService.bodyOf('DEBT_REMINDER')).replace(/\{[^}]+\}/g, 'X')
  assert.ok(!rendered.includes('{'), 'بدون متغیرِ جامانده پس از جایگذاری')

  // تیک پیش‌فرض خاموش است
  const s0 = await smsService.settings()
  assert.equal(s0.debtReceiptAuto, false, 'تیک رسید نسیه پیش‌فرض خاموش')

  // --- فیکسچر ---
  const A = await debt(1_000_000, '09123456789', 300_000) // پرداخت نقدی دارد
  // بدون تلفن: فاکتورِ تسویه‌شده بدون بلوکِ بدهکار (نسیهٔ بی‌نام اجازه ندارد)
  const B = await debt(500_000, '', 500_000)
  const payA = await salesService.addPayment({ userId, invoiceId: A, amount: 200_000, methodId: cash, destination: 'CASH' })

  // (۲) گیتِ «ماژول خاموش»: بدون سرویس‌دهنده هیچ دکمه‌ای فعال نیست
  const stOff = await debtorStatementService.debtSmsStatus({ invoiceIds: [A, B], kind: 'reminder' })
  assert.equal(stOff[String(A)].sendable, false)
  assert.ok(stOff[String(A)].reason.includes('ماژول'), `دلیل ماژول: ${stOff[String(A)].reason}`)
  assert.equal(stOff[String(B)].sendable, false)
  assert.ok(stOff[String(B)].reason.includes('تلفن'), `بدون تلفن ⇐ دلیل تلفن (تلفن قبل از ماژول): ${stOff[String(B)].reason}`)

  // روشن کردن سرویس‌دهندهٔ LOG_ONLY (خط خدماتی) — الگوی تست‌های پیامک
  await smsCredentialService.save({ providerKey: 'LOG_ONLY', name: 'خط ۴-۸۹', purpose: 'SERVICE', isActive: true, userId })

  // (۳) بدون تلفن ⇐ خاکستری + یک خط دلیلِ تلفن
  const stOn = await debtorStatementService.debtSmsStatus({ invoiceIds: [A, B], kind: 'reminder' })
  assert.equal(stOn[String(A)].sendable, true, 'فاکتورِ دارای تلفن فعال است')
  assert.equal(stOn[String(B)].sendable, false)
  assert.ok(stOn[String(B)].reason.includes('تلفن'), `دلیل تلفن: ${stOn[String(B)].reason}`)

  // (۴) پیش‌نمایش: اعدادِ متن عیناً از payments()؛ بدون «موعد» تا ۴-۸۳
  const viewA = await salesService.payments({ invoiceId: A })
  const pv = await debtorStatementService.previewDebtSms({ invoiceId: A, kind: 'reminder' })
  assert.equal(pv.sendable, true)
  assert.ok(pv.body.includes(money(viewA.remaining)), `ماندهٔ درست ${money(viewA.remaining)} در متن: ${pv.body}`)
  assert.ok(pv.body.includes('بدهکار آزمون'), 'نام بدهکار در متن')
  assert.ok(!pv.body.includes('موعد'), 'موعد تا ۴-۸۳ حذف شده است')
  const payRow = viewA.payments.find((p) => p.id === Number(payA.payment.id)) ?? viewA.payments.at(-1)
  const pvR = await debtorStatementService.previewDebtSms({ invoiceId: A, kind: 'receipt', paymentId: payRow.id })
  assert.equal(pvR.sendable, true)
  assert.ok(pvR.body.includes(money(payRow.amount)), 'مبلغِ همان پرداختی در متن رسید')
  assert.ok(pvR.body.includes(money(viewA.remaining)), 'ماندهٔ درست در متن رسید')

  // (۵) ارسال دستی یادآوری: دقیقاً یک ردیف با همان متنِ نمایش‌داده‌شده؛ دوباره‌کلیک همان روز ⇐ باز هم یکی
  const n0 = await outboxCount({ eventType: 'DEBT_REMINDER' })
  const send1 = await debtorStatementService.sendDebtSms({ invoiceId: A, kind: 'reminder', body: pv.body, userId })
  assert.equal(send1.queued, true, send1.detail)
  assert.equal(await outboxCount({ eventType: 'DEBT_REMINDER' }), n0 + 1)
  const send2 = await debtorStatementService.sendDebtSms({ invoiceId: A, kind: 'reminder', body: pv.body, userId })
  assert.equal(send2.queued, true)
  assert.ok(send2.detail.includes('تکرار') || send2.detail.includes('قبلاً'), `جذب تکرار: ${send2.detail}`)
  assert.equal(await outboxCount({ eventType: 'DEBT_REMINDER' }), n0 + 1, 'دوباره‌کلیکِ همان روز ردیف دوم نمی‌سازد')
  const rb = await bodies('DEBT_REMINDER')
  assert.equal(rb.length, 1)
  assert.equal(rb[0], pv.body, 'متنِ در صف عیناً همان چیزی است که پیش‌نمایش نشان داد')

  // (۶) بدنامهٔ ارسالِ بی‌اجازه: قالبِ خاموش ⇐ بدون ردیف
  await sql.prepare('UPDATE "SmsTemplate" SET isActive = 0 WHERE code = ?').run('DEBT_PAYMENT_RECEIPT')
  const sendOffTpl = await debtorStatementService.sendDebtSms({ invoiceId: A, kind: 'receipt', paymentId: payRow.id, body: pvR.body, userId })
  assert.equal(sendOffTpl.queued, false)
  await sql.prepare('UPDATE "SmsTemplate" SET isActive = 1 WHERE code = ?').run('DEBT_PAYMENT_RECEIPT')

  // (۷) تیک خاموش ⇐ وصولِ پرداخت هیچ پیامکی نمی‌فرستد؛ پول عوض نمی‌شود
  const moneyBefore = JSON.stringify({
    grand: viewA.grandTotal,
    paid: viewA.paidTotal,
    remaining: viewA.remaining,
    amounts: viewA.payments.map((p) => [p.id, p.amount])
  })
  const nR0 = await outboxCount({ eventType: 'DEBT_PAYMENT_RECEIPT' })
  const off = await debtorStatementService.notifyDebtPaymentReceipt({ invoiceId: A, paymentId: payRow.id, userId })
  assert.equal(off.queued, false, off.detail)
  assert.equal(await outboxCount({ eventType: 'DEBT_PAYMENT_RECEIPT' }), nR0, 'تیک خاموش ⇐ صفر پیام')

  // (۸) تیک روشن ⇐ دقیقاً یک رسید برای همان پرداخت؛ تکرار همان پرداخت ⇐ همچنان یکی
  await smsService.saveSettings({ debtReceiptAuto: true })
  const on1 = await debtorStatementService.notifyDebtPaymentReceipt({ invoiceId: A, paymentId: payRow.id, userId })
  assert.equal(on1.queued, true, on1.detail)
  assert.equal(await outboxCount({ eventType: 'DEBT_PAYMENT_RECEIPT' }), nR0 + 1, 'تیک روشن ⇐ دقیقاً یک ردیف')
  const on2 = await debtorStatementService.notifyDebtPaymentReceipt({ invoiceId: A, paymentId: payRow.id, userId })
  assert.ok(on2.queued, on2.detail)
  assert.equal(await outboxCount({ eventType: 'DEBT_PAYMENT_RECEIPT' }), nR0 + 1, 'همان پرداخت فقط یک‌بار می‌رود')
  const rr = await bodies('DEBT_PAYMENT_RECEIPT')
  assert.equal(rr.length, 1)
  assert.ok(rr[0].includes(money(payRow.amount)) && rr[0].includes(money(viewA.remaining)), 'رسید: دریافتی + ماندهٔ درست')

  // (۹) پولِ بعد از همهٔ ارسال‌ها عیناً همان است (بی‌اثری کامل روی مالی)
  const viewAfter = await salesService.payments({ invoiceId: A })
  const moneyAfter = JSON.stringify({
    grand: viewAfter.grandTotal,
    paid: viewAfter.paidTotal,
    remaining: viewAfter.remaining,
    amounts: viewAfter.payments.map((p) => [p.id, p.amount])
  })
  assert.equal(moneyAfter, moneyBefore, 'اعدادِ پول قبل/بعدِ همهٔ ارسال‌ها یکسان')

  // (۱۰) چکِ وصول‌نشده ⇐ هرگز رسید نمی‌رود (وصول یعنی پول رسیده)؛ پولِ چک
  // در جریان هم مانده را دست نمی‌زند (همان قاعدهٔ ۴-۸۷)
  const chq = await salesService.addPayment({
    userId,
    invoiceId: A,
    kind: 'CHEQUE',
    amount: 100_000,
    chequeNo: 'CH-89-A',
    dueDateJalali: '1405/12/15'
  })
  const chqNotify = await debtorStatementService.notifyDebtPaymentReceipt({ invoiceId: A, paymentId: chq.payment.id, userId })
  assert.equal(chqNotify.queued, false, chqNotify.detail)
  assert.ok(chqNotify.detail.includes('چک'), chqNotify.detail)
  assert.equal(await outboxCount({ eventType: 'DEBT_PAYMENT_RECEIPT' }), nR0 + 1, 'چک ⇐ بدون رسید')
  const viewChq = await salesService.payments({ invoiceId: A })
  assert.equal(viewChq.grandTotal, viewAfter.grandTotal, 'چکِ در جریان مانده/کل را عوض نمی‌کند')
  assert.equal(viewChq.paidTotal, viewAfter.paidTotal)
  assert.equal(viewChq.remaining, viewAfter.remaining)

  // (۱۱) هرگز پرتاب نکند — حتی با ورودی خالش/خراب
  const boom = await debtorStatementService.notifyDebtPaymentReceipt({})
  assert.equal(boom.queued, false)
  const boom2 = await debtorStatementService.sendDebtSms({ body: '' })
  assert.equal(boom2.queued, false)

  // (۱۲) سیم‌کشی: کانال+قفل، قلابِ ثبتِ پرداخت با گارد چک، دکمه‌ها و تیک پنل
  const ipcShared = src('src/shared/ipc.ts')
  assert.ok(ipcShared.includes("debtorSms: 'sms:debt:sms'"), 'کانال sms:debt:sms')
  const ipcMain = src('src/main/ipc/index.ts')
  assert.ok(ipcMain.includes("assertPaymentsAccess('پیامک بدهی')"), 'پشت قفل «ثبت پرداختی»')
  assert.ok(ipcMain.includes("mode === 'status'") && ipcMain.includes("mode === 'preview'") && ipcMain.includes("mode === 'send'"), 'سه حالت')
  assert.ok(ipcMain.includes('notifyDebtPaymentReceipt'), 'قلاب بعد از addPayment')
  assert.ok(ipcMain.includes("res.payment.kind !== 'CHEQUE'"), 'گارد چک در قلاب')
  assert.ok(ipcMain.includes('void debtorStatementService.notifyDebtPaymentReceipt'), 'fire-and-forget (بدون await)')
  const modal = src('src/renderer/src/components/InvoicePaymentsModal.tsx')
  assert.ok(modal.includes('📩 پیامک'), 'دکمه کنار هر پرداختی')
  assert.ok(modal.includes('SmsPreviewDialog'), 'پنجرهٔ پیش‌نمایش در پنجرهٔ پرداختی‌ها')
  assert.ok(modal.includes("mode: 'status'"), 'وضعیتِ گیت خوانده می‌شود')
  const statement = src('src/renderer/src/components/DebtorStatement.tsx')
  assert.ok(statement.includes('📩 پیامک'), 'دکمه روی صورت‌حساب ۴-۸۷')
  assert.ok(statement.includes('kind="reminder"'), 'پیش‌نمایشِ یادآوری')
  assert.ok(statement.includes('kind: \'reminder\''), 'وضعیتِ یادآوری در بارگذاری')
  const dialog = src('src/renderer/src/components/SmsPreviewDialog.tsx')
  assert.ok(dialog.includes("mode: 'send'") && dialog.includes('ارسال'), 'ارسال فقط از دکمهٔ پنجره')
  assert.ok(dialog.includes('sendable'), 'نمایش دلیل وقتی قابل ارسال نیست')
  const panel = src('src/renderer/src/pages/SmsPanel.tsx')
  assert.ok(panel.includes('debtReceiptAuto'), 'تیک در تنظیمات پنل پیامک')
  const templates = src('src/main/services/sms/SmsTemplates.ts')
  assert.ok(templates.includes("code: 'DEBT_REMINDER'") && templates.includes("code: 'DEBT_PAYMENT_RECEIPT'"), 'دو قالب')
  // یادآوری بدهی هیچ‌جا خودکار نیست: فقط همین سرویس‌ها و دکمه‌ها
  const saleNotify = src('src/main/services/sms/SmsSaleNotify.ts')
  assert.ok(!saleNotify.includes('DEBT_REMINDER') && !saleNotify.includes('DEBT_PAYMENT_RECEIPT'), 'SmsSaleNotify دست‌نخورده')
  const sharedSms = src('src/shared/sms.ts')
  assert.ok(sharedSms.includes('sms.debtReceiptAuto'), 'کلید تنظیمات')
  assert.ok(sharedSms.includes('DEBT_REMINDER:'), 'برچسب رویداد یادآوری')
  assert.ok(sharedSms.includes('DEBT_PAYMENT_RECEIPT:'), 'برچسب رویداد رسید')
})
