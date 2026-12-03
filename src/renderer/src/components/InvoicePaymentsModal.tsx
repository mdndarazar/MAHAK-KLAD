import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Modal from './Modal'
import ConfirmDialog from './ConfirmDialog'
/** دفتر آزمون ۴-۸۷ — صورت‌حساب بدهکار از داخل همین پنجره */
import DebtorStatement from './DebtorStatement'
import DebtDuePicker from './DebtDuePicker'
import SmsPreviewDialog from './SmsPreviewDialog'
import JalaliDateInput from './JalaliDateInput'
import PaymentDestinationBox from './PaymentDestinationBox'
import PasswordField from './PasswordField'
import { call, CH } from '../lib/api'
// نشست ۲۲۲ · فاز ۳ — نقطه‌ی مشترک چاپ (پرسش/بی‌پرس + چاپگر)
import { printWith } from '../lib/printFlow'
import { isPrintCancelledError, isUnknownPrintMessage, printErrorMessage } from '../lib/printErrors'
import { faDigits, money, jalaliToday, toClock } from '@shared/jalali'
import { paymentMomentFields } from '@shared/paymentDateUi'
import {
  PaymentDestination,
  PAYMENT_DESTINATION_LABELS,
  MANAGER_ACCOUNT_ROW_NOTE
} from '@shared/enums'
import type { DebtorSmsStatus, InvoicePaymentRow, InvoicePaymentsView } from '@shared/types'
import OverpayFlowDialogs, { printOverpayCredit, type OverpayCreditPrintProblem } from './OverpayFlowDialogs'
import {
  isOverpayWarning,
  needsManagerPassword,
  overpayFlowStart,
  overpayFlowAskPassword,
  overpayCreditFlash,
  overpayCreditButton,
  type OverpayFlowState,
  type OverpayRequest,
  type OverpayCreditLike
} from '@shared/overpayFlow'

/**
 * ============== پرداختی‌ها / اقساط یک فاکتور (فروش نسیه) ==============
 * همه‌ی کاری که فروش نسیه لازم دارد، در یک پنجره:
 *
 *   • تاریخچه‌ی کامل پرداختی‌ها: پرداختی اول، دوم، سوم … هر کدام با تاریخ،
 *     ساعت، مبلغ و نوع پرداخت.
 *   • «باقی‌مانده» همیشه بالای پنجره، و علامت «تسویه‌شده» به‌محض صفر شدنش.
 *   • ثبت پرداختی جدید (مثلاً یک ماه بعد که مشتری قسط دوم را می‌آورد): مبلغ +
 *     روش پرداخت ⇒ یک رکورد جدید با تاریخ و ساعت همان لحظه.
 *   • ثبت چک: مبلغ چک، سررسید (موعد)، شماره چک و بانک. چک تا وقتی «پاس» نشده
 *     باشد باقی‌مانده را کم نمی‌کند؛ با زدن «پاس شد» مبلغش مثل پرداخت نقدی به
 *     جمع پرداختی‌ها اضافه می‌شود و اگر باقی‌مانده صفر شود فاکتور خودکار
 *     «تسویه‌شده» علامت می‌خورد.
 *   • هر پرداختی/چک اشتباه، قابل حذف است و همه‌ی جمع‌ها بازمحاسبه می‌شوند.
 *
 * هیچ‌کدام از این کارها به اقلام فاکتور و موجودی انبار دست نمی‌زند.
 * ====================================================================
 */
interface Method {
  id: number
  label: string
  /**
   * کار الف — `kind` روش پرداخت (CASH | CARD | CREDIT | CUSTOM …). کادر «مقصد
   * پول» گزینه‌هایش را از همین می‌گیرد، پس هیچ‌وقت گزینه‌ای نشان داده نمی‌شود که
   * سرور ردش کند. اگر صفحه‌ی میزبان آن را پاس نکند، هر سه گزینه باز است و
   * اعتبارسنجی نهایی سمت سرور انجام می‌شود.
   */
  kind?: string | null
}

/** روش CREDIT نسیه است و STORE/EXCHANGE_CREDIT تنها از ledger اختصاصی ساخته می‌شوند. */
function isDirectPaymentMethod(method: Method): boolean {
  return !['CREDIT', 'STORE_CREDIT', 'EXCHANGE_CREDIT'].includes(method.kind ?? '')
}

/** همان کلید تا پاسخ قطعی نگه داشته می‌شود؛ fallback فقط برای runtime قدیمی است. */
function newPaymentRequestKey(): string {
  const uuid = globalThis.crypto?.randomUUID?.()
  return uuid
    ? `payment-add-${uuid}`
    : `payment-add-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`
}

/**
 * دفتر آزمون ۴-۵۹ — چکِ بیشتر از «ماندهٔ فاکتور منهای چک‌های در جریان»: فقط هشدار (ثبت با «بله، ثبت کن» همان ثبت امروز است).
 * `null` ⇐ بی هشدار. نقد و کارت این‌جا نمی‌آیند؛ سرور بیشتر از مانده را برایشان مثل امروز رد می‌کند.
 */
export function chequeOverText(value: number, remaining: number, pending: number): string | null {
  const free = Math.max(0, Math.round(remaining) - Math.max(0, Math.round(pending)))
  if (!(value > free)) return null
  return pending > 0
    ? `مبلغ چک ${money(value)} ریال، ${money(value - free)} ریال بیشتر از ماندهٔ آزاد ${money(free)} ریال است؛ از ماندهٔ ${money(remaining)} ریال، ${money(pending)} ریال در چک‌های در جریان است.`
    : `مبلغ چک ${money(value)} ریال، ${money(value - free)} ریال از ماندهٔ ${money(free)} بیشتر است.`
}

export default function InvoicePaymentsModal({
  open,
  invoiceId,
  methods,
  onClose,
  onChanged,
  debtReceiptPrint = false
}: {
  open: boolean
  invoiceId: number | null
  methods: Method[]
  onClose: () => void
  /** بعد از هر تغییر صدا زده می‌شود تا فهرست فاکتورها تازه شود */
  onChanged?: (msg: string) => void
  /** تیک تنظیمات مدیر: بعد از ثبت موفق، فیش وصول چاپ شود. پیش‌فرض خاموش. */
  debtReceiptPrint?: boolean
}) {
  const directPaymentMethods = useMemo(() => methods.filter(isDirectPaymentMethod), [methods])
  const [view, setView] = useState<InvoicePaymentsView | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<
    | null
    | { paymentId: number; state: 'printing' }
    | { paymentId: number; state: 'done' }
    | { paymentId: number; state: 'unknown'; msg: string }
    | { paymentId: number; state: 'failed'; msg: string }
  >(null)
  const receiptPrintingRef = useRef(false)
  /** دفتر آزمون ۴-۸۷ — صورت‌حساب همهٔ فاکتورهای همین بدهکار */
  const [statementOpen, setStatementOpen] = useState(false)
  /** retry همان کلیک/timeout باید همان ردیف Payment را بخواند، نه ردیف دوم بسازد. */
  const addPaymentRequestKey = useRef<string | null>(null)

  // ---- فرم پرداختی جدید ----
  const [kind, setKind] = useState<'CASH' | 'CHEQUE'>('CASH')
  const [amount, setAmount] = useState(0)
  const [methodId, setMethodId] = useState<number | null>(null)
  const [paidAtJalali, setPaidAtJalali] = useState(jalaliToday())
  /**
   * بخش ۷ — «ساعت پرداختی». پیش‌فرض همین لحظه و قابل تغییر دستی (پولی که دیروز
   * ساعت ۱۹ گرفته شده و امروز ثبت می‌شود). ورودی بی‌معنا سمت main بی‌صدا نادیده
   * گرفته می‌شود و همان ساعت خودکار می‌نشیند، پس هیچ‌وقت مانع ثبت پرداختی نیست.
   */
  const [paidAtTime, setPaidAtTime] = useState(() => toClock(new Date(), false))
  /** AUDIT-S136-03 — فقط تاریخ/ساعتی که کاربر آگاهانه عوض کرده فرستاده می‌شود */
  const [dateTouched, setDateTouched] = useState(false)
  const [timeTouched, setTimeTouched] = useState(false)
  const [note, setNote] = useState('')
  const [chequeNo, setChequeNo] = useState('')
  const [bankName, setBankName] = useState('')
  const [dueDateJalali, setDueDateJalali] = useState(jalaliToday())
  /** پرداختی/چکی که کاربر دکمه‌ی حذفش را زده (تایید دو مرحله‌ای) */
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null)
  /**
   * ------------------ بخش ۸ — «مبلغ بیشتر از باقی‌مانده» ------------------
   * سرور (`addPayment`) وقتی مبلغ واردشده از باقی‌ماندهٔ بدهی بیشتر باشد و تایید
   * آگاهانه نیامده باشد، یک *هشدار فارسی با اعداد دقیق* برمی‌گرداند — نه یک
   * دیوار. همان متن را در یک دیالوگ دو دکمه‌ای نشان می‌دهیم و با «بله، ثبت کن»
   * همان درخواست را با `confirmOverpay: true` دوباره می‌فرستیم؛ آن وقت *کل*
   * مبلغ واردشده ثبت و مقدار اضافه روی همان رکورد ذخیره می‌شود.
   */
  /**
   * نشست ۶۲ · بند ۴-۳۵/۴-۵۵ — فلوی چهارمرحله‌ای (هشدار ⇒ «کد اعتبار صادر
   * بشود؟» ⇒ چاپ کد / ردیف دریافت پول اضافه). همه‌ی تصمیم‌ها در
   * `@shared/overpayFlow` است؛ اینجا فقط نمایش و ارسال.
   */
  const [flow, setFlow] = useState<OverpayFlowState | null>(null)
  /** رمز برای کدام مسیر خواسته شده: ثبت پرداخت، یا دکمه‌ی صدور از اضافه‌دریافت موجود */
  const [pwTarget, setPwTarget] = useState<'payment' | 'issue'>('payment')
  /** آخرین کد اعتبار صادرشده از مبلغ اضافه (برای نمایش و چاپ دوباره) */
  const [issuedCredit, setIssuedCredit] = useState<(OverpayCreditLike & { id?: number }) | null>(null)
  const issuedCreditOpenRef = useRef(false)
  const [creditPrinting, setCreditPrinting] = useState(false)
  const [creditPrintProblem, setCreditPrintProblem] = useState<OverpayCreditPrintProblem>(null)
  /**
   * ---------------- کار الف — «مقصد پول» (بدون پیش‌فرض) ----------------
   * دو حالت جدا دارد و عمداً دو state جدا:
   *   • `destination`  ⇒ فرم «ثبت پرداختی جدید» (پرداختی نسیه).
   *   • `clearing`/`clearDest` ⇒ پنجره‌ی «پاس شد» یک چک مشخص.
   * هیچ‌کدام مقدار اولیه ندارند و بعد از هر ثبت موفق پاک می‌شوند، تا مقصدِ
   * پرداختیِ قبلی بی‌صدا روی پرداختی بعدی ننشیند.
   */
  const [destination, setDestination] = useState<PaymentDestination | null>(null)
  const [destWarn, setDestWarn] = useState<string | null>(null)
  /** ۴-۵۹ — هشدار چکِ بیشتر از مانده (پیش از هر ثبتی) */
  const [chequeOver, setChequeOver] = useState<string | null>(null)
  useEffect(() => setChequeOver(null), [amount, kind])
  const [clearing, setClearing] = useState<{ id: number; amount: number; methodKind?: string | null } | null>(null)
  const [clearDest, setClearDest] = useState<PaymentDestination | null>(null)
  const [clearWarn, setClearWarn] = useState<string | null>(null)
  /**
   * نشست ۱۳۶ (S136-2) — دوره‌ی بسته برای پرداخت/ابطال/وضعیت چک. مثل صفحه‌ی
   * برگشت، دو فیلد «رمز مدیر» و «دلیل» فقط *بعد از* پیام سرور ظاهر می‌شوند.
   */
  const [lockNeeded, setLockNeeded] = useState(false)
  const [lockPw, setLockPw] = useState('')
  const [lockReason, setLockReason] = useState('')
  /** نشست ۲۰۰ — پاس/برگشت/در جریان چک در دوره‌ی باز هم رمز می‌خواهد. */
  const [chequePw, setChequePw] = useState('')
  const [chequeGate, setChequeGate] = useState(false)
  /**
   * ---------------- دفتر آزمون ۴-۷۹/۴-۸۰ — کارهای تازهٔ چک ----------------
   * چهار پنجره، همه با رمز پنل نسیه و دلیلِ خودشان (پیش‌فرض ندارند):
   *   • `replacing`  — «جایگزینی چک»: با چک تازه (مبلغ ≤ کمترِ چک و بدهی آزاد)
   *                   یا با نقد/کارت (همان تراکنش، «پول همان‌جا می‌رود که امروز»).
   *   • `settling`   — «تسویهٔ چک»: پول امروز جای کاغذ؛ سؤال کاغذ برای چک در جریان.
   *   • `voidPending`— ابطال/عودت دستی چک در جریان یا برگشتی با یکی از دو واژه.
   *   • `closing`    — «بستن چک» برگشتیِ باز وقتی بدهی صفر و پول جدا ثبت شده.
   * خط «X از Y پرداخت شد» روی همان ردیفِ پرداخت تسویه دیده می‌شود.
   */
  type ReplaceFlow = {
    row: InvoicePaymentRow
    mode: 'cheque' | 'cash'
    amount: string
    chequeNo: string
    bankName: string
    dueDateJalali: string
    destination: '' | 'CASH' | 'CARD' | 'MANAGER'
    methodId: number | null
    why: string
  } | null
  type SettleFlow = {
    row: InvoicePaymentRow
    amount: string
    destination: '' | 'CASH' | 'CARD' | 'MANAGER'
    methodId: number | null
    paperConfirmed: boolean
    newChequeNo: string
    newBankName: string
    newDueDateJalali: string
    why: string
  } | null
  type VoidPendingFlow = { row: InvoicePaymentRow; reason: '' | 'عودت به مشتری' | 'اشتباه ثبت شده بود'; note: string } | null
  type CloseFlow = { row: InvoicePaymentRow; why: string } | null
  const [replacing, setReplacing] = useState<ReplaceFlow>(null)
  const [settling, setSettling] = useState<SettleFlow>(null)
  const [voidPending, setVoidPending] = useState<VoidPendingFlow>(null)
  const [closing, setClosing] = useState<CloseFlow>(null)
  /** پیام خطای داخل همین پنجره‌ها (رمزِ نادرست، مبلغ بیش از سقف، …) */
  const [flowError, setFlowError] = useState<string | null>(null)
  /** ۴-۱۱۳ — دلیلِ نوشته‌شده در پنجرهٔ سراسری «کار در دورهٔ بسته‌شده» برای ارسال بعدی */
  const gateReasonRef = useRef('')
  const lockFields = () =>
    lockNeeded && lockPw
      ? { managerPassword: lockPw, overrideReason: lockReason.trim() || gateReasonRef.current || null }
      : gateReasonRef.current
        ? { overrideReason: gateReasonRef.current }
        : {}
  const noteLock = (message: string) => {
    if (message.includes('دوره بسته شده است') || message.includes('دوره‌ی بسته')) setLockNeeded(true)
  }
  const clearLock = () => {
    setLockNeeded(false)
    setLockPw('')
    setLockReason('')
    gateReasonRef.current = ''
  }
  /**
   * ۴-۱۱۳ — پنجرهٔ سراسری با هر راهی باز شد (رمز/کد/راه دور): دلیل را برای همین
   * «ثبت» برمی‌داریم و پنل قفلِ خودِ صفحه (که دیگر لازم نیست) برمی‌گردد.
   */
  useEffect(() => {
    const onReason = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: unknown; reason?: unknown }>).detail
      if (detail?.id !== 'period.closed-entry') return
      gateReasonRef.current = typeof detail.reason === 'string' ? detail.reason : ''
      setLockNeeded(false)
      setLockPw('')
      setLockReason('')
    }
    window.addEventListener('mahak-gate-reason', onReason)
    return () => window.removeEventListener('mahak-gate-reason', onReason)
  }, [])

  /** دفتر آزمون ۴-۸۳ — موعد پرداخت نسیهٔ همین فاکتور (دیده و عوض می‌شود). */
  const [debtDue, setDebtDue] = useState<string | null>(null)
  const [dueErr, setDueErr] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!invoiceId) return
    setLoading(true)
    try {
      const v = await call<InvoicePaymentsView>(CH.salePayments, { invoiceId })
      setView(v)
      setErr(null)
      // پیش‌فرض مبلغ = همان باقی‌مانده (کار روزانه: مشتری کل مانده را می‌آورد)
      setAmount(v?.remaining ?? 0)
      // دفتر آزمون ۴-۸۳ — موعد از AuditLog خوانده می‌شود (خالی ⇐ روز بعدِ فاکتور)
      call<{ dueJalali: string | null }>(CH.debtDueGet, { invoiceId })
        .then((d) => setDebtDue(d?.dueJalali ?? null))
        .catch(() => setDebtDue(null))
    } catch (e: any) {
      setErr(e.message)
    } finally {
      setLoading(false)
    }
  }, [invoiceId])

  useEffect(() => {
    if (!open) {
      issuedCreditOpenRef.current = false
      addPaymentRequestKey.current = null
      return
    }
    setKind('CASH')
    setNote('')
    setChequeNo('')
    setBankName('')
    setPaidAtJalali(jalaliToday())
    setPaidAtTime(toClock(new Date(), false))
    setDateTouched(false)
    setTimeTouched(false)
    setDueDateJalali(jalaliToday())
    setMsg(null)
    setErr(null)
    setReceipt(null)
    setConfirmDelete(null)
    setDestination(null)
    setDestWarn(null)
    setClearing(null)
    setClearDest(null)
    setClearWarn(null)
    setFlow(null)
    // دفتر آزمون ۴-۷۹/۴-۸۰ — پنجره‌های چک هم با بستن مدال پاک می‌شوند
    setReplacing(null)
    setSettling(null)
    setVoidPending(null)
    setClosing(null)
    setFlowError(null)
    setChequePw('')
    setChequeGate(false)
    issuedCreditOpenRef.current = false
    setIssuedCredit(null)
    setCreditPrinting(false)
    setCreditPrintProblem(null)
    setMethodId((cur) =>
      cur != null && directPaymentMethods.some((method) => method.id === cur) ? cur : directPaymentMethods[0]?.id ?? null
    )
    setStatementOpen(false)
    setDebtDue(null)
    setDueErr(null)
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, invoiceId])

  const flash = (m: string) => {
    setMsg(m)
    setErr(null)
    onChanged?.(m)
  }

  const printDebtReceipt = async (paymentId: number, reprint = false) => {
    // دفتر آزمون ۴-۸۲ — «چاپ رسید» همیشه؛ فقط چاپ خودکار پس از «ثبت پرداختی» پشت تیک تنظیمات است
    if (!paymentId || receiptPrintingRef.current) return
    receiptPrintingRef.current = true
    setReceipt({ paymentId, state: 'printing' })
    try {
      /**
       * فاز ۳ — فیش پرداختی هم از مسیر مشترک چاپ می‌گذرد. انصراف از پنجره‌ی
       * انتخاب چاپگر یعنی هیچ چاپی انجام نشد؛ پیام خطا هم نمی‌آید (لغو قطعی).
       */
      const res = await printWith('INVOICE', (deviceName, opts) =>
        call(CH.printDebtPayment, { paymentId, reprint, deviceName, silent: opts?.silent })
      )
      setReceipt(res === 'CANCELLED' ? null : { paymentId, state: 'done' })
    } catch (e: any) {
      if (isPrintCancelledError(e)) {
        setReceipt(null)
        return
      }
      const raw = printErrorMessage(e)
      const unknown = isUnknownPrintMessage(e)
      setReceipt({
        paymentId,
        state: unknown ? 'unknown' : 'failed',
        msg: unknown
          ? 'پرداخت ثبت شده است. معلوم نیست فیش چاپ شده باشد؛ قبل از تلاش دوباره کاغذ و صف چاپگر را نگاه کنید.'
          : `پرداخت ثبت شده است؛ فیش چاپ نشد: ${raw}`
      })
    } finally {
      receiptPrintingRef.current = false
    }
  }

  /** روش پرداختِ انتخاب‌شده‌ی فرم (برای فیلتر کردن گزینه‌های کادر مقصد). */
  const selectedMethod = useMemo(() => methods.find((m) => m.id === methodId) ?? null, [methods, methodId])

  /** چاپ کد اعتبار از همان کانال چاپ اسناد اعتبار (بدون ساخت مسیر چاپ جدید) */
  const printIssuedCredit = async (credit: { id?: number } | null, opts?: { reprintPassword?: string }) => {
    if (creditPrinting) return
    setCreditPrinting(true)
    setCreditPrintProblem(null)
    try {
      // نشست ۳۱۶ — چاپِ اولِ صدور بدون رمز؛ چاپ دوباره ⇒ reprint:true + رمز (سرور strict می‌سنجد)
      const problem = await printOverpayCredit(
        credit,
        opts?.reprintPassword ? { reprint: true, password: opts.reprintPassword } : undefined
      )
      if (problem) {
        if (issuedCreditOpenRef.current) setCreditPrintProblem(problem)
        else {
          setErr(problem.msg)
          onChanged?.(problem.msg)
        }
      }
    } finally {
      setCreditPrinting(false)
    }
  }

  const onCreditIssued = async (credit: (OverpayCreditLike & { id?: number }) | null | undefined) => {
    if (!credit?.id) return
    issuedCreditOpenRef.current = true
    setIssuedCredit(credit)
    // مرحله ۳ بند ۴-۳۵: «اگر بله، کد اعتباری چاپ شود»
    await printIssuedCredit(credit)
  }

  /**
   * بند ۴-۵۵ — «صدور اعتبار از اضافه‌دریافت» برای اضافه‌دریافتِ *موجود* (مثلاً
   * بعد از برگشت جزئی یا پاس شدن چک). مبلغ خالی = کل مبلغ آزاد (سقف را سرور تعیین می‌کند).
   */
  const issueFromOverpay = async (managerPassword?: string) => {
    if (busy || !invoiceId) return
    setBusy(true)
    try {
      const res = await call<any>(CH.saleOverpayCredit, { invoiceId, managerPassword: managerPassword || undefined })
      setFlow(null)
        await load()
      flash(overpayCreditFlash(res, money, faDigits))
      await onCreditIssued(res)
    } catch (e: any) {
      const message = String(e.message ?? '')
      if (needsManagerPassword(message)) {
        setPwTarget('issue')
        setFlow(overpayFlowAskPassword(null, message))
      } else setErr(message)
    } finally {
      setBusy(false)
    }
  }

  const addPayment = async (req: OverpayRequest = {}, chequeOverOk = false) => {
    if (busy) return
    const value = Math.round(amount || 0)
    if (value <= 0) return setErr('مبلغ پرداختی باید بزرگ‌تر از صفر باشد.')
    // دفتر آزمون ۴-۵۹ — فقط هشدار، بی رمز و بی جلوگیری: «بله، ثبت کن» همان ثبت امروز و «اصلاح مبلغ» هیچ ثبتی
    const over = kind === 'CHEQUE' && !chequeOverOk ? chequeOverText(value, view?.remaining ?? 0, view?.pendingChequeTotal ?? 0) : null
    setChequeOver(over)
    if (over) return
    /**
     * کار الف — مقصد پول برای پرداختیِ *دریافت‌شده* اجباری است. ثبت خودِ چک
     * مقصد نمی‌خواهد (چکِ در جریان هنوز پولی نیست و مقصدش لحظه‌ی «پاس شد»
     * پرسیده می‌شود).
     */
    if (kind === 'CASH' && !destination) {
      setDestWarn('اول مقصد پول را انتخاب کنید: این پول به کارتخوان فروشگاه آمده، نقد در صندوق، یا به حساب مدیر؟')
      return
    }
    setBusy(true)
    setDestWarn(null)
    const idempotencyKey = addPaymentRequestKey.current ?? (addPaymentRequestKey.current = newPaymentRequestKey())
    let printedPaymentId: number | null = null
    try {
      const res = await call<any>(CH.salePaymentAdd, {
        invoiceId,
        idempotencyKey,
        kind,
        amount: value,
        // نشست ۶۲ — confirmOverpay / overpayAsCredit / managerPassword فقط از ماشین حالت فلو
        ...req,
        methodId: kind === 'CASH' ? methodId : null,
        // کار الف: مقصد پول فقط برای پرداختیِ دریافت‌شده معنا دارد
        destination: kind === 'CASH' ? destination : null,
        note: note.trim() || null,
        ...paymentMomentFields({ paidAtJalali, paidAtTime, dateTouched, timeTouched }),
        chequeNo: kind === 'CHEQUE' ? chequeNo.trim() || null : null,
        bankName: kind === 'CHEQUE' ? bankName.trim() || null : null,
        dueDateJalali: kind === 'CHEQUE' ? dueDateJalali : null,
        ...lockFields()
      })
      // پاسخ commit شد؛ اقدام بعدی باید کلید تازه داشته باشد. اگر call خطا بدهد
      // این خط اجرا نمی‌شود و همان کلید برای retry امن حفظ می‌ماند.
      addPaymentRequestKey.current = null
      clearLock()
      setNote('')
      setChequeNo('')
      setBankName('')
      // مقصد هم پاک می‌شود تا برای پرداختی بعدی دوباره و آگاهانه انتخاب شود
      setDestination(null)
      setFlow(null)
        await load()
      flash(
        (kind === 'CHEQUE'
          ? `چک ${money(value)} ریال با سررسید ${faDigits(dueDateJalali)} ثبت شد (تا پاس شدن، باقی‌مانده کم نمی‌شود)`
          : `پرداختی ${faDigits(res?.payment?.seq ?? 0)} به مبلغ ${money(value)} ریال ثبت شد` +
            ` · مقصد پول: ${PAYMENT_DESTINATION_LABELS[destination ?? ''] ?? '—'}` +
            (destination === PaymentDestination.MANAGER ? ` (${MANAGER_ACCOUNT_ROW_NOTE})` : '')) +
          ` · باقی‌مانده ${money(res?.remaining ?? 0)} ریال` +
          (res?.settled ? ' · فاکتور تسویه شد ✔' : '') +
          (res?.overpayCredit?.id
            ? ` · ${overpayCreditFlash(res.overpayCredit, money, faDigits)}`
            : res?.overpayAmount > 0
              ? ` · مبلغ اضافه‌ی دریافتی: ${money(res.overpayAmount)} ریال (ردیف «دریافت پول اضافه» در گزارش فاکتور و گزارشات فروش)`
              : res?.overpaid
                ? ' · توجه: جمع پرداختی‌ها از مبلغ فاکتور بیشتر شد'
                : '')
      )
      if (res?.overpayCredit?.id) await onCreditIssued(res.overpayCredit)
      printedPaymentId = Number(res?.payment?.id ?? 0) || null
    } catch (e: any) {
      const message = String(e.message ?? '')
      // بند ۴-۳۵ مرحله ۱: همان هشدار قابل‌تایید سرور ⇒ شروع فلو
      if (isOverpayWarning(message))
        setFlow(overpayFlowStart(message, { entryKind: kind, methodKind: kind === 'CASH' ? selectedMethod?.kind ?? null : null }))
      // سقف اعتبار: همان درخواست مرحله ۳ با رمز مدیر تکرار می‌شود
      else if (needsManagerPassword(message) && req.overpayAsCredit) {
        setPwTarget('payment')
        setFlow(overpayFlowAskPassword({ step: 'submit', message: null, eligible: true, request: req }, message))
      } else {
        noteLock(message)
        setErr(message)
      }
    } finally {
      setBusy(false)
    }
    if (debtReceiptPrint && printedPaymentId) void printDebtReceipt(printedPaymentId)
  }

  // دفتر آزمون ۴-۸۹ — وضعیت دکمهٔ «📩 پیامک» کنار هر پرداختی (خاکستری+دلیل)
  const [smsStatus, setSmsStatus] = useState<Record<string, DebtorSmsStatus> | null>(null)
  const [smsPayment, setSmsPayment] = useState<number | null>(null)
  useEffect(() => {
    if (!open) {
      setSmsStatus(null)
      setSmsPayment(null)
      return
    }
    let alive = true
    void (async () => {
      try {
        const s = await call<Record<string, DebtorSmsStatus>>(CH.debtorSms, {
          mode: 'status',
          invoiceIds: [invoiceId],
          kind: 'receipt'
        })
        if (alive) setSmsStatus(s)
      } catch {
        /* بی‌صدا؛ دکمه با وضعیت نامعلوم (معمولی) می‌ماند و پیش‌نمایش خودش دلیل را می‌گوید */
      }
    })()
    return () => {
      alive = false
    }
  }, [open, invoiceId])
  const smsFor = (id: number) => smsStatus?.[String(id)]

  const setStatus = async (
    id: number,
    status: 'PENDING' | 'CLEARED' | 'BOUNCED',
    chequeDestination: PaymentDestination | null = null
  ) => {
    if (busy) return
    const pw = (chequePw || lockPw).trim()
    if (!pw) {
      setChequeGate(true)
      const message = 'برای پاس / برگشت / در جریان کردن چک، رمز مدیر یا رمز دوم/سوم نسیه لازم است.'
      if (status === 'CLEARED') setClearWarn(message)
      else setErr(message)
      return
    }
    setBusy(true)
    try {
      const res = await call<any>(CH.saleChequeStatus, { id, status, destination: chequeDestination, managerPassword: pw, ...lockFields() })
      clearLock()
      setChequePw('')
      setChequeGate(false)
      setClearing(null)
      setClearDest(null)
      setClearWarn(null)
      await load()
      flash(
        (status === 'CLEARED'
          ? 'چک «پاس شد» علامت خورد و مبلغش به پرداختی‌های فاکتور اضافه شد' +
            ` · مقصد پول: ${PAYMENT_DESTINATION_LABELS[chequeDestination ?? ''] ?? '—'}` +
            (chequeDestination === PaymentDestination.MANAGER ? ` (${MANAGER_ACCOUNT_ROW_NOTE})` : '')
          : status === 'BOUNCED'
            ? 'چک «برگشت خورد» علامت خورد (مبلغش از پرداختی‌ها کنار گذاشته شد)'
            : 'چک به وضعیت «در جریان» برگشت (مقصد پولِ ثبت‌شده پاک شد)') +
          ` · باقی‌مانده ${money(res?.remaining ?? 0)} ریال`
      )
    } catch (e: any) {
      const message = String(e.message ?? '')
      noteLock(message)
      if (message.includes('رمز')) setChequeGate(true)
      if (status === 'CLEARED') setClearWarn(message)
      else setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  const removePayment = async (id: number) => {
    if (busy) return
    const row = (view?.payments ?? []).find((r) => r.id === id)
    const isClearedCheque = row?.kind === 'CHEQUE' && row?.chequeStatus === 'CLEARED'
    const isNonCheque = row?.kind !== 'CHEQUE'
    const pw = (chequePw || lockPw).trim()
    const why = lockReason.trim()
    if ((isClearedCheque || isNonCheque) && !pw) {
      setChequeGate(true)
      setErr(
        isClearedCheque
          ? 'برای ابطال چکِ پاس‌شده، رمز مدیر یا رمز دوم/سوم نسیه لازم است.'
          : 'برای ابطال پرداخت نقدی/کارت، رمز مدیر یا رمز دوم/سوم نسیه و دلیل لازم است.'
      )
      return
    }
    if (isNonCheque && why.length < 3) {
      setChequeGate(true)
      setErr('برای ابطال پرداخت نقدی/کارت، دلیل (حداقل ۳ نویسه) اجباری است.')
      return
    }
    setBusy(true)
    try {
      const res = await call<any>(CH.salePaymentDelete, {
        id,
        managerPassword: isClearedCheque ? pw : isNonCheque ? pw : undefined,
        overrideReason: isNonCheque ? why : undefined,
        reason: isNonCheque ? why : undefined,
        ...lockFields()
      })
      clearLock()
      setChequePw('')
      setChequeGate(false)
      setConfirmDelete(null)
      await load()
      flash(`پرداختی حذف شد · باقی‌مانده ${money(res?.remaining ?? 0)} ریال`)
    } catch (e: any) {
      const message = String(e.message ?? '')
      noteLock(message)
      if (message.includes('رمز')) setChequeGate(true)
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  const rows = view?.payments ?? []
  const cheques = useMemo(() => rows.filter((r) => r.kind === 'CHEQUE'), [rows])

  /**
   * ---------------- دفتر آزمون ۴-۷۹/۴-۸۰ — سقف‌ها و پنجره‌ها ----------------
   * سقف جایگزینی/تسویه = کمترِ مبلغ همان چک و بدهی آزاد امروز (بدهی منهای
   * چک‌های در جریانِ دیگر) — همان قاعدهٔ سرور، همان‌جا هم محاسبه می‌شود.
   */
  const otherPendingOf = (rowId: number) =>
    rows
      .filter((r) => r.id !== rowId && r.kind === 'CHEQUE' && r.chequeStatus === 'PENDING')
      .reduce((s, r) => s + r.amount, 0)
  const freeOf = (row: InvoicePaymentRow) => {
    const remaining = Math.max(0, view?.remaining ?? 0)
    const other = Math.min(otherPendingOf(row.id), remaining)
    return Math.max(0, remaining - other)
  }
  const replaceMaxOf = (row: InvoicePaymentRow) => Math.max(0, Math.min(row.amount, freeOf(row)))
  const settleTargetOf = (row: InvoicePaymentRow) => Math.max(0, Math.min(row.amount, freeOf(row)))
  /** مقصد پولِ نقدی/کارتی ⇐ روش‌های همان نوع (روش‌های نسیه/اعتباری این‌جا نیستند) */
  const methodsForDestination = (dest: '' | 'CASH' | 'CARD' | 'MANAGER') =>
    directPaymentMethods.filter((m) => (dest === 'CASH' ? m.kind === 'CASH' : dest ? m.kind === 'CARD' : false))

  const openReplace = (row: InvoicePaymentRow) => {
    setFlowError(null)
    setChequePw('')
    setReplacing({
      row,
      mode: 'cheque',
      amount: String(replaceMaxOf(row)),
      chequeNo: '',
      bankName: '',
      dueDateJalali: jalaliToday(),
      destination: '',
      methodId: null,
      why: ''
    })
  }
  const openSettle = (row: InvoicePaymentRow) => {
    setFlowError(null)
    setChequePw('')
    setSettling({
      row,
      amount: String(settleTargetOf(row)),
      destination: '',
      methodId: null,
      paperConfirmed: false,
      newChequeNo: '',
      newBankName: '',
      newDueDateJalali: jalaliToday(),
      why: ''
    })
  }
  const flowFail = (message: string) => {
    setFlowError(message)
    noteLock(message)
  }

  /** بند ۴-۷۹ — جایگزینی چک: با چک تازه یا با نقد/کارت، در یک فراخوانی */
  const doReplace = async () => {
    if (!replacing || busy) return
    const { row } = replacing
    const pw = chequePw.trim()
    const why = replacing.why.trim()
    const max = replaceMaxOf(row)
    const amount = Math.round(Number(replacing.amount))
    if (!pw) return flowFail('رمز مدیر یا رمز دوم/سوم نسیه لازم است؛ جایگزینی چک پس از تأیید رمز انجام می‌شود.')
    if (why.length < 3) return flowFail('دلیل جایگزینی (حداقل ۳ نویسه) اجباری است.')
    if (!(amount > 0) || amount > max)
      return flowFail(
        `مبلغ چک جدید باید بزرگ‌تر از صفر و حداکثر ${money(max)} ریال باشد (کمترِ مبلغ چک ${money(row.amount)} و بدهی آزاد ${money(freeOf(row))}). هیچ چکی ثبت یا باطل نشد.`
      )
    if (replacing.mode === 'cheque') {
      if (replacing.chequeNo.trim().length < 3) return flowFail('شماره چک جدید الزامی است (دست‌کم ۳ نویسه).')
      if (!replacing.dueDateJalali.trim()) return flowFail('سررسید چک جدید الزامی است.')
    } else if (!replacing.destination) {
      return flowFail('مقصد پول انتخاب نشده است: «نقد صندوق»، «کارت‌خوان» یا «واریز به کارت مدیر».')
    }
    setBusy(true)
    setFlowError(null)
    try {
      const res = await call<any>(CH.saleChequeReplace, {
        id: row.id,
        amount,
        managerPassword: pw,
        overrideReason: why,
        ...(replacing.mode === 'cheque'
          ? {
              chequeNo: replacing.chequeNo.trim(),
              bankName: replacing.bankName.trim(),
              dueDateJalali: replacing.dueDateJalali.trim()
            }
          : { destination: replacing.destination, ...(replacing.methodId ? { methodId: replacing.methodId } : {}) })
      })
      setReplacing(null)
      setChequePw('')
      setChequeGate(false)
      setConfirmDelete(null)
      await load()
      flash(`چک جایگزین شد · چک قدیمی ${money(res?.amount ?? row.amount)} ریال عودت داده شد`)
    } catch (e: any) {
      flowFail(String(e.message ?? 'خطا در جایگزینی چک.'))
    } finally {
      setBusy(false)
    }
  }

  /** بند ۴-۸۰ — تسویهٔ چک: پول امروز جای کاغذ (سؤال کاغذ برای چک در جریان) */
  const doSettle = async () => {
    if (!settling || busy) return
    const { row } = settling
    const pw = chequePw.trim()
    const why = settling.why.trim()
    const target = settleTargetOf(row)
    const amountRaw = Math.round(Number(settling.amount))
    const amount = settling.amount === '' || !(amountRaw > 0) ? target : amountRaw
    const inFlight = row.chequeStatus === 'PENDING'
    if (!pw) return flowFail('رمز مدیر یا رمز دوم/سوم نسیه لازم است؛ تسویهٔ چک پس از تأیید رمز انجام می‌شود.')
    if (why.length < 3) return flowFail('دلیل تسویه (حداقل ۳ نویسه) اجباری است.')
    if (!settling.destination) return flowFail('مقصد پول تسویه انتخاب نشده است: «نقد صندوق»، «کارت‌خوان» یا «واریز به کارت مدیر».')
    if (amount > target)
      return flowFail(
        `مبلغ تسویه حداکثر ${money(target)} ریال است (کمترِ مبلغ چک ${money(row.amount)} و بدهی آزاد ${money(freeOf(row))}). هیچ پرداختی ثبت نشد.`
      )
    if (inFlight && !settling.paperConfirmed)
      return flowFail('اول کاغذ چک را از بانک یا مدیر پس بگیرید؛ وگرنه ممکن است پولش دو بار گرفته شود. هیچ چیزی ثبت نشد.')
    const partial = amount < target
    if (inFlight && partial) {
      if (settling.newChequeNo.trim().length < 3) return flowFail('برای پرداخت بخشیِ چک در جریان، شماره چک تازهٔ کوچک‌تر الزامی است.')
      if (!settling.newDueDateJalali.trim()) return flowFail('سررسید چک تازه الزامی است.')
    }
    setBusy(true)
    setFlowError(null)
    try {
      const res = await call<any>(CH.saleChequeSettle, {
        id: row.id,
        amount,
        destination: settling.destination,
        ...(settling.methodId ? { methodId: settling.methodId } : {}),
        paperConfirmed: settling.paperConfirmed,
        ...(inFlight && partial
          ? {
              newCheque: {
                chequeNo: settling.newChequeNo.trim(),
                bankName: settling.newBankName.trim(),
                dueDateJalali: settling.newDueDateJalali.trim()
              }
            }
          : {}),
        managerPassword: pw,
        overrideReason: why
      })
      setSettling(null)
      setChequePw('')
      setChequeGate(false)
      await load()
      flash(
        res?.closed
          ? `چک تسویه شد و بسته شد · پرداخت ${money(res?.amount ?? amount)} ریال · باقی‌مانده ${money(res?.remaining ?? 0)} ریال`
          : `پرداخت تسویه ثبت شد · ${money(res?.amount ?? amount)} ریال · باقی‌مانده ${money(res?.remaining ?? 0)} ریال`
      )
      // بند ۴-۸۰ بند ۷ — فیش پرداخت نسیه مثل «ثبت پرداختی»، اگر چاپ خودکار روشن باشد
      if (debtReceiptPrint && res?.paymentId) void printDebtReceipt(Number(res.paymentId))
    } catch (e: any) {
      flowFail(String(e.message ?? 'خطا در تسویهٔ چک.'))
    } finally {
      setBusy(false)
    }
  }

  /** بند ۴-۷۹ — ابطال/عودت دستی چک در جریان یا برگشتی: رمز + یکی از دو واژه */
  const doVoidPending = async () => {
    if (!voidPending || busy) return
    const { row } = voidPending
    const pw = chequePw.trim()
    if (!voidPending.reason) return flowFail('علت ابطال را انتخاب کنید: «عودت به مشتری» یا «اشتباه ثبت شده بود».')
    if (!pw) return flowFail('برای ابطال چک در جریان یا برگشتی، رمز مدیر یا رمز دوم/سوم نسیه لازم است.')
    const text = [voidPending.reason, voidPending.note.trim()].filter(Boolean).join(' · ')
    setBusy(true)
    setFlowError(null)
    try {
      const res = await call<any>(CH.salePaymentDelete, {
        id: row.id,
        managerPassword: pw,
        reason: text,
        overrideReason: text,
        ...lockFields()
      })
      setVoidPending(null)
      setChequePw('')
      setChequeGate(false)
      setConfirmDelete(null)
      clearLock()
      await load()
      flash(`چک عودت/باطل شد · باقی‌مانده ${money(res?.remaining ?? view?.remaining ?? 0)} ریال`)
    } catch (e: any) {
      flowFail(String(e.message ?? 'خطا در ابطال چک.'))
    } finally {
      setBusy(false)
    }
  }

  /** بند ۴-۸۰ — «بستن چک» برگشتیِ باز: پول قبلاً جدا ثبت شده؛ بدون پول تازه */
  const doClose = async () => {
    if (!closing || busy) return
    const { row } = closing
    const pw = chequePw.trim()
    const why = closing.why.trim()
    if (!pw) return flowFail('برای بستن چک، رمز مدیر یا رمز دوم/سوم نسیه لازم است.')
    if (why.length < 3) return flowFail('دلیل بستن چک (حداقل ۳ نویسه) اجباری است.')
    setBusy(true)
    setFlowError(null)
    try {
      const res = await call<any>(CH.saleChequeClose, { id: row.id, managerPassword: pw, overrideReason: why })
      setClosing(null)
      setChequePw('')
      await load()
      flash(`چک بسته شد · پرداخت(ها) #${(res?.linkedIds ?? []).join('، #')} به آن وصل شد · باقی‌مانده ${money(res?.remaining ?? 0)} ریال`)
    } catch (e: any) {
      flowFail(String(e.message ?? 'خطا در بستن چک.'))
    } finally {
      setBusy(false)
    }
  }

  /**
   * بند ۴-۸۰ — خط «X از Y پرداخت شد؛ مانده Z»: روی آخرین پرداختِ وصل‌شده به
   * هر چک (پول‌های دریافت‌شده‌ای که `replacedChequeId` دارند). چکِ تازهٔ کوچک‌تر
   * و ردیف‌های باطل‌شده داخل جمع نمی‌آیند.
   */
  const settleProgress = useMemo(() => {
    const map = new Map<number, string>()
    for (const ch of rows) {
      if (ch.kind !== 'CHEQUE') continue
      const linked = rows.filter((r) => r.replacedChequeId === ch.id && r.counted)
      if (!linked.length) continue
      const last = linked.reduce((a, b) => (b.seq > a.seq ? b : a))
      const paid = linked.reduce((s, r) => s + r.amount, 0)
      if (paid >= ch.amount) continue
      map.set(last.id, `${money(paid)} از ${money(ch.amount)} پرداخت شد؛ مانده ${money(ch.amount - paid)} ریال`)
    }
    return map
  }, [rows])

  return (
    <Modal
      open={open}
      title={`پرداختی‌ها / اقساط فاکتور${view ? ' شماره ' + faDigits(view.receiptNo) : ''}`}
      onClose={onClose}
      width="max-w-5xl"
      footer={
        <>
          <div className="me-auto kbd">
            {view
              ? `جمع کل ${money(view.grandTotal)} · پرداختی ${money(view.paidTotal)} · باقی‌مانده ${money(view.remaining)} ریال`
              : ''}
          </div>
          <button className="btn" onClick={onClose} disabled={busy}>
            بستن <span className="keycap">Esc</span>
          </button>
        </>
      }
    >
      {loading && !view ? (
        <div className="kbd py-6 text-center">در حال دریافت…</div>
      ) : (
        <>
          {/* ---------- خلاصه‌ی وضعیت ---------- */}
          {view && (
            <div
              className={`rounded p-2 border-2 grid grid-cols-2 md:grid-cols-5 gap-2 ${
                view.settled ? 'bg-emerald-50 border-emerald-400' : 'bg-amber-50 border-amber-400'
              }`}
            >
              <div>
                <div className="kbd">خریدار</div>
                <div className="font-bold">{view.debtorName || view.customerName}</div>
              </div>
              <div>
                <div className="kbd">تاریخ فاکتور</div>
                <div className="font-bold">
                  {faDigits(view.dateJalali)} <span className="kbd">{faDigits(view.time)}</span>
                </div>
              </div>
              <div>
                <div className="kbd">جمع کل فاکتور</div>
                <div className="font-bold">{money(view.grandTotal)}</div>
              </div>
              <div>
                <div className="kbd">جمع پرداختی‌ها (دریافت‌شده)</div>
                <div className="font-bold">{money(view.paidTotal)}</div>
              </div>
              {view.overpayTotal > 0 && (
                <div>
                  <div className="kbd">مبلغ اضافه‌ی دریافتی</div>
                  <div className="font-bold text-amber-800">{money(view.overpayTotal)}</div>
                  {(view.overpayCreditIssued ?? 0) > 0 && (
                    <div className="kbd">اعتبار صادرشده از آن: {money(view.overpayCreditIssued)}</div>
                  )}
                  {overpayCreditButton(view, money).show && (
                    <button className="btn mt-1" disabled={busy} onClick={() => void issueFromOverpay()}>
                      {overpayCreditButton(view, money).label}
                    </button>
                  )}
                </div>
              )}
              {view.storeCreditTotal > 0 && (
                <div>
                  <div className="kbd">اعتبار مصرف‌شده (پول نقد نیست)</div>
                  <div className="font-bold">{money(view.storeCreditTotal)}</div>
                </div>
              )}
              <div>
                <div className="kbd">باقی‌مانده</div>
                <div className={`font-bold text-base ${view.settled ? 'text-emerald-800' : 'text-amber-800'}`}>
                  {view.settled ? 'تسویه‌شده ✔' : money(view.remaining)}
                </div>
              </div>
              {/* دفتر آزمون ۴-۸۳ — موعد پرداخت نسیه: دیده و عوض می‌شود (ذخیرهٔ فوری، بی رمز) */}
              <div className="col-span-2 md:col-span-5">
                <div className="kbd">موعد پرداخت نسیه</div>
                <DebtDuePicker
                  compact
                  value={debtDue}
                  onChange={(v) => {
                    if (!invoiceId) return
                    setDebtDue(v)
                    setDueErr(null)
                    call<{ dueJalali: string | null }>(CH.debtDueSet, { invoiceId, dueJalali: v })
                      .then((r) => setDebtDue(r?.dueJalali ?? null))
                      .catch(() => {
                        setDueErr('موعد ذخیره نشد؛ دوباره بگذارید.')
                      })
                  }}
                />
                {dueErr ? <div className="text-rose-700 kbd">{dueErr}</div> : null}
              </div>
              <div className="col-span-2 md:col-span-5 kbd leading-6">
                وضعیت: <b>{view.settlementLabel}</b>
                {view.settledAtJalali ? ` · تاریخ تسویه: ${faDigits(view.settledAtJalali)}` : ''}
                {view.pendingChequeTotal > 0
                  ? ` · ${money(view.pendingChequeTotal)} ریال چک در جریان (پاس نشده) — با پاس شدن، باقی‌مانده ${money(
                      Math.max(0, view.remaining - view.pendingChequeTotal)
                    )} ریال می‌شود.`
                  : ''}
                {view.consolidated
                  ? ' · این فاکتور در «تجمیع و انتقال» قطعی شده است؛ ثبت پرداختی جدید همچنان ممکن است (تجمیع فقط کسر انبار را قطعی می‌کند).'
                  : ''}
              </div>
            </div>
          )}

          {/* دفتر آزمون ۴-۸۷ — صورت‌حساب بدهکار (پشت همان قفل «نسیه» در سرور) */}
          {view && (
            <div>
              <button
                className="btn py-1"
                onClick={() => setStatementOpen(true)}
                title="همهٔ فاکتورهای همان بدهکار در یک صفحه، با چاپ و خروجی اکسل؛ قفلش قفل «نسیه» است"
              >
                صورت‌حساب بدهکار
              </button>
            </div>
          )}

          {/* ---------- تاریخچه‌ی پرداختی‌ها ---------- */}
          <div>
            <div className="font-bold mb-1">تاریخچه‌ی پرداختی‌ها</div>
            <div className="overflow-auto max-h-[34vh] border border-slate-200 rounded">
              <table className="tbl">
                <thead>
                  <tr>
                    <th className="w-10">#</th>
                    <th>نوع</th>
                    <th>مبلغ</th>
                    <th>تاریخ ثبت</th>
                    <th>ساعت</th>
                    <th>نحوه پرداخت</th>
                    <th title="کار الف — پول این ردیف کجا نشسته است؟">مقصد پول</th>
                    <th>مشخصات چک</th>
                    <th>وضعیت</th>
                    <th>اضافه دریافتی</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className={r.isStoreCredit ? 'bg-violet-50' : r.kind === 'CHEQUE' && !r.counted ? 'bg-amber-50' : ''}>
                      <td>{faDigits(r.seq)}</td>
                      <td className="font-bold">{r.isStoreCredit ? 'اعتبار خرید' : r.kind === 'CHEQUE' ? 'چک' : 'پرداخت نقدی/کارتی'}</td>
                      <td className="font-bold">{money(r.amount)}</td>
                      <td>{faDigits(r.dateJalali)}</td>
                      <td>{faDigits(r.time)}</td>
                      {/**
                        * تسویهٔ اعتبار با صراحت دیده می‌شود، اما DTO استاندارد
                        * فقط برچسب امن سرور را دارد؛ کد قابل‌مصرف اینجا نیست.
                        */}
                      <td className={r.isStoreCredit ? 'font-bold text-violet-900' : ''}>
                        {r.isStoreCredit ? 'تسویه با اعتبار خرید' : r.methodLabel}
                      </td>
                      {/* کار الف — مقصد پول همین ردیف؛ «نامشخص» = داده‌ی قدیمی، بدون هیچ حدس */}
                      <td
                        className={
                          r.destination === PaymentDestination.MANAGER
                            ? 'text-amber-800 font-bold whitespace-normal'
                            : r.destination
                              ? 'whitespace-normal'
                              : 'text-slate-500 whitespace-normal'
                        }
                        title={r.destination === PaymentDestination.MANAGER ? MANAGER_ACCOUNT_ROW_NOTE : ''}
                      >
                        {r.kind === 'CHEQUE' && r.chequeStatus !== 'CLEARED' ? '—' : r.destinationLabel}
                      </td>
                      <td className="kbd">
                        {r.kind === 'CHEQUE'
                          ? [
                              r.dueDateJalali ? `سررسید ${faDigits(r.dueDateJalali)}` : '',
                              r.chequeNo ? `شماره ${faDigits(r.chequeNo)}` : '',
                              r.bankName || '',
                              r.dueInDays != null && r.chequeStatus === 'PENDING'
                                ? r.dueInDays >= 0
                                  ? `${faDigits(r.dueInDays)} روز تا موعد`
                                  : `${faDigits(Math.abs(r.dueInDays))} روز از موعد گذشته`
                                : ''
                            ]
                              .filter(Boolean)
                              .join(' · ')
                          : r.note || '—'}
                      </td>
                      <td className={r.counted ? 'text-emerald-700' : 'text-amber-700 font-bold'}>
                        {r.kind === 'CHEQUE' ? r.chequeStatusLabel : 'دریافت شد'}
                        {r.clearedAtJalali ? <span className="kbd"> ({faDigits(r.clearedAtJalali)})</span> : null}
                        {/* دفتر آزمون ۴-۸۰ — پول جدا ثبت شده، چک برگشتی هنوز باز است */}
                        {r.kind === 'CHEQUE' && r.chequeStatus === 'BOUNCED' && view && view.remaining === 0 ? (
                          <div className="mt-1 rounded bg-amber-100 px-1 text-amber-900 font-bold whitespace-normal">
                            ⚠️ پول این چک جدا دریافت شده؛ «بستن چک» را بزنید
                          </div>
                        ) : null}
                        {/* نشست ۱۶۴ · Y22 · بند ۴-۵۲ — هشدار کهربایی (نارنجی فقط برای ردیف ارجاعی است) */}
                        {r.chequeNeedsReview ? (
                          <div className="mt-1 rounded bg-amber-100 px-1 text-amber-900 font-bold whitespace-normal" title={r.chequeReviewNote ?? ''}>
                            ⚠️ نیاز به بازبینی
                            {r.chequeReviewNote ? <div className="kbd font-normal leading-5">{r.chequeReviewNote}</div> : null}
                          </div>
                        ) : null}
                        {/* دفتر آزمون ۴-۸۰ — خط «X از Y پرداخت شد؛ مانده Z» روی آخرین پرداختِ وصل‌شده */}
                        {settleProgress.get(r.id) ? (
                          <div className="mt-1 rounded bg-sky-100 px-1 text-sky-900 font-bold whitespace-normal">
                            {settleProgress.get(r.id)}
                          </div>
                        ) : null}
                      </td>
                      {/* بخش ۸: مبلغ اضافه‌ی همین پرداختی، واضح و جدا */}
                      <td className={r.overpayAmount > 0 ? 'text-amber-700 font-bold' : ''}>
                        {r.overpayAmount > 0 ? money(r.overpayAmount) : '—'}
                      </td>
                      <td className="whitespace-nowrap">
                        {r.kind === 'CHEQUE' && r.chequeStatus !== 'CLEARED' && (
                          <button
                            className="text-emerald-700 font-bold"
                            onClick={() => {
                              // کار الف: «پاس شد» بی‌واسطه ثبت نمی‌شود؛ اول مقصد پول پرسیده می‌شود
                              setClearDest(null)
                              setClearWarn(null)
                              setClearing({ id: r.id, amount: r.amount, methodKind: null })
                            }}
                            disabled={busy}
                            title="چک به بانک رفت و پاس شد؛ مبلغش به پرداختی‌های فاکتور اضافه می‌شود (اول مقصد پول پرسیده می‌شود)"
                          >
                            پاس شد
                          </button>
                        )}
                        {/* دفتر آزمون ۴-۷۹ — جایگزینی چک: با چک تازه (مبلغ ≤ کمترِ چک و بدهی آزاد) یا با نقد/کارت */}
                        {r.kind === 'CHEQUE' && r.chequeStatus !== 'CLEARED' && (
                          <>
                            <span className="opacity-40 px-1">|</span>
                            <button
                              className="text-brand font-bold"
                              onClick={() => openReplace(r)}
                              disabled={busy}
                              title={`چک قدیمی عودت داده و چک/پول تازه ثبت می‌شود؛ سقف امروز ${money(replaceMaxOf(r))} ریال (کمترِ چک و بدهی آزاد)`}
                            >
                              جایگزینی
                            </button>
                            {/* دفتر آزمون ۴-۸۰ — تسویهٔ چک با پول امروز (نقد صندوق / کارت‌خوان / واریز به کارت مدیر) */}
                            <span className="opacity-40 px-1">|</span>
                            <button
                              className="text-brand"
                              onClick={() => openSettle(r)}
                              disabled={busy}
                              title={`تسویه با پول ثبت‌شدهٔ امروز؛ سقف امروز ${money(settleTargetOf(r))} ریال`}
                            >
                              تسویه
                            </button>
                          </>
                        )}
                        {/* دفتر آزمون ۴-۸۰ — بستن چک برگشتیِ باز وقتی بدهی صفر و پول جدا ثبت شده */}
                        {r.kind === 'CHEQUE' && r.chequeStatus === 'BOUNCED' && view && view.remaining === 0 && (
                          <>
                            <span className="opacity-40 px-1">|</span>
                            <button
                              className="text-brand"
                              onClick={() => {
                                setFlowError(null)
                                setChequePw('')
                                setClosing({ row: r, why: '' })
                              }}
                              disabled={busy}
                              title="پول قبلاً جدا ثبت شده؛ بدون پرداخت تازه، همان‌ها به چک وصل و چک بسته می‌شود"
                            >
                              بستن چک
                            </button>
                          </>
                        )}
                        {r.kind === 'CHEQUE' && r.chequeStatus === 'CLEARED' && (
                          <button
                            className="text-brand"
                            onClick={() => void setStatus(r.id, 'PENDING')}
                            disabled={busy}
                            title="اشتباه علامت خورده بود؛ چک به وضعیت «در جریان» برمی‌گردد"
                          >
                            برگشت به «در جریان»
                          </button>
                        )}
                        {r.kind === 'CHEQUE' && r.chequeStatus === 'PENDING' && (
                          <>
                            <span className="opacity-40 px-1">|</span>
                            <button className="text-amber-700" onClick={() => void setStatus(r.id, 'BOUNCED')} disabled={busy}>
                              برگشت خورد
                            </button>
                          </>
                        )}
                        {/* دفتر آزمون ۴-۸۲ — «چاپ رسید» کنار هر پرداختی، چه تیک چاپ خودکار روشن باشد چه خاموش */}
                        <span className="opacity-40 px-1">|</span>
                        <button
                          className="text-brand"
                          onClick={() => void printDebtReceipt(r.id, true)}
                          disabled={receipt?.state === 'printing'}
                        >
                          چاپ رسید
                        </button>
                        {/* دفتر آزمون ۴-۸۹ — «📩 پیامک» رسید نسیه کنار هر پرداختی (فقط دستی؛
                            متن نهایی قبل از ارسال دیده می‌شود). بدون تلفن/ماژول/قالب ⇐ خاکستری
                            + یک خط دلیل؛ هیچ‌وقت جلوی ثبت پرداخت را نمی‌گیرد. */}
                        <span className="opacity-40 px-1">|</span>
                        <button
                          className={smsFor(r.id)?.sendable === false ? 'text-slate-400' : 'text-brand'}
                          title={smsFor(r.id)?.sendable === false ? smsFor(r.id)?.reason : 'پیش‌نمایش و ارسال رسید پرداخت نسیه'}
                          onClick={() => setSmsPayment(r.id)}
                          disabled={busy}
                        >
                          📩 پیامک
                        </button>
                        {smsFor(r.id)?.sendable === false && smsFor(r.id)?.reason ? (
                          <span className="block text-[10px] text-slate-400 whitespace-normal">{smsFor(r.id)?.reason}</span>
                        ) : null}
                        <span className="opacity-40 px-1">|</span>
                        {confirmDelete === r.id ? (
                          <button className="text-red-600 font-bold" onClick={() => void removePayment(r.id)} disabled={busy}>
                            مطمئنم، حذف کن
                          </button>
                        ) : (
                          <button
                            className="text-red-500"
                            onClick={() => {
                              // دفتر آزمون ۴-۷۹ — ابطال چک در جریان/برگشتی: پنجرهٔ رمز + علت
                              // («عودت به مشتری» یا «اشتباه ثبت شده بود»)؛ نقد/کارت و چک
                              // پاس‌شده رفتار قبلی خودشان را دارند.
                              if (r.kind === 'CHEQUE' && r.chequeStatus !== 'CLEARED') {
                                setFlowError(null)
                                setChequePw('')
                                setVoidPending({ row: r, reason: '', note: '' })
                              } else setConfirmDelete(r.id)
                            }}
                            disabled={busy}
                          >
                            حذف
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {!rows.length && (
                    <tr>
                      <td colSpan={11} className="text-center py-8 text-slate-400">
                        هنوز هیچ پرداختی برای این فاکتور ثبت نشده است
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {!!cheques.length && (
              <div className="kbd mt-1">
                {faDigits(cheques.length)} چک روی این فاکتور ثبت شده است؛ وضعیت هر چک جداگانه کنترل می‌شود و فقط چک
                «پاس‌شده» در جمع پرداختی‌ها و در دریافتی‌های گزارش فروش شمرده می‌گردد. لحظه‌ی «پاس شد» هم پرسیده
                می‌شود پولش کجا نشسته (کارتخوان فروشگاه / نقد صندوق / حساب مدیر) و اگر چک از «پاس شد» برگردد، همان
                مقصد پاک می‌شود تا بار بعد دوباره پرسیده شود.
              </div>
            )}
          </div>

          {/* ---------- ثبت پرداختی جدید ---------- */}
          <div className="bg-slate-50 border border-slate-200 rounded p-2 space-y-2">
            <div className="font-bold">ثبت پرداختی جدید</div>
            <div className="flex flex-wrap gap-4">
              {(
                [
                  ['CASH', 'پرداخت نقدی / کارتی'],
                  ['CHEQUE', 'چک']
                ] as ['CASH' | 'CHEQUE', string][]
              ).map(([k, text]) => (
                <label key={k} className="flex items-center gap-2 cursor-pointer font-bold">
                  <input type="checkbox" className="w-4 h-4" checked={kind === k} onChange={() => setKind(k)} />
                  {text}
                </label>
              ))}
              <span className="kbd">
                {kind === 'CASH'
                  ? 'مبلغ همان لحظه به جمع پرداختی‌ها اضافه و باقی‌مانده کم می‌شود.'
                  : 'چک تا وقتی «پاس شد» علامت نخورده باشد، باقی‌مانده‌ی فاکتور را کم نمی‌کند.'}
              </span>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 items-start">
              <label>
                <div className="mb-1">مبلغ (ریال)</div>
                <input
                  type="number"
                  min={0}
                  className="inp"
                  value={amount}
                  onChange={(e) => setAmount(Math.max(0, Math.round(+e.target.value || 0)))}
                />
                {!!view && (
                  <div className="kbd">
                    باقی‌مانده {money(view.remaining)} ریال
                    {view.remaining > 0 && (
                      <button className="text-brand ms-2" onClick={() => setAmount(view.remaining)}>
                        کل مانده
                      </button>
                    )}
                  </div>
                )}
              </label>
              {kind === 'CASH' ? (
                <label>
                  <div className="mb-1">نحوه پرداخت</div>
                  <select
                    className="inp"
                    value={methodId ?? ''}
                    onChange={(e) => setMethodId(e.target.value ? Number(e.target.value) : null)}
                  >
                    {directPaymentMethods.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <div>
                  <div className="mb-1">سررسید (موعد) چک</div>
                  <JalaliDateInput value={dueDateJalali} onChange={setDueDateJalali} className="inp" />
                </div>
              )}
              <div>
                <div className="mb-1">تاریخ ثبت پرداختی</div>
                <JalaliDateInput
                  value={paidAtJalali}
                  onChange={(v) => {
                    setPaidAtJalali(v)
                    setDateTouched(true)
                  }}
                  className="inp"
                />
                <div className="kbd">پیش‌فرض: همین امروز</div>
              </div>
              <label>
                <div className="mb-1">ساعت دریافت پول</div>
                <input
                  className="inp text-center"
                  dir="ltr"
                  placeholder="HH:MM"
                  value={paidAtTime}
                  onChange={(e) => {
                    setPaidAtTime(e.target.value)
                    setTimeTouched(true)
                  }}
                />
                <div className="kbd">
                  پیش‌فرض: همین لحظه ·{' '}
                  <button
                    className="text-brand"
                    onClick={() => {
                      setPaidAtTime(toClock(new Date(), false))
                      setTimeTouched(false)
                    }}
                  >
                    الآن
                  </button>
                </div>
              </label>
              {kind === 'CHEQUE' ? (
                <label>
                  <div className="mb-1">شماره چک</div>
                  <input className="inp" dir="ltr" value={chequeNo} onChange={(e) => setChequeNo(e.target.value)} />
                </label>
              ) : (
                <label>
                  <div className="mb-1">توضیح (اختیاری)</div>
                  <input className="inp" value={note} onChange={(e) => setNote(e.target.value)} />
                </label>
              )}
              {kind === 'CHEQUE' && (
                <label>
                  <div className="mb-1">بانک</div>
                  <input className="inp" value={bankName} onChange={(e) => setBankName(e.target.value)} />
                </label>
              )}
            </div>
            {/* ---------- کار الف: کادر اجباری «مقصد پول» ---------- */}
            {kind === 'CASH' ? (
              <PaymentDestinationBox
                value={destination}
                onChange={(d) => {
                  setDestination(d)
                  setDestWarn(null)
                }}
                methodKind={selectedMethod?.kind ?? null}
                context="PAYMENT"
                disabled={busy}
                warning={destWarn}
              />
            ) : (
              <div className="kbd rounded border border-slate-300 bg-white px-2 py-1 leading-6">
                برای ثبت خودِ چک، مقصد پول پرسیده نمی‌شود: چکِ در جریان هنوز پولی نیست. همان لحظه که «پاس شد» را
                بزنید، کادر مقصد پول باز می‌شود.
              </div>
            )}
            {chequeOver && (
              <div className="rounded px-3 py-2 border bg-amber-100 border-amber-300 whitespace-pre-line leading-6">
                {chequeOver}
                <div className="mt-2 flex gap-2">
                  <button className="btn btn-primary py-1" onClick={() => void addPayment({}, true)} disabled={busy}>بله، ثبت کن</button>
                  <button className="btn py-1" onClick={() => setChequeOver(null)} disabled={busy}>اصلاح مبلغ</button>
                </div>
              </div>
            )}
            <button className="btn btn-primary" onClick={() => void addPayment({})} disabled={busy || !invoiceId}>
              {busy ? 'در حال ثبت…' : kind === 'CHEQUE' ? 'ثبت چک' : 'ثبت پرداختی'}
            </button>
          </div>

          {(msg || err) && (
            <div
              className={`rounded px-3 py-2 border whitespace-pre-line ${
                err ? 'bg-amber-100 border-amber-300' : 'bg-emerald-50 border-emerald-300'
              }`}
            >
              {err ?? msg}
            </div>
          )}
          {receipt && (
            <div
              className={`rounded px-3 py-2 border whitespace-pre-line ${
                receipt.state === 'failed' || receipt.state === 'unknown'
                  ? 'bg-amber-100 border-amber-300'
                  : 'bg-emerald-50 border-emerald-300'
              }`}
            >
              {receipt.state === 'printing' && 'در حال چاپ رسید پرداخت…'}
              {receipt.state === 'done' && 'رسید پرداخت چاپ شد'}
              {(receipt.state === 'failed' || receipt.state === 'unknown') && receipt.msg}
              <div className="mt-1 flex gap-2">
                {receipt.state === 'failed' && (
                  <button className="btn" onClick={() => void printDebtReceipt(receipt.paymentId, true)} disabled={receiptPrintingRef.current}>
                    تلاش دوباره
                  </button>
                )}
                <button className="btn" onClick={() => setReceipt(null)}>
                  بستن
                </button>
              </div>
            </div>
          )}

          {/* ---------- نشست ۱۳۶: دوره‌ی بسته — رمز مدیر و دلیل اجباری ---------- */}
          {chequeGate && !lockNeeded && (
            <div className="bg-amber-50 border-2 border-amber-400 rounded p-3 space-y-2">
              <b className="text-amber-900">تغییر پرداخت / چک رمز می‌خواهد</b>
              <div className="kbd leading-6">
                پاس شدن، برگشت خوردن یا برگشت به «در جریان» بدهی مشتری را عوض می‌کند؛ ابطال یا ویرایش مالی پرداخت نقدی/کارت
                هم همین‌طور. حتی در دوره‌ی باز رمز مدیر یا رمز دوم/سوم نسیه لازم است. رمز را بزنید و همان دکمه را دوباره
                فشار دهید.
              </div>
              <div className="flex flex-wrap gap-2 items-end">
                <PasswordField
                  className="inp w-40"
                  placeholder="رمز"
                  value={chequePw}
                  onChange={(e) => setChequePw(e.target.value)}
                  autoComplete="off"
                />
                <label className="flex-1 min-w-[240px]">
                  <div className="kbd">دلیل (برای ابطال پرداخت نقدی/کارت اجباری)</div>
                  <input className="inp" value={lockReason} onChange={(e) => setLockReason(e.target.value)} />
                </label>
              </div>
            </div>
          )}

          {lockNeeded && (
            <div className="bg-rose-50 border-2 border-rose-400 rounded p-3 space-y-2">
              <b className="text-rose-800">این پرداخت/چک به یک «دوره‌ی بسته» تعلق دارد</b>
              <div className="kbd leading-6">
                صندوق آن روز بسته شده یا روز «تجمیع و انتقال» شده است. ثبت، ویرایش مالی، ابطال پرداخت یا تغییر وضعیت چک در
                آن روز فقط با رمز مدیر و دلیل ممکن است و هر دو در سابقه‌ی تغییرات ثبت می‌شوند. بعد از پر کردن، همان دکمه را
                دوباره بزنید.
              </div>
              <div className="flex flex-wrap gap-2 items-end">
                <label>
                  <div className="kbd">رمز مدیر</div>
                  <PasswordField className="inp w-40" dir="ltr" value={lockPw} onChange={(e) => setLockPw(e.target.value)} />
                </label>
                <label className="flex-1 min-w-[240px]">
                  <div className="kbd">دلیل اصلاح در دوره‌ی بسته (اجباری)</div>
                  <input className="inp" value={lockReason} onChange={(e) => setLockReason(e.target.value)} />
                </label>
                <button className="btn" onClick={clearLock} disabled={busy}>
                  انصراف
                </button>
              </div>
            </div>
          )}

          {/* ---------- کار الف: «پاس شد» ⇒ مقصد پول (اجباری، بدون پیش‌فرض) ---------- */}
          <Modal
            open={!!clearing}
            title={`پاس شدن چک ${clearing ? money(clearing.amount) + ' ریال' : ''} — مقصد پول`}
            onClose={() => setClearing(null)}
            width="max-w-2xl"
            footer={
              <>
                <button className="btn" onClick={() => setClearing(null)} disabled={busy}>
                  انصراف <span className="keycap">Esc</span>
                </button>
                <button
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() => {
                    if (!clearDest) {
                      setClearWarn(
                        'مقصد پول انتخاب نشده است. این کادر عمداً پیش‌فرض ندارد: اگر اشتباه ثبت شود، هنگام بستن صندوق ' +
                          'کسری یا اضافه‌ی بی‌دلیل ساخته می‌شود.'
                      )
                      return
                    }
                    if (clearing) void setStatus(clearing.id, 'CLEARED', clearDest)
                  }}
                >
                  {busy ? 'در حال ثبت…' : 'ثبت «پاس شد»'}
                </button>
              </>
            }
          >
            <div className="leading-7">
              پول این چک کجا نشسته است؟ همین انتخاب تعیین می‌کند مبلغ چک در بستن صندوق به «نقد مورد انتظار» برود، به
              «انتظار کارتخوان»، یا به هیچ‌کدام (حساب مدیر).
            </div>
            <label className="block mt-3">
              <div className="kbd">رمز مدیر / دوم / سوم نسیه</div>
              <PasswordField
                className="inp w-full text-center"
                placeholder="رمز"
                value={chequePw}
                onChange={(e) => setChequePw(e.target.value)}
                autoComplete="off"
              />
            </label>
            <PaymentDestinationBox
              value={clearDest}
              onChange={(d) => {
                setClearDest(d)
                setClearWarn(null)
              }}
              methodKind={clearing?.methodKind ?? null}
              context="CHEQUE_CLEAR"
              disabled={busy}
              warning={clearWarn}
            />
          </Modal>

          {/* ---------- دفتر آزمون ۴-۷۹ — پنجرهٔ «جایگزینی چک» ---------- */}
          {replacing && (
            <Modal
              open
              title={`جایگزینی چک ${money(replacing.row.amount)} ریال — شماره ${faDigits(replacing.row.chequeNo ?? '—')}`}
              onClose={() => {
                setReplacing(null)
                setFlowError(null)
              }}
              width="max-w-2xl"
              footer={
                <>
                  <button
                    className="btn"
                    onClick={() => {
                      setReplacing(null)
                      setFlowError(null)
                    }}
                    disabled={busy}
                  >
                    انصراف <span className="keycap">Esc</span>
                  </button>
                  <button className="btn btn-primary" disabled={busy} onClick={() => void doReplace()}>
                    {busy ? 'در حال ثبت…' : 'ثبت جایگزینی'}
                  </button>
                </>
              }
            >
              <div className="space-y-3 leading-7">
                <div className="rounded bg-sky-50 border border-sky-300 px-2 py-1 kbd whitespace-normal">
                  سقف جایگزینی امروز: <b>{money(replaceMaxOf(replacing.row))}</b> ریال — کمترِ مبلغ همین چک (
                  {money(replacing.row.amount)}) و بدهی آزاد ({money(freeOf(replacing.row))}). چک قدیمی کامل کنار
                  می‌رود با برچسب «عودت به مشتری — جایگزین شد با …» و به جایگزینش وصل می‌ماند.
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    className={`btn ${replacing.mode === 'cheque' ? 'btn-primary' : ''}`}
                    onClick={() => setReplacing({ ...replacing, mode: 'cheque' })}
                    disabled={busy}
                  >
                    با چک تازه
                  </button>
                  <button
                    className={`btn ${replacing.mode === 'cash' ? 'btn-primary' : ''}`}
                    onClick={() => setReplacing({ ...replacing, mode: 'cash' })}
                    disabled={busy}
                  >
                    با نقد یا کارت
                  </button>
                </div>
                {replacing.mode === 'cheque' ? (
                  <div className="grid gap-2 md:grid-cols-3">
                    <label>
                      <div className="kbd">شماره چک جدید (اجباری)</div>
                      <input
                        className="inp"
                        dir="ltr"
                        value={replacing.chequeNo}
                        onChange={(e) => setReplacing({ ...replacing, chequeNo: e.target.value })}
                        disabled={busy}
                      />
                    </label>
                    <label>
                      <div className="kbd">بانک</div>
                      <input
                        className="inp"
                        value={replacing.bankName}
                        onChange={(e) => setReplacing({ ...replacing, bankName: e.target.value })}
                        disabled={busy}
                      />
                    </label>
                    <label>
                      <div className="kbd">سررسید (اجباری)</div>
                      <JalaliDateInput
                        className="inp"
                        value={replacing.dueDateJalali}
                        onChange={(v) => setReplacing({ ...replacing, dueDateJalali: v })}
                      />
                    </label>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <PaymentDestinationBox
                      value={replacing.destination || null}
                      onChange={(d) => {
                        const list = methodsForDestination(d)
                        setReplacing({ ...replacing, destination: d, methodId: list[0]?.id ?? null })
                      }}
                      methodKind={null}
                      context="PAYMENT"
                      disabled={busy}
                      title="پول از کدام راه می‌آید؟ (نقد صندوق / کارت‌خوان / واریز به کارت مدیر)"
                    />
                    {methodsForDestination(replacing.destination).length > 0 && (
                      <label className="block">
                        <div className="kbd">روش پرداخت</div>
                        <select
                          className="inp"
                          value={replacing.methodId ?? ''}
                          onChange={(e) => setReplacing({ ...replacing, methodId: Number(e.target.value) || null })}
                          disabled={busy}
                        >
                          {methodsForDestination(replacing.destination).map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                )}
                <label className="block">
                  <div className="kbd">مبلغ چک/پول جدید (ریال؛ حداکثر سقف بالا)</div>
                  <input
                    className="inp"
                    dir="ltr"
                    inputMode="numeric"
                    value={replacing.amount}
                    onChange={(e) => setReplacing({ ...replacing, amount: e.target.value })}
                    disabled={busy}
                  />
                </label>
                <label className="block">
                  <div className="kbd">دلیل جایگزینی (اجباری)</div>
                  <input
                    className="inp"
                    value={replacing.why}
                    onChange={(e) => setReplacing({ ...replacing, why: e.target.value })}
                    disabled={busy}
                  />
                </label>
                <label className="block">
                  <div className="kbd">رمز مدیر / دوم / سوم نسیه</div>
                  <PasswordField
                    className="inp w-full"
                    placeholder="رمز"
                    value={chequePw}
                    onChange={(e) => setChequePw(e.target.value)}
                    autoComplete="off"
                    disabled={busy}
                  />
                </label>
                {flowError ? (
                  <div className="rounded bg-rose-50 border border-rose-400 px-2 py-1 text-rose-800 font-bold whitespace-normal">
                    {flowError}
                  </div>
                ) : null}
                <div className="kbd leading-6">
                  کاغذ چک شمارهٔ {faDigits(replacing.row.chequeNo ?? '—')} را به مشتری پس بدهید.
                </div>
              </div>
            </Modal>
          )}

          {/* ---------- دفتر آزمون ۴-۸۰ — پنجرهٔ «تسویهٔ چک» ---------- */}
          {settling && (
            <Modal
              open
              title={`تسویهٔ چک ${money(settling.row.amount)} ریال — شماره ${faDigits(settling.row.chequeNo ?? '—')}`}
              onClose={() => {
                setSettling(null)
                setFlowError(null)
              }}
              width="max-w-2xl"
              footer={
                <>
                  <button
                    className="btn"
                    onClick={() => {
                      setSettling(null)
                      setFlowError(null)
                    }}
                    disabled={busy}
                  >
                    انصراف <span className="keycap">Esc</span>
                  </button>
                  <button className="btn btn-primary" disabled={busy} onClick={() => void doSettle()}>
                    {busy ? 'در حال ثبت…' : 'ثبت تسویه'}
                  </button>
                </>
              }
            >
              <div className="space-y-3 leading-7">
                <div className="rounded bg-sky-50 border border-sky-300 px-2 py-1 kbd whitespace-normal">
                  چک {money(settling.row.amount)} روی فاکتوری با بدهی {money(view?.remaining ?? 0)} ⇐ سقف تسویهٔ امروز{' '}
                  <b>{money(settleTargetOf(settling.row))}</b> ریال (کمترِ چک و بدهی آزاد). پول همان‌جا می‌رود که
                  «ثبت پرداختی» امروز می‌برد.
                </div>
                {settling.row.chequeStatus === 'PENDING' && (
                  <div className="rounded bg-amber-50 border-2 border-amber-400 p-2 space-y-2">
                    <b className="text-amber-900">کاغذ چک الان در فروشگاه است؟ (به بانک یا مدیر داده نشده)</b>
                    <div className="flex flex-wrap gap-2">
                      <button
                        className={`btn ${settling.paperConfirmed ? 'btn-primary' : ''}`}
                        onClick={() => setSettling({ ...settling, paperConfirmed: true })}
                        disabled={busy}
                      >
                        بله، کاغذ در دست است
                      </button>
                      <button
                        className={`btn ${!settling.paperConfirmed ? 'btn-primary' : ''}`}
                        onClick={() => setSettling({ ...settling, paperConfirmed: false })}
                        disabled={busy}
                      >
                        نه، هنوز پیش بانک/مدیر است
                      </button>
                    </div>
                    {!settling.paperConfirmed ? (
                      <div className="kbd text-rose-700 whitespace-normal">
                        با «نه» هیچ چیزی ثبت نمی‌شود: اول کاغذ چک را از بانک یا مدیر پس بگیرید؛ وگرنه ممکن است پولش
                        دو بار گرفته شود.
                      </div>
                    ) : null}
                  </div>
                )}
                <PaymentDestinationBox
                  value={settling.destination || null}
                  onChange={(d) => {
                    const list = methodsForDestination(d)
                    setSettling({ ...settling, destination: d, methodId: list[0]?.id ?? null })
                  }}
                  methodKind={null}
                  context="PAYMENT"
                  disabled={busy}
                  title="روش تسویه — پول به کجا می‌رود؟"
                />
                {methodsForDestination(settling.destination).length > 0 && (
                  <label className="block">
                    <div className="kbd">روش پرداخت</div>
                    <select
                      className="inp"
                      value={settling.methodId ?? ''}
                      onChange={(e) => setSettling({ ...settling, methodId: Number(e.target.value) || null })}
                      disabled={busy}
                    >
                      {methodsForDestination(settling.destination).map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="block">
                  <div className="kbd">مبلغ تسویه (ریال؛ خالی/بیشتر از سقف پذیرفته نمی‌شود)</div>
                  <input
                    className="inp"
                    dir="ltr"
                    inputMode="numeric"
                    value={settling.amount}
                    onChange={(e) => setSettling({ ...settling, amount: e.target.value })}
                    disabled={busy}
                  />
                </label>
                {settling.row.chequeStatus === 'PENDING' &&
                Math.round(Number(settling.amount) || settleTargetOf(settling.row)) < settleTargetOf(settling.row) ? (
                  <div className="rounded border-2 border-sky-300 bg-sky-50 p-2 space-y-2">
                    <b>پرداخت بخشی — نقد و چک کوچک‌تر فقط با هم (یک قدم)</b>
                    <div className="grid gap-2 md:grid-cols-3">
                      <label>
                        <div className="kbd">شماره چک تازه (اجباری)</div>
                        <input
                          className="inp"
                          dir="ltr"
                          value={settling.newChequeNo}
                          onChange={(e) => setSettling({ ...settling, newChequeNo: e.target.value })}
                          disabled={busy}
                        />
                      </label>
                      <label>
                        <div className="kbd">بانک</div>
                        <input
                          className="inp"
                          value={settling.newBankName}
                          onChange={(e) => setSettling({ ...settling, newBankName: e.target.value })}
                          disabled={busy}
                        />
                      </label>
                      <label>
                        <div className="kbd">سررسید چک تازه (اجباری)</div>
                        <JalaliDateInput
                          className="inp"
                          value={settling.newDueDateJalali}
                          onChange={(v) => setSettling({ ...settling, newDueDateJalali: v })}
                        />
                      </label>
                    </div>
                  </div>
                ) : null}
                <label className="block">
                  <div className="kbd">دلیل تسویه (اجباری)</div>
                  <input
                    className="inp"
                    value={settling.why}
                    onChange={(e) => setSettling({ ...settling, why: e.target.value })}
                    disabled={busy}
                  />
                </label>
                <label className="block">
                  <div className="kbd">رمز مدیر / دوم / سوم نسیه</div>
                  <PasswordField
                    className="inp w-full"
                    placeholder="رمز"
                    value={chequePw}
                    onChange={(e) => setChequePw(e.target.value)}
                    autoComplete="off"
                    disabled={busy}
                  />
                </label>
                {flowError ? (
                  <div className="rounded bg-rose-50 border border-rose-400 px-2 py-1 text-rose-800 font-bold whitespace-normal">
                    {flowError}
                  </div>
                ) : null}
              </div>
            </Modal>
          )}

          {/* ---------- دفتر آزمون ۴-۷۹ — ابطال/عودت دستی چک در جریان یا برگشتی ---------- */}
          {voidPending && (
            <Modal
              open
              title={`ابطال/عودت چک ${money(voidPending.row.amount)} ریال — شماره ${faDigits(voidPending.row.chequeNo ?? '—')}`}
              onClose={() => {
                setVoidPending(null)
                setFlowError(null)
              }}
              width="max-w-xl"
              footer={
                <>
                  <button
                    className="btn"
                    onClick={() => {
                      setVoidPending(null)
                      setFlowError(null)
                    }}
                    disabled={busy}
                  >
                    انصراف <span className="keycap">Esc</span>
                  </button>
                  <button className="btn btn-primary" disabled={busy} onClick={() => void doVoidPending()}>
                    {busy ? 'در حال ثبت…' : 'ثبت ابطال'}
                  </button>
                </>
              }
            >
              <div className="space-y-3 leading-7">
                <div className="kbd whitespace-normal">
                  این کار رمز مدیر یا رمز دوم/سوم «نسیه» می‌خواهد (قفل «ابطال چک در جریان یا برگشتی»). عودتِ خودکارِ
                  برگشتِ ۴-۷۸ رمز جدا نمی‌خواهد.
                </div>
                <div>
                  <div className="kbd mb-1">علت ابطال (انتخاب اجباری)</div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      className={`btn ${voidPending.reason === 'عودت به مشتری' ? 'btn-primary' : ''}`}
                      onClick={() => setVoidPending({ ...voidPending, reason: 'عودت به مشتری' })}
                      disabled={busy}
                    >
                      عودت به مشتری (کاغذ پس داده شد)
                    </button>
                    <button
                      className={`btn ${voidPending.reason === 'اشتباه ثبت شده بود' ? 'btn-primary' : ''}`}
                      onClick={() => setVoidPending({ ...voidPending, reason: 'اشتباه ثبت شده بود' })}
                      disabled={busy}
                    >
                      اشتباه ثبت شده بود
                    </button>
                  </div>
                </div>
                <label className="block">
                  <div className="kbd">توضیح دلخواه (اختیاری)</div>
                  <input
                    className="inp"
                    value={voidPending.note}
                    onChange={(e) => setVoidPending({ ...voidPending, note: e.target.value })}
                    disabled={busy}
                  />
                </label>
                <label className="block">
                  <div className="kbd">رمز مدیر / دوم / سوم نسیه</div>
                  <PasswordField
                    className="inp w-full"
                    placeholder="رمز"
                    value={chequePw}
                    onChange={(e) => setChequePw(e.target.value)}
                    autoComplete="off"
                    disabled={busy}
                  />
                </label>
                {flowError ? (
                  <div className="rounded bg-rose-50 border border-rose-400 px-2 py-1 text-rose-800 font-bold whitespace-normal">
                    {flowError}
                  </div>
                ) : null}
              </div>
            </Modal>
          )}

          {/* ---------- دفتر آزمون ۴-۸۰ — «بستن چک» (پول قبلاً جدا ثبت شده) ---------- */}
          {closing && (
            <Modal
              open
              title={`بستن چک ${money(closing.row.amount)} ریال — شماره ${faDigits(closing.row.chequeNo ?? '—')}`}
              onClose={() => {
                setClosing(null)
                setFlowError(null)
              }}
              width="max-w-xl"
              footer={
                <>
                  <button
                    className="btn"
                    onClick={() => {
                      setClosing(null)
                      setFlowError(null)
                    }}
                    disabled={busy}
                  >
                    انصراف <span className="keycap">Esc</span>
                  </button>
                  <button className="btn btn-primary" disabled={busy} onClick={() => void doClose()}>
                    {busy ? 'در حال ثبت…' : 'ثبت بستن چک'}
                  </button>
                </>
              }
            >
              <div className="space-y-3 leading-7">
                <div className="rounded bg-amber-50 border border-amber-400 px-2 py-1 kbd whitespace-normal">
                  پول این چک قبلاً جدا دریافت شده و بدهی فاکتور صفر است. بدون پرداخت تازه، پرداخت(های) بدون وصلِ همین
                  فاکتور (تا سقف مبلغ چک) به این چک وصل و چک با برچسب «تسویه شد با پول جدا ثبت‌شده …» بسته می‌شود؛
                  کاغذ را به مشتری پس بدهید.
                </div>
                <label className="block">
                  <div className="kbd">دلیل بستن (اجباری)</div>
                  <input
                    className="inp"
                    value={closing.why}
                    onChange={(e) => setClosing({ ...closing, why: e.target.value })}
                    disabled={busy}
                  />
                </label>
                <label className="block">
                  <div className="kbd">رمز مدیر / دوم / سوم نسیه</div>
                  <PasswordField
                    className="inp w-full"
                    placeholder="رمز"
                    value={chequePw}
                    onChange={(e) => setChequePw(e.target.value)}
                    autoComplete="off"
                    disabled={busy}
                  />
                </label>
                {flowError ? (
                  <div className="rounded bg-rose-50 border border-rose-400 px-2 py-1 text-rose-800 font-bold whitespace-normal">
                    {flowError}
                  </div>
                ) : null}
              </div>
            </Modal>
          )}

          {/* ---------- نشست ۶۲ · بند ۴-۳۵: فلوی چهارمرحله‌ای اضافه‌دریافت (جزء مشترک) ---------- */}
          <OverpayFlowDialogs
            flow={flow}
            busy={busy}
            onFlow={setFlow}
            onSubmit={(req) => void addPayment(req)}
            onPassword={pwTarget === 'issue' ? (p) => void issueFromOverpay(p) : undefined}
            issuedCredit={issuedCredit}
            onCloseIssued={() => {
              issuedCreditOpenRef.current = false
              setIssuedCredit(null)
              setCreditPrintProblem(null)
            }}
            onReprint={(pw) => void printIssuedCredit(issuedCredit, { reprintPassword: pw })}
            creditPrinting={creditPrinting}
            creditPrintProblem={creditPrintProblem}
          />
        </>
      )}

      {/* دفتر آزمون ۴-۸۷ — صورت‌حساب بدهکار روی همین پنجره؛ پس از هر پرداختی
          (ثبت‌شده از دکمهٔ «ثبت پرداختی» همان صورت‌حساب) همین پنجره و همین
          صفحه تازه می‌شوند. قفلش در سرور همان قفل «نسیه» است. */}
      {statementOpen && invoiceId != null && (
        <DebtorStatement
          open
          invoiceId={invoiceId}
          onClose={() => setStatementOpen(false)}
          onChanged={(m) => {
            void load()
            if (m) onChanged?.(m)
          }}
        />
      )}
      {/* دفتر آزمون ۴-۸۹ — پیش‌نمایش متن نهایی رسید نسیه پیش از ارسال */}
      <SmsPreviewDialog
        open={smsPayment != null && invoiceId != null}
        title="رسید پرداخت نسیه"
        invoiceId={invoiceId ?? 0}
        kind="receipt"
        paymentId={smsPayment ?? undefined}
        onClose={() => setSmsPayment(null)}
      />
    </Modal>
  )
}
