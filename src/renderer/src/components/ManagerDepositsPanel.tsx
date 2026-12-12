import { useCallback, useEffect, useState } from 'react'
import { call, CH } from '../lib/api'
import { faDigits, money } from '@shared/jalali'
import type { ManagerDepositList, ManagerDepositRow } from '@shared/types'

/**
 * دفتر آزمون ۴-۹۰ — فهرست «واریزهای حساب مدیر» و تیک «با پیامک بانک دیده شد».
 *
 *  - فقط‌خواندنی به‌جز همان تیک (زدن/برداشتن با نام کاربر و ساعت در سابقه).
 *  - بالای فهرست: «N واریز به مبلغ X هنوز تطبیق نشده» (بند ۳ سند).
 *  - قفل تازه نیست: پنل داخل «گزارشات فروش» است که قفل خودش را دارد (بند ۴).
 *  - هیچ محاسبهٔ پولی اینجا نیست؛ همهٔ عددها را سرور می‌دهد (بند ۵).
 */
export default function ManagerDepositsPanel({ fromJalali, toJalali }: { fromJalali: string; toJalali: string }) {
  const [data, setData] = useState<ManagerDepositList | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  const load = useCallback(async () => {
    setBusy(true)
    setErr(null)
    try {
      setData(await call<ManagerDepositList>(CH.managerDepositList, { fromJalali, toJalali }))
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }, [fromJalali, toJalali])

  useEffect(() => {
    void load()
  }, [load])

  const toggle = async (row: ManagerDepositRow, next: boolean) => {
    if (busy) return
    setBusy(true)
    setErr(null)
    setMsg(null)
    try {
      await call(CH.managerDepositSetSeen, { paymentId: row.paymentId, seen: next })
      setMsg(next ? 'تطبیق ثبت شد (در سابقه با نام شما ثبت شد).' : 'تطبیق برداشته شد (در سابقه ثبت شد).')
      await load()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const rows = data?.rows ?? []

  return (
    <div className="mt-3 space-y-3" data-testid="manager-deposits-panel">
      <div className="flex flex-wrap items-center gap-3">
        <div className="font-bold">واریزهای حساب مدیر</div>
        <div className="text-xs text-slate-500">
          بازه: {faDigits(fromJalali)} تا {faDigits(toJalali)} · مقصد پول «حساب مدیر» (پول به صندوق/کارتخوان فروشگاه
          نیامده است)
        </div>
      </div>

      {data && data.unseenCount > 0 ? (
        <div
          className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-bold text-amber-800"
          data-testid="manager-deposits-unseen"
        >
          {faDigits(data.unseenCount)} واریز به مبلغ {money(data.unseenTotal)} هنوز تطبیق نشده
        </div>
      ) : data ? (
        <div className="rounded border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          همهٔ واریزهای این بازه تطبیق شده‌اند.
        </div>
      ) : null}

      {err ? <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{err}</div> : null}
      {msg ? <div className="text-xs text-slate-600">{msg}</div> : null}

      <div className="overflow-x-auto rounded border bg-white">
        <table className="tbl">
          <thead>
            <tr>
              <th>تاریخ</th>
              <th>ساعت</th>
              <th>فاکتور</th>
              <th>مبلغ</th>
              <th>نوع</th>
              <th>فروشنده</th>
              <th>با پیامک بانک دیده شد</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.paymentId} className={r.seen ? 'bg-emerald-50/60' : ''}>
                <td>{faDigits(r.dateJalali)}</td>
                <td dir="ltr" style={{ textAlign: 'right' }}>
                  {faDigits(r.time)}
                </td>
                <td className="font-bold">{faDigits(String(r.receiptNo))}</td>
                <td className="font-bold">{money(r.amount)}</td>
                <td>{r.typeLabel}</td>
                <td>{r.sellerName ?? '—'}</td>
                <td>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={r.seen}
                      disabled={busy}
                      onChange={(e) => void toggle(r, e.target.checked)}
                    />
                    <span className="text-xs">{r.seen ? 'دیده شد' : 'هنوز نه'}</span>
                  </label>
                </td>
              </tr>
            ))}
            {!rows.length && !busy && (
              <tr>
                <td colSpan={7} className="py-8 text-center text-slate-400">
                  واریزی به حساب مدیر در این بازه ثبت نشده است
                </td>
              </tr>
            )}
            {busy && !rows.length && (
              <tr>
                <td colSpan={7} className="py-8 text-center text-slate-400">
                  در حال خواندن…
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="kbd">
        تیک فقط «دیده شد» را ثبت می‌کند (با نام کاربر و ساعت در «دفتر رویداد»)؛ پول، بدهی و اعداد گزارش را عوض نمی‌کند.
        چکِ پاس‌شده با تاریخِ پاس شدن در این فهرست می‌آید.
      </div>
    </div>
  )
}
