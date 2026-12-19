/**
 * مشخصات تماس مشتری برای «کارت‌به‌کارت مدیر» — دستور مالک ۲۰۲۶-۱۲-۰۹.
 * ------------------------------------------------------------------
 * در پاپاپِ ثبت برگشت/تعویض (روش CARD_TO_CARD) نام، تلفن و شماره کارت
 * اجباریاند و شماره حساب اختیاری. این ماژول **مشترک** سرور و رندرر است تا
 * قاعدهٔ قالب در هر دو سمت یکسان باشد.
 *
 * قاعدهٔ تلفن (نرم ولی روشن): ارقام فارسی/لاتین پذیرفته میشود؛ خروجی همیشه
 * «09xxxxxxxxx». پیشوند +98 / 0098 / 98 هم به همان شکل درمیآید. هر چیز دیگری
 * «نامعتبر» است — نه ردِ خاموش، بلکه برگرداندن null تا فراخواننده پیام فارسی بدهد.
 */

/** ارقام فارسی/عربی را لاتین میکند و چیزی جز رقم/علامت + باقی نمیگذارد. */
function toDigitString(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[^0-9+]/g, '')
}

/**
 * تلفن موبایل ایران را به «09xxxxxxxxx» میآورد؛ نامعتبر ⇒ null.
 * مثالهای پذیرفته: 09123456789 · ۰۹۱۲۳۴۵۶۷۸۹ · +989123456789 · 00989123456789 · 989123456789
 */
export function normalizeCustomerPhone(raw: unknown): string | null {
  let digits = toDigitString(raw).replace(/^\+/, '')
  // 98 / 0098 پیشوند بین‌المللی است ⇒ شکل ملی «09…» (نه حذفِ خام که 9 را بی سر میکند).
  if (digits.startsWith('0098')) digits = '0' + digits.slice(4)
  else if (digits.startsWith('98') && digits.length >= 12) digits = '0' + digits.slice(2)
  if (!/^09\d{9}$/.test(digits)) return null
  return digits
}

/** نام مشتری: فشرده و تمیز؛ خالی ⇒ null (اجباری بودن با فراخواننده است). */
export function normalizeCustomerFullName(raw: unknown): string | null {
  const v = String(raw ?? '').replace(/\s+/g, ' ').trim()
  return v ? v.slice(0, 120) : null
}

/** شماره حساب مقصد (اختیاری): فقط رقم؛ خالی ⇒ null. */
export function normalizeCustomerAccountNo(raw: unknown): string | null {
  const digits = toDigitString(raw).replace(/\+/g, '')
  return digits ? digits.slice(0, 34) : null
}
