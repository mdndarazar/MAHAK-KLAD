/**
 * بارکد اعتباری پاداش خرید — توابع خالص (بدون دیتابیس، بدون I/O).
 * مرجع: docs/معماری-پیاده‌سازی-نهایی-پاداش.md بخش ۵-۱.
 *
 * همه‌ی مبلغ‌ها عدد صحیح ریال‌اند. ورودی‌های غیرعدد صحیح یا منفی
 * با قاعده‌ی سند به صفر تبدیل یا رد می‌شوند؛ این ماژول هیچ قانون
 * موجود فروش، برگشت، تعویض یا صندوق را تغییر نمی‌دهد.
 */

import { toNumberRial } from './money'
import { allocateRialShares } from './discountTransfer'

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

// ---------------------------------------------------------------------------
// تنظیم `credit.reward` (بخش ۳): `{ enabled, thresholdX, rewardY }`
// ---------------------------------------------------------------------------

export interface RewardSettings {
  /** پیش‌فرض خاموش. */
  enabled: boolean
  /** آستانه‌ی X (ریال، عدد صحیح ≥ ۰) یا `null` = خالی. */
  thresholdX: number | null
  /** مبلغ هر پله‌ی Y (ریال، عدد صحیح ≥ ۰) یا `null` = خالی. */
  rewardY: number | null
}

export const DEFAULT_REWARD_SETTINGS: Readonly<RewardSettings> = Object.freeze({
  enabled: false,
  thresholdX: null,
  rewardY: null
})

/**
 * خواندن ایمن: JSON خراب، نبودن رکورد، یا مقدار بی‌معنا ⇒ پیش‌فرض خاموش.
 * (این تابع خطا نمی‌دهد؛ برای ذخیره از `validateRewardSettingsInput` استفاده شود.)
 */
export function parseRewardSettings(raw: unknown): RewardSettings {
  let value: any = raw
  if (typeof raw === 'string') {
    try { value = JSON.parse(raw) } catch { value = null }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_REWARD_SETTINGS }
  const amount = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null
    const n = Number(v)
    return Number.isSafeInteger(n) && n >= 0 ? n : null
  }
  return {
    enabled: value.enabled === true,
    thresholdX: amount(value.thresholdX),
    rewardY: amount(value.rewardY)
  }
}

/**
 * اعتبارسنجی ورودی ذخیره (بخش ۳): عدد غیرصحیح یا منفی رد می‌شود.
 * روشن با X یا Y صفر/خالی مجاز است و فقط صدور را صفر می‌کند.
 * خروجی: تنظیم نرمال‌شده، یا پیام خطای فارسی.
 */
export function validateRewardSettingsInput(input: unknown):
  | { ok: true; value: RewardSettings }
  | { ok: false; message: string } {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const amount = (label: string, v: unknown): { ok: true; value: number | null } | { ok: false; message: string } => {
    if (v === null || v === undefined || v === '') return { ok: true, value: null }
    const n = typeof v === 'number' ? v : Number(String(v).trim())
    if (!Number.isSafeInteger(n)) return { ok: false, message: `${label} باید عدد صحیح باشد.` }
    if (n < 0) return { ok: false, message: `${label} نمی‌تواند منفی باشد.` }
    return { ok: true, value: n }
  }
  const x = amount('آستانه (X)', o.thresholdX)
  if (!x.ok) return x
  const y = amount('مبلغ پاداش (Y)', o.rewardY)
  if (!y.ok) return y
  return { ok: true, value: { enabled: o.enabled === true, thresholdX: x.value, rewardY: y.value } }
}

/** صدور فعال است؟ روشن بودن و X > ۰ و Y > ۰ (بخش ۲-۵). */
export function rewardIssueActive(settings: RewardSettings): boolean {
  return settings.enabled === true && (settings.thresholdX ?? 0) > 0 && (settings.rewardY ?? 0) > 0
}

// ---------------------------------------------------------------------------
// صدور (بخش ۶) و خرج (بخش ۷): تصمیم خالص
// ---------------------------------------------------------------------------

export type RewardIssueReason =
  | 'DISABLED'
  | 'INACTIVE_SETTING'
  | 'EXCHANGE_ORDER'
  | 'WHOLESALE'
  | 'DEFERRED_PAYMENT'
  | 'NOT_PAID_IN_FULL'
  | 'BELOW_THRESHOLD'
  | 'ISSUE'

/**
 * آیا این فاکتور پاداش می‌گیرد؟ (بخش ۲-۶ و ۶)
 * - تنظیم روشن و X>۰ و Y>۰ (وگرنه صفر)
 * - فروش غیرعمده، غیرتعویض، بدون نسیه/چک، پرداخت کامل
 * - N ≥ X (آستانه شامل است)؛ پاداش = floor(N/X)×Y
 * N باید خالص اقلام پس از تخفیف باشد (بخش ۲-۱)؛ مالیات و ارسال در آن نیستند.
 */
export function planRewardIssue(input: {
  settings: RewardSettings
  orderType: string
  isWholesale: boolean
  hasDeferredPayment: boolean
  paidInFull: boolean
  basisN: number
}): { issue: boolean; reward: number; reason: RewardIssueReason } {
  const s = input.settings
  if (!s.enabled) return { issue: false, reward: 0, reason: 'DISABLED' }
  if (!rewardIssueActive(s)) return { issue: false, reward: 0, reason: 'INACTIVE_SETTING' }
  // سند تعویض بارکد پاداش صادر نمی‌کند (تصمیم ۳؛ گارد صریح)
  if (String(input.orderType ?? '').toUpperCase() === 'EXCHANGE') return { issue: false, reward: 0, reason: 'EXCHANGE_ORDER' }
  if (input.isWholesale) return { issue: false, reward: 0, reason: 'WHOLESALE' }
  if (input.hasDeferredPayment) return { issue: false, reward: 0, reason: 'DEFERRED_PAYMENT' }
  if (!input.paidInFull) return { issue: false, reward: 0, reason: 'NOT_PAID_IN_FULL' }
  const reward = rewardFor({ basis: input.basisN, thresholdX: s.thresholdX ?? 0, rewardY: s.rewardY ?? 0 })
  if (reward <= 0) return { issue: false, reward: 0, reason: 'BELOW_THRESHOLD' }
  return { issue: true, reward, reason: 'ISSUE' }
}

/**
 * آیا می‌شود یک بارکد پاداش را در یک فاکتور خرج کرد؟ (بخش ۷ و ۸)
 * - بارکد متعلق به همان فاکتور (sourceInvoiceId = فاکتور جاری) ⇒ رد
 * - بارکد باطل (CANCELED) ⇒ رد
 */
export function rewardSpendDecision(input: {
  barcodeSourceInvoiceId: number | null
  currentInvoiceId: number | null
  barcodeStatus: string
}): { allowed: boolean; reason: 'OK' | 'SAME_INVOICE' | 'VOIDED' } {
  if (input.barcodeStatus === 'CANCELED') return { allowed: false, reason: 'VOIDED' }
  if (input.barcodeSourceInvoiceId != null && input.barcodeSourceInvoiceId === input.currentInvoiceId)
    return { allowed: false, reason: 'SAME_INVOICE' }
  return { allowed: true, reason: 'OK' }
}

/** Merchandise-only value used by the historical-discount policy. This is
 * deliberately separate from the actual return/payment value: tax, service
 * charge and delivery remain in their existing settlement calculations. */
export function merchandiseLineNets(invoice: any): Map<number, number> {
  const items: any[] = invoice?.items ?? []
  const rowDiscountTotal = items.reduce((sum, item) => sum + Math.max(0, toNumberRial(item.discount ?? 0)), 0)
  const recordedDiscountTotal = Math.max(0, toNumberRial(invoice?.discountTotal ?? rowDiscountTotal))
  const invoiceDiscount = Math.max(0, recordedDiscountTotal - rowDiscountTotal)
  const weights = items.map((item) => Math.max(0,
    toNumberRial(item.unitPrice) * Number(item.qty) - Math.min(
      Math.max(0, toNumberRial(item.discount ?? 0)),
      toNumberRial(item.unitPrice) * Number(item.qty)
    )))
  const invoiceShares = allocateRialShares(Math.min(invoiceDiscount, weights.reduce((sum, value) => sum + value, 0)), weights)
  const out = new Map<number, number>()
  items.forEach((item, index) => {
    const gross = Math.max(0, toNumberRial(item.unitPrice) * Number(item.qty))
    const lineDiscount = Math.min(gross, Math.max(0, toNumberRial(item.discount ?? 0)))
    out.set(Number(item.id), Math.max(0, gross - lineDiscount - Number(invoiceShares[index] ?? 0)))
  })
  return out
}

/**
 * تصمیم مالک (بخش ۲-۱۹، x تسویه‌شده): سهم تسویه‌شده‌ی x بین مصرف‌های یک بارکد پاداش
 * از قدیمی به جدید پخش می‌شود (هر مصرف تا جای ممکن). خروجی: سهم x در هر مصرف.
 * ورودی `uses` باید به ترتیب شناسه (قدیمی‌ترین اول) باشد. مبلغ‌ها عدد صحیح و نامنفی‌اند؛
 * مقدار منفی یا غیرعدد صفر در نظر گرفته می‌شود.
 */
export function settledSlices(uses: readonly { id: number; amount: number }[], settled: number): Map<number, number> {
  const out = new Map<number, number>()
  let left = Number.isFinite(settled) && settled > 0 ? Math.round(settled) : 0
  for (const use of uses) {
    const amount = Number.isFinite(use.amount) && use.amount > 0 ? Math.round(use.amount) : 0
    const slice = Math.min(amount, left)
    out.set(use.id, slice)
    left -= slice
  }
  return out
}

/**
 * بارکد پاداشِ باطل‌شده: REWARD که `CANCELED` یا باطل‌شده است.
 * «یک‌بار باطل، همیشه باطل» (بخش ۲-۱۲): هیچ مسیر برگشت/تعویضی آن را زنده نمی‌کند و
 * شمارنده‌ی «منقضی» را هم آلوده نمی‌کند (S26، S42).
 */
export function isVoidedRewardBarcode(c: { source?: unknown; status?: unknown; voidedAt?: unknown } | null | undefined): boolean {
  if (!c) return false
  return String(c.source ?? '') === 'REWARD' && (String(c.status ?? '') === 'CANCELED' || c.voidedAt != null)
}

/**
 * مسیر خام ذخیره (`settings:set` با کلید `credit.reward`): همان اعتبارسنجی بخش ۳ را
 * پیش از نوشتن اجرا می‌کند. ورودی باید JSON یک شیء باشد؛ خروجی JSON نرمال‌شده است
 * تا در دیتابیس هیچ مقدار بی‌اعتبار یا غیرکانونیکی نماند. پیام خطا فارسی است.
 */
export function normalizeRewardSettingsRaw(raw: unknown):
  | { ok: true; json: string }
  | { ok: false; message: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(String(raw ?? ''))
  } catch {
    return { ok: false, message: 'تنظیم پاداش باید به‌صورت JSON معتبر باشد.' }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    return { ok: false, message: 'تنظیم پاداش باید یک شیء شامل enabled، thresholdX و rewardY باشد.' }
  const checked = validateRewardSettingsInput(parsed)
  if (!checked.ok) return checked
  return { ok: true, json: JSON.stringify(checked.value) }
}

/**
 * Net the clawback against the complete eligible customer-return value. This
 * computes only the aggregate; callers retain source/tender buckets and apply
 * the existing allocation policy to any remaining refund.
 */
export interface RewardClawbackNetting {
  gross: number
  clawback: number
  offsetFromReturn: number
  netRefund: number
  customerOwes: number
}

export function netRewardClawback(grossInput: unknown, clawbackInput: unknown): RewardClawbackNetting {
  const asRial = (value: unknown) => {
    const n = Number(value)
    return Number.isSafeInteger(n) && n > 0 ? n : 0
  }
  const gross = asRial(grossInput)
  const clawback = asRial(clawbackInput)
  return {
    gross,
    clawback,
    offsetFromReturn: Math.min(gross, clawback),
    netRefund: Math.max(0, gross - clawback),
    customerOwes: Math.max(0, clawback - gross)
  }
}
