/**
 * طرح صندوق فرعی §۵ — تحویل امن درخواست به صندوق اصلی.
 *
 * مسیر مسئول صندوق اصلی برای درخواستی که به هر دلیل از صندوق فرعی به Main نرسیده یا
 * پاسخش گم شده است. تمام اثر مالی از همان `dispatch` (= مسیر واقعی ثبت) می‌آید؛ این
 * تابع خودش هیچ سند یا موجودی‌ای نمی‌نویسد.
 *
 *  ۱) دفتر همان (صندوق، کلید) را دارد و COMMITTED ⇒ همان نتیجه؛ ثبت دوم نیست.
 *  ۲) دفتر دارد و PENDING ⇒ ادامه با **payload ذخیره‌شدهٔ همان درخواست** (نه ورودی دوباره)؛
 *     تعارض محتوا رخ نمی‌دهد و کلید نو ساخته نمی‌شود.
 *  ۳) دفتر ندارد ⇒ تملک (takeover): با payloadِ داده‌شده توسط مسئول اجرا می‌شود و با همان
 *     کلید ثبت می‌شود. درخواست دیررسِ صندوق فرعی با همان کلید:
 *       - اگر محتوایش یکی است ⇒ همان نتیجه (حتی اگر دفتر جا افتاده باشد، idempotency سند
 *         با `saleRequestKey` جلوی فاکتور دوم را می‌گیرد)،
 *       - اگر متفاوت است ⇒ IDEMPOTENCY_MISMATCH و هیچ اثر دومی.
 *
 * کد نمایشی/QR فقط شناسهٔ درخواست را می‌آورد؛ مجوز پرداخت یا تغییر سند نیست و قواعد عادی
 * Main در `dispatch` دوباره اجرا می‌شوند.
 */
import { getTerminalOperation } from './terminalOperationLedger'

export const HANDOFF_WRITE_CHANNELS = ['sale:create', 'sale:return', 'sale:exchange:create'] as const

export type HandoffOutcome =
  | { status: 'COMMITTED'; takenOver: false; result: unknown }
  | { status: 'RESUMED'; takenOver: false; result: unknown }
  | { status: 'TAKEN_OVER'; takenOver: true; result: unknown }

export async function handoffTerminalWrite(input: {
  terminalNumber: number
  requestKey: string
  channel: string
  payload?: unknown
  dispatch: (channel: string, payload: unknown, terminalNumber: number, requestKey: string) => Promise<unknown>
}): Promise<HandoffOutcome> {
  const { terminalNumber, dispatch } = input
  const requestKey = String(input.requestKey ?? '').trim().toLowerCase()
  if (!Number.isSafeInteger(terminalNumber) || terminalNumber < 1) throw new Error('شمارهٔ صندوق معتبر نیست.')
  if (!/^[0-9a-f]{64}$/.test(requestKey)) throw new Error('کد پیگیری معتبر نیست.')

  const op = await getTerminalOperation(terminalNumber, requestKey)
  if (op) {
    if (op.status === 'COMMITTED') return { status: 'COMMITTED', takenOver: false, result: op.result }
    const result = await dispatch(op.channel, op.payload, terminalNumber, requestKey)
    return { status: 'RESUMED', takenOver: false, result }
  }

  if (!HANDOFF_WRITE_CHANNELS.includes(input.channel as (typeof HANDOFF_WRITE_CHANNELS)[number])) {
    throw new Error('این نوع درخواست قابل تحویل نیست.')
  }
  if (input.payload == null || typeof input.payload !== 'object' || Array.isArray(input.payload)) {
    throw new Error('درخواستی با این کد در دفتر Main نیست؛ برای تحویل، اقلام درخواست لازم است.')
  }
  const result = await dispatch(input.channel, input.payload, terminalNumber, requestKey)
  return { status: 'TAKEN_OVER', takenOver: true, result }
}
