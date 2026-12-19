/**
 * طرح صندوق فرعی §۷ — outbox اعلان پیام‌رسان (بله/تلگرام).
 *
 * قواعد:
 *  - رخداد در **همان تراکنش** سند ثبت می‌شود (rollback سند ⇒ rollback رخداد)، پس
 *    اعلانی برای سندی که ثبت نشده هرگز ساخته نمی‌شود.
 *  - ارسال بعد از commit و خارج از تراکنش/صف نوشتن انجام می‌شود؛ خطای بات هرگز
 *    فروش/برگشت را معطل یا خراب نمی‌کند.
 *  - `eventKey` یکتاست: دو بار ثبت همان رخداد یک ردیف می‌سازد.
 *  - هر تلاش ادعا (claim) با lease انجام می‌شود؛ اگر فرایند وسط ارسال crash کند،
 *    بعد از پایان lease همان رخداد دوباره ارسال می‌شود (at-least-once؛ شماره‌ی سند در متن
 *    پیام تکرار را برای گیرنده قابل تشخیص می‌کند).
 *  - رخدادِ بیش از ۲۴ ساعت معطل، ارسال نمی‌شود و SKIPPED می‌شود (پیام کهنه دیرهنگام نمی‌رسد).
 */
import { prisma } from '../../db/client'

export const NOTIFY_STATUS = { PENDING: 'PENDING', SENDING: 'SENDING', SENT: 'SENT', SKIPPED: 'SKIPPED' } as const
export const NOTIFY_CHANNEL_CARD_TRANSFER = 'CARD_TRANSFER'
export const NOTIFY_LEASE_MS = 5 * 60_000
export const NOTIFY_EXPIRE_MS = 24 * 3600_000
const BACKOFF_BASE_MS = 5_000
const BACKOFF_MAX_MS = 10 * 60_000

export interface NotifyEnqueueInput {
  eventKey: string
  channel: string
  payload: unknown
  now?: Date
}

/** با همان `client` تراکنشی صدا زده می‌شود که سند را می‌نویسد. */
export async function enqueueNotify(client: any, input: NotifyEnqueueInput) {
  const now = input.now ?? new Date()
  return client.terminalNotifyOutbox.create({
    data: {
      eventKey: input.eventKey,
      channel: input.channel,
      payloadJson: JSON.stringify(input.payload ?? null),
      status: NOTIFY_STATUS.PENDING,
      attempts: 0,
      nextAttemptAt: now
    }
  })
}

export interface FlushResult {
  sent: number
  failed: number
  skipped: number
}

/**
 * ارسال رخدادهای در انتظار. `send` باید `true` برگرداند تا رخداد SENT شود؛
 * `false` یا پرتاب ⇒ تلاش بعدی با backoff نمایی.
 */
export async function flushNotifyOutbox(opts: {
  send: (channel: string, payload: any) => Promise<boolean>
  now?: Date
  limit?: number
}): Promise<FlushResult> {
  const now = opts.now ?? new Date()
  const out: FlushResult = { sent: 0, failed: 0, skipped: 0 }
  const rows: any[] = await (prisma as any).terminalNotifyOutbox.findMany({
    where: { status: { in: [NOTIFY_STATUS.PENDING, NOTIFY_STATUS.SENDING] }, nextAttemptAt: { lte: now } },
    orderBy: { id: 'asc' },
    take: opts.limit ?? 20
  })
  for (const row of rows) {
    const createdAt = new Date(row.createdAt).getTime()
    if (now.getTime() - createdAt > NOTIFY_EXPIRE_MS) {
      await (prisma as any).terminalNotifyOutbox.updateMany({
        where: { id: row.id, status: row.status },
        data: { status: NOTIFY_STATUS.SKIPPED, lastError: 'expired (>24h)' }
      })
      out.skipped++
      continue
    }
    // ادعا: فقط اگر هنوز همان وضعیت/تلاش است (رقابت دو فلاش).
    const claimed = await (prisma as any).terminalNotifyOutbox.updateMany({
      where: { id: row.id, status: row.status, attempts: row.attempts },
      data: {
        status: NOTIFY_STATUS.SENDING,
        attempts: row.attempts + 1,
        nextAttemptAt: new Date(now.getTime() + NOTIFY_LEASE_MS)
      }
    })
    if (claimed.count !== 1) continue
    try {
      const ok = await opts.send(row.channel, JSON.parse(row.payloadJson))
      if (!ok) throw new Error('ارسال برگشت ناموفق داد')
      await (prisma as any).terminalNotifyOutbox.updateMany({
        where: { id: row.id, status: NOTIFY_STATUS.SENDING },
        data: { status: NOTIFY_STATUS.SENT, sentAt: now, lastError: null }
      })
      out.sent++
    } catch (error: any) {
      const attempt = row.attempts + 1
      const backoff = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.min(attempt, 20))
      await (prisma as any).terminalNotifyOutbox.updateMany({
        where: { id: row.id, status: NOTIFY_STATUS.SENDING },
        data: {
          status: NOTIFY_STATUS.PENDING,
          nextAttemptAt: new Date(now.getTime() + backoff),
          lastError: String(error?.message ?? error).slice(0, 500)
        }
      })
      out.failed++
    }
  }
  return out
}
