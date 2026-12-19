/**
 * ===========================================================================
 * دفتر آزمون ۴-۱۲۰/۴-۱۲۹/۴-۱۳۰/۴-۱۳۱ — پیامک (دستهٔ ۹، گام ۲).
 *
 *  · ۴-۱۲۰ پیام خودکارِ دیررس: بیش از ۲۴ ساعت پس از زمان خودش دیگر نمی‌رود؛
 *    با وضعیت لغوِ موجود «دیر شد؛ فرستاده نشد» می‌شود و «ارسال دوباره» دوباره
 *    می‌فرستد. دستی و کمپین از قاعده بیرون‌اند.
 *  · ۴-۱۲۹ متغیرها: دانستنی‌ها پیش از صف پر می‌شوند؛ بی‌مقدار (فاکتور/اعتبار/
 *    متن کمپین) پیش از صف با پیام روشن رد می‌شود؛ برآورد با بلندترین نام.
 *  · ۴-۱۳۰ متون: تب قالب‌ها ۴ کد ویرایش‌پذیر و ۴ کد فقط‌خواندنی با راهنما؛
 *    عنوان/راهنمای «یادآوری پیامکی» و پیام ثبت آن.
 *  · ۴-۱۳۱ سرویس‌دهندهٔ آزمایشی: خط زرد در پنل، پاسخ روشنِ ارسال دستی و
 *    برچسب «ثبت شد — آزمایشی، به گوشی نرفت» در فهرست.
 *
 *     node --import ./test/harness/register.mjs tests/test-log/tl-4-120-131-sms.mjs
 * ===========================================================================
 */
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl412x-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { enqueueSms, runSmsQueueOnce, smsQueueService } = await import('../../src/main/services/sms/SmsQueue.ts')
const { smsCredentialService } = await import('../../src/main/services/sms/SmsCredentials.ts')
const { smsService } = await import('../../src/main/services/sms/SmsService.ts')
const { smsCampaignService } = await import('../../src/main/services/sms/SmsCampaignService.ts')
const {
  SmsOutboxStatus,
  fillSmsManualBody,
  smsManualUnfillableOf,
  smsManualUnfillableMessage,
  smsWorstCaseBody,
  smsSegments,
  DEFAULT_SMS_OPT_OUT_NOTE
} = await import('@shared/sms')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('مدیر پیامک ۴-۱۲x')

let ok = 0
let bad = 0
const eq = (label, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) {
    ok++
    console.log(`  ✓ ${label}`)
  } else {
    bad++
    console.log(`  ✗ ${label} · دریافت ${JSON.stringify(got)} · انتظار ${JSON.stringify(want)}`)
  }
}
const truthy = (label, cond, detail = '') => eq(label + (detail ? ` · ${detail}` : ''), !!cond, true)
const throws = async (label, fn, needle) => {
  try {
    await fn()
    bad++
    console.log(`  ✗ ${label} · خطایی پرتاب نشد`)
  } catch (e) {
    const msg = String(e?.message ?? e)
    if (needle && !msg.includes(needle)) {
      bad++
      console.log(`  ✗ ${label} · پیام «${msg}» شامل «${needle}» نبود`)
    } else {
      ok++
      console.log(`  ✓ ${label}`)
    }
  }
}
const row = (id) => sql.prepare('SELECT * FROM "SmsOutbox" WHERE id = ?').get(id)
const countOutbox = () => sql.prepare('SELECT COUNT(*) c FROM "SmsOutbox"').get().c
const backdate = (id, { createdH, scheduledH }) => {
  const now = Date.now()
  sql
    .prepare('UPDATE "SmsOutbox" SET createdAt = ?, scheduledAt = ? WHERE id = ?')
    .run(now - createdH * 3600_000, scheduledH == null ? null : now - scheduledH * 3600_000, id)
}

// ---------------------------------------------------------------------------
console.log('\n۱) ۴-۱۲۰ — قانون ۲۴ ساعتهٔ پیام خودکار (بدون خط: بی‌تلاش می‌ماند)')
// ---------------------------------------------------------------------------
const lateAuto = await enqueueSms({
  eventType: 'SALE_THANK_YOU',
  phone: '09121110001',
  body: 'سپاس از خرید شما',
  dedupeKey: 'tl412x-late-auto'
})
const freshAuto = await enqueueSms({
  eventType: 'SALE_THANK_YOU',
  phone: '09121110002',
  body: 'سپاس از خرید شما',
  dedupeKey: 'tl412x-fresh-auto'
})
const oldManual = await enqueueSms({
  eventType: 'MANUAL',
  phone: '09121110003',
  body: 'پیام دستی قدیمی',
  dedupeKey: 'tl412x-old-manual'
})
backdate(lateAuto.id, { createdH: 25, scheduledH: 25 })
backdate(freshAuto.id, { createdH: 2, scheduledH: 2 })
backdate(oldManual.id, { createdH: 72, scheduledH: 72 })

await runSmsQueueOnce()
eq('بدون خط فعال: خودکارِ دیر هم دست‌نخورده می‌ماند (بی‌تلاش)', row(lateAuto.id).status, 'PENDING')
eq('تعداد تلاش صفر است', Number(row(lateAuto.id).attemptCount), 0)

// ---------------------------------------------------------------------------
console.log('\n۲) ۴-۱۲۰ — با وصل شدن خط: دیررس لغو می‌شود، تازه و دستی می‌روند')
// ---------------------------------------------------------------------------
await smsCredentialService.save({ providerKey: 'LOG_ONLY', name: 'آزمایشی', isActive: true, userId })
const run1 = await runSmsQueueOnce()
truthy('صف با خط فعال کار می‌کند', run1.picked > 0)

const lateRow = row(lateAuto.id)
eq('خودکارِ ۲۵ساعته لغو شد', lateRow.status, SmsOutboxStatus.CANCELED)
eq('علت «دیر» ثبت است', lateRow.lastErrorCode, 'LATE')
eq('پیام علت فارسی دارد', lateRow.lastErrorMessage, 'دیر شد؛ فرستاده نشد.')
eq('هیچ تلاشی مصرف نشده', Number(lateRow.attemptCount), 0)
eq('خودکارِ ۲ساعته رفت', row(freshAuto.id).status, SmsOutboxStatus.SENT)
eq('دستیِ ۳روزه (بیرون از قاعده) رفت', row(oldManual.id).status, SmsOutboxStatus.SENT)

const listed = await smsService.list({ take: 100 })
const lateShape = (listed.rows ?? []).find((r) => r.id === lateAuto.id)
eq('برچسب فهرست «دیر شد؛ فرستاده نشد»', lateShape?.statusLabel, 'دیر شد؛ فرستاده نشد')

// ---------------------------------------------------------------------------
console.log('\n۳) ۴-۱۲۰ — «ارسال دوباره»ی دیررس واقعاً می‌فرستد')
// ---------------------------------------------------------------------------
const req = await smsQueueService.requeue(lateAuto.id, { userId })
truthy('برگرداندن به صف قبول شد', req?.ok !== false)
const lateAfterRequeue = row(lateAuto.id)
eq('دوباره در صف است', lateAfterRequeue.status, SmsOutboxStatus.PENDING)
truthy(
  'زمان مبنا به همین لحظه افتاده (وگرنه همان لحظه دوباره لغو می‌شد)',
  Date.now() - new Date(lateAfterRequeue.scheduledAt).getTime() < 60_000
)
await runSmsQueueOnce()
eq('پس از «ارسال دوباره» رفت', row(lateAuto.id).status, SmsOutboxStatus.SENT)

// ---------------------------------------------------------------------------
console.log('\n۴) ۴-۱۲۹ — پرکردن دانستنی‌ها و ردِ بی‌مقدارها پیش از صف')
// ---------------------------------------------------------------------------
const filled = fillSmsManualBody(
  'مشتری {customer_name} عزیز، از خرید {store_name} ({store_phone}) سپاسگزاریم. {opt_out_note}',
  {
    customer_name: 'علی رضایی',
    customer_phone: '09121110004',
    store_name: 'پوشاک مهک',
    store_phone: '02155551234',
    opt_out_note: DEFAULT_SMS_OPT_OUT_NOTE
  }
)
truthy(
  'دانستنی‌ها پر شدند',
  filled.text.includes('علی رضایی') &&
    filled.text.includes('پوشاک مهک') &&
    filled.text.includes('02155551234') &&
    !filled.text.includes('{')
)
eq('فهرست بی‌مقدار خالی است', filled.missing, [])

const unfillable = smsManualUnfillableOf('فاکتور {invoice_no} و اعتبار {credit_amount}')
eq('فقط بی‌مقدارها فهرست می‌شوند', unfillable, ['invoice_no', 'credit_amount'])
eq(
  'پیام روشن همان جملهٔ دفتر است',
  smsManualUnfillableMessage(['invoice_no']),
  '{invoice_no} در پیامک دستی و انبوه مقدار ندارد؛ آن را بردارید یا عددش را خودتان بنویسید.'
)
eq('نامشخص‌ها در فهرست نیستند', smsManualUnfillableOf('سلام {foo} {customer_name}'), [])

// مشتریِ دارای شماره: نام خودش می‌نشیند؛ شمارهٔ ناشناخته: «مشتری»
seed.insert('Customer', { name: 'مریم احمدی', phone: '09121110005' })
const beforeSend = countOutbox()
const manualOk = await smsService.sendManual({
  phone: '09121110005',
  body: 'خانم {customer_name} عزیز، فاکتور شما در {store_name} ثبت شد. {opt_out_note}'
})
truthy('ارسال دستیِ دانستنی قبول شد', manualOk?.id != null)
const manualRow = row(manualOk.id)
truthy('نام مشتریِ همان شماره در متن نشست', manualRow.bodySnapshot.includes('مریم احمدی'))
truthy('متغیر فروشگاه جای خالی نمانده', !manualRow.bodySnapshot.includes('{store_name}'))
truthy('جملهٔ لغو چسبیده', manualRow.bodySnapshot.includes(DEFAULT_SMS_OPT_OUT_NOTE))
eq('پیش از صف رد نشد', countOutbox(), beforeSend + 1)

const manualUnknown = await smsService.sendManual({ phone: '09121110006', body: 'سلام {customer_name} عزیز' })
truthy('شمارهٔ ناشناخته «مشتری» می‌گیرد', row(manualUnknown.id).bodySnapshot.includes('مشتری'))

await throws(
  'متغیر بی‌مقدار پیش از صف با پیام روشن رد می‌شود',
  () => smsService.sendManual({ phone: '09121110007', body: 'فاکتور {invoice_no} شما آماده است.' }),
  '{invoice_no} در پیامک دستی و انبوه مقدار ندارد'
)
eq('هیچ ردیفی هم ننشسته', countOutbox(), beforeSend + 2)

// کمپین: پیش‌نمایش و ثبت هر دو همان را می‌بینند («همه یا هیچ»)
await throws(
  'پیش‌نمایش کمپین متغیر بی‌مقدار را قرمزمی‌کند',
  () => smsCampaignService.preview({ body: 'کد {credit_code} شما', phones: ['09121110008'] }),
  'مقدار ندارد'
)
const beforeCamp = countOutbox()
await throws(
  'ثبت کمپین بی‌مقدار هم رد است (پیش از صف)',
  () => smsCampaignService.create({ name: 'کمپین ۴-۱۲۹', body: 'اعتبار {credit_amount}', phones: ['09121110008'] }),
  'مقدار ندارد'
)
eq('کمپینی هم ثبت نشد', countOutbox(), beforeCamp)

// برآورد با بلندترین نام (متغیرها با نمونهٔ بلند پر می‌شوند)
const estRaw = await smsService.estimate({ body: 'مشتری {customer_name} عزیز، {store_name} منتظر شماست.' })
truthy('برآورد خام کمتر یا مساوی واقعیت نیست', estRaw.segments >= smsSegments('مشتری {customer_name} عزیز، {store_name} منتظر شماست.'))
const estSample = smsWorstCaseBody('{customer_name}')
truthy('نمونهٔ برآورد بلندتر از خام است', estSample.length > '{customer_name}'.length)

// پیش‌نمایش کمپینِ سالم: متن نهاییِ یک گیرنده با نام خودش
const pv = await smsCampaignService.preview({ body: 'سلام {customer_name} عزیز', phones: ['09121110005'] })
truthy('پیش‌نمایش نام مشتریِ گیرنده را نشان می‌دهد', String(pv.finalBody ?? '').includes('مریم احمدی'))
truthy('بخش‌های پیش‌نمایش عددی است', Number(pv.segments) >= 1)

// ---------------------------------------------------------------------------
console.log('\n۵) ۴-۱۳۰/۴-۱۳۱ — متون پنل و برچسب سرویس‌دهندهٔ آزمایشی')
// ---------------------------------------------------------------------------
const panel = readFileSync('src/renderer/src/pages/SmsPanel.tsx', 'utf8')
const creditForms = readFileSync('src/renderer/src/components/CreditForms.tsx', 'utf8')
const creditMgmt = readFileSync('src/renderer/src/pages/CreditManagement.tsx', 'utf8')

truthy('۴-۱۳۰: تب قالب‌ها چهار کد ویرایش‌پذیر دارد', /SALE_THANK_YOU_WHOLESALE/.test(panel) && /DEBT_PAYMENT_RECEIPT/.test(panel))
truthy('۴-۱۳۰: راهنمای پیامک انبوه سر جایش است', panel.includes('پیامک انبوه همان متنی را می‌فرستد که در تب «پیامک انبوه» می‌نویسید'))
truthy('۴-۱۳۰: راهنمای یادآوری بدون شمارهٔ § است', panel.includes('متن یادآوری را در «مدیریت اعتبار خرید ← تنظیمات ← یادآوری» بنویسید.') && !panel.includes('یادآوری (§'))
truthy('۴-۱۳۰: راهنمای تست اتصال', panel.includes('تست اتصال فقط اعتبار حساب را می‌پرسد و پیامی نمی‌فرستد.'))
truthy('۴-۱۳۰: textarea قالب‌ها برای فقط‌خواندنی غیرفعال است', /disabled=\{!editable\}/.test(panel))
truthy('۴-۱۳۰: عنوان «یادآوری پیامکی»', creditForms.includes('یادآوری پیامکی'))
truthy(
  '۴-۱۳۰: راهنمای یادآوری پیامکی',
  creditForms.includes('یادآوری از راه پنل پیامکی فرستاده می‌شود (اگر سرویس‌دهنده‌ای فعال باشد) و متن و نتیجه‌اش در «لاگ یادآوری» هم می‌ماند.')
)
truthy('۴-۱۳۰: پیام ثبت یادآوری', creditMgmt.includes('یادآوری در صف پیامک گذاشته و در «لاگ یادآوری» ثبت شد.'))
truthy('۴-۱۲۹: خط راهنمای زیر کادر دستی', panel.includes('نام مشتری و نام و تلفن فروشگاه خودکار پر می‌شوند.'))
truthy('۴-۱۳۱: خط زرد سرویس‌دهندهٔ آزمایشی در پنل', panel.includes('سرویس‌دهندهٔ فعال «آزمایشی» است: پیام‌ها ثبت می‌شوند ولی به گوشی مشتری نمی‌رسند'))

// پاسخ دستی بدون خط (خط را برای این لحظه خاموش می‌کنیم)
sql.prepare('UPDATE "SmsProviderConfig" SET isActive = 0').run()
const noProviderDash = await smsService.dashboard()
eq('۴-۱۳۱: بدون خط، providerKey خالی است', noProviderDash.providerKey ?? null, null)
const noticeRes = await smsService.sendManual({ phone: '09121110009', body: 'پیام بدون خط' })
eq(
  '۴-۱۲۰: پاسخ روشنِ «تا وصل نشود فرستاده نمی‌شود»',
  noticeRes.notice,
  'پیام در صف ثبت شد؛ ولی هنوز سرویس‌دهندهٔ پیامک وصل نیست و تا وصل نشود فرستاده نمی‌شود.'
)

// دوباره خط آزمایشی: پاسخ و برچسب فهرست
await smsCredentialService.save({ providerKey: 'LOG_ONLY', name: 'آزمایشی', isActive: true, userId })
const testDash = await smsService.dashboard()
eq('۴-۱۳۱: providerKey فعال «آزمایشی» است', testDash.providerKey, 'LOG_ONLY')
eq('۴-۱۳۱: پرچم testMode روشن', testDash.testMode, true)
const testNotice = await smsService.sendManual({ phone: '09121110010', body: 'پیام آزمایشی' })
eq(
  '۴-۱۳۱: پاسخ روشنِ «به گوشی نمی‌رود»',
  testNotice.notice,
  'پیام ثبت شد؛ سرویس‌دهنده آزمایشی است و به گوشی نمی‌رود.'
)
await runSmsQueueOnce()
const testList = await smsService.list({ take: 100 })
const sentTest = (testList.rows ?? []).find((r) => r.id === testNotice.id)
eq(
  '۴-۱۳۱: برچسب «ثبت شد — آزمایشی، به گوشی نرفت»',
  sentTest?.statusLabel,
  'ثبت شد — آزمایشی، به گوشی نرفت'
)

// ---------------------------------------------------------------------------
console.log(`\n${bad === 0 ? '✓' : '✗'} ${ok} بررسی موفق · ${bad} ناموفق`)
process.exit(bad === 0 ? 0 : 1)
