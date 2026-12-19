import { useEffect, useState } from 'react'
import { call, CH } from '../lib/api'
import type { DebtorSmsPreview } from '@shared/types'

interface Props {
  open: boolean
  title: string
  /** فاکتورِ بدهی */
  invoiceId: number
  /** receipt = رسید پرداخت (با paymentId)؛ reminder = یادآوری */
  kind: 'reminder' | 'receipt'
  paymentId?: number
  onClose: () => void
  /** بعد از ارسالِ موفق (پاسخِ واقعی از سرور، نه «بسته شد») */
  onSent?: () => void
}

/**
 * دفتر آزمون ۴-۸۹ — پنجرهٔ «پیش‌نمایش پیامک»: متن نهایی را نشان می‌دهد
 * (همان چیزی که دکمه می‌فرستد) و فقط با تأیید کاربر ارسال می‌شود. اگر
 * قابل ارسال نباشد (تلفن/قالب/ماژول)، فقط خط دلیل فارسی نشان می‌دهد.
 */
export default function SmsPreviewDialog({ open, title, invoiceId, kind, paymentId, onClose, onSent }: Props) {
  const [preview, setPreview] = useState<DebtorSmsPreview | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [detail, setDetail] = useState('')

  useEffect(() => {
    if (!open) {
      setPreview(null)
      setLoading(true)
      setBusy(false)
      setError('')
      setDetail('')
      return
    }
    let alive = true
    setLoading(true)
    setError('')
    setDetail('')
    void (async () => {
      try {
        const p = await call<DebtorSmsPreview>(CH.debtorSms, { mode: 'preview', invoiceId, kind, paymentId })
        if (alive) setPreview(p)
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [open, invoiceId, kind, paymentId])

  if (!open) return null

  async function sendNow() {
    setBusy(true)
    setError('')
    setDetail('')
    try {
      const body = String(preview?.body ?? '').trim()
      const res = await call<{ queued: boolean; detail: string }>(CH.debtorSms, {
        mode: 'send',
        invoiceId,
        kind,
        paymentId,
        body
      })
      setDetail(res?.detail ?? '')
      if (res?.queued) onSent?.()
      if (res?.queued) onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => (busy ? undefined : onClose())}>
      <div
        className="bg-white rounded-lg shadow-lg w-full max-w-lg p-4 space-y-3"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <div className="flex items-center justify-between">
          <div className="font-bold">{title}</div>
          <button className="text-slate-500 hover:text-slate-800" onClick={onClose} disabled={busy} aria-label="بستن">
            ✕
          </button>
        </div>

        <div className="text-xs text-slate-500">
          متنِ زیر همان چیزی است که ارسال خواهد شد؛ پیش از فشردن «ارسال» کامل بخوانید.
        </div>

        {loading ? (
          <div className="text-sm text-slate-500 py-4 text-center">در حال ساخت متن…</div>
        ) : !preview?.sendable ? (
          <div className="bg-amber-50 border border-amber-300 rounded p-3 text-sm">
            <div className="font-bold text-amber-800 mb-1">ارسال در دسترس نیست</div>
            <div>{preview?.reason || error || 'دلیلی ثبت نشد.'}</div>
          </div>
        ) : (
          <>
            <div className="bg-slate-50 border rounded p-3 text-sm whitespace-pre-wrap leading-7" data-testid="sms-preview-body">
              {preview.body}
            </div>
            <div className="text-xs text-slate-500" dir="ltr" style={{ textAlign: 'right' }}>
              {preview.phone}
            </div>
          </>
        )}

        {error ? <div className="text-xs text-red-700">{error}</div> : null}
        {detail ? <div className="text-xs text-slate-600">{detail}</div> : null}

        <div className="flex items-center gap-2 justify-end">
          <button className="btn" onClick={onClose} disabled={busy}>
            انصراف
          </button>
          <button
            className="btn btn-primary"
            onClick={() => void sendNow()}
            disabled={busy || loading || !preview?.sendable || !String(preview?.body ?? '').trim()}
          >
            {busy ? 'در صف…' : 'ارسال'}
          </button>
        </div>
      </div>
    </div>
  )
}
