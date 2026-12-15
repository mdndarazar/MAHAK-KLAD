/**
 * طرح ۱۴۰۵ · دستهٔ ۱۰ — «حالت صندوق فرعی» در رابط کاربری (۴-۱۴۳/۴-۱۴۵).
 *
 * در حالت فرعی همان `Pos.tsx` می‌ماند و «کارهای ممنوع» پنهان می‌شوند
 * (TL-D47: مرزِ واقعی در درگاه است؛ اینجا لایهٔ دید است):
 *  • نوار بالا فقط «پنل فروش»؛ میان‌برهای سراسری فقط F2؛
 *  • نشانِ اتصال با نام همان صندوق («صندوق ۲»، ۴-۱۴۵)؛
 *  • نشانگرهای شیفت/حضورانت/بدهی که دادهٔ محلیِ اصلی‌اند پنهان.
 * بدونِ تغییر برای حالت اصلی («قابلیت خاموش ⇐ ۰ تفاوت»).
 */

import { faDigits } from '@shared/jalali'

export type ClientMode = 'main' | 'terminal'

export interface NavItem {
  title: string
  to: string
  key?: string
}

/** آیا این مسیر در حالت فرعی دیده/رفتنی است؟ (فقط پنل فروش) */
export function routeAllowedForMode(mode: ClientMode, to: string): boolean {
  return mode !== 'terminal' || to === '/pos'
}

/** نوار بالا: در حالت فرعی فقط پنل فروش. */
export function navForMode<T extends NavItem>(mode: ClientMode, nav: T[]): T[] {
  return mode === 'terminal' ? nav.filter((i) => routeAllowedForMode(mode, i.to)) : nav
}

/** میان‌بر F2..F11: در حالت فرعی فقط F2 (پنل فروش). */
export function shortcutAllowedForMode(mode: ClientMode, route: string): boolean {
  return routeAllowedForMode(mode, route)
}

/**
 * مسیرهای مجازِ **خودِ روتر** در حالت فرعی (گیتِ مسیرِ Shell): پنل فروش و
 * صفحهٔ برگشت (که فقط از دکمهٔ داخل خودِ پنل فروش رفتنی است و کانالهایش از
 * راه دروازه میروند). با `routeAllowedForMode` فرق دارد: آن یکی برای **نوار و
 * میانبرها** است و فقط `/pos` را نشان میدهد (تست tl-4-145 قفلش کرده).
 * هر مسیر دیگری (تنظیمات، گزارشات، انبار، …) در حالت فرعی به پنل فروش
 * برمیگردد — صفحههای محلیِ بدون دادهٔ اصلی جلوی چشم باز نمیشوند.
 */
export function secondaryPathAllowed(to: string): boolean {
  return to === '/pos' || to === '/sales-return'
}

/** عنوان نشانِ نوار بالا برای حالت فرعی (۴-۱۴۵) — رقم فارسی با `faDigits`. */
export function secondaryChipTitle(number: number | null | undefined): string {
  return number == null ? 'صندوق فرعی' : `صندوق ${faDigits(number)}`
}

/** وضعیتِ `terminal:clientStatus`. */
export interface ClientStatus {
  mode: ClientMode
  config: { host: string; port: number; number: number } | null
  pendingRequest?: { channel: string; requestKey: string } | null
  pendingError?: string | null
}

/** اعتبارسنجی فرم جفت‌سازیِ پنجرهٔ «اتصال و چاپگر» (مورد ۸) — خالص تا تست شود. */
export function pairFormError(host: string, port: string, code: string): string | null {
  if (!host.trim()) return 'نشانی رایانهٔ اصلی را بنویسید.'
  const p = Number(port)
  if (!Number.isSafeInteger(p) || p < 1 || p > 65535) return 'پورت معتبر نیست.'
  if (!/^[A-Za-z0-9]{8}$/.test(code.trim())) return 'کد جفت‌سازی هشت نویسه است.'
  return null
}

/** متنِ نشان وضعیت اتصال در پنجرهٔ «اتصال و چاپگر» — خالص. */
export function connectionChipText(status: ClientStatus, online: boolean | null): string {
  if (status.mode !== 'terminal' || !status.config) return ''
  const dot = online === null ? '…' : online ? '🟢' : '🔴'
  return `${dot} ${secondaryChipTitle(status.config.number)}`
}
