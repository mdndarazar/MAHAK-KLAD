/**
 * دفتر آزمون ۴-۱۵۰ — نمایش خوانای نام فایل بکاپ با قالب خود برنامه.
 *
 * نامِ ذخیره‌شده روی دیسک عوض نمی‌شود؛ فقط نمایش خوانا می‌شود تا در متن
 * راست‌به‌چپ تاریخ و ساعت وارونه دیده نشود:
 *   «پیش از صفر کردن – 1405-09-06_18-57-35.db»
 *     ⇐ «پیش از صفر کردن – ۱۴۰۵/۰۹/۰۶ ساعت ۱۸:۵۷»
 * نام‌های دیگر (`shop-…db` و فایل‌های واردشده) همان می‌مانند.
 *
 * بکاپ ایمنی پیش از بازگردانی (۴-۱۰۶) هم با برچسب خودش نمایش داده می‌شود:
 *   «before-restore-1405-09-06_18-57-35.db»
 *     ⇐ «بکاپ ایمنی پیش از بازگردانی (۱۴۰۵/۰۹/۰۶ ساعت ۱۸:۵۷)»
 */
import { faDigits } from '@shared/jalali'

const RESET_NAME = /^(.*) – (\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})\.db$/
const SAFETY_NAME = /^before-restore-(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})\.db$/

/** نام نمایشی فایل بکاپ؛ نام‌هایی که قالب برنامه را ندارند همان‌ها برمی‌گردند. */
export function backupDisplayName(name: string): string {
  const reset = RESET_NAME.exec(name)
  if (reset)
    return `${reset[1]} – ${faDigits(`${reset[2]}/${reset[3]}/${reset[4]}`)} ساعت ${faDigits(`${reset[5]}:${reset[6]}`)}`
  const safety = SAFETY_NAME.exec(name)
  if (safety)
    return `بکاپ ایمنی پیش از بازگردانی (${faDigits(`${safety[1]}/${safety[2]}/${safety[3]}`)} ساعت ${faDigits(
      `${safety[4]}:${safety[5]}`
    )})`
  return name
}
