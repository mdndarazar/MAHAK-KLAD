/**
 * قلابِ اعلام «درخواست کارت‌به‌کارتِ تازه» — دستور مالک ۲۰۲۶-۱۲-۰۹.
 * ------------------------------------------------------------------
 * ثبت برگشت/تعویض با روش «کارت‌به‌کارت مدیر» رخداد اعلان را در **outbox** (همان تراکنش)
 * می‌نویسد؛ بعد از commit، این قلاب outbox را خالی می‌کند تا مشخصات برای مدیر در بات
 * تلگرام و بله برود. اگر بات خاموش یا قطع باشد، رخداد می‌ماند و بعداً retry می‌شود.
 *
 * قاعده‌ها:
 *  - سینک فقط از `installMessengerHooks` ست می‌شود (موتور پیام‌رسان روشن).
 *  - بدون سینک (تست‌ها/پیام‌رسان خاموش) هیچ ارسالی نیست؛ رخداد در outbox می‌ماند.
 *  - هیچ‌وقت خطا پرتاب نمی‌کند؛ ثبت فروش/برگشت نباید به خاطر پیام‌رسان بیفتد.
 */

import { extractCustomerCardNumber } from '@shared/customerCard'
import {
  NOTIFY_CHANNEL_CARD_TRANSFER,
  flushNotifyOutbox,
  enqueueNotify
} from '../../terminal/notifyOutbox'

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
  /** طرح صندوق فرعی §۷: برچسب صندوق مبدأ (null = صندوق اصلی) */
  originTerminalNumber?: number | null
}

/** نگاشت ردیف کارت‌به‌کارت به پیام؛ هم برای outbox و هم برای ارسال استفاده می‌شود. */
export function toCardTransferNotice(row: unknown): CardTransferNotice {
  const r = (row ?? {}) as Record<string, unknown>
  return {
    id: Number(r.id) || 0,
    kind: String(r.kind ?? 'REQUEST'),
    operationKind: String(r.operationKind ?? 'RETURN'),
    returnId: Number(r.returnId) || 0,
    sourceInvoiceId: (r.sourceInvoiceId as number | null) ?? null,
    sourceReceiptNo: (r.sourceReceiptNo as number | null) ?? null,
    exchangeInvoiceId: (r.exchangeInvoiceId as number | null) ?? null,
    exchangeReceiptNo: (r.exchangeReceiptNo as number | null) ?? null,
    amount: typeof r.amount === 'bigint' ? Number(r.amount) : r.amount,
    userName: (r.userName as string | null) ?? null,
    customerFullName: (r.customerFullName as string | null) ?? null,
    customerPhone: (r.customerPhone as string | null) ?? null,
    customerAccountNo: (r.customerAccountNo as string | null) ?? null,
    customerCard: extractCustomerCardNumber((r.note as string | null) ?? null),
    createdAtJalali: (r.createdAtJalali as string | null) ?? null,
    createdAtTime: (r.createdAtTime as string | null) ?? null,
    originTerminalNumber: (r.originTerminalNumber as number | null) ?? null
  }
}

/** eventKey پایدار و یکتا برای هر درخواست کارت‌به‌کارت. */
export function cardTransferEventKey(id: number): string {
  return `card-transfer:${id}`
}

/** در همان تراکنش ثبت درخواست صدا زده می‌شود (`client` = tx). */
export async function queueCardTransferNotice(client: any, row: unknown): Promise<void> {
  const notice = toCardTransferNotice(row)
  if (!notice.id) return
  await enqueueNotify(client, {
    eventKey: cardTransferEventKey(notice.id),
    channel: NOTIFY_CHANNEL_CARD_TRANSFER,
    payload: notice
  })
}

type Sink = (notice: CardTransferNotice) => Promise<boolean>

let sink: Sink | null = null
let timer: ReturnType<typeof setInterval> | null = null
const FLUSH_EVERY_MS = 15_000

/** فقط از `installMessengerHooks` (برنامهٔ واقعی) صدا زده میشود. */
export function setCardTransferNoticeSink(next: Sink | null): void {
  sink = next
  if (timer) clearInterval(timer)
  timer = null
  if (next) {
    timer = setInterval(() => void flushCardTransferOutbox(), FLUSH_EVERY_MS)
    timer.unref?.()
  }
}

/** ارسال رخدادهای کارت‌به‌کارت در انتظار. بدون سینک هیچ‌کاری نمی‌کند. */
export async function flushCardTransferOutbox(): Promise<{ sent: number; failed: number; skipped: number } | null> {
  const current = sink
  if (!current) return null
  return flushNotifyOutbox({
    send: async (channel, payload) => {
      if (channel !== NOTIFY_CHANNEL_CARD_TRANSFER) return true
      try {
        return (await current(payload as CardTransferNotice)) !== false
      } catch {
        return false
      }
    }
  })
}

/** بعد از commit ثبت برگشت/تعویض — بدون پرتاب خطا، بدون انتظار. */
export function notifyCardTransferCreated(row: unknown): void {
  if (!row || !sink) return
  void flushCardTransferOutbox().catch((error) => console.error('[notify-outbox] flush failed', error))
}
