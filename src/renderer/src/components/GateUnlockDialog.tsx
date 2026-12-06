import { useEffect, useState } from 'react'
import Modal from './Modal'
import PasswordField from './PasswordField'
import { RemoteRequestBox } from './RemoteRequestBox'
import OneTimeCodeBox from './OneTimeCodeBox'
import { call, CH, GATE_REQUIRED_EVENT } from '../lib/api'
import { useManagerSession } from '../hooks/useManagerSession'
import { gateEntry } from '@shared/gateCatalog'
import { gatePasswordHint } from '@shared/panels'
import type { PanelAuthState } from '@shared/types'
import { faDigits } from '@shared/jalali'

/**
 * ===========================================================================
 * طرح ۱۴۰۵ §۳-۷ — پنجرهٔ سراسری «باز کردن قفل این کار» (یک بار در `Shell.tsx`).
 *
 * وقتی دروازهٔ main با کد `GATE_REQUIRED:<شناسه>` رد می‌کند، `lib/api.ts` رویداد سراسری می‌فرستد و این پنجره
 * نام فارسی کار یا قسمت را نشان می‌دهد، با این راه‌ها:
 *   ۱) «رمز»: رمز مدیر، یا رمز دوم/سوم همان کلید. برای «قفل کار» یک بلیت یک‌بار برای همین پنجره می‌سازد
 *      (رمز دوم/سوم هر بار تایپ می‌شود)؛ برای «قسمت» نشست همان قسمت. تلاش اشتباه روی همان کلید شمرده می‌شود.
 *   ۲) «کد یک‌بارمصرف» (§۳-۱۵): برای کار فقط کد «حساس» (یک بار)؛ برای قسمت طبق ردهٔ آن.
 *   ۳) «درخواست مجوز از مدیر (راه دور)»: همان `RemoteRequestBox`، با شناسهٔ کار یا کلید قسمت.
 *   ۴) «بستن».
 * هیچ صفحهٔ کاری برای دکمه‌های کد و مجوز ویرایش نمی‌شود. کارِ «قفل خاموش» هرگز این پنجره را نمی‌بیند.
 * دفتر آزمون ۴-۸۱: نوشتهٔ «با رمز کدام بخش» از `gatePasswordHint` (کاتالوگ، `panels.ts` و وضعیت فقط‌خواندنی رمزهای دوم و
 * سوم از `managerPanelInfo`، همان پرسش `ManagerGate`) ساخته می‌شود؛ نام ماژول مادر یا رمز جدای همان کار را می‌گوید.
 * ===========================================================================
 */
type GateRequest = { id: string; message: string }

/**
 * ۴-۱۱۳ — پس از باز شدنِ پنجرهٔ «کار در دورهٔ بسته‌شده» با هر راهی، همین رویداد
 * دلیلِ یک‌بار نوشته‌شده و روش باز شدن را به صفحهٔ کار می‌رساند تا «ثبت» دوباره
 * همان ویرایش با همان دلیل برود (نام ثابت در هر سه فایلِ شنونده).
 */
const GATE_REASON_EVENT = 'mahak-gate-reason'
/** قفل‌هایی که کادر دلیل در همین پنجره اجباری است (۴-۱۱۳ بند ۴). */
const REASON_REQUIRED_GATES = new Set(['period.closed-entry'])

export default function GateUnlockDialog() {
  const { unlockPanel } = useManagerSession()
  const [request, setRequest] = useState<GateRequest | null>(null)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  /** ۴-۱۱۳ — دلیلِ یک‌بار در همین پنجره؛ بین همهٔ راه‌ها مشترک است. */
  const [reason, setReason] = useState('')
  /** دفتر آزمون ۴-۸۱: کلیدهایی که رمز دوم یا سوم دارند (فقط برای نوشتهٔ پنجره) */
  const [ownKeys, setOwnKeys] = useState<ReadonlySet<string>>(() => new Set())

  useEffect(() => {
    const onRequired = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: unknown; message?: unknown }>).detail
      const entry = gateEntry(detail?.id)
      if (!entry || entry.category === 1) return
      setRequest({ id: entry.id, message: typeof detail?.message === 'string' ? detail.message : '' })
      setPassword('')
      setError(null)
      setDone(null)
      setReason('')
    }
    window.addEventListener(GATE_REQUIRED_EVENT, onRequired)
    return () => window.removeEventListener(GATE_REQUIRED_EVENT, onRequired)
  }, [])

  useEffect(() => {
    if (!request) return
    let alive = true
    call<PanelAuthState[]>(CH.managerPanelInfo)
      .then((list) => {
        if (alive) setOwnKeys(new Set((list ?? []).filter((p) => p.enabled || (p.shifts ?? []).some((s) => s.enabled)).map((p) => p.key)))
      })
      .catch(() => { if (alive) setOwnKeys(new Set()) })
    return () => { alive = false }
  }, [request?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const entry = request ? gateEntry(request.id) : null
  if (!request || !entry) return null
  const isAction = entry.category === 3
  const close = () => setRequest(null)
  /** ۴-۱۱۳ — برای این قفل دلیل ≥۳ حرف در همین پنجره اجباری است و با همهٔ راه‌ها می‌رود. */
  const needReason = REASON_REQUIRED_GATES.has(entry.id)
  const reasonOk = !needReason || reason.trim().length >= 3
  const notifyUnlocked = (method: string) => {
    if (!needReason) return
    window.dispatchEvent(
      new CustomEvent(GATE_REASON_EVENT, { detail: { id: entry.id, reason: reason.trim(), method } })
    )
  }

  const unlock = async () => {
    if (busy || !password.trim() || !reasonOk) return
    setBusy(true)
    setError(null)
    try {
      if (isAction) {
        const result = await call<{ minutes: number }>(CH.gateUnlock, { id: entry.id, password })
        setDone(`این کار یک بار مجاز شد (تا ${faDigits(result?.minutes ?? 10)} دقیقه). دوباره روی دکمهٔ همان کار بزنید.`)
      } else {
        await unlockPanel(entry.lockKey, password)
        setDone('این بخش باز شد. دوباره روی دکمهٔ همان کار بزنید.')
      }
      setPassword('')
      // ۴-۱۱۳ — صفحه با همین رویداد دلیل و روش را برمی‌دارد و «ثبت» دوباره می‌رود.
      notifyUnlocked('رمز مدیر')
      if (needReason) close()
    } catch (e: any) {
      setError(e?.message || 'رمز پذیرفته نشد.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open title={`باز کردن قفل: ${entry.titleFa}`} onClose={close} width="max-w-lg" zIndexClass="z-[70]"
      footer={<button className="btn" onClick={close}>بستن</button>}>
      <div className="space-y-3 text-sm" dir="rtl">
        {request.message ? <div className="rounded px-3 py-2 bg-amber-50 border border-amber-300">{request.message}</div> : null}
        {done ? (
          <div role="status" className="rounded px-3 py-2 bg-emerald-50 border border-emerald-300 font-bold">{done}</div>
        ) : (
          <>
            <div className="text-slate-600">
              {isAction ? 'این یک «قفل کار» است و فقط یک بار باز می‌شود. ' : 'این یک «قسمت» است و برای مدت نشست باز می‌شود. '}
              <b>{gatePasswordHint(entry.id, (key) => ownKeys.has(key))}</b>
            </div>
            {needReason ? (
              <label className="block space-y-1">
                <span>دلیل (اجباری، دست‌کم ۳ حرف — یک بار همین‌جا نوشته می‌شود و با درخواست به مدیر می‌رسد)</span>
                <textarea
                  className="input w-full"
                  rows={2}
                  value={reason}
                  disabled={busy}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="مثلاً اصلاح فاکتور دیروز"
                />
              </label>
            ) : null}
            <label className="block space-y-1">
              <span>رمز</span>
              <PasswordField typedOnly autoFocus value={password} disabled={busy}
                onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void unlock() }} />
            </label>
            {error ? <div role="alert" className="rounded px-3 py-2 bg-rose-50 border border-rose-300">{error}</div> : null}
            <button className="btn btn-primary w-full" disabled={busy || !password.trim() || !reasonOk} onClick={() => void unlock()}>
              {busy ? 'در حال بررسی…' : isAction ? 'مجاز کردن یک بار' : 'باز کردن این بخش'}
            </button>
            {!reasonOk ? <div className="text-xs text-rose-600">دلیل را بنویسید (دست‌کم ۳ حرف)؛ بدون دلیل هیچ‌کدام از راه‌ها باز نمی‌شود.</div> : null}
            <OneTimeCodeBox
              target={entry.id}
              onDone={(text) => {
                setDone(text)
                notifyUnlocked('کد یک‌بارمصرف')
                if (needReason && reasonOk) close()
              }}
            />
            <RemoteRequestBox
              panel={entry.id}
              reason={reason}
              reasonRequired={needReason}
              onClaimed={() => {
                notifyUnlocked('مجوز راه دور')
                if (needReason && reasonOk) close()
              }}
            />
          </>
        )}
      </div>
    </Modal>
  )
}
