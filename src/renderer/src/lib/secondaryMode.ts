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

/** عنوان نشانِ نوار بالا برای حالت فرعی (۴-۱۴۵) — رقم فارسی با `faDigits`. */
export function secondaryChipTitle(number: number | null | undefined): string {
  return number == null ? 'صندوق فرعی' : `صندوق ${faDigits(number)}`
}
