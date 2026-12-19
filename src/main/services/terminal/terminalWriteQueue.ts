/**
 * طرح ۱۴۰۵ · دستهٔ ۱۰ (۴-۱۴۷ بند ۳ و ۷-۳) — صف یکتای نوشتن.
 *
 * صف FIFO فقط وقتی صندوق فرعی وصل است. قیدهای یکتای پایگاه‌داده و idempotency
 * دامنه‌ای مرجع نهایی‌اند؛ صف فقط ترتیب و فشار SQLite را مدیریت می‌کند.
 */
import { performance } from 'node:perf_hooks'

type WriteTask = () => Promise<unknown>

let connected = 0
let tail: Promise<unknown> = Promise.resolve()
let waiting = 0
let inFlight = 0
const SAMPLE_LIMIT = 512
const queueWaitSamples: number[] = []
const executionSamples: number[] = []
const remember = (target: number[], value: number): void => {
  target.push(Math.max(0, value))
  if (target.length > SAMPLE_LIMIT) target.shift()
}
const percentile = (rows: number[], p: number): number => {
  if (!rows.length) return 0
  const sorted = [...rows].sort((a, b) => a - b)
  return Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] * 100) / 100
}

/** درگاه هنگام وصل/قطع شدن هر صندوق فرعی صدا می‌زند (مثبت/منفی). */
export function setTerminalConnected(delta: number): void {
  connected = Math.max(0, connected + delta)
}

export function terminalConnectedCount(): number {
  return connected
}

/** مانیتورینگ کم‌هزینهٔ حلقه‌ای؛ فقط زمان‌ها ذخیره می‌شوند، نه payload یا دادهٔ مالی. */
export function terminalWriteQueueMetrics(): {
  connected: number
  waiting: number
  inFlight: number
  samples: number
  queueWaitMs: { p50: number; p95: number; max: number }
  executionMs: { p50: number; p95: number; max: number }
} {
  const maximum = (rows: number[]) => rows.length ? Math.round(Math.max(...rows) * 100) / 100 : 0
  return {
    connected,
    waiting,
    inFlight,
    samples: executionSamples.length,
    queueWaitMs: { p50: percentile(queueWaitSamples, 0.5), p95: percentile(queueWaitSamples, 0.95), max: maximum(queueWaitSamples) },
    executionMs: { p50: percentile(executionSamples, 0.5), p95: percentile(executionSamples, 0.95), max: maximum(executionSamples) }
  }
}

/** کار نوشتنی را در صورت فعال‌بودن صف پشت سر بقیه می‌گذارد؛ شکست صف را نمی‌شکند. */
export function enqueueWrite<T>(task: WriteTask): Promise<T> {
  const queuedAt = performance.now()
  waiting += 1
  const run = async (): Promise<T> => {
    waiting = Math.max(0, waiting - 1)
    const startedAt = performance.now()
    remember(queueWaitSamples, startedAt - queuedAt)
    inFlight += 1
    try {
      return await task() as T
    } finally {
      inFlight = Math.max(0, inFlight - 1)
      remember(executionSamples, performance.now() - startedAt)
    }
  }
  // همیشه سریال: ترتیب نوشتن نباید به شمارندهٔ «وصل‌بودن» صندوق‌ها وابسته باشد؛
  // درخواست اولِ یک صندوق پیش از به‌روزشدن شمارنده هم باید پشت صف بایستد.
  const step = tail.then(run, run)
  tail = step.then(() => undefined, () => undefined)
  return step
}
