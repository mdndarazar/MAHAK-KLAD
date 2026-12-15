import { useEffect, useState } from 'react'
import { call, CH } from '../lib/api'
import { faDigits, money } from '@shared/jalali'

/**
 * تفکیک فروش هر صندوق کنار هم (اصلی + فرعی‌ها) در بازهٔ گزارش فروش.
 * - ستون‌های فروش از همان گزارش مبدأ (terminal:originReport) می‌آیند.
 * - «عدد مرجع کشو+کارت‌خوان» هر صندوق فقط وقتی نشان داده می‌شود که قفل پنل بستن صندوق باز باشد
 *   (کانال cashbox:boxReferences همان قفل را دارد). بدون قفل، آن ستون کلاً نمایش داده نمی‌شود.
 * - جمع ردیف‌ها با کل سنجیده می‌شود؛ اختلاف بی‌مبدأ هشدار می‌دهد.
 */
type OriginRow = {
  origin: 'main' | number
  invoiceCount: number
  invoiceGrandTotal: number
  returnCount: number
  returnTotal: number
}
type OriginReport = { range: { fromJalali: string; toJalali: string }; rows: OriginRow[]; all: OriginRow }
type BoxRef = { box: 'MAIN' | number; total: number; negative: boolean; warning: string | null }
type BoxRefs = { total: number; rows: BoxRef[]; unattributed: number; balanced: boolean; warnings: string[] }

export default function TerminalBreakdownTable({ fromJalali, toJalali }: { fromJalali: string; toJalali: string }) {
  const [sales, setSales] = useState<OriginReport | null>(null)
  const [refs, setRefs] = useState<BoxRefs | null>(null)
  const [refsLocked, setRefsLocked] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setError(null)
    void (async () => {
      try {
        const s = await call<OriginReport>(CH.terminalOriginReport, { fromJalali, toJalali })
        if (alive) setSales(s)
      } catch (e: any) {
        if (alive) setError(String(e?.message ?? e))
      }
      try {
        const r = await call<BoxRefs>(CH.cashboxBoxReferences, { fromJalali, toJalali })
        if (alive) {
          setRefs(r)
          setRefsLocked(false)
        }
      } catch {
        if (alive) {
          setRefs(null)
          setRefsLocked(true)
        }
      }
    })()
    return () => {
      alive = false
    }
  }, [fromJalali, toJalali])

  if (error) return <div className="text-sm text-red-700">تفکیک صندوق‌ها: {error}</div>
  if (!sales) return null

  const refOf = (key: 'main' | number): BoxRef | undefined =>
    refs?.rows.find((r) => (key === 'main' ? r.box === 'MAIN' : r.box === key))

  const keys: Array<'main' | number> = [
    'main',
    ...sales.rows.filter((r) => r.origin !== 'main').map((r) => r.origin as number).sort((a, b) => a - b)
  ]
  const byKey = new Map(sales.rows.map((r) => [r.origin, r]))
  const zero: OriginRow = { origin: 'main', invoiceCount: 0, invoiceGrandTotal: 0, returnCount: 0, returnTotal: 0 }

  return (
    <div className="card p-3 space-y-2" data-testid="terminal-breakdown">
      <div className="font-bold text-sm">تفکیک صندوق‌ها (کنار هم)</div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-right border-b">
              <th className="py-1">صندوق</th>
              <th className="py-1">فاکتور</th>
              <th className="py-1">جمع فروش</th>
              <th className="py-1">برگشت</th>
              <th className="py-1">جمع برگشت</th>
              {!refsLocked && <th className="py-1">عدد مرجع کشو+کارت‌خوان</th>}
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => {
              const s = byKey.get(k) ?? { ...zero, origin: k }
              const ref = refOf(k)
              return (
                <tr key={String(k)} className="border-b">
                  <td className="py-1">{k === 'main' ? 'صندوق اصلی' : `صندوق ${faDigits(k)}`}</td>
                  <td className="py-1">{faDigits(s.invoiceCount)}</td>
                  <td className="py-1">{money(s.invoiceGrandTotal)}</td>
                  <td className="py-1">{faDigits(s.returnCount)}</td>
                  <td className="py-1">{money(s.returnTotal)}</td>
                  {!refsLocked && (
                    <td className={`py-1 ${ref?.negative ? 'text-red-700 font-bold' : ''}`}>
                      {ref ? money(ref.total) : '—'}
                      {ref?.warning ? <div className="text-xs text-red-700">{ref.warning}</div> : null}
                    </td>
                  )}
                </tr>
              )
            })}
            <tr className="border-t-2 font-bold" data-testid="terminal-breakdown-total">
              <td className="py-1">جمع کل</td>
              <td className="py-1">{faDigits(sales.all.invoiceCount)}</td>
              <td className="py-1">{money(sales.all.invoiceGrandTotal)}</td>
              <td className="py-1">{faDigits(sales.all.returnCount)}</td>
              <td className="py-1">{money(sales.all.returnTotal)}</td>
              {!refsLocked && (
                <td className="py-1" title="عدد رسمی کل؛ مغایرت شمارش با همین عدد سنجیده می‌شود">
                  {refs ? money(refs.total) : '—'}
                </td>
              )}
            </tr>
          </tbody>
        </table>
      </div>
      {!refsLocked && refs && (
        <div className="text-xs text-slate-700">
          ردیف «جمع کل» عدد رسمی کل سیستم است؛ مغایرت صندوق با همین عدد سنجیده می‌شود. عدد هر صندوق برای ردیابی کسری است.
        </div>
      )}
      {refsLocked && (
        <div className="text-xs text-amber-900">
          عدد مرجع هر صندوق فقط برای کسی نمایش داده می‌شود که قفل پنل «بستن صندوق» را باز کرده است.
        </div>
      )}
      {!refsLocked && refs && !refs.balanced && (
        <div className="text-xs text-red-700">{refs.warnings.join(' ')}</div>
      )}
    </div>
  )
}
