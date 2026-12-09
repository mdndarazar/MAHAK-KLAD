/**
 * قلابِ اعلام «درخواست کارت‌به‌کارتِ تازه» — دستور مالک ۲۰۲۶-۱۲-۰۹.
 * ------------------------------------------------------------------
 * ثبت برگشت/تعویض با روش «کارت‌به‌کارت مدیر» بعد از commit، این قلاب را
 * میزند تا مشخصات (نام/تلفن/حساب/کارت + مبلغ + فاکتور) در همان لحظه برای
 * مدیر در بات تلگرام و بلِه برود.
 *
 * قاعدهها:
 *  - در برنامهٔ واقعی، `installMessengerHooks` سینک را به موتور پیام‌رسان وصل
 *    میکند (فقط وقتی موتور واقعاً روشن است).
 *  - در تستها و وقتی پیام‌رسان خاموش است، سینک null است ⇒ هیچ کاری نمیشود.
 *  - هیچوقت خطا پرتاب نمیکند؛ ثبتِ فروش/برگشت نباید به خاطر پیامرسان بیفتد.
 */

import { extractCustomerCardNumber } from '@shared/customerCard'

export interface CardTransferNotice {
  id: number
  kind: string
  operationKind: string
  returnId: number
  sourceInvoiceId?: number | null
  sourceReceiptNo?: number | null
  exchangeInvoiceId?: number | null
  exchangeReceiptNo?: number | null
  amount: unknown
  userName?: string | null
  customerFullName?: string | null
  customerPhone?: string | null
  customerAccountNo?: string | null
  /** شمارهٔ کارت از یادداشت (دفتر ۴-۳۴) — همینجا استخراج میشود؛ موتور هرگز به `note` دست نمیزند. */
  customerCard?: string | null
  createdAtJalali?: string | null
  createdAtTime?: string | null
}

type Sink = (notice: CardTransferNotice) => void

let sink: Sink | null = null

/** فقط از `installMessengerHooks` (برنامهٔ واقعی) صدا زده میشود. */
export function setCardTransferNoticeSink(next: Sink | null): void {
  sink = next
}

/** بعد از commit ثبت برگشت/تعویض — بدون پرتاب خطا، بدون انتظار. */
export function notifyCardTransferCreated(row: unknown): void {
  if (!row || !sink) return
  try {
    const r = row as Record<string, unknown>
    sink({
      id: Number(r.id) || 0,
      kind: String(r.kind ?? 'REQUEST'),
      operationKind: String(r.operationKind ?? 'RETURN'),
      returnId: Number(r.returnId) || 0,
      sourceInvoiceId: (r.sourceInvoiceId as number | null) ?? null,
      sourceReceiptNo: (r.sourceReceiptNo as number | null) ?? null,
      exchangeInvoiceId: (r.exchangeInvoiceId as number | null) ?? null,
      exchangeReceiptNo: (r.exchangeReceiptNo as number | null) ?? null,
      amount: r.amount,
      userName: (r.userName as string | null) ?? null,
      customerFullName: (r.customerFullName as string | null) ?? null,
      customerPhone: (r.customerPhone as string | null) ?? null,
      customerAccountNo: (r.customerAccountNo as string | null) ?? null,
      customerCard: extractCustomerCardNumber((r.note as string | null) ?? null),
      createdAtJalali: (r.createdAtJalali as string | null) ?? null,
      createdAtTime: (r.createdAtTime as string | null) ?? null
    })
  } catch {
    /* بی‌صدا: پیام نرفت، ثبتِ برگشت که سر جایش است */
  }
}
