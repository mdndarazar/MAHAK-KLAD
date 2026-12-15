/**
 * ۴-۱۵۹ — بستن (✕) یادآوری «نشست دیروز شمرده نشد».
 * فقط نمایش است؛ روی مالی اثری ندارد. با شناسه نشست ذخیره می‌شود، پس برای همان
 * نشست بسته می‌ماند و اگر نشست شمرده‌نشدهٔ دیگری پیدا شد دوباره نشان داده می‌شود.
 */
const PREFIX = 'uncountedBanner.dismissed.v1:'

export function isUncountedBannerDismissed(shiftId: number): boolean {
  try {
    return window.localStorage.getItem(PREFIX + String(shiftId)) === '1'
  } catch {
    return false
  }
}

export function dismissUncountedBanner(shiftId: number): void {
  try {
    window.localStorage.setItem(PREFIX + String(shiftId), '1')
  } catch {
    // حافظهٔ مرورگر در دسترس نیست: بنر تا رفرش بعدی بسته می‌ماند (فقط نمایش).
  }
}
