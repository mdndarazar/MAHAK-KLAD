/**
 * ===========================================================================
 * نشست ۳ زنجیره رفع (نشست ۵۸) — خوشه C / C2 + C3
 * «یک تعریف واحد از بدهی» و «یک تعریف واحد از اضافه‌دریافت»
 *
 * باگ: در یک فایل دو تعریف متناقض از بدهی بود:
 *   • recalcSettlement: max(0, grandTotal − paid − returned(RETURN))
 *   • addPayment / creditList / payments(): max(0, grandTotal − paid)
 * پس گیت اضافه‌دریافت کور بود: فاکتور ۱٬۰۰۰، پرداخت ۳۰۰، برگشت ۶۰۰ ⇒ بدهی واقعی
 * ۱۰۰ ولی سیستم ۷۰۰ را بی‌هشدار می‌پذیرفت. و هیچ‌کدام از دو تعریف «بازپرداخت از
 * پول دریافتی» را حساب نمی‌کرد: فاکتور ۱٬۰۰۰، پرداخت ۵۰۰، برگشت ۶۰۰ با بازپرداخت
 * نقدی ۵۰۰ ⇒ مشتری کالای ۴۰۰ را دارد و خالص صفر پرداخته، ولی فاکتور «تسویه‌شده»
 * می‌شد (۴۰۰ بدهی پنهان).
 *
 * فرمول واحد (تنها فرمول کل برنامه):
 *   returnedValue          = Σ total برگشت‌های ساده (kind = RETURN یا تهیِ قدیمی)
 *   refundFromReceived     = Σ min(total, refundAmount) همان برگشت‌ها، فقط وقتی
 *                            روش بازپرداخت CASH / CARD / STORE_CREDIT / CARD_TO_CARD
 *                            (لغونشده) است ⇒ بخشی از پول دریافتی که پس داده شد
 *   debtReduction          = returnedValue − refundFromReceived
 *   payable                = max(0, grandTotal − returnedValue)
 *   netReceived            = received − refundFromReceived
 *   remaining              = max(0, payable − netReceived)
 *   overpaid               = max(0, netReceived − payable)
 *
 * تعویض (kind = EXCHANGE): ارزش کالای برگشتی تعویض به‌صورت پرداخت «ارزش کالای
 * برگشتی» روی سند تعویض می‌نشیند و بدهی فاکتور اصلی را کم نمی‌کند (S58-2) —
 * **به‌جز** بخشی از مابه‌التفاوت منفی که از نشست ۶۰ (بند ۴-۵، DECISIONS S60-1)
 * به‌جای پرداخت پول، صریحاً از بدهی فاکتور اصلی کم می‌شود و روی خودِ سند با
 * ستون `SaleReturn.debtReduction` ثبت است:
 *   returnedValue += debtReduction   (بازپرداختی در کار نیست ⇒ refundFromReceived += ۰)
 * بخش بازپرداخت‌شده‌ی مابه‌التفاوت = exchangeRefundPartOf (پایین)؛ همه‌ی گزارش‌ها از
 * همین تابع می‌خوانند تا هیچ ریالی دو بار (یک بار کاهش بدهی، یک بار بازپرداخت) شمرده نشود.
 *
 * این فایل خالص است (بدون دیتابیس).
 * ===========================================================================
 */

import { toNumberRial, type RialLike } from './money'

export type SettlementStateCode = 'UNPAID' | 'PARTIAL' | 'SETTLED'

export interface DebtReturnInput {
  kind?: string | null
  total?: RialLike
  refundMethod?: string | null
  refundAmount?: RialLike
  /** Internal EXCHANGE_CREDIT reversed by a child return; not a customer payout. */
  exchangeCreditReversed?: RialLike
  /** درخواست کارت‌به‌کارت همین برگشت لغو شده؟ (پولی به مشتری نرسید و نمی‌رسد) */
  refundCanceled?: boolean | null
  /** Final replacement value for exchanges; together with total reconstructs raw N−R. */
  exchangeTotal?: RialLike
  /** Legacy/effective settlement difference; raw N−R is preferred when available. */
  exchangeDiff?: RialLike
  /** نشست ۶۰ — فقط تعویض: بخشی از مابه‌التفاوت منفی که از بدهی فاکتور اصلی کم شد */
  debtReduction?: RialLike
}

const REFUNDING_METHODS = ['CASH', 'CARD', 'STORE_CREDIT', 'CARD_TO_CARD']

const r0 = (x: unknown): number => {
  if (x == null || x === '') return 0
  return toNumberRial(x as number | bigint | string)
}

/** برگشت ساده است؟ (رکورد قدیمی بدون kind هم برگشت ساده حساب می‌شود) */
export function isSimpleReturn(r: { kind?: string | null }): boolean {
  return (r?.kind ?? 'RETURN') === 'RETURN'
}

/** سهم «پس‌داده‌شده از پول دریافتی» یک برگشت ساده. */
export function refundFromReceivedOf(r: DebtReturnInput): number {
  if (!isSimpleReturn(r)) return 0
  const method = String(r.refundMethod ?? '').toUpperCase()
  if (!REFUNDING_METHODS.includes(method)) return 0
  if (method === 'CARD_TO_CARD' && r.refundCanceled) return 0
  return Math.min(Math.max(0, r0(r.total)), Math.max(0, r0(r.refundAmount)))
}

/**
 * نشست ۶۰ · R1-B01 — سهم کاهش بدهی یک تعویض (برای برگشت ساده همیشه ۰).
 * با دادهٔ خام، سقف آن max(0,total−exchangeTotal) است؛ برای ردیف قدیمیِ فاقد
 * exchangeTotal از اختلاف ثبت‌شده استفاده می‌شود.
 */
export function exchangeDebtReductionOf(r: {
  kind?: string | null
  total?: number | null
  exchangeTotal?: number | null
  exchangeDiff?: number | null
  debtReduction?: number | null
}): number {
  if (isSimpleReturn(r)) return 0
  // exchangeDiff is the effective settlement difference and may already be
  // zero after debt/source-credit funding. Cap against the raw N−R instead.
  const rawOwed = r.total != null && r.exchangeTotal != null
    ? Math.max(0, r0(r.total) - r0(r.exchangeTotal))
    : r.exchangeDiff == null ? Math.max(0, r0(r.debtReduction)) : Math.max(0, -r0(r.exchangeDiff))
  return Math.min(rawOwed, Math.max(0, r0(r.debtReduction)))
}

/**
 * نشست ۶۰ · بند ۴-۵/۴-۹ — `exchangeRefundPartOf` در `./accounting` تعریف شده (آن فایل باید
 * بدون import بماند تا تست‌های Node خام بارش کنند) و اینجا فقط دوباره export می‌شود.
 */
export { exchangeRefundPartOf } from './accounting'

export interface DebtAdjustments {
  returnedValue: number
  refundFromReceived: number
  /**
   * بخش ۹-۱ — x بارکد پاداش خرج‌شده‌ای که با برگشت باطل شده و هنوز از بازپرداخت
   * کم شده است. به بدهی موثر فاکتور F اضافه می‌شود (payableEff = payable + x).
   * پیش‌فرض صفر؛ داده‌ی بدون پاداش هیچ‌وقت این مقدار را ندارد.
   */
  rewardDebt?: number
  /** بخش ۹-۳ — پولی که مشتری بابت تفاوت x (بازپرداخت کمتر از x) مستقیم داده است. */
  rewardCustomerPaid?: number
}

/** جمع اثر برگشت‌های ساده‌ی یک فاکتور روی بدهی. */
export function debtAdjustmentsOf(returns: DebtReturnInput[] = []): DebtAdjustments {
  let returnedValue = 0
  let refundFromReceived = 0
  for (const r of returns) {
    if (!isSimpleReturn(r)) {
      // نشست ۶۰ (S60-1) — کاهش بدهی صریحِ تعویض؛ بازپرداختی نیست
      returnedValue += exchangeDebtReductionOf(r as any)
      continue
    }
    returnedValue += Math.max(0, r0(r.total))
    // A returned replacement item can cancel synthetic EXCHANGE_CREDIT on its
    // child invoice without paying the customer. Keep that cancellation in the
    // invoice-wide settlement equation, separate from a cash/barcode payout.
    refundFromReceived += refundFromReceivedOf(r) + Math.max(0, r0(r.exchangeCreditReversed))
  }
  return { returnedValue, refundFromReceived }
}

export interface RemainingInput {
  grandTotal?: number | null
  /** جمع پرداختی‌های *دریافت‌شده* (چکِ پاس‌نشده بیرون) — همان paidTotal فاکتور */
  received?: number | null
  returnedValue?: number | null
  refundFromReceived?: number | null
  /** بخش ۹-۱: x خرج‌شده‌ی بارکد پاداش باطل‌شده (به payable اضافه می‌شود) */
  rewardDebt?: number | null
  /** بخش ۹-۳: پول مستقیم مشتری برای تفاوت x (به receivedEff اضافه می‌شود) */
  rewardCustomerPaid?: number | null
}

export interface RemainingResult {
  grandTotal: number
  received: number
  returnedValue: number
  refundFromReceived: number
  /** بخش ۹-۱: x پاداش باطل‌شده که در payable است */
  rewardDebt: number
  /** بخش ۹-۳: پول مستقیم مشتری برای تفاوت x (در received است) */
  rewardCustomerPaid: number
  debtReduction: number
  payable: number
  netReceived: number
  remaining: number
  overpaid: number
  state: SettlementStateCode
  settled: boolean
}

/** تنها تابع «بدهی» کل برنامه. */
export function remainingOf(input: RemainingInput): RemainingResult {
  const grandTotal = r0(input.grandTotal)
  const received = r0(input.received)
  const returnedValue = Math.max(0, r0(input.returnedValue))
  const refundFromReceived = Math.max(0, r0(input.refundFromReceived))
  const rewardDebt = Math.max(0, r0(input.rewardDebt ?? 0))
  const rewardCustomerPaid = Math.max(0, r0(input.rewardCustomerPaid ?? 0))
  // بخش ۹-۱: payableEff = payable عادی + x ؛ receivedEff = دریافتی + پول مستقیم مشتری
  const payable = Math.max(0, grandTotal - returnedValue) + rewardDebt
  const netReceived = received + rewardCustomerPaid - refundFromReceived
  const remaining = Math.max(0, payable - netReceived)
  const overpaid = Math.max(0, netReceived - payable)
  const state: SettlementStateCode =
    remaining <= 0 ? 'SETTLED' : netReceived <= 0 ? 'UNPAID' : 'PARTIAL'
  return {
    grandTotal,
    received,
    returnedValue,
    refundFromReceived,
    rewardDebt,
    rewardCustomerPaid,
    debtReduction: Math.max(0, returnedValue - refundFromReceived),
    payable,
    netReceived,
    remaining,
    overpaid,
    state,
    settled: state === 'SETTLED'
  }
}

export interface OverpayPaymentInput {
  id: number
  amount: number
  /** پول دریافت‌شده است؟ (چکِ پاس‌نشده/برگشتی = نه) */
  received: boolean
}

/**
 * C3 — تخصیص اضافه‌دریافت به ردیف‌های پرداخت (به ترتیب ثبت).
 *
 * سقف «پولی که مشتری باید می‌داد» = payable + refundFromReceived (پرداخت منفیِ
 * قدیمی از نشست ۵۹ نادیده گرفته می‌شود). پرداخت‌ها به ترتیب seq جمع می‌شوند؛ هر ریالی که از سقف بگذرد،
 * اضافه‌دریافتِ همان ردیفی است که از سقف رد شده. پس همیشه:
 *     Σ overpayAmount = overpaid فاکتور   (هیچ ریالی دو بار یا صفر بار شمرده نمی‌شود)
 */
export function allocateOverpay(
  payments: OverpayPaymentInput[],
  info: {
    /** payableEff = payable عادی + x (بخش ۹-۱). */
    payable: number
    refundFromReceived: number
    /**
     * پولی که مشتری بیرون از `Payment` داده (customerPaidCash + customerPaidCard، بخش ۹-۱ و ۹-۳).
     * چون در receivedEff است، باید از سقف ردیف‌های Payment کم شود؛ وگرنه کسری مشتری
     * به‌اشتباه اضافه‌دریافت کاذب می‌شود (مثال S40). پیش‌فرض صفر.
     */
    customerPaidOutsidePayment?: number
  }
): Map<number, number> {
  const out = new Map<number, number>()
  /**
   * نشست ۵۹ — `Payment` منفیِ قدیمی دیگر در paidTotal نیست (receivedTotalOf آن را
   * کنار می‌گذارد)، پس اینجا هم نه سقف را بالا می‌برد نه چیزی از آن کم می‌شود.
   */
  const cap = Math.max(
    0,
    Math.max(0, r0(info.payable)) + Math.max(0, r0(info.refundFromReceived)) - Math.max(0, r0(info.customerPaidOutsidePayment ?? 0))
  )
  let cum = 0
  for (const p of payments) {
    const amt = r0(p.amount)
    if (!p.received || amt <= 0) { out.set(p.id, 0); continue }
    const before = cum
    cum += amt
    out.set(p.id, Math.max(0, Math.min(amt, cum - Math.max(cap, before))))
  }
  return out
}
