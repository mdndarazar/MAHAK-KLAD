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
export async function dispatchTerminal(
  channel: string,
  payload: unknown,
  terminalNumber?: number | null
): Promise<any> {
  const kind = terminalChannelKind(channel)
  if (!kind) throw new Error(`کانال ناشناخته: ${channel}`)
  const handler = handlers.get(channel)
  if (!handler) throw new Error(`کانال ثبت‌نشده: ${channel}`)
  const run = (): Promise<any> | any =>
    runWithTerminalNumber(terminalNumber, () => handler(payload))
  return kind === 'write' ? await enqueueWrite(run) : await run()
}
