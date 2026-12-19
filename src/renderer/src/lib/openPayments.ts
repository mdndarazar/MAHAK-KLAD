/**
 * درخواستِ باز کردنِ پنجرهٔ «پرداختی‌ها / اقساط» یک فاکتور از بیرونِ صفحهٔ
 * گزارشات (دفتر آزمون ۴-۸۳ — کلیک روی چیپ یادآوری). مقدار در یک مکان‌نما
 * می‌ماند تا اگر صفحهٔ مقصد تازه باز شد، در mount هم خوانده شود.
 */
let pending: number | null = null

export const OPEN_PAYMENTS_EVENT = 'mahak:open-payments'

export function requestOpenPayments(invoiceId: number): void {
  pending = invoiceId
  window.dispatchEvent(new CustomEvent(OPEN_PAYMENTS_EVENT))
}

/** آخرین درخواستِ خوانده‌نشده را برمی‌دارد و پاک می‌کند (mount یا رویداد). */
export function takeOpenPaymentsRequest(): number | null {
  const v = pending
  pending = null
  return v
}
