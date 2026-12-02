/**
 * دفتر آزمون ۴-۱۵ — «عدد مرجع صندوق (امروز)» روزانه (TL-D41):
 *  - نخستین شمارش هر روز: مرجع از «شمارشِ قبلی» ادامه می‌یابد ⇐ «مغایرت با عدد
 *    مرجع» با «مغایرت با شمارش قبلی» یکی است؛ از آن به بعد مرجع امروز از
 *    شمردهٔ همان شمارش ادامه می‌یابد (کسری دیروز نمی‌آید).
 *  - زنجیرهٔ همان روز دست نمی‌خورد؛ روزِ عملیاتی: تک‌شیفت از مرز
 *    `dayCutoverMinute`، چندشیفت از شروعِ نخستین شیفتِ فعالِ روز (۰۰:۰۰ برای
 *    ۲۴ساعته؛ «شیفت اولِ نکاره» از شیفتِ فعالِ همان روز).
 *  - برچسب‌های پیام: «مرجع کل دوره (نظری مدیر)» ⇐ «عدد مرجع صندوق (امروز)» و
 *    «اختلاف کل دوره» ⇐ «مغایرت با عدد مرجع». `custodyReconciliation.ts` و
 *    ستون‌ها دست نمی‌خورند؛ سابقهٔ شمارش‌های ثبت‌شده بازنویسی نمی‌شود.
 *    دفتر آزمون ۴-۱۵ اجرا شد (TL-D41).
 *
 * node --import ./test/harness/register.mjs tests/test-log/tl-4-15-daily-cash-reference.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-15-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { custodyService } = await import('../../src/main/services/CustodyService.ts')
const { SETTING_KEYS } = await import('@shared/receipt')
const { toJalaliDate } = await import('@shared/jalali')

const db = harnessClient()
const seed = makeSeeder(db)
const n = (value) => (value == null ? null : Number(value))
const lastBoundary = (kind) => seed.one(
  `SELECT boundaryKind, operationalDay, fromShiftId, baselineSource, operationalExpectedTotal, theoreticalExpectedTotal, observedOperationalTotal, newDifference, totalTheoreticalDifference FROM "CustodyAggregateBoundary"${kind ? ' WHERE boundaryKind=?' : ''} ORDER BY id DESC LIMIT 1${kind ? '' : ''}`,
  ...(kind ? [kind] : [])
)
const minutesNow = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() }

const manager = seed.user('مدیر ۴-۱۵')
const giver = seed.user('مسئول نخست ۴-۱۵')
const receiver = seed.user('مسئول دوم ۴-۱۵')
for (const id of [giver, receiver]) db.$harness.db.prepare('UPDATE "User" SET role=? WHERE id=?').run('CASHIER', id)

await custodyService.setPin({ userId: manager, newPassword: 'Manager415!', currentPassword: '1111' })
// روزِ عملیاتی با cutover=0 همیشه «امروز» است تا آزمون به ساعت اجرا وابسته نباشد.
await custodyService.setConfig({ config: { enabled: true, dayCutoverMinute: 0 }, managerUserId: manager, managerPassword: 'Manager415!' })
for (const [id, temporary, permanent] of [[giver, 'Giver415!', 'Giver4151!'], [receiver, 'Receiver415!', 'Receiver4151!']]) {
  await custodyService.setPin({ userId: id, newPassword: temporary, managerUserId: manager, managerPassword: 'Manager415!', reason: 'راه‌اندازی آزمون عدد مرجع روزانه' })
  await custodyService.setPin({ userId: id, currentPassword: temporary, newPassword: permanent })
}

async function closeActive(password, operationalTotal) {
  const state = await custodyService.status()
  if (state.state !== 'ACTIVE' || !state.activeShiftId) return
  if (operationalTotal == null) {
    const b = lastBoundary()
    operationalTotal = b ? Number(b.operationalExpectedTotal) : 0
  }
  await custodyService.finalClose({ password, operationalTotal })
}

test('۴-۱۵ — دو روزهٔ مالک: مرجع روز تازه از شمارش قبلی؛ زنجیرهٔ همان روز دست نمی‌خورد', async () => {
  // ── زنجیرهٔ روز اول با کسری، سپس «روز دوم» با پس‌زمینهٔ operationalDay دیروز ──
  await custodyService.open({ userId: giver, password: 'Giver4151!', operationalTotal: 1_000_000 })
  const h1 = await custodyService.handoverStart({ password: 'Giver4151!', operationalTotal: 1_000_000, toUserId: receiver, idempotencyKey: 'tl415-h1' })
  await custodyService.handoverAccept({ handoverId: h1.id, password: 'Receiver4151!', operationalTotal: 900_000 })
  const b1 = lastBoundary('HANDOVER')
  eq('روز اول: تحویل با کسری ۱۰۰٬۰۰۰ ثبت می‌شود', n(b1?.newDifference), -100_000)
  eq('روز اول: مرجع نظری همان انتظار ۱٬۰۰۰٬۰۰۰ است', n(b1?.theoreticalExpectedTotal), 1_000_000)
  eq('روز اول: اختلاف نظری کل −۱۰۰٬۰۰۰ است', n(b1?.totalTheoreticalDifference), -100_000)

  // بستنِ همان روز با شمردهٔ ۹۵۰٬۰۰۰ (متفاوت از زنجیرهٔ ۱٬۰۰۰٬۰۰۰) تا در روزِ
  // تازه دیده شود که مرجع از «شمارشِ پایه» می‌آید، نه از زنجیرهٔ کهنه.
  await closeActive('Receiver4151!', 950_000)
  // «دیروز»: مرزهای همین زنجیره را به operationalDay قبل منتقل می‌کنیم (بازنویسیِ
  // تاریخِ ثبت‌شده فقط برای شبیه‌سازیِ گذشته در پایگاه آزمایشی است؛ سابقهٔ واقعی
  // شمارش‌ها و پرونده‌ها دست نمی‌خورد).
  const lastId = seed.one('SELECT id FROM "CustodyAggregateBoundary" ORDER BY id DESC LIMIT 1').id
  db.$harness.db.prepare('UPDATE "CustodyAggregateBoundary" SET operationalDay=? WHERE id<=?').run(toJalaliDate(new Date(Date.now() - 86_400_000)), lastId)

  // ── روز دوم: نخستین شمارش (افتتاح) ──
  const morning = await custodyService.open({ userId: receiver, password: 'Receiver4151!', operationalTotal: 950_000 })
  const o2 = lastBoundary('OPENING')
  eq('روز دوم: مرجع (نظری) از شمارشِ پایهٔ دیروز (۹۵۰٬۰۰۰) ادامه می‌یابد، نه زنجیرهٔ کهنه (۱٬۰۰۰٬۰۰۰)', n(o2?.theoreticalExpectedTotal), 950_000)
  eq('روز دوم: انتظار عملیاتی هم ۹۵۰٬۰۰۰ است (شمارش پذیرفتهٔ دیروز)', n(o2?.operationalExpectedTotal), 950_000)
  eq('روز دوم: نخستین شمارش، دو مغایرتِ یکسان دارد (بی‌مغایرت)', n(o2?.newDifference), 0)
  eq('روز دوم: مغایرت با عدد مرجع = مغایرت با شمارش قبلی', n(o2?.totalTheoreticalDifference), n(o2?.newDifference))
  eq('روز دوم: operationalDay افتتاح امروز است', o2?.operationalDay, toJalaliDate(new Date()))

  // ── تحویلِ همان روز: مرجع از شمردهٔ همان شمارشِ اول ادامه می‌یابد ──
  const h2 = await custodyService.handoverStart({ password: 'Receiver4151!', operationalTotal: 950_000, toUserId: giver, idempotencyKey: 'tl415-h2' })
  await custodyService.handoverAccept({ handoverId: h2.id, password: 'Giver4151!', operationalTotal: 950_000 })
  const c2 = lastBoundary('HANDOVER')
  eq('روز دوم: مرجع تحویل از شمردهٔ شمارش اول (۹۵۰٬۰۰۰) ادامه می‌یابد', n(c2?.theoreticalExpectedTotal), 950_000)
  eq('روز دوم: کسری/اضافهٔ دیروز به تحویل امروز نیامد (بی‌مغایرت)', n(c2?.newDifference), 0)
  eq('روز دوم: اختلاف نظری کل هم صفر است', n(c2?.totalTheoreticalDifference), 0)
  await closeActive('Giver4151!')

  // ── کنترل: زنجیرهٔ همان روز (بدون پس‌زمینهٔ دیروز) کسری انباشته را نگه می‌دارد ──
  await custodyService.open({ userId: giver, password: 'Giver4151!', operationalTotal: 950_000 })
  const h3 = await custodyService.handoverStart({ password: 'Giver4151!', operationalTotal: 950_000, toUserId: receiver, idempotencyKey: 'tl415-h3' })
  await custodyService.handoverAccept({ handoverId: h3.id, password: 'Receiver4151!', operationalTotal: 900_000 })
  const h4 = await custodyService.handoverStart({ password: 'Receiver4151!', operationalTotal: 900_000, toUserId: giver, idempotencyKey: 'tl415-h4' })
  await custodyService.handoverAccept({ handoverId: h4.id, password: 'Giver4151!', operationalTotal: 900_000 })
  const sameDay = lastBoundary('HANDOVER')
  eq('همان روز: زنجیرهٔ نظری کسریِ همان روز را نگه می‌دارد (ریست نمی‌شود)', n(sameDay?.totalTheoreticalDifference), -50_000)
  eq('همان روز: انتظار عملیاتی از پایهٔ پذیرفتهٔ همان نشست می‌آید', n(sameDay?.operationalExpectedTotal), 900_000)
  eq('همان روز: مغایرت عملیاتیِ تحویلِ آخر صفر است', n(sameDay?.newDifference), 0)
  await closeActive('Giver4151!')
})

test('۴-۱۵ — روزِ عملیاتی: تک‌شیفت همیشه مرز ساعت ۲۴ (۴-۱۸؛ مقادیر ذخیره‌شده نادیده)', async () => {
  assert.equal(seed.one('SELECT value FROM "Setting" WHERE key=?', SETTING_KEYS.shiftConfig)?.value ?? null, null, 'تا اینجا shiftConfig ثبت نشده (نصب تازه)')

  // کلید ۰ ⇐ مرز امروز (ساعت ۲۴ با کلید صفر هم همین است)
  await custodyService.setConfig({ config: { enabled: true, dayCutoverMinute: 0 }, managerUserId: manager, managerPassword: 'Manager415!' })
  await custodyService.open({ userId: giver, password: 'Giver4151!', operationalTotal: 1_000_000 })
  await closeActive('Giver4151!')
  eq('تک‌شیفت با کلید ۰: مرزِ روز امروز است', lastBoundary('FINAL_CLOSE')?.operationalDay, toJalaliDate(new Date()))

  // ۴-۱۸: مقدار ذخیره‌شده (۳۰۰ قدیمی و هر cutover آینده) در تک‌شیفت نادیده
  // گرفته می‌شود و مرز همیشه ساعت ۲۴ است — با رفتارِ کهنه (مرز در همان ساعت)
  // همیشه فرق دارد، حتی وقتی محلی بعد از ۰۵:۰۰ است.
  const nowMin = minutesNow()
  const futureCutover = nowMin === 1439 ? null : (nowMin + 1) % 1440
  for (const value of [300, futureCutover]) {
    if (value == null) continue
    await custodyService.setConfig({ config: { enabled: true, dayCutoverMinute: value }, managerUserId: manager, managerPassword: 'Manager415!' })
    await custodyService.open({ userId: giver, password: 'Giver4151!', operationalTotal: 1_000_000 })
    const state = await custodyService.status()
    const meta = seed.one('SELECT rolloverAt FROM "CustodyShiftMeta" WHERE shiftId=?', state.activeShiftId)
    const expectedRollover = new Date()
    expectedRollover.setHours(0, 0, 0, 0)
    if (expectedRollover <= new Date()) expectedRollover.setDate(expectedRollover.getDate() + 1)
    eq(`تک‌شیفت با dayCutoverMinute=${value}: انقضای نشست ساعت ۲۴ است`, new Date(meta?.rolloverAt).getTime(), expectedRollover.getTime())
    await closeActive('Giver4151!')
    eq(`تک‌شیفت با dayCutoverMinute=${value}: مرزِ روز امروز است`, lastBoundary('FINAL_CLOSE')?.operationalDay, toJalaliDate(new Date()))
  }
  await custodyService.setConfig({ config: { enabled: true, dayCutoverMinute: 0 }, managerUserId: manager, managerPassword: 'Manager415!' })
})

test('۴-۱۵ — چندشیفت: روز از شروعِ نخستین شیفتِ فعالِ همان روز (۲۴ساعته ⇐ ۰۰:۰۰؛ شیفت اولِ نکاره)', async () => {
  const template = (id, name, startTime, endTime, daysMask) => ({ id, name, startTime, endTime, isActive: true, daysMask, staffIds: [giver], reminderRepeatMin: 15, allowMidDayHandover: true })
  const writeShiftConfig = (templates) => db.$harness.db.prepare('INSERT OR REPLACE INTO "Setting" (key, value) VALUES (?, ?)').run(
    SETTING_KEYS.shiftConfig,
    JSON.stringify({ names: ['شیفت اول'], byTime: true, custodyMode: 'MULTI_SHIFT', custodyModeConfigured: true, singleShiftCustodianUserId: null, reminderEnabled: true, overrunGraceMinutes: 15, overtimeMaxMinutes: 0, templates, clockFormat: '24' })
  )

  // ۲۴ساعته: شیفتِ فعالِ روز از ۰۰:۰۰ شروع می‌شود ⇐ روز همیشه امروز
  writeShiftConfig([template('tl415-midnight', 'شب ۲۴ساعته', '00:00', '00:00', 127)])
  await custodyService.open({ userId: giver, password: 'Giver4151!', operationalTotal: 1_000_000 })
  await closeActive('Giver4151!')
  eq('چندشیفت ۲۴ساعته: مرزِ روز از شروعِ شیفت ۰۰:۰۰ امروز است', lastBoundary('FINAL_CLOSE')?.operationalDay, toJalaliDate(new Date()))

  // «شیفت اولِ نکاره»: نشست زیر همان پیکربندی ۲۴ساعته باز می‌شود (پنجرهٔ شیفت
  // بسته به ساعت اجرا نباشد) و سپس قالب‌ها عوض می‌شوند؛ بستنِ نهایی روزِ عملیاتی
  // را از قالب‌های همان لحظه می‌خواند: قالبِ ۰۰:۰۰ امروز فعال نیست ⇐ روز از
  // شیفتِ فعالِ امروز (۱۰:۰۰) شروع می‌شود — نه از کوچک‌ترین ساعتِ کل قالب‌ها.
  await custodyService.open({ userId: giver, password: 'Giver4151!', operationalTotal: 1_000_000 })
  const todayMask = 127 & ~(1 << new Date().getDay())
  writeShiftConfig([
    template('tl415-idle', 'شبِ نکارهٔ امروز', '00:00', '00:00', todayMask),
    template('tl415-day', 'شیفت فعالِ امروز', '10:00', '00:00', 127)
  ])
  await closeActive('Giver4151!')
  const expectedDay = minutesNow() < 10 * 60 ? toJalaliDate(new Date(Date.now() - 86_400_000)) : toJalaliDate(new Date())
  eq('شیفت اولِ نکاره: روز از شروعِ شیفتِ فعالِ همان روز (۱۰:۰۰) می‌آید', lastBoundary('FINAL_CLOSE')?.operationalDay, expectedDay)
})

test('۴-۱۵ — برچسب‌های پیام و یک‌عددی', async () => {
  const { LABEL_SIGNS } = await import('../../src/main/services/cloud/messenger/messengerFormat.ts')
  assert.equal(LABEL_SIGNS.get('عدد مرجع صندوق'), '🧮', 'برچسب تازه نشانهٔ ثابت می‌گیرد')
  const eventsSource = readFileSync(new URL('../../src/main/services/cloud/messenger/messengerEvents.ts', import.meta.url), 'utf8')
  assert.ok(eventsSource.includes('عدد مرجع صندوق (امروز):'), 'متن پیام برچسب تازه را دارد')
  assert.ok(eventsSource.includes('مغایرت با عدد مرجع:'), 'متن پیام برچسب تازهٔ اختلاف را دارد')
  assert.ok(!eventsSource.includes('مرجع کل دوره'), 'برچسب کهنه از متن پیام رفته است')
  assert.ok(!eventsSource.includes('اختلاف کل دوره'), 'برچسب کهنهٔ اختلاف از متن پیام رفته است')
  const reconciliation = readFileSync(new URL('../../src/shared/custodyReconciliation.ts', import.meta.url), 'utf8')
  assert.ok(reconciliation.includes('reconcileCustodyBoundary'), 'custodyReconciliation.ts سر جایش است')
})

function eq(label, got, want) {
  assert.equal(got, want, `${label} — دریافت ${JSON.stringify(got)}، انتظار ${JSON.stringify(want)}`)
  console.log(`  ✓ ${label}`)
}
