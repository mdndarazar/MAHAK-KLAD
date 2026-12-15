/**
 * طرح ۱۴۰۵ · دستهٔ ۱۰ — صفحهٔ کوچک «اتصال و چاپگر» صندوق فرعی (مورد ۸، ۴-۱۴۸).
 *
 * «تنظیمات ندارد» (۴-۱۴۳) یعنی هیچ تنظیم فروشگاهی؛ فقط همین پنجره:
 *  • جفت‌سازی: نشانی/پورت/کد (همیشه کد تازه از برنامهٔ اصلی — پس قفل نمی‌خواهد)؛
 *  • نشانِ اتصال با نام همان صندوق (۴-۱۴۵) و آدرس ذخیره‌شده؛
 *  • چاپگر خودِ همین رایانه + «چاپ آزمایشی» (همان `print:testPage`)؛
 *    اندازهٔ کاغذ همان است که برگهٔ آزمایشی گزارش می‌دهد.
 * کابل/وای‌فای: نشانیِ ذخیره‌شده هر کدام باشد همین است و پیدا کردنِ خودکارِ
 * نشانی (۴-۱۴۸) وقتی قطع شد خودش شبکه را می‌گردد.
 */
import { useCallback, useEffect, useState } from 'react'
import Modal from './Modal'
import { call, CH } from '../lib/api'
import {
  connectionChipText,
  pairFormError,
  type ClientStatus
} from '../lib/secondaryMode'

type PrinterLite = { name: string; displayName: string; isDefault: boolean }

export default function TerminalConnectionPanel({
  open,
  onClose
}: {
  open: boolean
  onClose: () => void
}) {
  const [status, setStatus] = useState<ClientStatus | null>(null)
  const [online, setOnline] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [retryBusy, setRetryBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null)

  const [host, setHost] = useState('')
  const [port, setPort] = useState('24731')
  const [code, setCode] = useState('')
  const [pairErr, setPairErr] = useState<string | null>(null)

  const [printers, setPrinters] = useState<PrinterLite[]>([])
  const [printerName, setPrinterName] = useState('')
  const [testMsg, setTestMsg] = useState<{ text: string; ok: boolean } | null>(null)
  const [testBusy, setTestBusy] = useState(false)

  const flash = (text: string, ok = true) => {
    setMsg({ text, ok })
    window.setTimeout(() => setMsg((c) => (c?.text === text ? null : c)), 6000)
  }

  const loadStatus = useCallback(async () => {
    try {
      const st = await call<ClientStatus>(CH.terminalClientStatus, {})
      setStatus(st)
      setOnline(null)
      return st
    } catch {
      setStatus({ mode: 'main', config: null })
      return null
    }
  }, [])

  const loadPrinters = useCallback(async () => {
    try {
      const list = await call<PrinterLite[]>(CH.printersDetailed)
      setPrinters(list)
      const def = list.find((p) => p.isDefault)
      setPrinterName((cur) => cur || def?.name || list[0]?.name || '')
    } catch {
      /* فهرست چاپگر سیستم دست‌نخورده می‌ماند */
    }
  }, [])

  useEffect(() => {
    if (!open) return
    let alive = true
    const boot = async () => {
      const st = await loadStatus()
      if (alive) void loadPrinters()
      if (alive && st?.mode === 'terminal') {
        const check = async () => {
          try {
            await call(CH.shiftCurrent, {})
            if (alive) setOnline(true)
          } catch {
            if (alive) setOnline(false)
          }
        }
        void check()
      }
    }
    void boot()
    return () => {
      alive = false
    }
  }, [open, loadStatus, loadPrinters])

  const doPair = async () => {
    const err = pairFormError(host, port, code)
    setPairErr(err)
    if (err) return
    setBusy(true)
    try {
      await call(CH.terminalPairWithMain, { host: host.trim(), port: Number(port), code: code.trim() })
      setCode('')
      flash('وصل شد؛ کلید این صندوق ذخیره شد.')
      await loadStatus()
    } catch (e: any) {
      setPairErr(e?.message || 'جفت‌سازی انجام نشد.')
    } finally {
      setBusy(false)
    }
  }

  const doRetryPending = async () => {
    setRetryBusy(true)
    try {
      const result = await call(CH.terminalClientRetryPending, {})
      flash('نتیجهٔ درخواست قبلی از صندوق اصلی دریافت شد؛ درخواست تازه‌ای ساخته نشد.')
      await loadStatus()
      return result
    } catch (e: any) {
      flash(e?.message || 'وضعیت هنوز روشن نیست؛ درخواست تازه ثبت نکنید.', false)
      await loadStatus()
    } finally {
      setRetryBusy(false)
    }
  }

  const doForget = async () => {
    if (!window.confirm('جفت‌سازی فراموش شود؟ برای وصل دوباره باید کد تازه از برنامهٔ اصلی بگیرید.')) return
    setBusy(true)
    try {
      await call(CH.terminalClientForget, {})
      flash('جفت‌سازی فراموش شد؛ کد تازه بگیرید.')
      await loadStatus()
    } catch (e: any) {
      flash(e?.message || 'انجام نشد.', false)
    } finally {
      setBusy(false)
    }
  }

  const doTestPrint = async () => {
    setTestBusy(true)
    setTestMsg(null)
    try {
      const r = await call<{ deviceName: string; pageSizeLabel: string }>(CH.printTestPage, {
        profile: 'INVOICE',
        deviceName: printerName || undefined
      })
      setTestMsg({
        text: `برگهٔ آزمایشی روی «${r.deviceName}» با اندازهٔ ${r.pageSizeLabel} چاپ شد.`,
        ok: true
      })
    } catch (e: any) {
      setTestMsg({ text: e?.message || 'چاپ نشد؛ چاپگر و کاغذ را ببینید.', ok: false })
    } finally {
      setTestBusy(false)
    }
  }

  const doSavePrinter = async () => {
    if (!printerName) return
    setBusy(true)
    try {
      await call(CH.printSetDefault, { profile: 'INVOICE', printerName })
      flash('چاپگر رسید ذخیره شد.')
    } catch (e: any) {
      flash(e?.message || 'ذخیره نشد.', false)
    } finally {
      setBusy(false)
    }
  }

  const paired = status?.mode === 'terminal' && !!status.config

  return (
    <Modal open={open} title="اتصال و چاپگر" onClose={onClose} width="max-w-2xl">
      <div className="space-y-4 text-sm">
        {msg ? (
          <div className={msg.ok ? 'bg-emerald-50 border border-emerald-300 px-3 py-2' : 'bg-amber-50 border border-amber-300 px-3 py-2'}>
            {msg.text}
          </div>
        ) : null}

        {/* ── اتصال ── */}
        <section className="border rounded p-3 space-y-2">
          <h3 className="font-bold">اتصال به برنامهٔ اصلی</h3>
          {paired && status?.config ? (
            <>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2 py-1 rounded bg-slate-100 font-bold" data-testid="conn-chip">
                  {connectionChipText(status, online)}
                </span>
                <span dir="ltr" className="text-xs text-slate-600">
                  {status.config.host}:{status.config.port}
                </span>
              </div>
              <p className="text-xs text-slate-600">
                اگر نشانی رایانهٔ اصلی عوض شود (مثلاً با خاموش و روشن شدن مودم)، برنامه خودش آن را در
                همان شبکهٔ داخلی پیدا می‌کند (۴-۱۴۸) و فقط به همین رایانهٔ جفت‌شده وصل می‌شود.
              </p>
              {status?.pendingError ? (
                <div className="border border-red-400 bg-red-50 rounded p-3 text-sm" role="alert">
                  {status.pendingError} جفت‌سازی را پاک نکنید و درخواست تازه نفرستید؛ دسترسی امن سیستم‌عامل را بررسی کنید.
                </div>
              ) : null}
              {status?.pendingRequest ? (
                <div className="border border-amber-400 bg-amber-50 rounded p-3 space-y-2" role="alert">
                  <strong>نتیجهٔ یک درخواست قبلی هنوز قطعی نیست.</strong>
                  <p className="text-xs">درخواست تازه نسازید. برنامه همان درخواست و شناسهٔ پیگیری را دوباره از صندوق اصلی می‌پرسد.</p>
                  <code dir="ltr" className="block text-xs break-all">{status.pendingRequest.requestKey}</code>
                  <button className="btn" onClick={() => void doRetryPending()} disabled={retryBusy || busy}>
                    {retryBusy ? 'در حال بررسی…' : 'پیگیری همان درخواست'}
                  </button>
                </div>
              ) : null}
              <button className="btn" onClick={() => void doForget()} disabled={busy || !!status?.pendingRequest || !!status?.pendingError}>
                فراموش کردن جفت‌سازی (کد تازه لازم است)
              </button>
            </>
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-slate-600">
                کد جفت‌سازی را از برنامهٔ اصلی (تنظیمات ← صندوق‌های فرعی) بگیرید؛ هر بار کد تازه می‌خواهد.
              </p>
              <div className="flex gap-2 flex-wrap items-end">
                <label className="flex flex-col gap-1">
                  <span className="text-xs">نشانی رایانهٔ اصلی</span>
                  <input className="inp" dir="ltr" value={host} onChange={(e) => setHost(e.target.value)} placeholder="192.168.1.10" />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs">پورت</span>
                  <input className="inp" dir="ltr" value={port} onChange={(e) => setPort(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs">کد جفت‌سازی</span>
                  <input className="inp" dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXXXXXX" maxLength={8} />
                </label>
                <button className="btn" onClick={() => void doPair()} disabled={busy}>
                  {busy ? 'در حال وصل…' : 'وصل شدن'}
                </button>
              </div>
              {pairErr ? <div className="text-red-700 text-xs">{pairErr}</div> : null}
            </div>
          )}
        </section>

        {/* ── چاپگر ── */}
        <section className="border rounded p-3 space-y-2">
          <h3 className="font-bold">چاپگر همین رایانه</h3>
          <div className="flex gap-2 flex-wrap items-end">
            <label className="flex flex-col gap-1">
              <span className="text-xs">چاپگر رسید</span>
              <select className="inp" value={printerName} onChange={(e) => setPrinterName(e.target.value)}>
                {printers.length === 0 ? <option value="">(چاپگری دیده نشد)</option> : null}
                {printers.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.displayName}
                    {p.isDefault ? ' — پیش‌فرض ویندوز' : ''}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn" onClick={() => void loadPrinters()}>
              تازه کردن فهرست
            </button>
            <button className="btn" onClick={() => void doSavePrinter()} disabled={busy || !printerName}>
              ذخیرهٔ چاپگر
            </button>
            <button className="btn" onClick={() => void doTestPrint()} disabled={testBusy}>
              {testBusy ? 'در حال چاپ…' : 'چاپ آزمایشی'}
            </button>
          </div>
          {testMsg ? (
            <div className={testMsg.ok ? 'text-emerald-800' : 'text-red-700'} data-testid="test-print-msg">
              {testMsg.text}
            </div>
          ) : null}
          <p className="text-xs text-slate-600">
            اندازهٔ کاغذ از همین برگهٔ آزمایشی دیده می‌شود؛ رسیدهای فروش با همان کد چاپِ این رایانه
            چاپ می‌شوند، از رسیدی که برنامهٔ اصلی ساخته است.
          </p>
        </section>
      </div>
    </Modal>
  )
}
