/**
 * طرح ۱۴۰۵ · دستهٔ ۱۰ (۴-۱۴۳ و ۷-۴) — «فرستندهٔ مجازی» صندوق فرعی.
 *
 * صندوق فرعی کانال‌های IPCِ خودش را دارد؛ دروازه (پردازندهٔ درخواست شبکه)
 * بعد از allowlist، همان کانال را به **همان دسته‌کاری که IPC اصلی ثبت کرده**
 * می‌سپارد. یعنی فروشِ صندوق کناری دقیقاً همان مسیر، همان قفل‌ها، همان قواعد
 * و همان «جمعِ گزارش‌ها» را می‌بیند که صندوق اصلی (۴-۱۴۳/۷-۴).
 *
 * کانال‌های نوشتنِ این فرستنده از صفِ یکتای نوشتن (terminalWriteQueue) عبور
 * می‌کنند تا با نوشتنِ صندوق اصلی یا بکاپ قفلِ SQLite درنیفتد.
 */
import { enqueueWrite } from './terminalWriteQueue'
import { terminalChannelKind } from './terminalAllowlist'
import { runWithTerminalNumber } from '../locks/callContext'
import { runTerminalOperation } from './terminalOperationLedger'

export type TerminalHandler = (payload: any) => Promise<any> | any

const handlers = new Map<string, TerminalHandler>()

/** ipc/index همین تابع‌ها را برای IPC اصلی ثبت کرده؛ اینجا فقط برای دروازه نگه می‌داریم. */
export function registerTerminalChannel(channel: string, handler: TerminalHandler): void {
  handlers.set(channel, handler)
}

export function unregisterTerminalChannel(channel: string): void {
  handlers.delete(channel)
}

export function terminalHandlerChannels(): string[] {
  return [...handlers.keys()]
}

/**
 * `terminalNumber` — شمارهٔ صندوقِ فرستنده (۴-۱۴۳ — برچسب صندوق روی اسناد و
 * پیام ربات): داخل بافتِ اجرا می‌نشیند تا هر ردیفِ AuditLogِ همین فراخوانی
 * خطِ ثابت `صندوق: N` بگیرد.
 */
const TERMINAL_ACTOR_CHANNELS = new Set(['sale:create', 'sale:return', 'sale:exchange:create'])

/** کارمند نشست بازِ Main (همان منبعی که صندوق اصلی استفاده می‌کند). */
export async function mainActorForTerminal(): Promise<number | null> {
  const { shiftService } = await import('../ShiftService')
  const id = await shiftService.currentStaffId()
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? id : null
}

export async function dispatchTerminal(
  channel: string,
  payload: unknown,
  terminalNumber?: number | null,
  requestKey?: string | null
): Promise<any> {
  const kind = terminalChannelKind(channel)
  if (!kind) throw new Error(`کانال ناشناخته: ${channel}`)
  const handler = handlers.get(channel)
  if (!handler) throw new Error(`کانال ثبت‌نشده: ${channel}`)
  let forwardedPayload = payload
  // §۶ طرح: مسئول فروش/برگشت/تعویض صندوق فرعی از **Main** خوانده می‌شود، نه از payload.
  // کارمند اعلامی صندوق فرعی هرگز ذخیره نمی‌شود؛ اگر شیفت بازی در Main نباشد null (نامشخص) می‌ماند.
  if (kind === 'write' && TERMINAL_ACTOR_CHANNELS.has(channel) && payload && typeof payload === 'object' && !Array.isArray(payload)) {
    forwardedPayload = { ...(payload as Record<string, unknown>), userId: await mainActorForTerminal() }
  }
  // A request key is accepted only from the authenticated /call envelope, never
  // from renderer-controlled business payload. Domain services persist it in
  // the same transaction as the invoice/return/exchange effects.
  if (
    kind === 'write' &&
    typeof requestKey === 'string' && /^[0-9a-f]{64}$/i.test(requestKey) &&
    typeof terminalNumber === 'number' && Number.isSafeInteger(terminalNumber) && terminalNumber > 0 &&
    payload && typeof payload === 'object' && !Array.isArray(payload)
  ) {
    const scopedKey = `terminal-${terminalNumber}-${requestKey.toLowerCase()}`
    const body = forwardedPayload as Record<string, unknown>
    if (channel === 'sale:create') forwardedPayload = { ...body, saleRequestIdempotencyKey: scopedKey }
    else if (channel === 'sale:return') forwardedPayload = { ...body, requestIdempotencyKey: scopedKey }
    else if (channel === 'sale:exchange:create') forwardedPayload = { ...body, requestIdempotencyKey: scopedKey }
  }
  const run = (operationPayload: unknown = forwardedPayload): Promise<any> | any =>
    runWithTerminalNumber(terminalNumber, () => handler(operationPayload))
  if (kind !== 'write') return await run()
  return await enqueueWrite(() => {
    if (
      typeof requestKey === 'string' && /^[0-9a-f]{64}$/i.test(requestKey) &&
      typeof terminalNumber === 'number' && Number.isSafeInteger(terminalNumber) && terminalNumber > 0
    ) {
      return runTerminalOperation({
        terminalNumber,
        requestKey: requestKey.toLowerCase(),
        channel,
        payload: forwardedPayload,
        execute: (persistedPayload) => run(persistedPayload)
      })
    }
    return run()
  })
}
