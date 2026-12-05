import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { call, CH } from '../lib/api'
import { requestOpenPayments } from '../lib/openPayments'
import { faDigits } from '@shared/jalali'

interface DebtReminderChip {
  key: string
  kind: 'nasiyeh' | 'chequePending' | 'chequeBounced'
  invoiceId: number
  text: string
  amount: number
  dueJalali: string | null
}

interface DebtReminderView {
  items: DebtReminderChip[]
  hours: number
}

/** سقف چیپ‌های هم‌زمان؛ بیشتر ⇐ «+N مورد دیگر» با فهرست کامل (۴-۸۳). */
const MAX_CHIPS = 4

/**
 * ردیف چیپ‌های یادآوری زیر نوار بالا (جای نوار قرمز کهنه):
 *   📒 نسیهٔ موعدرسیده · 🧾 چک در جریانِ سررسیدشده · 🧾 چک برگشتیِ پرداخت‌نشده.
 * ✕ فقط همان چیپ را می‌بندد (شیفت بعد یا N ساعت بعد برمی‌گردد)؛ کلیک روی چیپ
 * پنجرهٔ «پرداختی‌ها / اقساط» همان فاکتور را در گزارشات باز می‌کند.
 * قفل نمی‌کند. پول و بدهی دست نمی‌خورد.
 */
export function DebtReminderBanner() {
  const [view, setView] = useState<DebtReminderView | null>(null)
  const [showAll, setShowAll] = useState(false)
  const nav = useNavigate()

  const reload = useCallback(() => {
    call<DebtReminderView>(CH.debtReminderDue)
      .then(setView)
      .catch(() => setView(null))
  }, [])

  useEffect(() => {
    reload()
    const t = setInterval(reload, 60_000)
    return () => clearInterval(t)
  }, [reload])

  const close = async (key: string) => {
    try {
      const next = await call<DebtReminderView>(CH.debtReminderDismiss, { itemKey: key })
      setView(next)
    } catch {
      reload()
    }
  }

  const openInvoice = (invoiceId: number) => {
    requestOpenPayments(invoiceId)
    nav('/sales-reports')
  }

  const items = view?.items ?? []
  if (!items.length) return null
  const shown = items.slice(0, MAX_CHIPS)
  const rest = items.slice(MAX_CHIPS)

  const chip = (c: DebtReminderChip, withClose: boolean) => (
    <span
      key={c.key}
      className="inline-flex items-center gap-1 max-w-full rounded-full border border-amber-400 bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-950 cursor-pointer hover:bg-amber-200"
      onClick={() => openInvoice(c.invoiceId)}
      title="باز کردن پنجرهٔ پرداختی‌های این فاکتور"
    >
      <span className="truncate">{c.text}</span>
      {withClose ? (
        <button
          type="button"
          className="shrink-0 text-rose-700 hover:text-rose-900 px-0.5"
          title={`بستن این مورد (تا شیفت بعد یا ${faDigits(view?.hours ?? 4)} ساعت بعد)`}
          onClick={(e) => {
            e.stopPropagation()
            void close(c.key)
          }}
        >
          ✕
        </button>
      ) : null}
    </span>
  )

  return (
    <div className="bg-amber-50 border-b border-amber-300 px-2 py-1 flex flex-wrap items-center gap-1 text-amber-950" aria-live="polite">
      <span className="kbd shrink-0">یادآوری:</span>
      {shown.map((c) => chip(c, true))}
      {rest.length ? (
        <button
          type="button"
          className="rounded-full border border-amber-500 bg-amber-200 px-2 py-0.5 text-[11px] font-bold hover:bg-amber-300"
          onClick={() => setShowAll((v) => !v)}
        >
          +{faDigits(rest.length)} مورد دیگر
        </button>
      ) : null}
      {showAll && rest.length ? (
        <div className="w-full flex flex-wrap items-center gap-1 border-t border-amber-200 pt-1">
          {rest.map((c) => chip(c, true))}
        </div>
      ) : null}
    </div>
  )
}
