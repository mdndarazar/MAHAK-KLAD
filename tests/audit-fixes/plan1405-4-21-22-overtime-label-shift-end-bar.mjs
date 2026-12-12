/**
 * دستهٔ ۶، گروه سوم — «۴-۲۱ و ۴-۲۲: متن‌ها و نوار پایان شیفت» (فهرست §17 معماری):
 *  - ۴-۲۱: عنوان جعبهٔ سقف ⇐ «سقف اضافه‌کاری شیفت‌ها» (بی «شب»)؛ متن توضیح جورِ
 *    رفتار واقعی؛ پیام ذخیره ⇐ «اضافه‌کاری شیفت‌ها تا … دقیقه بعد از پایان شیفت».
 *    عدد/حد/رفتار دست نمی‌خورند؛ کارت «⏱ اضافه‌کاری شیفت شب» مودال می‌ماند (fix-s312).
 *  - ۴-۲۲: نوار قرمز تایمردار پایان شیفت (`ShiftEndBar`) زیر نوار بالا در همهٔ
 *    بخش‌ها؛ تابع خالص `shiftEndPhase` چهار فاز می‌دهد؛ `custodyStatus` فیلد
 *    `shiftEnd` را برمی‌گرداند؛ بنر `nearDayEnd` چیپ حذف شد (جایگزینی با نوار).
 *    فقط نمایش: بدون مبلغ، بدون قفل، بدون توقف فروش.
 *
 * بخش زنده (سناریوی تک‌شیفت با پایانِ نزدیک) به پنجرهٔ زمانی ۰۱:۰۰ تا ۲۳:۲۰
 * به وقت محلی گره خورده است (پایان+سقف باید قبل از نیمه‌شب بماند)؛ خارج از
 * پنجره رد می‌شود و آزمون با ۰ خروجی می‌دهد. بخش‌های خالص/منبع همیشه می‌روند.
 *
 * node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-21-22-overtime-label-shift-end-bar.mjs
 */
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-shift-end-bar-421-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { custodyService } = await import('../../src/main/services/CustodyService.ts')
const { SETTING_KEYS, shiftEndPhase } = await import('../../src/shared/receipt.ts')

const db = harnessClient()
const seed = makeSeeder(db)
let ok = 0
let bad = 0
const eq = (label, got, want) => {
  if (got === want) { ok++; console.log(`  ✓ ${label}`) }
  else { bad++; console.log(`  ✗ ${label} — دریافت ${JSON.stringify(got)}، انتظار ${JSON.stringify(want)}`) }
}

// ───────── ۱) تابع خالص `shiftEndPhase` با تاریخ‌های مصنوعی (همیشه) ─────────
{
  const base = new Date(2026, 5, 15, 18, 0, 0, 0) // ۱۸:۰۰ روزِ ثابت
  const at = (h, m) => new Date(2026, 5, 15, h, m, 0, 0)
  const end = base.getTime()
  const auto = end + 30 * 60_000

  eq('۶ دقیقه قبل از پایان: نواری نیست',
    shiftEndPhase({ now: new Date(end - 6 * 60_000), mode: 'MULTI_SHIFT', scheduledEndAt: base, autoCloseAt: new Date(auto) }), null)

  const soon = shiftEndPhase({ now: new Date(end - 3 * 60_000), mode: 'MULTI_SHIFT', scheduledEndAt: base, autoCloseAt: new Date(auto) })
  eq('۳ دقیقه قبل از پایان: ENDING_SOON', soon?.kind, 'ENDING_SOON')
  eq('ENDING_SOON: شمارش تا خودِ پایان شیفت', soon?.until?.getTime(), end)

  const waiting = shiftEndPhase({ now: new Date(end + 5 * 60_000), mode: 'MULTI_SHIFT', scheduledEndAt: base, autoCloseAt: new Date(auto) })
  eq('۵ دقیقه بعد از پایان: WAITING', waiting?.kind, 'WAITING')
  eq('WAITING: شمارش تا بستنِ خودکار', waiting?.until?.getTime(), auto)

  const free = shiftEndPhase({ now: new Date(end + 5 * 60_000), mode: 'MULTI_SHIFT', scheduledEndAt: base, autoCloseAt: new Date(auto), freeOvertime: true })
  eq('شیفتِ آخرِ شب‌بند بعد از پایان: FREE_OVERTIME', free?.kind, 'FREE_OVERTIME')

  const singleLate = shiftEndPhase({ now: at(23, 57), mode: 'SINGLE_SHIFT' })
  eq('تک‌شیفت ۲۳:۵۷: SINGLE_DAY_END', singleLate?.kind, 'SINGLE_DAY_END')
  eq('SINGLE_DAY_END: تا نیمه‌شبِ همان روز', singleLate?.until?.getTime(), new Date(2026, 5, 16, 0, 0, 0, 0).getTime())
  eq('تک‌شیفت ۲۳:۵۰: هنوز نواری نیست', shiftEndPhase({ now: at(23, 50), mode: 'SINGLE_SHIFT' }), null)

  eq('بعد از بستنِ خودکار: نشستی برای نمایش نیست',
    shiftEndPhase({ now: new Date(auto + 60_000), mode: 'MULTI_SHIFT', scheduledEndAt: base, autoCloseAt: new Date(auto) }), null)
}

// ───────── ۲) منبع: متن‌های ۴-۲۱ و نوار ۴-۲۲ (همیشه) ─────────
{
  const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8')
  const settings = read('src/renderer/src/pages/Settings.tsx')
  eq('۴-۲۱: عنوان جعبه «سقف اضافه‌کاری شیفت‌ها» هست', settings.includes('سقف اضافه‌کاری شیفت‌ها'), true)
  eq('۴-۲۱: عنوانِ قدیمیِ «سقف اضافه‌کاری شیفت شب» در تنظیمات نیست', settings.includes('سقف اضافه‌کاری شیفت شب'), false)
  eq('۴-۲۱: پیام ذخیره با «شیفت‌ها … بعد از پایان شیفت» هست',
    settings.includes('اضافه‌کاری شیفت‌ها تا') && settings.includes('دقیقه بعد از پایان شیفت'), true)
  eq('۴-۲۱: توضیحِ پیش‌فرض نصب تازه ۳۰', settings.includes('پیش‌فرض نصب تازه ۳۰'), true)
  eq('۴-۲۱: توضیحِ آزادی شیفتِ آخر (شب‌بند)',
    settings.includes('اولِ فردا اضافه‌کاریِ آزاد دارد و این سقف برایش اعمال نمی‌شود'), true)
  eq('۴-۲۱: توضیحِ استثنای شیفتِ ساعت ۲۴ (۲۴ساعته)',
    settings.includes('جز شیفتی که ساعت ۲۴ تمام می‌شود'), true)
  eq('۴-۲۱: توضیحِ جداِ مسیرِ بی‌حضورانت', settings.includes('در مسیرِ بی‌حضورانت'), true)

  // عنوانِ قدیمی در کل src نباید بماند (کارت مودال «⏱ اضافه‌کاری شیفت شب» بدون «سقف» است).
  const walk = (dir) => {
    const out = []
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) out.push(...walk(path))
      else if (/\.(ts|tsx)$/.test(entry.name)) out.push(path)
    }
    return out
  }
  const oldTitleFiles = walk(new URL('../../src', import.meta.url).pathname)
    .filter((file) => readFileSync(file, 'utf8').includes('سقف اضافه‌کاری شیفت شب'))
  eq('۴-۲۱: «سقف اضافه‌کاری شیفت شب» در هیچ فایلِ src نیست', oldTitleFiles.length, 0)
  const modal = read('src/renderer/src/components/ShiftSessionModal.tsx')
  eq('کارت مودال «⏱ اضافه‌کاری شیفت شب» سر جایش هست (fix-s312)',
    modal.includes('⏱ اضافه‌کاری شیفت شب'), true)

  for (const rel of ['src/main/services/SettingsService.ts', 'src/shared/receipt.ts', 'src/shared/enums.ts'])
    eq(`یادداشتِ داخلی ${rel.split('/').pop()} کلی شده (بی «شب»)`,
      read(rel).includes('سقف اضافه‌کاری شیفت شب'), false)

  const bar = read('src/renderer/src/components/ShiftEndBar.tsx')
  eq('نوار: متن ENDING_SOON (شمارش تا پایان)', bar.includes('تا پایان «'), true)
  eq('نوار: متن WAITING (منتظر تحویل‌گیرنده)', bar.includes('منتظر تحویل‌گیرنده'), true)
  eq('نوار: متن FREE_OVERTIME (خطِ آرام)', bar.includes('اضافه‌کاری تا شروع شیفت اول'), true)
  eq('نوار: متن SINGLE_DAY_END (ساعت ۲۴ + بستن نهایی)',
    bar.includes('تا ساعت ۲۴ · صندوق بسته می‌شود') && bar.includes('بستن نهایی'), true)
  eq('نوار: قرمز با نوشتهٔ سفید', bar.includes('bg-rose-600') && bar.includes('text-white'), true)
  eq('نوار: بدون مبلغ و بدون پنجره', bar.includes('money') || bar.includes('Modal'), false)

  const shell = read('src/renderer/src/components/Shell.tsx')
  eq('نوار در Shell زیر هدر نصب شده (پوشش همهٔ بخش‌ها)',
    shell.includes('<ShiftEndBar now={now} />'), true)

  const custody = read('src/main/services/CustodyService.ts')
  eq('custodyStatus فیلد shiftEnd را برمی‌گرداند', custody.includes('shiftEnd: meta && state.activeShiftId'), true)

  const chip = read('src/renderer/src/components/CustodyChip.tsx')
  eq('چیپ: بنر قدیمی nearDayEnd حذف شده', chip.includes('nearDayEnd'), false)
  eq('چیپ: یادآوریِ داخلِ پنجره showReminder می‌ماند', chip.includes('showReminder'), true)

  eq('gateCatalog بی‌نامِ «شب» است', read('src/shared/gateCatalog.ts').includes('شیفت شب'), false)
}

// ───────── ۳) سناریوی زندهٔ تک‌شیفت: پایانِ نزدیک ⇐ ENDING_SOON (پنجرهٔ زمانی) ─────────
const clock = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() }
const hm = (minute) => {
  const m = ((Math.round(minute) % 1440) + 1440) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}
const nowMin = clock()
if (nowMin < 60 || nowMin > 1400) {
  console.log(`· پنجرهٔ زمانی سناریوی زنده (${hm(nowMin)}) خارج از ۰۱:۰۰ تا ۲۳:۲۰ است؛ بخش زنده رد شد.`)
} else {
  const manager = seed.user('مدیر ۴-۲۲')
  const planned = seed.user('مسئول تک‌شیفت ۴-۲۲')
  db.$harness.db.prepare('UPDATE "User" SET role=? WHERE id=?').run('CASHIER', planned)

  const now = new Date()
  const minute = now.getHours() * 60 + now.getMinutes()
  seed.setting(SETTING_KEYS.shiftConfig, {
    custodyMode: 'SINGLE_SHIFT',
    byTime: true,
    overtimeMaxMinutes: 30,
    reminderEnabled: true,
    overrunGraceMinutes: 0,
    templates: [{
      id: 's422-single',
      name: 'تک‌شیفت ۴-۲۲',
      startTime: hm(minute - 20),
      endTime: hm(minute + 3),
      isActive: true,
      daysMask: 1 << now.getDay(),
      staffIds: [planned],
      reminderRepeatMin: 15,
      allowMidDayHandover: false
    }]
  })

  await custodyService.setPin({ userId: manager, newPassword: 'Manager422!', currentPassword: '1111' })
  await custodyService.setConfig({ config: { enabled: true }, managerUserId: manager, managerPassword: 'Manager422!' })
  await custodyService.setPin({ userId: planned, newPassword: 'Bar422!', managerUserId: manager, managerPassword: 'Manager422!', reason: 'راه‌اندازی آزمون نوار پایان شیفت' })
  await custodyService.setPin({ userId: planned, currentPassword: 'Bar422!', newPassword: 'Bar4224!' })

  eq('قبل از باز کردن: shiftEnd نال است', (await custodyService.status()).shiftEnd, null)

  const opened = await custodyService.open({ userId: planned, password: 'Bar4224!', countedCash: 0 })
  eq('تک‌شیفتِ برنامه‌ریزی‌شده باز شد', !!opened.shiftId, true)

  const live = (await custodyService.status()).shiftEnd
  eq('زنده: فاز ENDING_SOON (پایانِ ۳ دقیقهِ پیشِ رو)', live?.phase, 'ENDING_SOON')
  eq('زنده: حالت SINGLE_SHIFT', live?.mode, 'SINGLE_SHIFT')
  eq('زنده: عنوانِ برنامه', live?.title, 'تک‌شیفت ۴-۲۲')
  eq('زنده: رایگان نیست (تک‌شیفت شب‌بند نیست)', live?.freeOvertime, false)
  const endAt = new Date(live.scheduledEndAt).getTime()
  const autoAt = new Date(live.autoCloseAt).getTime()
  eq('زنده: بستنِ خودکار = پایان + سقف ۳۰ دقیقه', autoAt - endAt, 30 * 60_000)
  eq('زنده: until همان پایانِ شیفت است', new Date(live.until).getTime(), endAt)

  await custodyService.finalClose({ password: 'Bar4224!', operationalTotal: 0, note: 'بستنِ نهاییِ آزمون نوار پایان شیفت' })
  eq('بعد از بستنِ نهایی: shiftEnd دوباره نال است', (await custodyService.status()).shiftEnd, null)
}

console.log(`\n${bad === 0 ? '✓' : '✗'} ${ok} بررسی موفق · ${bad} ناموفق`)
process.exitCode = bad ? 1 : 0
