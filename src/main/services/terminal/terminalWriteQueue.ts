/**
 * طرح ۱۴۰۵ · دستهٔ ۱۰ (۴-۱۴۷ بند ۳ و ۷-۳) — صف یکتای نوشتن.
 *
 * یک صف برای همهٔ کارهای نوشتنیِ صندوق‌ها و صندوق اصلی و بکاپ، **فقط وقتی
 * دست‌کم یک صندوق فرعی وصل است**. بی صندوقِ وصل، رفتار امروز بدون هیچ تغییری
 * می‌ماند (بند ۱۸: تا صندوق فرعی تعریف نشود هیچ‌چیز عوض نمی‌شود).
 *
 * دلیل: درگاه صندوق فرعی نخستین درگاه نوشتنی روی شبکه است؛ بدون این صف،
 * فروشِ هم‌زمانِ صندوق کناری با نوشتنِ صندوق اصلی یا بکاپ روی SQLite به
 * «database is locked» می‌خورد. خطا در یک کار، صف را نمی‌شکند.
 */

type WriteTask = () => Promise<unknown>

let connected = 0
let tail: Promise<unknown> = Promise.resolve()

/** درگاه هنگام وصل/قطع شدن هر صندوق فرعی صدا می‌زند (مثبت/منفی). */
export function setTerminalConnected(delta: number): void {
  connected = Math.max(0, connected + delta)
}

export function terminalConnectedCount(): number {
  return connected
}

/** کارِ نوشتنی را در صورت فعال‌بودن صف، پشت سر بقیه می‌گذارد؛ وگرنه همان‌طور اجرا می‌کند. */
export function enqueueWrite<T>(task: WriteTask): Promise<T> {
  if (connected <= 0) return task() as Promise<T>
  const step = tail.then(task, task)
  tail = step.then(
    () => undefined,
    () => undefined
  )
  return step as Promise<T>
}
