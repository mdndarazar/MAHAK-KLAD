import { useCallback, useEffect, useMemo, useState } from 'react'
import { call, CH } from '../lib/api'
import { faDigits, toLatinDigits } from '@shared/jalali'

type MidnightState = {
  open: boolean
  closeDay: string | null
  deadlineAt: string | null
  remainingMs: number
}

const EMPTY: MidnightState = { open: false, closeDay: null, deadlineAt: null, remainingMs: 0 }

function toAmount(raw: string): number | null {
  const normalized = toLatinDigits(raw).replace(/[٬,\s]/g, '')
  if (!/^\d+$/.test(normalized)) return null
  const value = Number(normalized)
  return Number.isSafeInteger(value) && value >= 0 ? value : null
}

/**
 * The owner-approved midnight form is a true modal, not the existing shift-end
 * banner. It covers the work area until a manual count/skip or the 00:30 timeout.
 * Main enforces the matching sale gate independently of this renderer.
 */
export function MidnightCloseDialog() {
  const [state, setState] = useState<MidnightState>(EMPTY)
  const [amountText, setAmountText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const reload = useCallback(async () => {
    try { setState(await call<MidnightState>(CH.midnightCloseStatus, {})) }
    catch { /* Keep the current overlay state; never dismiss on a transient read error. */ }
  }, [])

  useEffect(() => {
    void reload()
    const poll = window.setInterval(() => { setNow(Date.now()); void reload() }, 1000)
    return () => window.clearInterval(poll)
  }, [reload])

  const remaining = useMemo(() => {
    if (!state.open || !state.deadlineAt) return 0
    return Math.max(0, new Date(state.deadlineAt).getTime() - now)
  }, [state, now])

  const submit = async () => {
    const amount = toAmount(amountText)
    if (amount == null) {
      setError('مبلغ صحیحِ صفر یا مثبت را به ریال وارد کنید؛ صفر را هم صریحاً بنویسید.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await call(CH.midnightCloseSubmit, { countedTotal: amount })
      setState(EMPTY)
      setAmountText('')
    } catch (e: any) {
      setError(e?.message || 'ثبت شمارش انجام نشد؛ دوباره تلاش کنید.')
      await reload()
    } finally { setBusy(false) }
  }

  const skip = async () => {
    setBusy(true)
    setError(null)
    try {
      await call(CH.midnightCloseSkip, {})
      setState(EMPTY)
      setAmountText('')
    } catch (e: any) {
      setError(e?.message || 'ردکردن فرم انجام نشد؛ دوباره تلاش کنید.')
      await reload()
    } finally { setBusy(false) }
  }

  if (!state.open) return null
  const minutes = Math.floor(remaining / 60_000)
  const seconds = Math.floor((remaining % 60_000) / 1000)

  return (
    <div className="fixed inset-0 z-[9999] grid place-items-center bg-slate-950/75 p-3" dir="rtl" role="presentation">
      <section
        className="w-full max-w-lg rounded-xl bg-white p-5 shadow-2xl ring-2 ring-amber-400"
        role="dialog"
        aria-modal="true"
        aria-labelledby="midnight-close-title"
        onKeyDown={(event) => { if (event.key === 'Escape') event.preventDefault() }}
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 id="midnight-close-title" className="text-xl font-black text-slate-900">شمارش و بستن روز قبل</h2>
            <p className="mt-1 text-sm text-slate-600">روز مالی {state.closeDay ?? '—'} · مهلت تا ساعت ۰۰:۳۰</p>
          </div>
          <div className="rounded-lg bg-amber-100 px-3 py-2 text-center font-bold text-amber-950" aria-live="polite">
            {faDigits(`${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`)}
          </div>
        </div>
        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-950">
          فروش تا تعیین‌تکلیف این فرم متوقف است. موجودی واقعیِ <b>نقد کشو + کارت‌خوان</b> را بشمارید و وارد کنید؛ عدد مرجع برای شمارش نمایش داده نمی‌شود.
          پس از ثبت مبلغ یا انتخاب «رد شو»، فرم بسته و فروش روز جدید آزاد می‌شود.
        </p>
        <label className="block text-sm font-bold text-slate-800" htmlFor="midnight-count-total">مجموع واقعی نقد کشو و کارت‌خوان (ریال)</label>
        <input
          id="midnight-count-total"
          className="input mt-1 w-full text-lg"
          type="text"
          inputMode="numeric"
          autoFocus
          dir="ltr"
          placeholder="۰"
          value={amountText}
          onChange={(event) => setAmountText(toLatinDigits(event.target.value).replace(/[^\d٬,\s]/g, ''))}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void submit() } }}
          disabled={busy}
        />
        {error ? <p className="mt-2 rounded bg-rose-50 p-2 text-sm font-bold text-rose-800" role="alert">{error}</p> : null}
        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button className="btn-primary py-3 text-base" onClick={() => void submit()} disabled={busy || toAmount(amountText) == null}>
            {busy ? 'در حال ثبت…' : 'ثبت شمارش و بستن روز'}
          </button>
          <button className="btn-secondary py-3 text-base" onClick={() => void skip()} disabled={busy}>
            رد شو (بدون PIN)
          </button>
        </div>
        <p className="mt-3 text-xs leading-5 text-slate-500">
          «رد شو» شمارش واقعی نیست و با علت جداگانه ثبت می‌شود. اگر تا پایان مهلت پاسخی نرسد، timeout با صفر فرضی ثبت می‌شود؛ این رویداد به معنی کسری قطعی یا بدهکاری فروشنده نیست.
        </p>
      </section>
    </div>
  )
}
