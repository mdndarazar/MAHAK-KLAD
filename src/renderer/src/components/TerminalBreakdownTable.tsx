import { useEffect, useState } from 'react'
import { call, CH } from '../lib/api'
import { faDigits, money } from '@shared/jalali'
import { PANEL_KEYS } from '@shared/panels'
import ManagerGate from './ManagerGate'

/**
 * تفکیک صندوق‌ها کنار هم (اصلی + فرعی‌ها) در بازهٔ گزارش فروش.
 *
 * - بخش فروش (هر صندوق + ردیف «جمع کل») از گزارش مبدأ (terminal:originReport) می‌آید. بدون قفل.
 * - بخش «عدد مرجع کشو+کارت‌خوان» پشت قفل پنل «بستن صندوق» است (ManagerGate):
 *   رمز دوم بستن صندوق (سرشیفت) یا رمز مدیر، یک بار، و تا پایان نشست پنجره باز می‌ماند.
 *   تا قبل از باز شدن قفل، درخواست عدد اصلاً فرستاده نمی‌شود.
 * - ردیف «جمع کل» عدد رسمی کل سیستم است؛ مغایرت با همین عدد سنجیده می‌شود.
 *   عدد هر صندوق فقط برای ردیابی کسری است.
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
    })()
    return () => {
      alive = false
    }
  }, [fromJalali, toJalali])

  if (error) return <div className="text-sm text-red-700">تفکیک صندوق‌ها: {error}</div>
  if (!sales) return null

  const keys: Array<'main' | number> = [
    'main',
    ...sales.rows.filter((r) => r.origin !== 'main').map((r) => r.origin as number).sort((a, b) => a - b)
  ]
  const byKey = new Map(sales.rows.map((r) => [r.origin, r]))
  const zero: OriginRow = { origin: 'main', invoiceCount: 0, invoiceGrandTotal: 0, returnCount: 0, returnTotal: 0 }

  return (
    <div className="card p-3 space-y-3" data-testid="terminal-breakdown">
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
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => {
              const s = byKey.get(k) ?? { ...zero, origin: k }
              return (
                <tr key={String(k)} className="border-b">
                  <td className="py-1">{k === 'main' ? 'صندوق اصلی' : `صندوق ${faDigits(k)}`}</td>
                  <td className="py-1">{faDigits(s.invoiceCount)}</td>
                  <td className="py-1">{money(s.invoiceGrandTotal)}</td>
                  <td className="py-1">{faDigits(s.returnCount)}</td>
                  <td className="py-1">{money(s.returnTotal)}</td>
                </tr>
              )
            })}
            <tr className="border-t-2 font-bold" data-testid="terminal-breakdown-total">
              <td className="py-1">جمع کل</td>
              <td className="py-1">{faDigits(sales.all.invoiceCount)}</td>
              <td className="py-1">{money(sales.all.invoiceGrandTotal)}</td>
              <td className="py-1">{faDigits(sales.all.returnCount)}</td>
              <td className="py-1">{money(sales.all.returnTotal)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <ManagerGate
        panel={PANEL_KEYS.cashClose}
        title="عدد مرجع صندوق‌ها"
        reason="برای دیدن عدد مرجع کشو و کارت‌خوان هر صندوق، رمز دوم بستن صندوق (سرشیفت) یا رمز مدیر را وارد کنید."
        inline
      >
        <RefsTable fromJalali={fromJalali} toJalali={toJalali} />
      </ManagerGate>
    </div>
  )
}

/** عدد مرجع هر صندوق + ردیف «جمع کل» (عدد رسمی). فقط داخل ManagerGate رندر می‌شود. */
function RefsTable({ fromJalali, toJalali }: { fromJalali: string; toJalali: string }) {
  const [refs, setRefs] = useState<BoxRefs | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setError(null)
    void (async () => {
      try {
        const r = await call<BoxRefs>(CH.cashboxBoxReferences, { fromJalali, toJalali })
        if (alive) setRefs(r)
      } catch (e: any) {
        if (alive) setError(String(e?.message ?? e))
      }
    })()
    return () => {
      alive = false
    }
  }, [fromJalali, toJalali])

  if (error) return <div className="text-sm text-red-700">عدد مرجع صندوق‌ها: {error}</div>
  if (!refs) return null

  const rows: Array<{ label: string; ref: BoxRef }> = refs.rows.map((r) => ({
    label: r.box === 'MAIN' ? 'صندوق اصلی' : `صندوق ${faDigits(r.box)}`,
    ref: r
  }))

  return (
    <div className="space-y-2" data-testid="terminal-breakdown-refs">
      <div className="font-bold text-sm">عدد مرجع کشو + کارت‌خوان</div>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-right border-b">
            <th className="py-1">صندوق</th>
            <th className="py-1">عدد مرجع</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ label, ref }) => (
            <tr key={label} className="border-b">
              <td className="py-1">{label}</td>
              <td className={`py-1 ${ref.negative ? 'text-red-700 font-bold' : ''}`}>
                {money(ref.total)}
                {ref.warning ? <div className="text-xs text-red-700">{ref.warning}</div> : null}
              </td>
            </tr>
          ))}
          <tr className="border-t-2 font-bold" data-testid="terminal-breakdown-refs-total">
            <td className="py-1">جمع کل</td>
            <td className="py-1" title="عدد رسمی کل؛ مغایرت شمارش با همین عدد سنجیده می‌شود">{money(refs.total)}</td>
          </tr>
        </tbody>
      </table>
      <div className="text-xs text-slate-700">
        ردیف «جمع کل» عدد رسمی کل سیستم است؛ مغایرت صندوق با همین عدد سنجیده می‌شود. عدد هر صندوق برای ردیابی کسری است.
      </div>
      {!refs.balanced && <div className="text-xs text-red-700">{refs.warnings.join(' ')}</div>}
    </div>
  )
}
