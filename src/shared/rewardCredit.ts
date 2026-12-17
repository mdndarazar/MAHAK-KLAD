/**
 * بارکد اعتباری پاداش خرید — توابع خالص (بدون دیتابیس، بدون I/O).
 * مرجع: docs/معماری-پیاده‌سازی-نهایی-پاداش.md بخش ۵-۱.
 *
 * همه‌ی مبلغ‌ها عدد صحیح ریال‌اند. ورودی‌های غیرعدد صحیح یا منفی
 * با قاعده‌ی سند به صفر تبدیل یا رد می‌شوند؛ این ماژول هیچ قانون
 * موجود فروش، برگشت، تعویض یا صندوق را تغییر نمی‌دهد.
 */

export type RewardGrantStatus = 'ISSUED' | 'VOIDED'
export type RewardVerdict = 'KEEP' | 'VOID' | 'NONE'

export interface RewardGrantSnapshot {
  status: RewardGrantStatus
  thresholdSnapshot: number
}

/** عدد صحیح و غیرمنفی؛ هر چیز دیگر صفر. */
function nonNegativeInt(value: unknown): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  const i = Math.trunc(n)
  return i > 0 && Number.isSafeInteger(i) ? i : 0
}

/**
 * پاداش پله‌ای: floor(N / X) × Y.
 * X گام پله است، نه سقف. اگر X ≤ ۰، Y ≤ ۰ یا N < X باشد، خروجی ۰ است.
 * آستانه شامل است: N = X ⇒ یک پله.
 */
export function rewardFor(input: { basis: number; thresholdX: number; rewardY: number }): number {
  const basis = nonNegativeInt(input.basis)
  const x = nonNegativeInt(input.thresholdX)
  const y = nonNegativeInt(input.rewardY)
  if (x <= 0 || y <= 0 || basis < x) return 0
  return Math.floor(basis / x) * y
}

/**
 * تصمیم روی بارکد پاداشِ یک فاکتور ریشه پس از تغییر N زنجیره:
 * - VOIDED ⇒ NONE (قبلاً باطل شده؛ یک‌بار باطل، همیشه باطل)
 * - ISSUED و N ≥ آستانه‌ی snapshot ⇒ KEEP (پاداش کم نمی‌شود)
 * - ISSUED و N < آستانه‌ی snapshot ⇒ VOID
 */
export function verdictFor(input: { basisNow: number; grant: RewardGrantSnapshot }): RewardVerdict {
  if (input.grant.status !== 'ISSUED') return 'NONE'
  const basis = nonNegativeInt(input.basisNow)
  const threshold = nonNegativeInt(input.grant.thresholdSnapshot)
  return basis >= threshold ? 'KEEP' : 'VOID'
}

/**
 * x = مصرف خالص فعال بارکد پاداش (`StoreCreditLineage.usedAmount`).
 * کف صفر دارد. خواندن از دیتابیس در سرویس انجام می‌شود، نه اینجا.
 */
export function clawbackFromLineage(usedAmount: number): number {
  return nonNegativeInt(usedAmount)
}

/**
 * تسویه‌ی بازپرداخت با x:
 * - refundDue ≥ x ⇒ بازپرداخت خالص = refundDue − x؛ مشتری چیزی نمی‌دهد.
 * - refundDue < x ⇒ بازپرداخت خالص = ۰؛ مشتری تفاوت x − refundDue را می‌دهد.
 */
export function settleReturn(input: { refundDue: number; x: number }): {
  netRefund: number
  customerPays: number
} {
  const refundDue = nonNegativeInt(input.refundDue)
  const x = nonNegativeInt(input.x)
  if (refundDue >= x) return { netRefund: refundDue - x, customerPays: 0 }
  return { netRefund: 0, customerPays: x - refundDue }
}

/** مجموع خالص اقلام (خروجی `merchandiseLineNets`). */
export function netMerchandiseOf(lineNets: readonly number[]): number {
  let total = 0
  for (const n of lineNets) total += Number.isFinite(n) ? Math.trunc(n) : 0
  return total
}
