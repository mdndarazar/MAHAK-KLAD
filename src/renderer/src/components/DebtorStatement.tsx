/**
 * دفتر آزمون ۴-۸۷ — «صورت‌حساب بدهکار» (فقط خواندنی).
 *
 * یک صفحه برای همهٔ فاکتورهای یک بدهکار: ماندهٔ هر فاکتور، پرداخت‌ها و چک‌ها
 * با وضعیتشان (در جریان / پاس / برگشتی — هر برچسبی که سرور بدهد، از جمله
 * «تسویهٔ چک» ۴-۸۰ هنگامی که بیاید). جمع‌ها را سرور می‌دهد (`sale:debtor:statement`
 * پشت قفل «نسیه») و این صفحه هیچ محاسبهٔ پولی انجام نمی‌دهد.
 *
 * ثبت پرداختی: دکمهٔ کنار هر فاکتور «همان پنجرهٔ پرداختی‌ها / اقساط» را باز
 * می‌کند (یک نمونهٔ `InvoicePaymentsModal` داخل همین صفحه)؛ پس از هر پرداخت
 * صورت‌حساب تازه می‌شود (بند ۴-۸۷). چاپ حرارتی از `print:debtorStatement`
 * (همان کاغذ رسید فروش)، چاپ A4 از `print:a4` و اکسل از `exportExcel` — هر سه
 * با همان ردیف‌هایی که روی صفحه دیده می‌شوند.
 */
import { Fragment, useCallback, useEffect, useState } from 'react'
import Modal from './Modal'
import InvoicePaymentsModal from './InvoicePaymentsModal'
import SmsPreviewDialog from './SmsPreviewDialog'
import { call, CH } from '../lib/api'
import { exportTable } from '../lib/exportCsv'
import { printWith } from '../lib/printFlow'
import { isPrintCancelledError } from '../lib/printErrors'
import { faDigits, money } from '@shared/jalali'
import type { DebtorStatementView, DebtorSmsStatus } from '@shared/types'

type PaymentMethodOption = { id: number; label: string; kind?: string | null }

export default function DebtorStatement({
  open,
  invoiceId,
  phone,
  onClose,
  onChanged
}: {
  open: boolean
  /** فاکتوری که دکمهٔ «صورت‌حساب» روی همان ردیف زده شده (هویت بدهکار از آن) */
  invoiceId: number | null
  /** مسیر ۴-۸۸ — کلیک روی خط زرد: هویت از همان شمارهٔ تاییدشده */
  phone?: string | null
  onClose: () => void
  /** بعد از هر تغییرِ پرداختی تا فهرست میزبان هم تازه شود */
  onChanged?: (msg?: string) => void
}) {
  const [view, setView] = useState<DebtorStatementView | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [includeSettled, setIncludeSettled] = useState(false)
  /** پنجرهٔ «پرداختی‌ها / اقساط» روی همان فاکتور (همان پنجرهٔ امروز) */
  const [payFor, setPayFor] = useState<number | null>(null)
  const [methods, setMethods] = useState<PaymentMethodOption[]>([])
  const [printing, setPrinting] = useState(false)
  // دفتر آزمون ۴-۸۹ — وضعیت دکمهٔ «📩 پیامک یادآوری» برای همهٔ فاکتورها (یک درخواست)
  const [smsStatus, setSmsStatus] = useState<Record<string, DebtorSmsStatus> | null>(null)
  const [smsInvoice, setSmsInvoice] = useState<number | null>(null)

  const load = useCallback(async () => {
    if (!open || (invoiceId == null && !phone)) return
    setBusy(true)
    setErr(null)
    try {
      const v = await call<DebtorStatementView>(CH.debtorStatement, {
        invoiceId: invoiceId ?? undefined,
        phone: phone ?? undefined,
        includeSettled
      })
      setView(v)
    } catch (e: any) {
      setErr(e.message)
      setView(null)
    } finally {
      setBusy(false)
    }
  }, [open, invoiceId, phone, includeSettled])

  useEffect(() => {
    void load()
  }, [load])

  // دفتر آزمون ۴-۸۹ — وضعیت دکمه‌ها بعد از هر بار تازه‌شدن صورت‌حساب (یک درخواست برای همه)
  useEffect(() => {
    if (!open) {
      setSmsStatus(null)
      setSmsInvoice(null)
      return
    }
    const ids = (view?.invoices ?? []).map((i) => i.invoiceId)
    if (!ids.length) {
      setSmsStatus(null)
      return
    }
    let alive = true
    void (async () => {
      try {
        const s = await call<Record<string, DebtorSmsStatus>>(CH.debtorSms, {
          mode: 'status',
          invoiceIds: ids,
          kind: 'reminder'
        })
        if (alive) setSmsStatus(s)
      } catch {
        /* بی‌صدا؛ دکمه‌ها با وضعیت نامعلوم (معمولی) می‌مانند و پیش‌نمایش دلیل را می‌گوید */
      }
    })()
    return () => {
      alive = false
    }
  }, [open, view])

  useEffect(() => {
    if (!open) return
    setMsg(null)
    setErr(null)
    setPayFor(null)
    call<PaymentMethodOption[]>(CH.paymentMethods)
      .then((list) => setMethods((list ?? []).map((m) => ({ id: m.id, label: m.label, kind: m.kind ?? null }))))
      .catch(() => setMethods([]))
  }, [open])

  const flash = (m: string) => {
    setMsg(m)
    setErr(null)
    onChanged?.(m)
  }

  const printThermal = async () => {
    if (!view || printing) return
    setPrinting(true)
    setErr(null)
    try {
      const res = await printWith('INVOICE', (deviceName, opts) =>
        call(CH.printDebtorStatement, {
          invoiceId: invoiceId ?? undefined,
          phone: phone ?? undefined,
          includeSettled,
          deviceName,
          silent: opts?.silent
        })
      )
      if (res !== 'CANCELLED') setMsg('صورت‌حساب برای چاپ حرارتی فرستاده شد')
    } catch (e: any) {
      if (!isPrintCancelledError(e)) setErr(e.message)
    } finally {
      setPrinting(false)
    }
  }

  const a4Rows = () => {
    if (!view) return { rows: [] as (string | number)[][], totals: [] as (string | number)[] }
    const rows = view.invoices.map((inv) => [
      faDigits(inv.dateJalali),
      faDigits(String(inv.receiptNo)),
      money(inv.grandTotal),
      money(inv.paidTotal),
      money(inv.remaining),
      inv.dueJalali ? faDigits(inv.dueJalali) : '—'
    ])
    const totals: (string | number)[] = [
      'جمع',
      `${faDigits(view.invoices.length)} فاکتور`,
      money(view.invoices.reduce((s, i) => s + i.grandTotal, 0)),
      money(view.invoices.reduce((s, i) => s + i.paidTotal, 0)),
      money(view.totalRemaining),
      ''
    ]
    return { rows, totals }
  }

  const printA4 = async () => {
    if (!view) return
    setErr(null)
    try {
      const { rows, totals } = a4Rows()
      await call(CH.printA4, {
        title: `صورت‌حساب بدهکار${view.debtorName ? ` — ${view.debtorName}` : ''}`,
        meta: [
          view.debtorPhone ? `تلفن: ${faDigits(view.debtorPhone)}` : null,
          `${faDigits(view.openCount)} فاکتور باز`,
          `ماندهٔ کل: ${money(view.totalRemaining)} ریال`,
          view.pendingChequeTotal > 0 ? `از آن ${money(view.pendingChequeTotal)} ریال چک در جریان` : null
        ]
          .filter(Boolean)
          .join(' · '),
        headers: ['تاریخ', 'شماره', 'جمع', 'پرداخت‌شده', 'مانده', 'موعد'],
        rows,
        totals
      })
      setMsg('صورت‌حساب برای چاپ A4 فرستاده شد')
    } catch (e: any) {
      setErr(e.message)
    }
  }

  const exportExcel = async () => {
    if (!view) return
    setErr(null)
    try {
      const { rows, totals } = a4Rows()
      const res = await exportTable({
        fileName: `صورت-حساب-بدهکار${view.debtorName ? `-${view.debtorName}` : ''}`,
        sheetName: 'صورت حساب بدهکار',
        title: `صورت‌حساب بدهکار${view.debtorName ? ` — ${view.debtorName}` : ''}`,
        headers: ['تاریخ', 'شماره', 'جمع', 'پرداخت‌شده', 'مانده', 'موعد'],
        rows,
        totals
      })
      setMsg(res.canceled ? 'ساخت فایل خروجی لغو شد.' : `فایل اکسل ساخته شد: ${res.path}`)
    } catch (e: any) {
      setErr(e.message)
    }
  }

  return (
    <Modal
      open={open}
      title="صورت‌حساب بدهکار"
      onClose={onClose}
      width="max-w-5xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 kbd cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeSettled}
              onChange={(e) => setIncludeSettled(e.target.checked)}
              disabled={busy}
            />
            صورت‌حساب جمع تسویه‌شده‌ها هم بیایند
          </label>
          <div className="flex gap-2">
            <button className="btn" disabled={!view || printing} onClick={() => void printThermal()}>
              چاپ حرارتی
            </button>
            <button className="btn" disabled={!view} onClick={() => void printA4()}>
              چاپ A4
            </button>
            <button className="btn" disabled={!view} onClick={() => void exportExcel()}>
              خروجی اکسل
            </button>
            <button className="btn" onClick={onClose}>
              بستن
            </button>
          </div>
        </div>
      }
    >
      {err && <div className="rounded border border-rose-300 bg-rose-50 p-2 mb-2 text-rose-800">{err}</div>}
      {msg && <div className="rounded border border-emerald-300 bg-emerald-50 p-2 mb-2 text-emerald-800">{msg}</div>}

      {view && (
        <div className="mb-3 rounded border border-slate-200 bg-slate-50 p-3 grid grid-cols-2 md:grid-cols-4 gap-3">
          <div>
            <div className="kbd">بدهکار</div>
            <div className="font-bold">{view.debtorName ?? '—'}</div>
            {view.debtorPhone && (
              <div className="kbd">
                تلفن: <bdi dir="ltr">{faDigits(view.debtorPhone)}</bdi>
              </div>
            )}
          </div>
          <div>
            <div className="kbd">شمار فاکتورهای باز</div>
            <div className="font-bold">{faDigits(view.openCount)}</div>
            <div className="kbd">{faDigits(view.invoiceCount)} فاکتور در این صفحه</div>
          </div>
          <div>
            <div className="kbd">ماندهٔ کل</div>
            <div className="font-bold text-amber-800">{money(view.totalRemaining)} ریال</div>
          </div>
          <div>
            <div className="kbd">از آن چک در جریان</div>
            <div className="font-bold">{view.pendingChequeTotal > 0 ? `${money(view.pendingChequeTotal)} ریال` : '—'}</div>
          </div>
        </div>
      )}

      {busy && <div className="p-4 text-slate-500">در حال خواندن صورت‌حساب…</div>}

      {view && !busy && (
        <div className="overflow-auto max-h-[52vh] border border-slate-200 rounded">
          <table className="tbl">
            <thead className="sticky top-0 bg-white">
              <tr>
                <th>تاریخ</th>
                <th>شماره</th>
                <th>نوع</th>
                <th>مشتری</th>
                <th>جمع</th>
                <th>پرداخت‌شده</th>
                <th>مانده</th>
                <th>چک در جریان</th>
                <th>موعد</th>
                <th>وضعیت</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {view.invoices.map((inv) => (
                <Fragment key={inv.invoiceId}>
                  <tr className={inv.settled ? 'bg-emerald-50' : inv.remaining > 0 ? 'bg-amber-50' : ''}>
                    <td className="whitespace-nowrap">
                      {faDigits(inv.dateJalali)} <span className="kbd">{faDigits(inv.time)}</span>
                    </td>
                    <td className="font-bold">{faDigits(String(inv.receiptNo))}</td>
                    <td>{inv.orderTypeLabel}</td>
                    <td>{inv.customerName}</td>
                    <td>{money(inv.grandTotal)}</td>
                    <td>{money(inv.paidTotal)}</td>
                    <td className="font-bold text-amber-800">{money(inv.remaining)}</td>
                    <td>{inv.pendingChequeTotal > 0 ? money(inv.pendingChequeTotal) : '—'}</td>
                    <td>{inv.dueJalali ? faDigits(inv.dueJalali) : '—'}</td>
                    <td>{inv.settled ? 'تسویه‌شده ✔' : inv.settlementLabel}</td>
                    <td className="whitespace-nowrap">
                      <button
                        className="text-brand font-bold"
                        onClick={() => setPayFor(inv.invoiceId)}
                        title="ثبت پرداختی جدید (همان پنجرهٔ پرداختی‌ها / اقساط)؛ پس از هر پرداخت این صورت‌حساب تازه می‌شود"
                      >
                        ثبت پرداختی
                      </button>
                      {/* دفتر آزمون ۴-۸۹ — «📩 پیامک یادآوری بدهی» کنار هر فاکتور (فقط دستی؛
                          متن نهایی قبل از ارسال دیده می‌شود). بدون تلفن/ماژول/قالب ⇐ خاکستری
                          + یک خط دلیل؛ هیچ‌وقت جلوی ثبت پرداخت را نمی‌گیرد. */}
                      <span className="opacity-40 px-1">|</span>
                      <button
                        className={smsStatus?.[String(inv.invoiceId)]?.sendable === false ? 'text-slate-400' : 'text-brand'}
                        title={
                          smsStatus?.[String(inv.invoiceId)]?.sendable === false
                            ? smsStatus?.[String(inv.invoiceId)]?.reason
                            : 'پیش‌نمایش و ارسال یادآوری بدهی این فاکتور'
                        }
                        onClick={() => setSmsInvoice(inv.invoiceId)}
                      >
                        📩 پیامک
                      </button>
                      {smsStatus?.[String(inv.invoiceId)]?.sendable === false && smsStatus?.[String(inv.invoiceId)]?.reason ? (
                        <div className="text-[10px] text-slate-400 whitespace-normal">
                          {smsStatus?.[String(inv.invoiceId)]?.reason}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                  {inv.payments.map((p) => (
                    <tr key={p.id} className={p.kind === 'CHEQUE' && !p.counted ? 'bg-amber-50/60' : 'bg-slate-50/60'}>
                      <td colSpan={11} className="pr-8 text-xs text-slate-700 whitespace-nowrap">
                        پرداختی {faDigits(String(p.seq))} · {faDigits(p.dateJalali)} <span className="kbd">{faDigits(p.time)}</span> ·{' '}
                        {p.methodLabel} · {money(p.amount)}
                        {p.kind === 'CHEQUE'
                          ? ` · چک${p.chequeNo ? ` ${faDigits(p.chequeNo)}` : ''}${p.bankName ? ` ${p.bankName}` : ''}${
                              p.dueDateJalali ? ` · سررسید ${faDigits(p.dueDateJalali)}` : ''
                            } · ${p.chequeStatusLabel ?? ''}${p.clearedAtJalali ? ` · پاس ${faDigits(p.clearedAtJalali)}` : ''}${
                              !p.counted ? ' · در جریان — از مانده کم نمی‌شود' : ''
                            }`
                          : p.counted
                            ? ''
                            : ' · جزو پرداختی نیست'}
                      </td>
                    </tr>
                  ))}
                  {!inv.payments.length && (
                    <tr className="bg-slate-50/60">
                      <td colSpan={11} className="pr-8 text-xs text-slate-500">
                        پرداختی ثبت نشده است
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
              {!view.invoices.length && (
                <tr>
                  <td colSpan={11} className="text-center py-8 text-slate-400">
                    فاکتوری برای این بدهکار پیدا نشد
                  </td>
                </tr>
              )}
            </tbody>
            {!!view.invoices.length && (
              <tfoot>
                <tr className="bg-slate-100 font-bold">
                  <td colSpan={4}>جمع {faDigits(view.invoiceCount)} فاکتور</td>
                  <td>{money(view.invoices.reduce((s, i) => s + i.grandTotal, 0))}</td>
                  <td>{money(view.invoices.reduce((s, i) => s + i.paidTotal, 0))}</td>
                  <td className="text-amber-800">{money(view.totalRemaining)}</td>
                  <td>{view.pendingChequeTotal > 0 ? money(view.pendingChequeTotal) : '—'}</td>
                  <td colSpan={3}></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
      {view && view.pendingChequeTotal > 0 && (
        <div className="mt-2 text-xs text-slate-600">
          چک‌های در جریان تا «پاس شد» از ماندهٔ فاکتور کم نمی‌شوند؛ برگشتی جزو پرداختی نیست و مانده را سر جایش نگه می‌دارد.
        </div>
      )}

      {/* همان پنجرهٔ «پرداختی‌ها / اقساط» — پس از هر تغییر، صورت‌حساب تازه می‌شود */}
      {payFor != null && (
        <InvoicePaymentsModal
          open
          invoiceId={payFor}
          methods={methods}
          onClose={() => {
            setPayFor(null)
            void load()
          }}
          onChanged={(m) => {
            flash(m)
            void load()
          }}
        />
      )}
      {/* دفتر آزمون ۴-۸۹ — پیش‌نمایش متن نهایی یادآوری بدهی پیش از ارسال */}
      <SmsPreviewDialog
        open={smsInvoice != null}
        title="یادآوری بدهی"
        invoiceId={smsInvoice ?? 0}
        kind="reminder"
        onClose={() => setSmsInvoice(null)}
        onSent={() => flash('یادآوری بدهی در صف پیامک قرار گرفت.')}
      />
    </Modal>
  )
}
