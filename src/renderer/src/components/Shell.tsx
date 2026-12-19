import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useHotkeys } from '../hooks/useHotkeys'
import { ROUTE_BY_SHORTCUT } from '../lib/shortcuts'
import {
  navForMode,
  secondaryChipTitle,
  secondaryPathAllowed,
  shortcutAllowedForMode,
  type ClientMode
} from '../lib/secondaryMode'
import TerminalConnectionPanel from './TerminalConnectionPanel'
import { faDigits, money, toJalaliDate, toJalaliDateTime } from '@shared/jalali'
import { call, CH } from '../lib/api'
import { autoConsolidateNoticeKey, shouldShowAutoConsolidateNotice } from '@shared/autoConsolidateUi'
import { useManagerSession } from '../hooks/useManagerSession'
import { useEffect, useMemo, useState } from 'react'
import { StocktakeReminderChip } from './StocktakeReminderBadge'
import { ShiftSessionChip } from './ShiftSessionModal'
import { CustodyChip } from './CustodyChip'
import { DebtReminderBanner } from './DebtReminderBanner'
import { ShiftEndBar } from './ShiftEndBar'
import { MidnightCloseDialog } from './MidnightCloseDialog'
import PrinterPickerHost from './PrinterPickerModal'
import GateUnlockDialog from './GateUnlockDialog'
import { dismissUncountedBanner, isUncountedBannerDismissed } from '../lib/uncountedBanner'

type UncountedInfo = { id: number; sessionLabel: string; dayJalali: string; userName: string | null; expected: number | null; visible: boolean }

/**
 * ۴-۱۰۲ — خط زرد نوار بالا: نشست دیروز «شمرده نشد» تا وقتی با F10 شمارش ثبت
 * شود. فقط نمایش؛ هیچ فروش یا کاری را متوقف نمی‌کند. نقد مورد انتظار از همان
 * پیش‌نمایش `cashbox:expected` می‌آید (همان عددی که F10 ثبت می‌کند).
 */
function StaleUncountedBar() {
  const [info, setInfo] = useState<UncountedInfo | null>(null)
  const [dismissedId, setDismissedId] = useState<number | null>(null)
  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const st = await call<any>(CH.shiftStatus, {})
        const u = st?.uncounted ?? null
        if (!alive) return
        if (!u) {
          setInfo(null)
          return
        }
        let expected: number | null = null
        let visible = true
        try {
          const exp = await call<any>(CH.cashboxExpected, { shiftId: u.id })
          expected = exp?.expectedCash ?? null
        } catch {
          // قفل پنل بستن صندوق بسته است: مبلغ نشان داده نمی‌شود.
          expected = null
          visible = false
        }
        if (alive) setInfo({ id: u.id, sessionLabel: u.sessionLabel, dayJalali: u.dayJalali, userName: u.userName ?? null, expected, visible })
      } catch {
        if (alive) setInfo(null)
      }
    }
    void load()
    const timer = window.setInterval(() => void load(), 30_000)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [])
  if (!info) return null
  const who = info.userName ? ` · ${info.userName}` : ''
  // یادآوری آرام: فروش را متوقف نمی‌کند؛ با ✕ بسته می‌شود و تعیین تکلیف برای مدیر اجباری نیست.
  if (isUncountedBannerDismissed(info.id) || dismissedId === info.id) return null
  return (
    <div className="bg-red-50 text-red-900 border-b border-red-200 px-3 py-1 text-xs flex items-start gap-2" role="status" data-testid="stale-uncounted-bar">
      <span className="flex-1">
        ❌ نشست دیروز ({faDigits(info.dayJalali)}
        {who}) شمرده نشده است؛ {info.visible ? `نقد مورد انتظار ${info.expected == null ? 'ثبت نشده' : money(info.expected)} ریال.` : 'مبلغ مورد انتظار فقط برای مدیر نمایش داده می‌شود.'} فروش عادی ادامه دارد. برای شمارش، در «بستن صندوق» نشست دیروز را از فیلتر «نشست» انتخاب کنید.
      </span>
      <button
        type="button"
        aria-label="بستن یادآوری"
        title="بستن یادآوری"
        data-testid="stale-uncounted-bar-close"
        className="shrink-0 font-bold text-red-900 hover:text-red-700 px-1"
        onClick={() => {
          dismissUncountedBanner(info.id)
          setDismissedId(info.id)
        }}
      >
        ✕
      </button>
    </div>
  )
}

type AutoConsolidateStateShape = {
  lastAutoAt?: string | null
  lastAutoDays?: string[]
  lastAutoIncludesYesterday?: boolean
  clock?: { active?: boolean; beforeFirstInvoice?: boolean; lastInvoiceAt?: string | null }
}

const AUTO_CONSOLIDATE_DISMISSED_STORAGE_KEY = 'mahak:auto-consolidate-dismissed-event'

function readDismissedAutoConsolidateKey(): string | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage.getItem(AUTO_CONSOLIDATE_DISMISSED_STORAGE_KEY)
  } catch {
    return null
  }
}

/**
 * ۴-۱۱۱/۴-۱۳۲ — خط زرد «ساعت رایانه عقب است» (+تاریخ همان فاکتور + دکمهٔ
 * «ساعت درست است» بی‌رمز) و خط کوتاه «تجمیع خودکار دیروز انجام شد».
 * فقط نمایش؛ فروش در هیچ حالتی منتظر این‌ها نمی‌ماند (بند ۱۴).
 */
export function AutoConsolidateBar() {
  const [state, setState] = useState<AutoConsolidateStateShape | null>(null)
  const [acking, setAcking] = useState(false)
  const [dismissedAutoKey, setDismissedAutoKey] = useState<string | null>(readDismissedAutoConsolidateKey)
  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const raw = await call<string | null>(CH.settingsGet, { key: 'autoConsolidate.state' })
        if (!alive) return
        setState(raw ? (JSON.parse(raw) as AutoConsolidateStateShape) : null)
      } catch {
        if (alive) setState(null)
      }
    }
    void load()
    const timer = window.setInterval(() => void load(), 30_000)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [])
  const clock = state?.clock
  const clockActive = !!clock?.active
  const beforeFirst = !!clock?.beforeFirstInvoice
  const lastDay = clock?.lastInvoiceAt ? toJalaliDate(new Date(clock.lastInvoiceAt)) : null
  const autoNoticeKey = autoConsolidateNoticeKey(state)
  const showAutoNotice = shouldShowAutoConsolidateNotice(state, dismissedAutoKey)
  const dismissAutoNotice = () => {
    if (!autoNoticeKey) return
    setDismissedAutoKey(autoNoticeKey)
    try {
      window.localStorage.setItem(AUTO_CONSOLIDATE_DISMISSED_STORAGE_KEY, autoNoticeKey)
    } catch {
      // In-memory dismissal still works until this renderer is closed.
    }
  }
  const pressClockOk = async () => {
    if (acking || !clock?.lastInvoiceAt) return
    setAcking(true)
    try {
      // سقف فاکتورهای تاریخ‌آیندهٔ همان لحظه (از وضعیتِ خوانده‌شده از main).
      await call(CH.settingsSet, { key: 'clock.ack', value: JSON.stringify({ at: new Date().toISOString(), ceilingAt: clock.lastInvoiceAt }) })
      const raw = await call<string | null>(CH.settingsGet, { key: 'autoConsolidate.state' })
      setState(raw ? (JSON.parse(raw) as AutoConsolidateStateShape) : null)
    } catch {
      /* بی‌صدا؛ خط زرد می‌ماند */
    } finally {
      setAcking(false)
    }
  }
  if (!clockActive && !showAutoNotice) return null
  return (
    <div className="bg-amber-100 text-amber-950 border-b border-amber-300 px-3 py-1 text-xs flex flex-wrap items-center gap-3" role="status">
      {clockActive && beforeFirst && <span>⚠️ ساعت رایانه را درست کنید</span>}
      {clockActive && !beforeFirst && (
        <span>
          ⚠️ ساعت رایانه از آخرین فاکتور{lastDay ? ` (${faDigits(lastDay)})` : ''} عقب‌تر است؛ تجمیع خودکار انجام نشد
          <button className="btn btn-secondary ms-2 py-0 px-2 text-xs" disabled={acking} onClick={() => void pressClockOk()}>
            ساعت درست است
          </button>
        </span>
      )}
      {showAutoNotice && (
        <span className="inline-flex items-center gap-1 rounded bg-amber-200/70 px-1.5 py-0.5">
          <span>📦 تجمیع خودکار دیروز انجام شد</span>
          <button
            type="button"
            className="rounded px-1 font-bold leading-4 hover:bg-amber-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-800"
            aria-label="بستن پیام تجمیع خودکار دیروز"
            title="بستن این پیام"
            onClick={dismissAutoNotice}
          >
            ×
          </button>
        </span>
      )}
    </div>
  )
}
import { isAnyModalOpen } from './Modal'

/** پنل‌های پرکاربرد در نوار بالا (همان ترتیب کار روزانه‌ی فروشگاه). */
const NAV = [
  { title: 'پنل فروش', to: '/pos', key: 'F2' },
  { title: 'فاکتور خرید', to: '/purchase', key: 'F3' },
  { title: 'فاکتور فروش عمده', to: '/sales-invoice', key: '' },
  { title: 'کالاها', to: '/products', key: 'F8' },
  { title: 'گزارشات فروش', to: '/sales-reports', key: 'F9' },
  { title: 'گزارش مدیریت', to: '/management-reports', key: '' },
  { title: 'برگشت از فروش', to: '/sales-return', key: '' },
  { title: 'بستن صندوق', to: '/cash-close', key: 'F10' },
  { title: 'تجمیع و انتقال', to: '/consolidation', key: 'F11' },
  { title: 'انبار مرکزی', to: '/secondary-stock', key: '' },
  { title: 'انبارگردانی', to: '/stocktake', key: '' },
  { title: 'تغییر قیمت گروهی', to: '/price-adjust', key: '' },
  { title: 'مدیریت اعتبار', to: '/credit-management', key: '' },
  { title: 'موجودی سایت', to: '/woo-sync', key: '' },
  { title: 'پنل پیامکی', to: '/sms-panel', key: '' },
  { title: 'عوارض و مالیات', to: '/charges/tax/pos', key: '' },
  { title: 'حق سرویس', to: '/charges/service/pos', key: '' },
  { title: 'تنظیمات', to: '/settings', key: '' }
]

export default function Shell() {
  const nav = useNavigate()
  const location = useLocation()
  const { isManager, panels, ready, securityError, isLoggingOut, logout, idleMs, idleLeftMs } = useManagerSession()
  const [now, setNow] = useState(new Date())
  const [exitError, setExitError] = useState<string | null>(null)

  /**
   * دستهٔ ۱۰ — «حالت صندوق فرعی» (۴-۱۴۳/۴-۱۴۵): حالت از `terminal:clientStatus`
   * (همان فایل پیکربندیِ جفت‌سازی) خوانده می‌شود؛ در حالت فرعی فقط «پنل فروش»
   * دیده می‌شود و نشانِ اتصال با نام همان صندوق در نوار بالا می‌آید. اتصال با
   * ضربانِ ۳۰ ثانیه‌ایِ یک کانالِ خواندنیِ مجاز (`shift:current`) سنجیده می‌شود —
   * از راه خودِ دروازه؛ پس قطعیِ شبکه/اصلی همان «قطع» را نشان می‌دهد.
   */
  const [clientMode, setClientMode] = useState<ClientMode>('main')
  const [clientNumber, setClientNumber] = useState<number | null>(null)
  const [mainOnline, setMainOnline] = useState<boolean | null>(null)
  const [connPanelOpen, setConnPanelOpen] = useState(false)
  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const st = await call<{ mode: ClientMode; config: { number: number } | null }>(
          CH.terminalClientStatus,
          {}
        )
        if (!alive) return
        setClientMode(st?.mode === 'terminal' ? 'terminal' : 'main')
        setClientNumber(st?.config?.number ?? null)
      } catch {
        /* بدون خطا در نوار؛ حالت اصلی می‌ماند */
      }
    }
    void load()
    return () => {
      alive = false
    }
  }, [])
  useEffect(() => {
    if (clientMode !== 'terminal') {
      setMainOnline(null)
      return
    }
    let alive = true
    const check = async () => {
      try {
        await call(CH.shiftCurrent, {})
        if (alive) setMainOnline(true)
      } catch {
        if (alive) setMainOnline(false)
      }
    }
    void check()
    const timer = window.setInterval(() => void check(), 30_000)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [clientMode])
  // در حالت فرعی فقط پنل فروش و صفحهٔ برگشت (از دکمهٔ داخل پنل) مجازند؛
  // هر مسیر دیگری — تنظیمات، گزارشات، داشبورد، انبار و… — که صفحهٔ محلیِ
  // بدون دادهٔ اصلی است، به پنل فروش برمیگردد (گیتِ مسیر، tl-4-145/149).
  useEffect(() => {
    if (clientMode === 'terminal' && !secondaryPathAllowed(location.pathname))
      nav('/pos', { replace: true })
  }, [clientMode, location.pathname, nav])

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])

  const exitCurrentAccess = async () => {
    if (isLoggingOut) return
    setExitError(null)
    try {
      await logout()
      nav('/')
    } catch (error: any) {
      setExitError(error?.message || 'خروج مدیر قابل تأیید نیست؛ دوباره تلاش کنید.')
    }
  }

  // میان‌برهای سراسری محک: F2..F11 — در حالت صندوق فرعی فقط F2 (پنل فروش).
  const map = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(ROUTE_BY_SHORTCUT).map(([key, route]) => [
          key,
          () => {
            if (isAnyModalOpen()) return
            if (!shortcutAllowedForMode(clientMode, route)) return
            nav(route)
          }
        ])
      ),
    [nav, clientMode]
  )
  useHotkeys(map)

  // طرح ۱۴۰۵ §۴-۹: وقتی نیمی از زمان قفل بی‌کاری گذشته، شمارش معکوس کنار «خروج مدیر» (فقط روی صفحه)
  const leftMs = isManager && idleMs > 0 ? idleLeftMs() : null
  const idleLeft = leftMs !== null && leftMs <= idleMs / 2 ? Math.ceil(leftMs / 1000) : null

  const accessStatus = securityError ? (
    <span className="text-[11px] px-2 py-1 rounded bg-amber-500 text-slate-950 font-bold whitespace-nowrap" title={securityError}>
      بررسی وضعیت دسترسی
    </span>
  ) : !ready ? (
    <span className="text-[11px] px-2 py-1 rounded bg-black/20 whitespace-nowrap">در حال بررسی دسترسی…</span>
  ) : isManager ? (
    <>
      <span className="text-xs px-2 py-1 rounded bg-white/15 font-bold whitespace-nowrap">مدیر پشت سیستم است</span>
      {idleLeft !== null ? (
        <span role="status" className="text-xs px-2 py-1 rounded bg-amber-400 text-slate-950 font-bold whitespace-nowrap"
          title="نشست مدیر باز مانده است؛ اگر کارتان تمام شده، «خروج مدیر» را بزنید">
          ⚠️ نشست مدیر باز مانده · قفل خودکار تا {faDigits(`${Math.floor(idleLeft / 60)}:${String(idleLeft % 60).padStart(2, '0')}`)}
        </span>
      ) : null}
      <button
        className="text-xs px-2 py-1 rounded bg-white/30 hover:bg-white/45 font-bold whitespace-nowrap disabled:opacity-60"
        onClick={() => void exitCurrentAccess()}
        disabled={isLoggingOut}
        title="با خروج مدیر، تمام پنل‌های مدیریتی و دسترسی‌های محدود همین پنجره قفل می‌شوند؛ صندوق و فروش جاری دست‌نخورده می‌مانند."
      >
        {isLoggingOut ? 'در حال خروج…' : 'خروج مدیر'}
      </button>
    </>
  ) : panels.length ? (
    <>
      <span className="text-xs px-2 py-1 rounded bg-white/15 whitespace-nowrap" title={panels.join('، ')}>
        دسترسی محدود ({panels.length} پنل)
      </span>
      <button
        className="text-xs px-2 py-1 rounded bg-white/25 hover:bg-white/35 whitespace-nowrap disabled:opacity-60"
        onClick={() => void exitCurrentAccess()}
        disabled={isLoggingOut}
        title="خروج از همه دسترسی‌های محدود همین پنجره"
      >
        {isLoggingOut ? 'در حال خروج…' : 'خروج'}
      </button>
    </>
  ) : (
    <span
      className="text-xs px-2 py-1 rounded bg-black/20 whitespace-nowrap"
      title="پنل‌های حساس قفل‌اند و با رمز مدیر یا رمز دوم اختصاصی همان پنل باز می‌شوند"
    >
      کارمند پشت سیستم است
    </span>
  )

  return (
    <div className="h-full flex flex-col">
      <header className="h-11 min-h-11 bg-brand text-white flex items-center gap-2 px-3 shadow overflow-hidden" dir="rtl">
        {/* عملیات پایه هرگز فشرده یا پنهان نمی‌شود (در حالت فرعی: پنل فروش خانه است). */}
        {clientMode === 'terminal' ? null : (
          <button className="font-bold shrink-0 whitespace-nowrap" onClick={() => nav('/')}>صفحه اصلی</button>
        )}

        {/* فقط این بخش اجازه اسکرول افقی دارد؛ گروه وضعیت و خروج همیشه ثابت می‌ماند. */}
        <div className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden flex items-center gap-2 [scrollbar-width:thin]">
          <nav className="flex items-center gap-1 text-xs whitespace-nowrap shrink-0">
            {navForMode(clientMode, NAV).map((item) => (
              <button
                key={item.to}
                className="px-2 py-1 rounded hover:bg-white/20 whitespace-nowrap"
                onClick={() => nav(item.to)}
                title={item.key ? `میان‌بر ${item.key}` : undefined}
              >
                {item.title}
                {item.key ? <span className="opacity-70"> ({item.key})</span> : null}
              </button>
            ))}
            {/* مورد ۸ (۴-۱۴۸) — صفحهٔ کوچک «اتصال و چاپگر» فقط در حالت فرعی. */}
            {clientMode === 'terminal' ? (
              <button
                className="px-2 py-1 rounded hover:bg-white/20 whitespace-nowrap"
                onClick={() => setConnPanelOpen(true)}
              >
                اتصال و چاپگر
              </button>
            ) : null}
          </nav>
          <div className="flex items-center gap-2 shrink-0 whitespace-nowrap">
            {/* ۴-۱۴۵ — نشانِ اتصال با نام همان صندوق؛ قطعی ⇐ 🔴 و پیام روشن. */}
            {clientMode === 'terminal' ? (
              <span
                className="text-xs px-2 py-1 rounded bg-white/15 font-bold whitespace-nowrap"
                role="status"
                title={
                  mainOnline === null
                    ? 'در حال سنجش اتصال به صندوق اصلی…'
                    : mainOnline
                      ? 'اتصال به صندوق اصلی برقرار است؛ فروش از راه همان درگاه ثبت می‌شود.'
                      : 'اتصال به صندوق اصلی قطع است؛ تا وصل نشود فروش ثبت نمی‌شود.'
                }
              >
                {mainOnline === null ? '…' : mainOnline ? '🟢' : '🔴'} {secondaryChipTitle(clientNumber)}
              </span>
            ) : null}
            {clientMode === 'terminal' ? null : (
              <>
                <StocktakeReminderChip />
                <ShiftSessionChip />
                <CustodyChip showSetup={false} />
              </>
            )}
          </div>
        </div>

        <div className="shrink-0 flex items-center gap-1 border-s border-white/20 ps-2" aria-live="polite">
          {accessStatus}
          <span className="text-[11px] opacity-90 whitespace-nowrap hidden 2xl:inline">{toJalaliDateTime(now)}</span>
        </div>
      </header>
      <MidnightCloseDialog />
      {clientMode === 'terminal' ? null : <ShiftEndBar now={now} />}
      {clientMode === 'terminal' ? null : <StaleUncountedBar />}
      {clientMode === 'terminal' ? null : <AutoConsolidateBar />}
      {exitError ? <div className="bg-amber-100 text-amber-950 border-b border-amber-300 px-3 py-1 text-xs">{exitError}</div> : null}
      {clientMode === 'terminal' ? null : <DebtReminderBanner />}
      <PrinterPickerHost />
      <GateUnlockDialog />
      <TerminalConnectionPanel open={connPanelOpen} onClose={() => setConnPanelOpen(false)} />
      <main className="flex-1 overflow-auto p-3">
        <Outlet />
      </main>
      <footer className="h-7 bg-slate-800 text-slate-200 text-[11px] flex items-center gap-4 px-3">
        <span className={isManager ? 'px-1 rounded bg-amber-400 text-slate-950 font-bold' : undefined}>{isManager ? 'کاربر: مدیر' : panels.length ? 'کاربر: دسترسی محدود' : 'کاربر: کارمند'}</span>
        <span className="kbd">F2 فروش · F3 خرید · F8 کالاها · F9 گزارشات · F10 صندوق · F11 تجمیع</span>
        <span className="kbd">
          {securityError
            ? 'وضعیت: دسترسی حساس تا بررسی Main قفل است'
            : isManager
              ? 'وضعیت: مدیر (همه‌ی پنل‌های قفل‌دار باز است)'
              : panels.length
                ? `وضعیت: دسترسی محدود (${panels.length} پنل با رمز اختصاصی باز است)`
                : 'وضعیت: کارمند (پنل‌های حساس قفل است)'}
        </span>
        <span className="kbd ms-auto">
          ارتفاع ردیف‌های هر جدول را با کشیدن مرز پایین ردیف عوض کنید (با Shift: همه‌ی ردیف‌ها · دوبار کلیک: خودکار)
        </span>
      </footer>
    </div>
  )
}
