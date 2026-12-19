/**
 * طرح صندوق فرعی · معیار ۱۴ — پمپ چاپ در صندوق مبدأ.
 *
 * هر چند ثانیه کارهای چاپ در انتظار همین صندوق را از Main می‌خواند، سند را روی
 * چاپگر محلیِ همین دستگاه چاپ می‌کند و سپس تأیید (ack) می‌فرستد.
 *
 * قواعد:
 *  - یک کار فقط وقتی تأیید می‌شود که همهٔ نسخه‌هایش چاپ شده باشند.
 *  - اگر چاپ انجام شد ولی تأیید به Main نرسید، کار دوباره چاپ نمی‌شود؛ فقط تأیید دوباره فرستاده می‌شود.
 *  - نسخه‌هایی که پیش‌تر چاپ شده‌اند در تلاش بعدی تکرار نمی‌شوند.
 *  - چاپ خراب فقط همان کار را عقب می‌اندازد؛ بقیهٔ کارها و فروش‌ها متوقف نمی‌شوند.
 *
 * یادداشت: وضعیت «چاپ‌شده ولی تأییدنشده» در حافظه است؛ اگر فرایند بین چاپ و تأیید
 * Restart شود، ممکن است یک نسخه دوبار روی کاغذ برود. این گزارش‌شده و پذیرفته‌شده است
 * (بازچاپ همان سند است، نه سند یا اعتبار تازه).
 */

export interface PrintPumpJob {
  jobId: number
  creditId: number
  copies: number
  html: string | null
  error: string | null
}

export interface PrintPumpDeps {
  call: (channel: string, payload: unknown) => Promise<any>
  printHtml: (html: string) => Promise<void>
  log?: (message: string, error?: unknown) => void
  ackAttempts?: number
}

export interface PrintPump {
  tick(): Promise<{ printed: number; acked: number; failed: number }>
  start(intervalMs: number): void
  stop(): void
}

export function createTerminalPrintPump(deps: PrintPumpDeps): PrintPump {
  const log = deps.log ?? ((m, e) => console.error(`[print-pump] ${m}`, e ?? ''))
  const ackAttempts = Math.max(1, deps.ackAttempts ?? 3)
  /** jobId → نسخه‌هایی که با موفقیت چاپ شده‌اند */
  const copiesDone = new Map<number, number>()
  /** کارهایی که کاملاً چاپ شده‌اند و فقط تأیید‌شان مانده */
  const printedAwaitingAck = new Set<number>()
  let running = false
  let timer: ReturnType<typeof setInterval> | null = null

  async function ack(jobId: number): Promise<boolean> {
    for (let i = 0; i < ackAttempts; i++) {
      try {
        await deps.call('print:job:ack', { jobId })
        return true
      } catch (error) {
        log(`تأیید کار ${jobId} ناموفق بود (تلاش ${i + 1})`, error)
      }
    }
    return false
  }

  async function tick() {
    const out = { printed: 0, acked: 0, failed: 0 }
    if (running) return out
    running = true
    try {
      const res = await deps.call('print:jobs:pending', {})
      const jobs: PrintPumpJob[] = Array.isArray(res?.jobs) ? res.jobs : []
      for (const job of jobs) {
        const jobId = Number(job.jobId)
        if (printedAwaitingAck.has(jobId)) {
          if (await ack(jobId)) {
            printedAwaitingAck.delete(jobId)
            copiesDone.delete(jobId)
            out.acked++
          } else out.failed++
          continue
        }
        if (!job.html) {
          out.failed++
          continue
        }
        const total = Math.max(1, Number(job.copies) || 1)
        let done = copiesDone.get(jobId) ?? 0
        try {
          while (done < total) {
            await deps.printHtml(job.html)
            done++
            copiesDone.set(jobId, done)
            out.printed++
          }
        } catch (error) {
          log(`چاپ کار ${jobId} ناموفق بود؛ دوباره تلاش می‌شود`, error)
          out.failed++
          continue
        }
        printedAwaitingAck.add(jobId)
        if (await ack(jobId)) {
          printedAwaitingAck.delete(jobId)
          copiesDone.delete(jobId)
          out.acked++
        } else out.failed++
      }
    } catch (error) {
      log('خواندن صف چاپ ناموفق بود', error)
      out.failed++
    } finally {
      running = false
    }
    return out
  }

  return {
    tick,
    start(intervalMs: number) {
      if (timer) return
      timer = setInterval(() => void tick(), intervalMs)
    },
    stop() {
      if (timer) clearInterval(timer)
      timer = null
    }
  }
}
