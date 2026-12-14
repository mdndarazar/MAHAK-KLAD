/**
 * دستهٔ ۶، گروه دوم — «۴-۱۷، ۴-۱۸، ۴-۲۳ و ۴-۲۴: یک تصمیم» (فهرست §16 معماری):
 *  - ۴-۱۷: ذخیرهٔ تازه شیفتِ عبورکننده از ۲۴ رد می‌شود؛ در «مغازه شب می‌بندد»
 *    اضافه‌کاری شیفت آخر آزاد است تا شروع شیفت اول روز بعد (بازکردن دوباره و
 *    تحویل به همان شیفت در این بازه کار می‌کند).
 *  - ۴-۲۳: در «۲۴ساعته» شیفتِ ساعت ۲۴ بدون مهلتِ اضافه‌کاری دقیقاً ساعت ۲۴
 *    بسته می‌شود (پیش‌فرض ۳۰ نصب تازه در راه‌اندازی نوشته می‌شود، نه در خواندن).
 *  - ۴-۱۸: تک‌شیفت — انقضای نشست و مرز روز ساعت ۲۴؛ مقدار ذخیره‌شدهٔ
 *    `dayCutoverMinute` (۳۰۰ و…) نادیده گرفته می‌شود.
 *  - ۴-۲۴: تحویل زودتر (میان‌روز) به نفرِ شیفت بعد ⇐ صندوقش ساعت شیفتِ خودش.
 *
 * پیش‌نیاز زمانی: اجرای روزانه (۰۱:۰۶ تا ۲۳:۱۹ به وقت محلی) — پنجره‌های پویا
 * نباید از نیمه‌شب رد شوند؛ خارج از آن، آزمون با پیام رد می‌شود.
 *
 * node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-17-18-23-24-day-boundary.mjs
 */
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-day-boundary-417-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { custodyService } = await import('../../src/main/services/CustodyService.ts')
const { settingsService } = await import('../../src/main/services/SettingsService.ts')
const { parseShiftConfig, shiftDayRuleLine, shopKindOf } = await import('../../src/shared/receipt.ts')
const { SETTING_KEYS } = await import('@shared/receipt')
const { toJalaliDate } = await import('@shared/jalali')
const { tehranEndOfDayAfter } = await import('@shared/tehranTime')

const db = harnessClient()
const seed = makeSeeder(db)
let ok = 0
let bad = 0
const eq = (label, got, want) => {
  if (got === want) { ok++; console.log(`  ✓ ${label}`) }
  else { bad++; console.log(`  ✗ ${label} — دریافت ${JSON.stringify(got)}، انتظار ${JSON.stringify(want)}`) }
}
const rejects = async (label, code, work) => {
  try { await work(); eq(label, true, false) }
  catch (error) { eq(label, error?.code ?? String(error?.message ?? '').slice(0, 40), code) }
}
const n = (value) => (value == null ? null : Number(value))

const clock = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() }
const mkTime = (minute) => {
  const m = ((Math.round(minute) % 1440) + 1440) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}
/** فردا در همان ساعتِ `minute` (برای انتظارهای «شروع شیفت اول روز بعد»). */
const tomorrowAt = (minute) => {
  const out = new Date()
  out.setDate(out.getDate() + 1)
  out.setHours(Math.floor(minute / 60), minute % 60, 0, 0)
  return out
}
const midnightAhead = () => {
  const out = new Date()
  out.setHours(0, 0, 0, 0)
  if (out <= new Date()) out.setDate(out.getDate() + 1)
  return out
}
const nextTehranMidnight = (now = new Date()) => new Date(tehranEndOfDayAfter(now, 0).getTime() + 1)

const nowMin = clock()
if (nowMin < 66 || nowMin > 1399) {
  console.log(`· پنجرهٔ زمانی آزمون (${mkTime(nowMin)}) خارج از ۰۱:۰۶ تا ۲۳:۱۹ است؛ آزمون رد شد.`)
  process.exit(0)
}

const manager = seed.user('مدیر مرز روز')
const lastStaff = seed.user('شیفت آخر ۴-۱۷')
const firstStaff = seed.user('نفر بعدی ۴-۱۷')
const eveStaff = seed.user('شیفت عصر ۴-۲۳')
const singleStaff = seed.user('مسئول تک‌شیفت ۴-۱۸')
const giverX = seed.user('تحویل‌دهنده ۴-۲۴')
const receiverX = seed.user('تحویل‌گیرنده ۴-۲۴')
for (const id of [lastStaff, firstStaff, eveStaff, singleStaff, giverX, receiverX])
  db.$harness.db.prepare('UPDATE "User" SET role=? WHERE id=?').run('CASHIER', id)

await custodyService.setPin({ userId: manager, newPassword: 'Manager417!', currentPassword: '1111' })
await custodyService.setConfig({ config: { enabled: true }, managerUserId: manager, managerPassword: 'Manager417!' })
for (const [id, temporary, permanent] of [
  [lastStaff, 'Last417!', 'Last417417!'],
  [firstStaff, 'First417!', 'First417417!'],
  [eveStaff, 'Eve417!', 'Eve417417!'],
  [singleStaff, 'Single417!', 'Single417417!'],
  [giverX, 'Giver417!', 'Giver417417!'],
  [receiverX, 'Recv417!', 'Recv417417!']
]) {
  await custodyService.setPin({ userId: id, newPassword: temporary, managerUserId: manager, managerPassword: 'Manager417!', reason: 'راه‌اندازی آزمون تابع مرز روز' })
  await custodyService.setPin({ userId: id, currentPassword: temporary, newPassword: permanent })
}

async function closeActive(password) {
  const state = await custodyService.status()
  if (state.state !== 'ACTIVE' || !state.activeShiftId) return
  await custodyService.finalClose({ password, operationalTotal: 0, note: 'بستن میانی آزمون مرز روز' })
}
const baseShift = async () => parseShiftConfig(await settingsService.shiftConfig())
const saveShift = (shift) => settingsService.saveCustodySchedulingWorkflow({ shift, reason: 'ذخیرهٔ برنامه در آزمون تابع مرز روز' })
const rolloverOf = (shiftId) => new Date(seed.one('SELECT rolloverAt FROM "CustodyShiftMeta" WHERE shiftId=?', shiftId)?.rolloverAt)
const scheduledEndOf = (shiftId) => new Date(seed.one('SELECT scheduledEndAt FROM "CustodyShiftMeta" WHERE shiftId=?', shiftId)?.scheduledEndAt)

// ───────── نصب تازه: پیش‌فرض ۳۰ فقط در ساختِ تنظیمات (۴-۲۳) ─────────
{
  const fresh = await settingsService.shiftConfig()
  eq('نصب تازه (بدون ردیف shift.config): پیش‌فرض سقف اضافه‌کاری ۳۰ است', fresh.overtimeMaxMinutes, 30)
  eq('خواندن تابع parseShiftConfig(null) همچنان ۰ می‌دهد (fix-s310 دست نمی‌خورد)', parseShiftConfig(null).overtimeMaxMinutes, 0)
}

// ───────── ۴-۱۷ — ذخیرهٔ تازه: ردِ شیفتِ عبورکننده از ۲۴ ─────────
{
  const base = await baseShift()
  await rejects('ذخیرهٔ شیفت ۲۳:۰۰ تا ۰۵:۰۰ رد می‌شود ( SHIFT_CROSSES_MIDNIGHT )', 'SHIFT_CROSSES_MIDNIGHT', () => saveShift({
    ...base,
    custodyMode: 'MULTI_SHIFT',
    custodyModeConfigured: true,
    singleShiftCustodianUserId: null,
    byTime: true,
    overtimeMaxMinutes: 30,
    templates: [{
      id: 'b6-cross', name: 'شیفت عبورکننده', startTime: '23:00', endTime: '05:00',
      isActive: true, daysMask: 127, staffIds: [lastStaff], reminderRepeatMin: 15, allowMidDayHandover: false
    }]
  }))
  const saved = await saveShift({
    ...base,
    custodyMode: 'MULTI_SHIFT',
    custodyModeConfigured: true,
    singleShiftCustodianUserId: null,
    byTime: true,
    overtimeMaxMinutes: 30,
    templates: [
      { id: 'b6-eve', name: 'شیفت عصر', startTime: '08:00', endTime: '16:00', isActive: true, daysMask: 127, staffIds: [eveStaff], reminderRepeatMin: 15, allowMidDayHandover: false },
      { id: 'b6-night', name: 'شیفت شب', startTime: '16:00', endTime: '00:00', isActive: true, daysMask: 127, staffIds: [lastStaff], reminderRepeatMin: 15, allowMidDayHandover: false }
    ]
  })
  eq('ذخیرهٔ معتبر (پایان ۰۰:۰۰) پذیرفته می‌شود', saved.templates.length, 2)
  eq('نوع مغازهٔ این پیکربندی «شب می‌بندد» است', shopKindOf(saved, 'MULTI_SHIFT'), 'NIGHT_CLOSING')
  const saved24 = await saveShift({
    ...base,
    custodyMode: 'MULTI_SHIFT',
    custodyModeConfigured: true,
    singleShiftCustodianUserId: null,
    byTime: true,
    overtimeMaxMinutes: 30,
    templates: [
      { id: 'b6-mid', name: 'شیفت نیمه‌شب', startTime: '00:00', endTime: '08:00', isActive: true, daysMask: 127, staffIds: [firstStaff], reminderRepeatMin: 15, allowMidDayHandover: false },
      { id: 'b6-day', name: 'شیفت روز', startTime: '08:00', endTime: '00:00', isActive: true, daysMask: 127, staffIds: [eveStaff], reminderRepeatMin: 15, allowMidDayHandover: false }
    ]
  })
  eq('شروع ۰۰:۰۰ پذیرفته و نوع مغازه «۲۴ساعته» می‌شود', shopKindOf(saved24, 'MULTI_SHIFT'), '24H')
}

// ───────── ۴-۱۷ — اضافه‌کاری آزاد شیفت آخر (شیفتِ تمام‌شده، بازکردن دوباره، تحویل) ─────────
{
  const base = await baseShift()
  const startMin = nowMin - 65
  const endMin = nowMin - 5 // شیفت ۵ دقیقه پیش تمام شده است
  await saveShift({
    ...base,
    custodyMode: 'MULTI_SHIFT',
    custodyModeConfigured: true,
    singleShiftCustodianUserId: null,
    byTime: true,
    overtimeMaxMinutes: 30,
    templates: [{
      id: 'b6-last', name: 'شیفت آخر', startTime: mkTime(startMin), endTime: mkTime(endMin),
      isActive: true, daysMask: 127, staffIds: [lastStaff, firstStaff], reminderRepeatMin: 15,
      allowMidDayHandover: false // بدون تیک میان‌روز: تحویل فقط با راه «شیفت بعد»ی که ۴-۱۷ می‌سازد
    }]
  })
  // بازکردن پس از پایان برنامه فقط با پنجرهٔ آزادِ ۴-۱۷ ممکن است؛ بدون آن
  // canonicalPlanForOpen شکست می‌خورد (NO_SCHEDULED_SHIFT).
  const opened = await custodyService.open({ userId: lastStaff, password: 'Last417417!', operationalTotal: 1_000_000 })
  eq('بازکردن پس از پایانِ برنامه فقط با پنجرهٔ آزادِ ۴-۱۷ ممکن است', opened.shiftId > 0, true)
  const expectedRollover = tomorrowAt(startMin)
  const stateA = await custodyService.status()
  const metaA = seed.one('SELECT scheduledEndAt, rolloverAt FROM "CustodyShiftMeta" WHERE shiftId=?', stateA.activeShiftId)
  eq('انقضای ذخیره‌شده فردا در شروع شیفت اول است', new Date(metaA?.rolloverAt).getTime(), expectedRollover.getTime())
  const endExpected = new Date(new Date().setHours(Math.floor(mkTime(endMin).split(':')[0]), Number(mkTime(endMin).split(':')[1]), 0, 0))
  eq('پایان برنامه همان ۵ دقیقهٔ پیش است (بسط فقط عضویت پنجره است)', new Date(metaA?.scheduledEndAt).getTime(), endExpected.getTime())
  eq('قبل از شروع شیفت اول بسته نمی‌شود', await custodyService.ensureRolledOver(new Date(expectedRollover.getTime() - 60_000)), null)

  // تحویل در بازهٔ آزاد به همان شیفت (نفر بعدی): فقط با راه «شیفت بعد»
  // (بدون تیک میان‌روز) — بدون ۴-۱۷ این تحویل رد می‌شد.
  const handover = await custodyService.handoverStart({
    password: 'Last417417!', operationalTotal: 1_000_000, toUserId: firstStaff, idempotencyKey: 'b6-417-free-overtime'
  })
  const startEvent = seed.one("SELECT payloadJson FROM \"CustodyEvent\" WHERE type='HANDOVER_START' ORDER BY id DESC LIMIT 1")
  eq('تحویل در بازهٔ آزاد از نوع SHIFT_CHANGE ثبت می‌شود', String(startEvent?.payloadJson ?? '').includes('"handoverKind":"SHIFT_CHANGE"'), true)
  await custodyService.handoverAccept({ handoverId: handover.id, password: 'First417417!', operationalTotal: 1_000_000 })
  const stateB = await custodyService.status()
  const receiverEnd = scheduledEndOf(stateB.activeShiftId)
  eq('صندوقِ نفر بعدی پایانِ شیفتِ خودشِ فردا را می‌گیرد (نه پایانِ دیروز)', receiverEnd.getTime(), tomorrowAt(endMin).getTime())
  const dayAfter = tomorrowAt(startMin)
  dayAfter.setDate(dayAfter.getDate() + 1)
  eq('انقضای گیرنده: شروع شیفت اولِ پس‌فردا (شیفتِ خودشِ فردا هم آزاد است)', rolloverOf(stateB.activeShiftId).getTime(), dayAfter.getTime())
  await closeActive('First417417!')
}

// ───────── ۴-۲۳ — «۲۴ساعته»: بستنِ بدون مهلتِ ساعت ۲۴ (با سقف ۳۰ ذخیره‌شده) ─────────
{
  const base = await baseShift()
  await saveShift({
    ...base,
    custodyMode: 'MULTI_SHIFT',
    custodyModeConfigured: true,
    singleShiftCustodianUserId: null,
    byTime: true,
    overtimeMaxMinutes: 30,
    templates: [
      { id: 'b6-mid2', name: 'شیفت نیمه‌شب', startTime: '00:00', endTime: mkTime(nowMin - 50), isActive: true, daysMask: 127, staffIds: [firstStaff], reminderRepeatMin: 15, allowMidDayHandover: false },
      { id: 'b6-eve2', name: 'شیفت عصر', startTime: mkTime(nowMin - 20), endTime: '00:00', isActive: true, daysMask: 127, staffIds: [eveStaff], reminderRepeatMin: 15, allowMidDayHandover: false }
    ]
  })
  const opened = await custodyService.open({ userId: eveStaff, password: 'Eve417417!', operationalTotal: 2_000_000 })
  const state = await custodyService.status()
  const end = scheduledEndOf(state.activeShiftId)
  const roll = rolloverOf(state.activeShiftId)
  eq('«۲۴ساعته»: انقضا بدون مهلتِ ۳۰ دقیقه، دقیقاً پایانِ شیفت (ساعت ۲۴) است', roll.getTime(), end.getTime())
  eq('ساعت ۲۴ ⇐ نیمه‌شبِ پیشِ رو', roll.getTime(), midnightAhead().getTime())
  await closeActive('Eve417417!')
}

// ───────── ۴-۱۸ — تک‌شیفت: انقضا و مرز روز ساعت ۲۴؛ مقدار ذخیره‌شده نادیده ─────────
{
  const base = await baseShift()
  await saveShift({
    ...base,
    custodyMode: 'SINGLE_SHIFT',
    custodyModeConfigured: true,
    singleShiftCustodianUserId: singleStaff,
    byTime: false,
    overtimeMaxMinutes: 30,
    templates: base.templates
  })
  // dayCutoverMinute ذخیره‌شده (۳۰۰ قدیمی) نباید اثری داشته باشد.
  await custodyService.setConfig({ config: { enabled: true, dayCutoverMinute: 300 }, managerUserId: manager, managerPassword: 'Manager417!' })
  await custodyService.open({ userId: singleStaff, password: 'Single417417!', operationalTotal: 3_000_000 })
  const state = await custodyService.status()
  const roll = rolloverOf(state.activeShiftId)
  eq('تک‌شیفت با dayCutoverMinute=300: انقضا در نیمه‌شب تهران است، نه ساعت ۵ یا نیمه‌شب سیستم‌عامل', roll.getTime(), nextTehranMidnight().getTime())
  await closeActive('Single417417!')
  const closing = seed.one("SELECT operationalDay FROM \"CustodyAggregateBoundary\" WHERE boundaryKind='FINAL_CLOSE' ORDER BY id DESC LIMIT 1")
  eq('تک‌شیفت: مرزِ روزِ بستنِ نهایی امروز است', closing?.operationalDay, toJalaliDate(new Date()))
  await custodyService.setConfig({ config: { enabled: true, dayCutoverMinute: 0 }, managerUserId: manager, managerPassword: 'Manager417!' })
}

// ───────── ۴-۲۴ — تحویل زودتر (میان‌روز): صندوقِ گیرنده ساعت شیفتِ خودش ─────────
{
  const base = await baseShift()
  const giverEnd = nowMin + 40
  const nextEnd = nowMin + 130
  await saveShift({
    ...base,
    custodyMode: 'MULTI_SHIFT',
    custodyModeConfigured: true,
    singleShiftCustodianUserId: null,
    byTime: true,
    overtimeMaxMinutes: 30,
    templates: [
      { id: 'b6-giver', name: 'شیفت جاری', startTime: mkTime(nowMin - 30), endTime: mkTime(giverEnd), isActive: true, daysMask: 127, staffIds: [giverX], reminderRepeatMin: 15, allowMidDayHandover: true },
      { id: 'b6-next', name: 'شیفت بعد', startTime: mkTime(giverEnd), endTime: mkTime(nextEnd), isActive: true, daysMask: 127, staffIds: [receiverX], reminderRepeatMin: 15, allowMidDayHandover: false }
    ]
  })
  await custodyService.open({ userId: giverX, password: 'Giver417417!', operationalTotal: 4_000_000 })
  const giverScheduledEnd = scheduledEndOf((await custodyService.status()).activeShiftId)
  const handover = await custodyService.handoverStart({
    password: 'Giver417417!', operationalTotal: 4_000_000, toUserId: receiverX, idempotencyKey: 'b6-424-early'
  })
  const startEvent = seed.one("SELECT payloadJson FROM \"CustodyEvent\" WHERE type='HANDOVER_START' ORDER BY id DESC LIMIT 1")
  eq('تحویل زودتر از نوع MIDDAY ثبت می‌شود (>۱۵ دقیقه مانده به پایان)', String(startEvent?.payloadJson ?? '').includes('"handoverKind":"MIDDAY"'), true)
  await custodyService.handoverAccept({ handoverId: handover.id, password: 'Recv417417!', operationalTotal: 4_000_000 })
  const state = await custodyService.status()
  const receiverEnd = scheduledEndOf(state.activeShiftId)
  // انتظار = پایانِ شیفتِ بعد با همان فرمولِ برنامه: شروع امروزِ ساعتِ پایانِ
  // تحویل‌دهنده + مدتِ شیفتِ بعد.
  const [g1, g2] = mkTime(giverEnd).split(':').map(Number)
  const [n1, n2] = mkTime(nextEnd).split(':').map(Number)
  const startClock = g1 * 60 + g2
  const nextClock = n1 * 60 + n2
  const duration = ((nextClock - startClock + 1440) % 1440) || 1440
  const expectedReceiverEnd = new Date()
  expectedReceiverEnd.setHours(Math.floor(startClock / 60), startClock % 60, 0, 0)
  expectedReceiverEnd.setTime(expectedReceiverEnd.getTime() + duration * 60_000)
  eq('صندوقِ گیرندهٔ شیفتِ بعد ساعتِ پایانِ شیفتِ خودش را می‌گیرد', receiverEnd.getTime(), expectedReceiverEnd.getTime())
  eq('پایانِ شیفتِ قبلی نیست', receiverEnd.getTime() === giverScheduledEnd.getTime(), false)
  await closeActive('Recv417417!')
}

// ───────── خط توضیح تب «شیفت‌ها» و هشدار ۲۳:۵۵ (منابع UI) ─────────
{
  const settingsSource = readFileSync(new URL('../../src/renderer/src/pages/Settings.tsx', import.meta.url), 'utf8')
  eq('تنظیمات: خط توضیحِ روزِ صندوق بالای فهرست شیفت‌ها هست', settingsSource.includes('shiftDayRuleLine'), true)
  // ۴-۲۲ — هشدار ۲۳:۵۵ تک‌شیفت از بنر چیپ به نوار قرمز تایمردار زیر نوار بالا منتقل شد.
  const barSource = readFileSync(new URL('../../src/renderer/src/components/ShiftEndBar.tsx', import.meta.url), 'utf8')
  eq(
    'ShiftEndBar: خط تک‌شیفتِ ۲۳:۵۵ با متن ساعت ۲۴ و بستن نهایی هست',
    barSource.includes('تا ساعت ۲۴ · صندوق بسته می‌شود')
      && barSource.includes('بستن نهایی')
      && barSource.includes('bg-rose-600'),
    true
  )
  const chipSource = readFileSync(new URL('../../src/renderer/src/components/CustodyChip.tsx', import.meta.url), 'utf8')
  eq('چیپ: بنر قدیمی nearDayEnd حذف شده (به ShiftEndBar منتقل شد)', chipSource.includes('nearDayEnd'), false)
  const lineSingle = shiftDayRuleLine({ names: ['a'], templates: [] }, 'SINGLE_SHIFT')
  eq('خط توضیح تک‌شیفت: ساعت ۲۴ و راهنمای بستن/بازکردن', lineSingle.includes('ساعت ۲۴') && lineSingle.includes('بستن نهایی'), true)
  const line24 = shiftDayRuleLine({ names: ['a'], templates: [{ id: 'x', name: 'x', startTime: '00:00', endTime: '08:00', isActive: true, daysMask: 127, staffIds: [], reminderRepeatMin: 15, allowMidDayHandover: false }] }, 'MULTI_SHIFT')
  eq('خط توضیح ۲۴ساعته: سر شمارش نیمه‌شب', line24.includes('نیمه‌شب'), true)
}

console.log(`\n${bad === 0 ? '✓' : '✗'} ${ok} بررسی موفق · ${bad} ناموفق`)
process.exitCode = bad ? 1 : 0
