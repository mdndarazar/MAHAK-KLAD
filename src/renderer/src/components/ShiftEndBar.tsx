import { useCallback, useEffect, useState } from 'react'
import { call, CH } from '../lib/api'
import { faDigits } from '@shared/jalali'
import { shiftEndPhase, type ShiftEndPhaseKind } from '@shared/receipt'

type ShiftEndPayload = {
  phase: ShiftEndPhaseKind | null
  until: string | null
  mode: 'SINGLE_SHIFT' | 'MULTI_SHIFT'
  scheduledEndAt: string | null
  autoCloseAt: string | null
  freeOvertime: boolean
  title: string | null
} | null

const pad2 = (value: number) => String(value).padStart(2, '0')

/**
 * ۴-۲۲ — نوار قرمز تایمردار پایان شیفت زیر نوار بالا، در همهٔ بخش‌ها.
 * فقط نمایش است: بدون مبلغ، بدون قفل، هیچ فروش یا کاری را متوقف نمی‌کند.
 * وضعیت صندوق هر ۳۰ ثانیه خوانده می‌شود؛ شمارش معکوس با ساعت ثانیه‌ای والد
 * (Shell) و با همان تابع خالص `shiftEndPhase` بازمحاسبه می‌شود تا گذار فازها
 * دقیقه‌ای عقب نیفتد.
 */
export function ShiftEndBar({ now }: { now: Date }) {
  const [payload, setPayload] = useState<ShiftEndPayload>(null)

  const reload = useCallback(() => {
    call<{ shiftEnd: ShiftEndPayload }>(CH.custodyStatus, {})
      .then((status) => setPayload(status?.shiftEnd ?? null))
      .catch(() => setPayload(null))
  }, [])

  useEffect(() => {
    void reload()
    const timer = window.setInterval(() => void reload(), 30_000)
    return () => window.clearInterval(timer)
  }, [reload])

  if (!payload) return null
  const phase = shiftEndPhase({
    now,
    mode: payload.mode,
    scheduledEndAt: payload.scheduledEndAt,
    autoCloseAt: payload.autoCloseAt,
    freeOvertime: payload.freeOvertime
  })
  if (!phase) return null

  const remainMs = Math.max(0, phase.until.getTime() - now.getTime())
  const remainMin = Math.ceil(remainMs / 60_000)
  const mm = Math.floor(remainMs / 60_000)
  const ss = Math.floor((remainMs % 60_000) / 1000)
  const title = payload.title || 'شیفت'

  if (phase.kind === 'FREE_OVERTIME') {
    // خط آرام، نه قرمز (۴-۱۷ — اضافه‌کاری آزادِ شیفتِ آخر).
    const until = phase.until
    const hhmm = faDigits(`${pad2(until.getHours())}:${pad2(until.getMinutes())}`)
    return (
      <div className="bg-emerald-50 border-b border-emerald-200 text-emerald-800 text-center text-xs font-bold py-1 px-3" dir="rtl">
        اضافه‌کاری تا شروع شیفت اول ({hhmm})
      </div>
    )
  }

  const text =
    phase.kind === 'ENDING_SOON'
      ? `⏰ ${faDigits(`${mm}:${pad2(ss)}`)} تا پایان «${title}» · وقت آماده شدن برای تحویل یا بستن صندوق`
      : phase.kind === 'WAITING'
        ? `⏳ منتظر تحویل‌گیرنده · ${faDigits(remainMin)} دقیقه تا بسته شدن خودکار صندوق`
        : `⏰ ${faDigits(`${mm}:${pad2(ss)}`)} تا ساعت ۲۴ · صندوق بسته می‌شود؛ اگر بعد از ۲۴ کار می‌کنید، پیش از ۲۴ «بستن نهایی» را بزنید و بعد از ۲۴ دوباره باز کنید`

  return (
    <div
      className="bg-rose-600 text-white text-center text-xs sm:text-sm font-bold py-1.5 px-3 shadow-sm"
      dir="rtl"
      role="status"
      aria-live="polite"
    >
      {text}
    </div>
  )
}
