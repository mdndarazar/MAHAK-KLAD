import { useCallback, useEffect, useState } from 'react'
import { call, CH } from '../lib/api'
import { pairFormError } from '../lib/secondaryMode'
import TerminalHandoffForm from './TerminalHandoffForm'
import { faDigits, jalaliToday, money, toJalaliDateTime } from '@shared/jalali'

/**
 * طرح ۱۴۰۵ · دستهٔ ۱۰ (۴-۱۴۵) — تب «صندوق‌های فرعی» تنظیمات.
 *
 * - «ساخت کد جفت‌سازی»: کد ۸ نویسه‌ای با ۱۰ دقیقه فرصت؛ صندوق تازه با همان کد
 *   و کلیدش جفت می‌شود و کمترین شمارهٔ آزاد را می‌گیرد.
 * - پول خرد ثابت هر صندوق (ریال) یک‌جا نوشته می‌شود و با «قطع این صندوق» هم
 *   سر جایش می‌ماند (۴-۱۴۵).
 * - «قطع این صندوق» با تأیید دوم؛ کلید بی‌اثر می‌شود و شماره برای رایانهٔ تازه
 *   آزاد می‌گردد.
 * - خط وضعیتِ دروازه: روشن/خاموش، پورت و تعداد صندوق‌های «وصل» (هر ۵ ثانیه تازه).
 * - **نخستین جفت‌سازیِ رایانهٔ کناری (همین نشست):** پیش از این، فرمِ ورود کد فقط
 *   پس از «صندوق فرعی شدن» دیده میشد (دکمهٔ «اتصال و چاپگر» در نوار حالت فرعی)
 *   و رایانهٔ تازه راهی برای جفت‌سازی نداشت. حالا همین فرمِ نشانی/پورت/کد با
 *   `pairFormError` (همان اعتبارسنجی پنجرهٔ اتصال) داخل همین تب است؛ فقط روی
 *   رایانهٔ کناری لازم میشود و پس از موفقیت، برنامه یک بار بسته و باز میشود
 *   (Shell حالت را هنگام شروع میخواند).
 *
 * دکمه‌ها در صورت خطای قفل (باز کردن قفل این کار) رویداد سراسریِ خودِ برنامه را
 * می‌فرستند؛ چیزی اینجا قفلِ تازه اختراع نمی‌کند.
 */

interface TerminalRow {
  number: number
  changeFloat: number
  status: 'ACTIVE' | 'REVOKED'
  pairedAt: string
}
interface ListResult {
  terminals: TerminalRow[]
  everPaired: boolean
}
interface GatewayStatus {
  running: boolean
  port: number | null
  url: string | null
  connected: number
}
type TerminalLookup = {
  status: 'COMMITTED' | 'PENDING' | 'UNKNOWN'
  kind?: string
  channel?: string
  documentId?: number
  invoiceId?: number
  exchangeInvoiceId?: number | null
  receiptNo?: number
  dateJalali?: string
  total?: number
  documentStatus?: string
  message?: string
}

/** مبلغ ریالی با جداساز هزارگانِ برنامه (قاعدهٔ ۴-۱۳۴: بدون toLocaleString). */
const rialText = (value: number): string => `${money(value)} ریال`

export default function TerminalsSection() {
  const [list, setList] = useState<ListResult | null>(null)
  const [gw, setGw] = useState<GatewayStatus | null>(null)
  const [code, setCode] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [floatDraft, setFloatDraft] = useState<Record<number, string>>({})
  const [confirmRevoke, setConfirmRevoke] = useState<number | null>(null)
  // نخستین جفت‌سازیِ این رایانه (روی رایانهٔ کناری) — فرم داخل همین تب
  const [joinHost, setJoinHost] = useState('')
  const [joinPort, setJoinPort] = useState('24731')
  const [joinCode, setJoinCode] = useState('')
  const [joinErr, setJoinErr] = useState<string | null>(null)
  const [joinBusy, setJoinBusy] = useState(false)
  const [lookupNumber, setLookupNumber] = useState('1')
  const [lookupKey, setLookupKey] = useState('')
  const [lookupBusy, setLookupBusy] = useState(false)
  const [lookupResult, setLookupResult] = useState<TerminalLookup | null>(null)

  const refresh = useCallback(async () => {
    try {
      const [l, g] = await Promise.all([
        call<ListResult>(CH.terminalList),
        call<GatewayStatus>(CH.terminalGatewayStatus)
      ])
      setList(l)
      setGw(g)
    } catch (e: any) {
      setMsg(String(e?.message ?? e))
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const [queue, setQueue] = useState<any | null>(null)
  useEffect(() => {
    const t = setInterval(() => {
      void call<GatewayStatus>(CH.terminalGatewayStatus)
        .then(setGw)
        .catch(() => undefined)
      void call(CH.terminalWriteQueueStatus)
        .then(setQueue)
        .catch(() => undefined)
    }, 5000)
    return () => clearInterval(t)
  }, [])

  const beginPair = async () => {
    setBusy(true)
    setMsg(null)
    try {
      const r = await call<{ code: string; expiresAt: number }>(CH.terminalPairBegin)
      setCode(r.code)
    } catch (e: any) {
      setMsg(String(e?.message ?? e))
    } finally {
      setBusy(false)
    }
  }

  const joinMain = async () => {
    const err = pairFormError(joinHost, joinPort, joinCode)
    setJoinErr(err)
    if (err) return
    setJoinBusy(true)
    setMsg(null)
    try {
      const r = await call<{ number: number }>(CH.terminalPairWithMain, {
        host: joinHost.trim(),
        port: Number(joinPort),
        code: joinCode.trim()
      })
      setJoinCode('')
      setJoinErr(null)
      setMsg(
        `وصل شد؛ «صندوق ${faDigits(r?.number ?? 0)}». حالا برنامه را ببندید و دوباره باز کنید تا حالت صندوق فرعی فعال شود.`
      )
    } catch (e: any) {
      setJoinErr(String(e?.message ?? 'جفت‌سازی انجام نشد؛ کد و آدرس را دوباره بسنجید.'))
    } finally {
      setJoinBusy(false)
    }
  }

  const saveFloat = async (number: number) => {
    setBusy(true)
    setMsg(null)
    try {
      const rials = Number(String(floatDraft[number] ?? '').replace(/[^0-9]/g, ''))
      if (!Number.isSafeInteger(rials) || rials < 0) throw new Error('پول خرد باید عدد صحیحِ صفر یا بزرگ‌تر باشد.')
      await call(CH.terminalSetFloat, { number, rials })
      setFloatDraft((d) => {
        const next = { ...d }
        delete next[number]
        return next
      })
      setMsg(`پول خرد صندوق ${faDigits(number)} ذخیره شد.`)
      await refresh()
    } catch (e: any) {
      setMsg(String(e?.message ?? e))
    } finally {
      setBusy(false)
    }
  }

  const revoke = async (number: number) => {
    if (confirmRevoke !== number) {
      setConfirmRevoke(number)
      return
    }
    setBusy(true)
    setMsg(null)
    try {
      await call(CH.terminalRevoke, { number })
      setMsg(`صندوق ${faDigits(number)} قطع شد؛ کلیدش بی‌اثر است و شماره برای رایانهٔ تازه آزاد می‌ماند.`)
      setConfirmRevoke(null)
      await refresh()
    } catch (e: any) {
      setMsg(String(e?.message ?? e))
    } finally {
      setBusy(false)
    }
  }

  const lookupRequest = async () => {
    const terminalNumber = Number(lookupNumber)
    const requestKey = lookupKey.trim().toLowerCase()
    if (!Number.isSafeInteger(terminalNumber) || terminalNumber < 1 || !/^[0-9a-f]{64}$/.test(requestKey)) {
      setMsg('شمارهٔ صندوق و کد پیگیری ۶۴رقمی را کامل و درست وارد کنید.')
      return
    }
    setLookupBusy(true)
    setLookupResult(null)
    setMsg(null)
    try {
      const result = await call<TerminalLookup>(CH.terminalRequestLookup, { terminalNumber, requestKey })
      setLookupResult(result)
    } catch (e: any) {
      setMsg(String(e?.message ?? e))
    } finally {
      setLookupBusy(false)
    }
  }

  const resumeRequest = async () => {
    const terminalNumber = Number(lookupNumber)
    const requestKey = lookupKey.trim().toLowerCase()
    setLookupBusy(true)
    setMsg(null)
    try {
      await call(CH.terminalRequestResume, { terminalNumber, requestKey })
      const result = await call<TerminalLookup>(CH.terminalRequestLookup, { terminalNumber, requestKey })
      setLookupResult(result)
      if (result.status === 'COMMITTED') setMsg('همان درخواست در Main تعیین تکلیف شد؛ سند ثبت‌شده در بالا آمده است.')
    } catch (e: any) {
      setMsg(String(e?.message ?? e))
    } finally {
      setLookupBusy(false)
    }
  }

  // گزارش تفکیکی بر اساس صندوق مبدأ (§۶): جمع همهٔ ردیف‌ها با «کل» برابر است.
  const [originFrom, setOriginFrom] = useState(() => jalaliToday())
  const [originTo, setOriginTo] = useState(() => jalaliToday())
  const [originBusy, setOriginBusy] = useState(false)
  const [originData, setOriginData] = useState<any | null>(null)
  const loadOrigin = async () => {
    setOriginBusy(true)
    setMsg(null)
    try {
      setOriginData(await call(CH.terminalOriginReport, { fromJalali: originFrom, toJalali: originTo }))
    } catch (e: any) {
      setOriginData(null)
      setMsg(String(e?.message ?? e))
    } finally {
      setOriginBusy(false)
    }
  }
  const originLabel = (o: unknown) => (o === 'main' ? 'صندوق اصلی' : `صندوق ${faDigits(String(o))}`)
  const active = list?.terminals.filter((t) => t.status === 'ACTIVE') ?? []

  return (
    <section className="space-y-4">
      <h2 className="font-bold border-b pb-1">صندوق‌های فرعی (کمکی صندوق اصلی)</h2>
      <p className="text-sm opacity-80 leading-6">
        صندوق فرعی روی رایانهٔ کناری با همین برنامه و فرمان جدا باز می‌شود و همه‌چیز
        در همین برنامهٔ اصلی ثبت می‌شود. برای جفت‌سازی: اینجا کد بسازید، کد را در
        صندوق فرعی وارد کنید. شمارهٔ صندوق با نخستین جفت‌سازی داده می‌شود و فقط با
        «قطع این صندوق» آزاد می‌گردد.
      </p>

      <section className="rounded border border-amber-300 bg-amber-50 p-3 space-y-2" data-testid="terminal-request-lookup">
        <h3 className="font-bold text-sm">پیگیری درخواست بلاتکلیف صندوق فرعی</h3>
        <p className="text-xs leading-5">
          کد و شمارهٔ صندوق را از پنل اتصالِ همان صندوق بردارید. پیدا نشدن سند به‌تنهایی اثبات نمی‌کند که ثبت انجام نشده؛ در وضعیت نامعلوم درخواست تازه نسازید و همان عملیات را از صندوق مبدأ با همان کد پیگیری کنید.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">
            <span className="block text-xs opacity-70">شمارهٔ صندوق</span>
            <input className="input input-bordered input-sm w-24" dir="ltr" value={lookupNumber} onChange={(e) => setLookupNumber(e.target.value)} />
          </label>
          <label className="text-sm flex-1 min-w-64">
            <span className="block text-xs opacity-70">کد پیگیری</span>
            <input className="input input-bordered input-sm w-full font-mono" dir="ltr" maxLength={64} value={lookupKey} onChange={(e) => setLookupKey(e.target.value)} placeholder="۶۴ رقم hex" />
          </label>
          <button className="btn btn-sm" onClick={() => void lookupRequest()} disabled={lookupBusy}>
            {lookupBusy ? 'در حال بررسی…' : 'بررسی در Main'}
          </button>
        </div>
        {lookupResult?.status === 'UNKNOWN' && (
          <TerminalHandoffForm
            terminalNumber={Number(lookupNumber)}
            requestKey={lookupKey.trim().toLowerCase()}
            onDone={() => {
              void call<TerminalLookup>(CH.terminalRequestLookup, { terminalNumber: Number(lookupNumber), requestKey: lookupKey.trim().toLowerCase() })
                .then(setLookupResult)
                .catch(() => undefined)
            }}
          />
        )}
        {lookupResult?.status === 'COMMITTED' ? (
          <div className="rounded border border-emerald-400 bg-emerald-50 p-2 text-sm" role="status">
            <strong>سند ثبت‌شده پیدا شد:</strong> {lookupResult.kind} · شناسهٔ سند {faDigits(lookupResult.documentId ?? 0)}
            {lookupResult.receiptNo ? ` · فاکتور ${faDigits(lookupResult.receiptNo)}` : ''}
            {lookupResult.invoiceId ? ` · فاکتور مبدأ ${faDigits(lookupResult.invoiceId)}` : ''}
            {lookupResult.exchangeInvoiceId ? ` · فاکتور تعویض ${faDigits(lookupResult.exchangeInvoiceId)}` : ''}
            {lookupResult.dateJalali ? ` · ${lookupResult.dateJalali}` : ''}
            {lookupResult.total != null ? ` · ${rialText(lookupResult.total)}` : ''}
          </div>
        ) : null}
        {lookupResult?.status === 'PENDING' ? (
          <div className="rounded border border-amber-500 bg-white p-2 text-sm space-y-2" role="alert">
            <div>{lookupResult.message} کانال: <code dir="ltr">{lookupResult.channel}</code></div>
            <button className="btn btn-sm" onClick={() => void resumeRequest()} disabled={lookupBusy}>
              {lookupBusy ? 'در حال ادامه…' : 'ادامهٔ همان درخواست در Main'}
            </button>
          </div>
        ) : null}
        {lookupResult?.status === 'UNKNOWN' ? (
          <div className="rounded border border-amber-500 bg-white p-2 text-sm" role="alert">{lookupResult.message}</div>
        ) : null}
      </section>

      {/* نخستین جفت‌سازیِ رایانهٔ کناری — فقط همان رایانه از این فرم استفاده می‌کند؛
          صندوق اصلی هرگز لازم ندارد (بدون تغییر در صفحاتِ اصلی). */}
      <div className="rounded border border-base-300 bg-base-100 p-3 space-y-2" data-testid="terminal-join-form">
        <div className="font-bold text-sm">این رایانه را به صندوق اصلی وصل کنید (فقط روی رایانهٔ کناری)</div>
        <p className="text-xs opacity-70 leading-5">
          روی رایانهٔ صندوق اصلی «ساخت کد جفت‌سازی» بزنید و کد ۸ نویسه را همین‌جا وارد کنید.
          نشانی، همان آدرسِ رایانهٔ اصلی در شبکه است (مثلاً 192.168.1.5) و پورت پیش‌فرض همان
          دروازهٔ همین شبکه است. رایانهٔ اصلی به این فرم نیاز ندارد.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">
            <span className="block text-xs opacity-70">نشانی رایانهٔ اصلی</span>
            <input
              className="input input-bordered input-sm w-40"
              dir="ltr"
              placeholder="192.168.1.5"
              value={joinHost}
              onChange={(e) => setJoinHost(e.target.value)}
            />
          </label>
          <label className="text-sm">
            <span className="block text-xs opacity-70">پورت</span>
            <input
              className="input input-bordered input-sm w-24"
              dir="ltr"
              inputMode="numeric"
              value={joinPort}
              onChange={(e) => setJoinPort(e.target.value)}
            />
          </label>
          <label className="text-sm">
            <span className="block text-xs opacity-70">کد جفت‌سازی (۸ نویسه)</span>
            <input
              className="input input-bordered input-sm w-36 font-mono tracking-widest"
              dir="ltr"
              placeholder="AB12CD34"
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void joinMain() }}
            />
          </label>
          <button className="btn btn-primary btn-sm" onClick={() => void joinMain()} disabled={joinBusy}>
            {joinBusy ? 'در حال وصل…' : 'وصل کردن'}
          </button>
        </div>
        {joinErr && <div className="text-error text-sm" role="alert">{joinErr}</div>}
      </div>

      <div className="text-sm">
        دروازه:{' '}
        {gw?.running ? (
          <span className="text-green-700">
            روشن (پورت {faDigits(gw.port ?? 0)}) · {faDigits(gw.connected ?? 0)} صندوق وصل
          </span>
        ) : (
          <span className="text-red-700">خاموش — صندوق فرعی نمی‌تواند وصل شود</span>
        )}
      </div>

      <div className="flex items-center gap-2">
        <button className="btn btn-primary" onClick={() => void beginPair()} disabled={busy}>
          ساخت کد جفت‌سازی
        </button>
        {code && (
          <span className="font-mono text-lg tracking-widest border rounded px-3 py-1 bg-base-200" data-testid="terminal-pair-code">
            {code}
          </span>
        )}
        {code && <span className="text-sm opacity-70">۱۰ دقیقه فرصت دارد؛ در صندوق فرعی وارد کنید.</span>}
      </div>

      {msg && <div className="text-sm info rounded px-3 py-2">{msg}</div>}

      {list && list.terminals.length === 0 && (
        <div className="text-sm opacity-70">هنوز صندوقی جفت‌سازی نشده است.</div>
      )}

      {list && list.terminals.length > 0 && (
        <table className="table table-sm">
          <thead>
            <tr>
              <th>صندوق</th>
              <th>پول خرد ثابت</th>
              <th>وضعیت</th>
              <th>جفت‌سازی</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {list.terminals.map((t) => (
              <tr key={t.number} className={t.status === 'REVOKED' ? 'opacity-60' : ''}>
                <td className="font-bold">{t.status === 'ACTIVE' ? `صندوق ${faDigits(t.number)}` : `صندوق ${faDigits(t.number)} (قطع‌شده)`}</td>
                <td>
                  {t.status === 'ACTIVE' ? (
                    <span className="flex items-center gap-2">
                      <input
                        className="input input-bordered input-sm w-36"
                        inputMode="numeric"
                        value={floatDraft[t.number] ?? String(t.changeFloat)}
                        onChange={(e) => setFloatDraft((d) => ({ ...d, [t.number]: e.target.value }))}
                      />
                      <button
                        className="btn btn-ghost btn-sm"
                        disabled={busy || floatDraft[t.number] === undefined}
                        onClick={() => void saveFloat(t.number)}
                      >
                        ذخیره
                      </button>
                    </span>
                  ) : (
                    rialText(t.changeFloat)
                  )}
                </td>
                <td>{t.status === 'ACTIVE' ? 'فعال' : 'قطع شده'}</td>
                <td className="text-xs opacity-70">{toJalaliDateTime(new Date(t.pairedAt))}</td>
                <td>
                  {t.status === 'ACTIVE' && (
                    <button
                      className={`btn btn-sm ${confirmRevoke === t.number ? 'btn-error' : 'btn-ghost'}`}
                      disabled={busy}
                      onClick={() => void revoke(t.number)}
                      onBlur={() => setConfirmRevoke((c) => (c === t.number ? null : c))}
                    >
                      {confirmRevoke === t.number ? 'قطعِ قطعی؟' : 'قطع این صندوق'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {active.length === 0 && list && list.everPaired && (
        <div className="text-sm opacity-70">
          همهٔ صندوق‌ها قطع شده‌اند؛ جفت‌سازیِ تازه همان شماره‌ها را دوباره می‌دهد.
        </div>
      )}
      {queue && (
        <p className="text-xs opacity-80">
          صف نوشتن صندوق‌های فرعی: در انتظار {faDigits(String(queue.waiting))} · در حال ثبت {faDigits(String(queue.inFlight))}
          {' '}— انتظار در صف p95 {faDigits(String(queue.queueWaitMs.p95))}ms · زمان ثبت p95 {faDigits(String(queue.executionMs.p95))}ms
          {' '}(نمونه: {faDigits(String(queue.samples))})
        </p>
      )}
      <div className="space-y-2 border-t pt-3">
        <h3 className="font-semibold">گزارش به تفکیک صندوق مبدأ</h3>
        <div className="flex flex-wrap items-end gap-2 text-sm">
          <label className="flex flex-col">از (شمسی)
            <input className="input input-sm" dir="ltr" value={originFrom} onChange={(e) => setOriginFrom(e.target.value)} placeholder="۱۴۰۵/۰۹/۰۱" />
          </label>
          <label className="flex flex-col">تا (شمسی)
            <input className="input input-sm" dir="ltr" value={originTo} onChange={(e) => setOriginTo(e.target.value)} placeholder="۱۴۰۵/۰۹/۰۸" />
          </label>
          <button className="btn btn-sm" onClick={() => void loadOrigin()} disabled={originBusy}>نمایش گزارش</button>
        </div>
        {originData && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-right border-b">
                  <th className="p-1">مبدأ</th><th className="p-1">فاکتور</th><th className="p-1">جمع فاکتور</th>
                  <th className="p-1">برگشت/تعویض</th><th className="p-1">جمع برگشت</th>
                  <th className="p-1">کارت‌به‌کارت</th><th className="p-1">اعتبار صادرشده</th>
                </tr>
              </thead>
              <tbody>
                {[...(originData.rows as any[]), { origin: 'all', ...originData.all }].map((r) => (
                  <tr key={String(r.origin)} className={`border-b ${r.origin === 'all' ? 'font-bold' : ''}`}>
                    <td className="p-1">{r.origin === 'all' ? 'کل' : originLabel(r.origin)}</td>
                    <td className="p-1">{faDigits(String(r.invoiceCount))}</td>
                    <td className="p-1">{money(r.invoiceGrandTotal)}</td>
                    <td className="p-1">{faDigits(String(r.returnCount))}</td>
                    <td className="p-1">{money(r.returnTotal)}</td>
                    <td className="p-1">{faDigits(String(r.cardTransferCount))} · {money(r.cardTransferAmount)}</td>
                    <td className="p-1">{faDigits(String(r.creditCount))} · {money(r.creditAmount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs opacity-70 mt-1">هر سند زیر یک مبدأ شمرده می‌شود؛ جمع ردیف‌های مبدأ برابر «کل» است. این گزارش شمارش مالی رسمی مستقل نیست.</p>
          </div>
        )}
      </div>
    </section>
  )
}
