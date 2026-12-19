/**
 * دفتر آزمون ۴-۳۴ — شمارهٔ کارت مشتری برای «کارت‌به‌کارت مدیر».
 *
 * قرارداد سند:
 *   • ورودی ۱۶ رقمی (ارقام فارسی/عربی هم پذیرفته) با بررسی درستیِ لوهن.
 *   • ذخیره فقط در «یادداشت»ِ همان درخواست کارت‌به‌کارت — بدون ستون تازه و بدون
 *     مهاجرت؛ حساب پول، مبلغ و گردش کار دست نمی‌خورند (§۴-۳۴).
 *   • نمایش کامل: پنل رایانه و گزارش «💳 کارت به کارت مدیر» در ربات فقط برای
 *     گیرندهٔ دارای تیک «شمارهٔ کامل کارت را ببیند»؛ بقیه چهار رقم آخر.
 *   • در هیچ پیام دیگر، خلاصهٔ ۲۴ ساعته یا صفحهٔ گوشی نمی‌آید.
 */
import { toLatinDigits } from './jalali'

/** برچسب ثابتِ شمارهٔ کارت در یادداشت درخواست (همان «خط ثابت در note سند» §۴-۱). */
export const CUSTOMER_CARD_NOTE_LABEL = 'شمارهٔ کارت مشتری'

/** ورودی کاربر → فقط رقم لاتین (ارقام فارسی/عربی تبدیل، بقیه حذف). */
export function normalizeCustomerCardNumber(input: unknown): string {
  if (input == null) return ''
  return toLatinDigits(String(input)).replace(/[^0-9]/g, '')
}

/** بررسی درستی: دقیقاً ۱۶ رقم + الگوی لوهن (گرفتن اشتباه تایپی طبق سند). */
export function isValidCustomerCardNumber(digits: string): boolean {
  if (!/^\d{16}$/.test(digits)) return false
  let sum = 0
  let double = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48
    if (double) {
      n *= 2
      if (n > 9) n -= 9
    }
    sum += n
    double = !double
  }
  return sum % 10 === 0
}

/** خطِ یادداشت با شماره؛ بدون شماره ⇐ یادداشت دست‌نخورده (رفتار قبلی). */
export function withCustomerCardNote(base: string, normalizedDigits: string | null | undefined): string {
  const digits = normalizedDigits ?? ''
  return digits ? `${base} · ${CUSTOMER_CARD_NOTE_LABEL}: ${digits}` : base
}

/** خواندن شماره از یادداشت درخواست (فقط همین برچسبِ ۱۶ رقمی). */
export function extractCustomerCardNumber(note: unknown): string | null {
  if (typeof note !== 'string' || !note) return null
  const match = note.match(/شمارهٔ کارت مشتری:\s*(\d{16})/)
  return match ? match[1] : null
}

/** نمایش بدون تیک: ۴ رقم اول و ۴ رقم آخر (۶۰۳۷ **** **** ۱۲۳۴). */
export function maskCustomerCardNumber(digits: string): string {
  if (digits.length < 8) return '*'.repeat(16)
  return `${digits.slice(0, 4)} **** **** ${digits.slice(-4)}`
}
