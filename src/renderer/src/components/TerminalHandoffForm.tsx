import { useEffect, useMemo, useState } from 'react'
import { call, CH } from '../lib/api'
import { faDigits, money } from '@shared/jalali'
import { allowedDestinationsFor, PaymentKind } from '@shared/enums'
import VariantSearchBox from './VariantSearchBox'

/**
 * طرح صندوق فرعی §۵ — تحویل درخواستی که Main پیدا نکرده (مسئول صندوق اصلی).
 *
 * این فرم فقط وقتی دیده می‌شود که پیگیری «نامشخص» است (نه در دفتر، نه سند).
 * اقلام و پرداخت را مسئول دوباره وارد می‌کند؛ کد پیگیری همان می‌ماند. اگر درخواست
 * اصلی صندوق فرعی دیررس برسد و محتوایش فرق داشته باشد، Main آن را رد می‌کند؛
 * پس هیچ فاکتور دومی ساخته نمی‌شود. هیچ اطلاعات مشتری در این فرم نیست (§۸).
 */

type Line = { variantId: number; label: string; qty: number; unitPrice: number }

export default function TerminalHandoffForm({
  terminalNumber,
  requestKey,
  onDone
}: {
  terminalNumber: number
  requestKey: string
  onDone: () => void
}) {
  const [lines, setLines] = useState<Line[]>([])
  const [methods, setMethods] = useState<any[]>([])
  const [methodId, setMethodId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [confirmed, setConfirmed] = useState(false)

  useEffect(() => {
    void call<any[]>(CH.paymentMethods)
      .then((rows) => {
        // فقط نقد و کارت؛ چک/اعتبار در این مسیر تحویل نیست.
        const usable = rows.filter((m) => m.kind === PaymentKind.CASH || m.kind === PaymentKind.CARD)
        setMethods(usable)
        setMethodId(usable[0]?.id ?? null)
      })
      .catch(() => setErr('روش‌های پرداخت خوانده نشد.'))
  }, [])

  const total = useMemo(() => lines.reduce((s, l) => s + l.unitPrice * l.qty, 0), [lines])
  const method = methods.find((m) => m.id === methodId) ?? null
  const destination = method ? allowedDestinationsFor(method.kind)[0] : null

  const addVariant = (v: any) => {
    setErr(null)
    setLines((prev) => {
      const i = prev.findIndex((l) => l.variantId === v.id)
      if (i >= 0) return prev.map((l, j) => (j === i ? { ...l, qty: l.qty + 1 } : l))
      const label = `${v.product?.name ?? ''}${v.size ? ' سایز ' + v.size : ''}${v.color ? ' - ' + v.color : ''}`
      return [...prev, { variantId: v.id, label, qty: 1, unitPrice: Number(v.salePrice ?? 0) }]
    })
  }

  const submit = async () => {
    setErr(null)
    if (!lines.length) return setErr('حداقل یک کالا لازم است.')
    if (!method || !destination) return setErr('روش پرداخت (نقد یا کارت) را انتخاب کنید.')
    if (lines.some((l) => !Number.isSafeInteger(l.qty) || l.qty < 1 || !Number.isSafeInteger(l.unitPrice) || l.unitPrice < 0))
      return setErr('تعداد و قیمت هر کالا باید عدد صحیح معتبر باشد.')
    setBusy(true)
    try {
      const shift = await call<any>(CH.shiftCurrent)
      if (!shift?.id) throw new Error('شیفت باز در Main نیست؛ ابتدا شیفت را باز کنید.')
      const payload = {
        // userId را Main از نشست بازِ خودش می‌گذارد؛ اینجا مقدار نمی‌دهیم.
        userId: null,
        shiftId: shift.id,
        lines: lines.map((l) => ({ variantId: l.variantId, qty: l.qty, unitPrice: l.unitPrice, discount: 0, tax: 0 })),
        payments: [{ methodId: method.id, amount: total, destination }]
      }
      const out = await call<any>(CH.terminalRequestHandoff, {
        terminalNumber,
        requestKey,
        channel: 'sale:create',
        payload
      })
      setDone(
        out?.status === 'COMMITTED' || out?.status === 'RESUMED'
          ? 'درخواست قبلاً در Main ثبت شده بود؛ همان سند بازیابی شد.'
          : 'درخواست با همین کد در Main ثبت شد. درخواست دیررسِ صندوق فرعی با همین کد فاکتور دوم نمی‌سازد.'
      )
      onDone()
    } catch (e: any) {
      setErr(String(e?.message ?? e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2 border rounded p-3">
      <h4 className="font-semibold">تحویل درخواست صندوق {faDigits(String(terminalNumber))} به Main</h4>
      <p className="text-xs leading-6 opacity-80">
        این کد در دفتر Main و در اسناد ثبت‌شده پیدا نشد. فقط اگر صندوق فرعی هم تأیید می‌کند که
        فروش ثبت نشده، اقلام همان درخواست را دوباره وارد کنید. کد پیگیری را تغییر ندهید.
      </p>
      <label className="flex items-start gap-2 text-xs">
        <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        <span>تأیید می‌کنم که این فروش در صندوق فرعی ثبت نشده و با صندوق فرعی هماهنگ شده است.</span>
      </label>
      {confirmed && (
        <div className="space-y-2">
          <VariantSearchBox onPick={addVariant} placeholder="کالای درخواست را جستجو یا اسکن کنید" />
          {lines.length > 0 && (
            <table className="w-full text-xs">
              <tbody>
                {lines.map((l, i) => (
                  <tr key={l.variantId} className="border-b">
                    <td className="p-1">{l.label}</td>
                    <td className="p-1 w-20">
                      <input className="input input-sm w-full" dir="ltr" type="number" min={1} value={l.qty}
                        onChange={(e) => setLines((p) => p.map((x, j) => (j === i ? { ...x, qty: Number(e.target.value) } : x)))} />
                    </td>
                    <td className="p-1 w-32">
                      <input className="input input-sm w-full" dir="ltr" type="number" min={0} value={l.unitPrice}
                        onChange={(e) => setLines((p) => p.map((x, j) => (j === i ? { ...x, unitPrice: Number(e.target.value) } : x)))} />
                    </td>
                    <td className="p-1">
                      <button className="btn btn-sm" onClick={() => setLines((p) => p.filter((_, j) => j !== i))}>حذف</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className="flex items-center gap-1">روش پرداخت
              <select className="input input-sm" value={methodId ?? ''} onChange={(e) => setMethodId(Number(e.target.value))}>
                {methods.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </label>
            <span>جمع: {money(total)}</span>
            <button className="btn btn-primary btn-sm" onClick={() => void submit()} disabled={busy || !lines.length}>
              ثبت تحویل در Main
            </button>
          </div>
        </div>
      )}
      {err && <p className="text-xs text-red-600">{err}</p>}
      {done && <p className="text-xs text-green-700">{done}</p>}
    </div>
  )
}
