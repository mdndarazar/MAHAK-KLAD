import { useEffect, useState } from 'react'
import { call, CH } from '../../lib/api'
import PasswordField from '../PasswordField'
import JalaliDateInput from '../JalaliDateInput'
import { faDigits, money } from '@shared/jalali'
import { chequeFate, chequeStatusLabel, type FundingPreview } from './ReturnFundingSummary'

/**
 * دفتر آزمون ۴-۷۸ — «مرحلهٔ چک، پس از ثبت»: فقط وقتی چک درگیر باشد. همان اعداد
 * خلاصهٔ پیش از ثبت + نتیجهٔ ثبت (`chequesAutoVoided` / `chequesNeedReview` /
 * `invoiceRemaining`) اینجا نشان داده می‌شود. ابزارها همان پرداختی‌های موجودند:
 * عودت = `sale:payment:add` نیست؛ عودت = `sale:payment:delete` با دلیل، و
 * جایگزینی/نقد = همان‌ها به‌علاوهِ یک پرداختی تازه. سه گزینهٔ اول رمز مدیر
 * (همان رمز ۴-۷۹) را می‌خواهند؛ عودتِ خودکارِ برگشت کامل رمز جدا ندارد.
 */

type MethodRow = { id: number; key: string; label: string; kind: string }

export default function ReturnChequeStage({
  invoiceId,
  result,
  preview,
  onClose
}: {
  invoiceId: number
  result: any
  preview: FundingPreview | null
  onClose: () => void
}) {
  const [pw, setPw] = useState('')
  const [chequeNo, setChequeNo] = useState('')
  const [bankName, setBankName] = useState('')
  const [dueDateJalali, setDueDateJalali] = useState('')
  const [methods, setMethods] = useState<MethodRow[]>([])
  const [methodId, setMethodId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [done, setDone] = useState('')

  const autoVoidIds: number[] = result?.chequesAutoVoided ?? []
  const remaining = Math.max(0, Math.round(Number(result?.invoiceRemaining ?? 0)))
  const family = (preview?.cheques ?? []).filter((c) => c.status === 'PENDING' || c.status === 'BOUNCED')
  const autoVoidRows = family.filter((c) => autoVoidIds.includes(c.id))
  // جعبهٔ مرحله فقط وقتی «چک از بدهی بزرگ‌تر مانده» (بند ۴-۷۸)؛ چکِ خودکارِ
  // باطل‌شده دیگر در کار نیست و چکِ کوچک‌تر از بدهی فقط همان بازبینیِ ۴-۵۲ را دارد.
  const overRows = family.filter((c) => !autoVoidIds.includes(c.id) && c.amount > remaining)
  const debtZeroBounced = remaining <= 0 && overRows.length > 0
  const mainBox = remaining > 0 && overRows.length > 0

  useEffect(() => {
    if (!mainBox || methods.length) return
    let alive = true
    call<any[]>(CH.paymentMethods)
      .then((rows) => {
        if (!alive) return
        const list = (rows ?? []).filter((m: MethodRow) => m.kind === 'CASH' || m.kind === 'CARD')
        setMethods(list)
        setMethodId((prev) => prev ?? list.find((m: MethodRow) => m.key === 'CASH')?.id ?? list[0]?.id ?? null)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [mainBox, methods.length])

  const key = () => `stage-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`}`
  const voidSelected = async (reason: string): Promise<void> => {
    for (const c of overRows) {
      await call<any>(CH.salePaymentDelete, { id: c.id, reason, managerPassword: pw.trim() || undefined })
    }
  }

  const doReplace = async () => {
    setErr('')
    if (!pw.trim()) return setErr('برای جایگزینی چک، رمز مدیر را وارد کنید.')
    if (!dueDateJalali) return setErr('تاریخ سررسید چک تازه را وارد کنید.')
    setBusy(true)
    try {
      await voidSelected('عودت به مشتری')
      await call<any>(CH.salePaymentAdd, {
        invoiceId,
        idempotencyKey: key(),
        kind: 'CHEQUE',
        amount: remaining,
        chequeNo: chequeNo.trim() || null,
        bankName: bankName.trim() || null,
        dueDateJalali,
        note: `جایگزینی چک برگشت به مبلغ ${money(remaining)} ریال (بند ۴-۷۸)`,
        managerPassword: pw.trim() || undefined
      })
      setDone(`چک تازه به مبلغ ${money(remaining)} ریال در جریان ثبت شد؛ کاغذ چک‌های عودت‌شده را به مشتری پس بدهید.`)
    } catch (e: any) {
      setErr(String(e?.message ?? e))
    } finally {
      setBusy(false)
    }
  }

  const doCash = async () => {
    setErr('')
    if (!pw.trim()) return setErr('برای عودت چک، رمز مدیر را وارد کنید.')
    if (!methodId) return setErr('روش دریافت بقیه (نقد یا کارت) را انتخاب کنید.')
    setBusy(true)
    try {
      await voidSelected('عودت به مشتری')
      if (remaining > 0) {
        await call<any>(CH.salePaymentAdd, {
          invoiceId,
          idempotencyKey: key(),
          kind: 'CASH',
          amount: remaining,
          methodId,
          note: `بقیهٔ بدهی پس از عودت چک (بند ۴-۷۸)`,
          managerPassword: pw.trim() || undefined
        })
      }
      setDone(`چک عودت داده شد و ${money(remaining)} ریال بقیه با نقد/کارت گرفته شد؛ بدهی صفر شد.`)
    } catch (e: any) {
      setErr(String(e?.message ?? e))
    } finally {
      setBusy(false)
    }
  }

  const doCreditStay = async () => {
    setErr('')
    if (!pw.trim()) return setErr('برای عودت چک، رمز مدیر را وارد کنید.')
    setBusy(true)
    try {
      await voidSelected('عودت به مشتری')
      setDone(`چک عودت داده شد؛ ${money(remaining)} ریال بقیه به‌صورت نسیه ماند (با همان مشخصات بدهکار فاکتور).`)
    } catch (e: any) {
      setErr(String(e?.message ?? e))
    } finally {
      setBusy(false)
    }
  }

  const doBouncedVoid = async () => {
    setErr('')
    if (!pw.trim()) return setErr('برای عودت چک برگشتی، رمز مدیر را وارد کنید.')
    setBusy(true)
    try {
      await voidSelected('عودت به مشتری')
      setDone('چک برگشتی عودت داده شد؛ کاغذش را به مشتری پس بدهید.')
    } catch (e: any) {
      setErr(String(e?.message ?? e))
    } finally {
      setBusy(false)
    }
  }

  if (!autoVoidRows.length && !mainBox && !debtZeroBounced) return null

  return (
    <div className="bg-white rounded shadow p-3 space-y-2 text-sm leading-7" data-testid="return-cheque-stage">
      <b>مرحلهٔ چک</b>
      {autoVoidRows.map((c) => (
        <div key={c.id} className="kbd bg-emerald-50 border border-emerald-300 rounded p-2">
          چک {c.chequeNo ? `شماره ${faDigits(c.chequeNo)}` : ''} به مبلغ {money(c.amount)} عودت شد؛ کاغذش را به مشتری
          پس بدهید (اگر پیش مدیر است، به مدیر خبر دهید).
        </div>
      ))}
      {done && (
        <div className="kbd bg-emerald-50 border border-emerald-300 rounded p-2" data-testid="return-cheque-stage-done">
          {done}
        </div>
      )}
      {!done && mainBox && (
        <div className="border-2 border-amber-400 bg-amber-50 rounded p-2 space-y-2" data-testid="return-cheque-box">
          <b>
            بدهی مشتری حالا {money(remaining)} ریال است، ولی{' '}
            {overRows.map((c) => `چک ${c.chequeNo ? faDigits(c.chequeNo) : ''} ${money(c.amount)}`).join('، ')}{' '}
            {overRows.length > 1 ? 'هستند' : 'است'}. چه کنیم؟
          </b>
          <ul className="list-disc pr-5">
            {overRows.map((c) => (
              <li key={c.id}>
                چک {c.chequeNo ? `شماره ${faDigits(c.chequeNo)}` : ''} · سررسید {c.dueDateJalali ? faDigits(c.dueDateJalali) : '—'} ·{' '}
                {chequeStatusLabel(c.status)} — {chequeFate(preview, c.id)}
              </li>
            ))}
          </ul>
          <div className="kbd text-slate-700 border-t pt-1" data-testid="stage-transparent">
            صورت شفاف: در هر سه گزینه، چک(های) فعلی کامل باطل و کاغذش به مشتری پس داده میشود؛ فقط بقیهٔ {money(remaining)} ریال فرق
            میکند — «جایگزینی»: چکِ تازه به همین مبلغ میگیرید · «نقد یا کارت»: همین حالا جمع میشود و بدهی صفر میشود · «نسیه»:{' '}
            {money(remaining)} ریال بدهی میماند. با «بعداً» چک میماند و فقط «نیاز به بازبینی» میخورد.
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label>
              <div className="kbd">رمز مدیر</div>
              <PasswordField className="inp w-40" dir="ltr" value={pw} onChange={(e) => setPw(e.target.value)} />
            </label>
            <label>
              <div className="kbd">شماره چک تازه</div>
              <input className="inp w-36" dir="ltr" value={chequeNo} onChange={(e) => setChequeNo(e.target.value)} />
            </label>
            <label>
              <div className="kbd">بانک</div>
              <input className="inp w-36" value={bankName} onChange={(e) => setBankName(e.target.value)} />
            </label>
            <label>
              <div className="kbd">سررسید چک تازه</div>
              <JalaliDateInput className="inp w-36" value={dueDateJalali} onChange={setDueDateJalali} />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" disabled={busy} onClick={() => void doReplace()} data-testid="stage-replace">
              ★ جایگزینی با چک تازه به مبلغ {money(remaining)} ریال
            </button>
            <button className="btn" disabled={busy} onClick={() => void doCash()} data-testid="stage-cash">
              عودت چک و گرفتن بقیه با نقد یا کارت
            </button>
            <button className="btn" disabled={busy} onClick={() => void doCreditStay()} data-testid="stage-credit">
              عودت چک و ماندن بقیه به‌صورت نسیه
            </button>
            <button className="btn ms-auto" onClick={onClose} data-testid="stage-later">
              بعداً
            </button>
          </div>
          <div className="kbd text-slate-600">
            با «بعداً» چک می‌ماند و همان «⚠️ نیاز به بازبینی» و دکمهٔ «جایگزینی چک» در پنجرهٔ پرداختی‌ها برقرار است.
          </div>
        </div>
      )}
      {!done && debtZeroBounced && (
        <div className="border-2 border-amber-400 bg-amber-50 rounded p-2 space-y-2" data-testid="return-cheque-zero-box">
          <b>بدهی صفر شده؛ چک برگشتی باقی‌مانده:</b>
          <ul className="list-disc pr-5">
            {overRows.map((c) => (
              <li key={c.id}>
                چک {c.chequeNo ? `شماره ${faDigits(c.chequeNo)}` : ''} به مبلغ {money(c.amount)} ·{' '}
                {chequeStatusLabel(c.status)}
              </li>
            ))}
          </ul>
          <div className="kbd text-slate-700" data-testid="stage-zero-transparent">
            صورت شفاف: بدهی صفر است؛ عودت این چک هیچ پولی جابهجا نمیکند و بازپرداختی در کار نیست — فقط کاغذ چک را به مشتری پس
            میدهید.
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label>
              <div className="kbd">رمز مدیر</div>
              <PasswordField className="inp w-40" dir="ltr" value={pw} onChange={(e) => setPw(e.target.value)} />
            </label>
            <button className="btn btn-primary" disabled={busy} onClick={() => void doBouncedVoid()} data-testid="stage-bounced-void">
              عودت چک برگشتی
            </button>
            <button className="btn ms-auto" onClick={onClose} data-testid="stage-later-zero">
              بعداً
            </button>
          </div>
        </div>
      )}
      {err && <div className="kbd text-rose-700 bg-rose-50 border border-rose-300 rounded p-2">{err}</div>}
      {done && (
        <button className="btn" onClick={onClose}>
          بستن
        </button>
      )}
    </div>
  )
}
