/**
 * طرح ۱۴۰۵ · دستهٔ ۱۰ (۴-۱۳۸ تا ۴-۱۴۹) — «صندوق فرعی»: انواع مشترک سمت برنامهٔ اصلی.
 *
 * صندوق فرعی کمکی است و همه‌چیز در برنامهٔ اصلی ثبت می‌شود (۴-۱۴۳). این پرونده
 * فقط نوع و نام‌گذاری را دارد و به الکترون یا پایگاه داده راه ندارد؛ درگاه،
 * فرستندهٔ مجازی و گزارش‌ها (همین پوشه) و برنامهٔ صندوق فرعی بعداً روی همین
 * انواع می‌سازند.
 *
 * نام‌ها خودکاراند: صندوق اصلی «صندوق اصلی»؛ نخستین صندوق وصل‌شده «صندوق ۱»،
 * دومی «صندوق ۲» و … (۴-۱۴۳ و ۴-۱۴۵). شماره با نخستین جفت‌سازی داده می‌شود و
 * فقط با «قطع این صندوق» آزاد می‌شود.
 */
import { faDigits } from '@shared/jalali'

export type TerminalStatus = 'ACTIVE' | 'REVOKED'

export interface TerminalRecord {
  /** شمارهٔ صندوق (۱، ۲، …) — مال میز صندوق؛ با پول خرد ثابت می‌ماند (۴-۱۴۵). */
  number: number
  /** هش کلید هویت صندوق (sha256 hex). هنگام «قطع این صندوق» خالی می‌شود. */
  keyHash: string
  /** پول خرد ثابت (ریال)؛ مدیر یک بار در برنامهٔ اصلی می‌نویسد (اختیاری، پیش‌فرض صفر). */
  changeFloat: number
  status: TerminalStatus
  /** زمان نخستین جفت‌سازی (ISO). */
  pairedAt: string
}

/** نشست جفت‌سازیِ در جریان: کد ۸ نویسه‌ای با ۱۰ دقیقه فرصت و سقف تلاش اشتباه (۴-۱۴۵/۷-۱). */
export interface TerminalPairingSession {
  code: string
  expiresAt: number
  attempts: number
}

export type PairClaimReason =
  | 'NO_SESSION'
  | 'EXPIRED'
  | 'WRONG_CODE'
  | 'TOO_MANY_ATTEMPTS'
  | 'BAD_INPUT'

export type PairClaimResult =
  | { ok: true; number: number; changeFloat: number }
  | { ok: false; reason: PairClaimReason }

export const MAIN_TERMINAL_NAME = 'صندوق اصلی'

/** نام نمایشی یک صندوق با شمارهاش («صندوق ۱» با رقم فارسی). */
export function terminalName(number: number): string {
  return `صندوق ${faDigits(number)}`
}

export function isValidKeyHash(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value)
}
