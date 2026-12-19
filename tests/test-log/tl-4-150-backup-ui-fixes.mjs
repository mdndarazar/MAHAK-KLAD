/**
 * دفتر آزمون ۴-۱۵۰ — سه اصلاح کوچک در تب «بکاپ و بازگردانی»:
 * (الف) «حذف فایل» با پنجرهٔ پرسش پیش از پاک کردن؛
 * (ب) نام خوانا با قالب خود برنامه (backupDisplayName) در همه‌جا؛
 * (ج) «لغو تغییرات ذخیره‌نشده» به‌جای «بازگردانی از دیتابیس»، با پیام کوتاه.
 *
 * TZ=Asia/Tehran node --import ./test/harness/register.mjs tests/test-log/tl-4-150-backup-ui-fixes.mjs
 */
import { readFileSync } from 'node:fs'

const settings = readFileSync(new URL('../../src/renderer/src/pages/Settings.tsx', import.meta.url), 'utf8')
const receipt = readFileSync(new URL('../../src/renderer/src/components/FactoryResetSection.tsx', import.meta.url), 'utf8')
const { backupDisplayName } = await import('../../src/renderer/src/components/backupDisplayName.ts')

let ok = 0
let bad = 0
const eq = (label, got, want) => {
  if (got === want) { ok++; console.log(`  ✓ ${label}`) }
  else { bad++; console.log(`  ✗ ${label} — دریافت ${JSON.stringify(got)}، انتظار ${JSON.stringify(want)}`) }
}

console.log('۱) (ب) نام خوانا — تابع نمایش')
eq(
  '«پیش از صفر کردن – 1405-09-06_18-57-35.db» ⇐ «پیش از صفر کردن – ۱۴۰۵/۰۹/۰۶ ساعت ۱۸:۵۷»',
  backupDisplayName('پیش از صفر کردن – 1405-09-06_18-57-35.db'),
  'پیش از صفر کردن – ۱۴۰۵/۰۹/۰۶ ساعت ۱۸:۵۷'
)
eq('نام بکاپ خودکار shop-… همان می‌ماند', backupDisplayName('shop-2026-11-27-15-24-57.db'), 'shop-2026-11-27-15-24-57.db')
eq('نام فایل واردشده همان می‌ماند', backupDisplayName('my-archive.db'), 'my-archive.db')
eq(
  'بکاپ ایمنی (۴-۱۰۶) با برچسب خودش نمایش داده می‌شود',
  backupDisplayName('before-restore-1405-09-06_18-57-35.db'),
  'بکاپ ایمنی پیش از بازگردانی (۱۴۰۵/۰۹/۰۶ ساعت ۱۸:۵۷)'
)
eq('تابع نمایش در جدول فهرست بکاپ به‌کار رفته', settings.includes('{backupDisplayName(b.fileName)}'), true)
eq('تابع نمایش در پنجرهٔ بازگردانی به‌کار رفته', settings.includes('{backupDisplayName(applyTarget?.fileName ?? \'\')}'), true)
eq('دو خط رسید صفر کردن نام خوانا دارند', (receipt.match(/backupDisplayName\(/g) ?? []).length, 2)

console.log('۲) (الف) «حذف فایل» با پنجرهٔ پرسش')
eq('دکمه «حذف فایل» است، نه «حذف از فهرست»', settings.includes('حذف فایل'), true)
eq('دیگر «حذف از فهرست» نیست', settings.includes('حذف از فهرست'), false)
eq('دکمه نخست پنجرهٔ پرسش را باز می‌کند', settings.includes('onClick={() => setForgetTarget(b)}'), true)
eq(
  'متن پرسش: فایل از دیسک پاک می‌شود و برنمی‌گردد',
  settings.includes('از دیسک پاک می‌شود و برنمی‌گردد. پاک شود؟'),
  true
)
eq('گزینه‌های «انصراف» و «بله، پاک شود»', settings.includes('بله، پاک شود') && settings.includes('انصراف'), true)
eq('پیام پس از پاک شدن', settings.includes('پاک شد.`'), true)

console.log('۳) (ج) «لغو تغییرات ذخیره‌نشده»')
eq('دیگر «بازگردانی از دیتابیس» نیست', settings.includes('بازگردانی از دیتابیس'), false)
eq('هر دو دکمه نام تازه دارند', (settings.match(/لغو تغییرات ذخیره‌نشده/g) ?? []).length, 2)
eq(
  'پیام «تنظیمات ذخیره‌شده دوباره خوانده شد.» پس از زدن هر دو',
  (settings.match(/تنظیمات ذخیره‌شده دوباره خوانده شد\./g) ?? []).length,
  2
)

console.log(`\n${bad === 0 ? '✓' : '✗'} ${ok} بررسی موفق · ${bad} ناموفق`)
if (bad) process.exit(1)
