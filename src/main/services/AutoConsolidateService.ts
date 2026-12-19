import { prisma } from '../db/client'
import { cashboxService } from './CashboxService'
import { audit } from './AuditService'
import { jalaliToday, toJalaliDate } from '@shared/jalali'
// ثابت‌ها/متن‌های بدونِ db (مشترک با پیام‌رسان — جلوگیری از زنجیرهٔ prisma در آزمون‌های واحد).
import { AUTO_CONSOLIDATE_NOTE, autoFailureText } from '@shared/autoConsolidate'

// بازصدای همان‌ها برای آزمون‌ها و ابزارهایی که از همین سرویس می‌خوانند.
export { AUTO_CONSOLIDATE_NOTE, autoFailureText }

/**
 * دفتر آزمون ۴-۱۱۱ (الف) + ۴-۱۳۲ — تجمیع خودکار روزهای تمام‌شده و نگهبان «ساعت نادرست».
 *
 * - `CashboxService.ts` پروندهٔ ثابت است و فقط صدا زده می‌شود (`days`/`finalizeDays`).
 * - امروز هرگز خودکار تجمیع نمی‌شود؛ روزها با تاریخ تقویمی فاکتور (`issuedAtJalali`)
 *   و شاخص `consolidationId` پیدا می‌شوند (بند ۱۷ ج — نه خواندن همهٔ فاکتورها).
 * - ساعت رایانه از ثبت آخرین فاکتور عقب‌تر باشد ⇒ اجرا نه، خط زرد و پیام؛ فروش ادامه دارد.
 * - کلیدها: `consolidation.auto` (تیک؛ پیش‌فرض روشن)، `consolidation.remind`
 *   (یادآوری؛ پیش‌فرض خاموش)، `clock.ack` (دکمهٔ «ساعت درست است»)،
 *   `autoConsolidate.state` (وضعیت خوانده‌شده توسط صفحه‌ها؛ فقط main می‌نویسد).
 */

export const AUTO_SETTING_KEYS = {
  auto: 'consolidation.auto',
  remind: 'consolidation.remind',
  clockAck: 'clock.ack',
  state: 'autoConsolidate.state'
} as const

export interface AutoConsolidateState {
  lastAutoAt: string | null
  lastAutoDays: string[]
  /** «تجمیع خودکار دیروز انجام شد» — آیا آخرین اجرا، دیروز را گرفته است؟ */
  lastAutoIncludesYesterday: boolean
  clock: {
    active: boolean
    /** ساعتی که از نخستین فاکتور فروشگاه عقب‌تر است (مثل ۲۰۰۸) ⇒ خط زرد بی دکمه. */
    beforeFirstInvoice: boolean
    lastInvoiceAt: string | null
    firstInvoiceAt: string | null
    /** سقف فاکتورهای تاریخ‌آینده‌ای که با «ساعت درست است» پذیرفته شدند. */
    ackCeilingAt: string | null
    ackAt: string | null
    /** فهرست فاکتورهای با تاریخ آینده (۴-۱۳۲ — برای صفحهٔ تجمیع). */
    futureInvoices: { id: number; receiptNo: number; dayJalali: string; grandTotal: number }[]
  }
  /** روزی که پیام «ساعت عقب است» همان روز یک بار رفته (جلوگیری از پیام هر دقیقه). */
  clockWarnedDay: string | null
  /** روزی که یادآوری اختیاری همان روز رفته است. */
  remindedDay: string | null
}

const EMPTY_STATE: AutoConsolidateState = {
  lastAutoAt: null,
  lastAutoDays: [],
  lastAutoIncludesYesterday: false,
  clock: { active: false, beforeFirstInvoice: false, lastInvoiceAt: null, firstInvoiceAt: null, ackCeilingAt: null, ackAt: null, futureInvoices: [] },
  clockWarnedDay: null,
  remindedDay: null
}

async function readRaw(key: string): Promise<string | null> {
  try {
    return (await prisma.setting.findUnique({ where: { key } }))?.value ?? null
  } catch {
    return null
  }
}

async function writeRaw(key: string, value: string): Promise<void> {
  await prisma.setting.upsert({ where: { key }, update: { value }, create: { key, value } })
}

async function readState(): Promise<AutoConsolidateState> {
  const raw = await readRaw(AUTO_SETTING_KEYS.state)
  if (!raw) return structuredClone(EMPTY_STATE)
  try {
    const parsed = JSON.parse(raw)
    return {
      ...structuredClone(EMPTY_STATE),
      ...parsed,
      clock: { ...EMPTY_STATE.clock, ...(parsed?.clock ?? {}) }
    }
  } catch {
    return structuredClone(EMPTY_STATE)
  }
}

async function writeState(state: AutoConsolidateState): Promise<void> {
  await writeRaw(AUTO_SETTING_KEYS.state, JSON.stringify(state))
}

/** تیک «تجمیع خودکار روزهای گذشته» — نبودِ کلید یعنی روشن (پیش‌فرض خواست مالک). */
async function autoEnabled(): Promise<boolean> {
  const raw = await readRaw(AUTO_SETTING_KEYS.auto)
  return raw !== '0'
}

async function remindEnabled(): Promise<boolean> {
  return (await readRaw(AUTO_SETTING_KEYS.remind)) === '1'
}

function parseAck(raw: string | null): { at: string; ceilingAt: string } | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw)
    if (typeof v?.at !== 'string' || typeof v?.ceilingAt !== 'string') return null
    return { at: v.at, ceilingAt: v.ceilingAt }
  } catch {
    return null
  }
}

/**
 * نگهبان ساعت نادرست (۴-۱۱۱/۴-۱۳۲): اگر ثبت آخرین فاکتور از «الان» جلوتر باشد
 * (ساعت رایانه عقب است) تجمیع خودکار نمی‌رود. با «ساعت درست است» سقف همان لحظه
 * پذیرفته می‌شود و نگهبان تا پرش تازهٔ ساعت برمی‌گردد.
 */
async function refreshClock(state: AutoConsolidateState, now: Date): Promise<void> {
  const agg = await prisma.saleInvoice.aggregate({
    _min: { issuedAt: true },
    _max: { issuedAt: true },
    where: { voidedAt: null }
  })
  const lastAt = agg._max.issuedAt
  const firstAt = agg._min.issuedAt
  const ack = parseAck(await readRaw(AUTO_SETTING_KEYS.clockAck))
  const lastMs = lastAt ? lastAt.getTime() : 0
  const ackCeilingMs = ack ? new Date(ack.ceilingAt).getTime() : 0
  const active = lastMs > now.getTime() && lastMs > ackCeilingMs
  const today = jalaliToday()
  const future = await prisma.saleInvoice.findMany({
    where: { voidedAt: null, issuedAtJalali: { gt: today } },
    orderBy: { issuedAt: 'asc' },
    take: 50,
    select: { id: true, receiptNo: true, issuedAtJalali: true, grandTotal: true }
  })
  state.clock = {
    active,
    beforeFirstInvoice: firstAt != null && firstAt.getTime() > now.getTime(),
    lastInvoiceAt: lastAt ? lastAt.toISOString() : null,
    firstInvoiceAt: firstAt ? firstAt.toISOString() : null,
    ackCeilingAt: ack ? ack.ceilingAt : null,
    ackAt: ack ? ack.at : null,
    futureInvoices: future.map((f: { id: number; receiptNo: number; issuedAtJalali: string; grandTotal: unknown }) => ({ id: f.id, receiptNo: f.receiptNo, dayJalali: f.issuedAtJalali, grandTotal: Number(f.grandTotal) }))
  }
}

/** روزهای پیش از امروز که فاکتور تجمیع‌نشده دارند — با شاخص `consolidationId`. */
async function pendingPastDays(today: string): Promise<string[]> {
  const rows = await prisma.saleInvoice.findMany({
    where: { consolidationId: null, voidedAt: null, issuedAtJalali: { lt: today } },
    distinct: ['issuedAtJalali'],
    select: { issuedAtJalali: true },
    orderBy: { issuedAtJalali: 'asc' }
  })
  return rows.map((r: { issuedAtJalali: string }) => r.issuedAtJalali)
}

let inFlight = false

export interface AutoConsolidateResult {
  reason: string
  ran: boolean
  skipped: 'in-flight' | 'tick-off' | 'clock' | 'nothing' | null
  consolidated: { day: string; invoiceCount: number; movements: number }[]
  failed: string[]
}

/**
 * یک نوبت تجمیع خودکار. تک‌اجرا (in-flight)؛ شکست فقط هشدار است و نوبت بعد دوباره.
 */
export async function autoConsolidateTick(reason: string): Promise<AutoConsolidateResult> {
  const base: AutoConsolidateResult = { reason, ran: false, skipped: null, consolidated: [], failed: [] }
  if (inFlight) return { ...base, skipped: 'in-flight' }
  inFlight = true
  try {
    const now = new Date()
    const today = jalaliToday()
    const state = await readState()
    await refreshClock(state, now)

    const yesterdayDate = new Date(now.getTime() - 24 * 3600 * 1000)
    const yesterday = toJalaliDate(yesterdayDate)

    // ساعت عقب ⇒ تجمیع نه؛ خط زرد و پیام (یک بار در همان روز).
    if (state.clock.active) {
      if (state.clockWarnedDay !== today) {
        state.clockWarnedDay = today
        await writeState(state)
        await audit(prisma, {
          action: 'CONSOLIDATE_AUTO_FAIL',
          entity: 'Consolidation',
          userId: null,
          note: AUTO_CONSOLIDATE_NOTE,
          after: JSON.stringify({ failReason: 'clock', dayJalali: today, lastInvoiceAt: state.clock.lastInvoiceAt })
        })
      } else {
        await writeState(state)
      }
      return { ...base, skipped: 'clock' }
    }

    if (!(await autoEnabled())) {
      await writeState(state)
      return { ...base, skipped: 'tick-off' }
    }

    const days = await pendingPastDays(today)
    if (!days.length) {
      // یادآوری اختیاری (پیش‌فرض خاموش): شیفتی باز نیست، امروز تجمیع نشده، یک بار.
      await maybeRemind(state, today)
      await writeState(state)
      return { ...base, skipped: 'nothing' }
    }

    const res = await cashboxService.finalizeDays({ days, userId: null })

    // سابقهٔ هر روزِ انجام‌شده ⇐ «سیستم (تجمیع خودکار)» — هم پیام ربات، هم در سابقه.
    for (const d of res.done) {
      await prisma.auditLog.updateMany({
        where: { action: 'CONSOLIDATE', entityId: d.consolidationId },
        data: { note: AUTO_CONSOLIDATE_NOTE }
      })
      state.lastAutoDays.push(d.dayJalali)
    }

    const failed = days.filter((d) => res.skipped.includes(d))
    if (failed.length) {
      await audit(prisma, {
        action: 'CONSOLIDATE_AUTO_FAIL',
        entity: 'Consolidation',
        userId: null,
        note: AUTO_CONSOLIDATE_NOTE,
          after: JSON.stringify({ failReason: 'failed', days: failed })
      })
    }

    if (res.done.length) {
      state.lastAutoAt = now.toISOString()
      state.lastAutoDays = [...new Set(state.lastAutoDays)].slice(-30)
      state.lastAutoIncludesYesterday = res.done.some((d) => d.dayJalali === yesterday)
    }
    await maybeRemind(state, today)
    await writeState(state)
    // ۴-۱۳۶ — دفتر هزینهٔ گزارش سود هر شب: صبح پس از تجمیع خودکارِ موفق، پشت صحنه؛
    // قفل خودِ دفتر (acquireLock) دو اجرای هم‌زمان را نمی‌گذارد و فروش منتظر نمی‌ماند.
    if (res.done.length) {
      void import('./management/CostEngine')
        .then((m) => m.costEngine.run())
        .catch(() => {})
    }
    return {
      ...base,
      ran: res.done.length > 0,
      consolidated: res.done.map((d) => ({ day: d.dayJalali, invoiceCount: d.invoiceCount, movements: d.finalizedMovements })),
      failed
    }
  } finally {
    inFlight = false
  }
}

/** یادآوری اختیاری (تیک `consolidation.remind`، پیش‌فرض خاموش): یک بار در روز. */
async function maybeRemind(state: AutoConsolidateState, today: string): Promise<void> {
  if (!(await remindEnabled())) return
  if (state.remindedDay === today) return
  const openShift = await prisma.shift.findFirst({ where: { closedAt: null }, select: { id: true } })
  if (openShift) return // شیفت آخر هنوز بسته نشده است.
  const pending = await prisma.saleInvoice.count({ where: { consolidationId: null, voidedAt: null, issuedAtJalali: today } })
  if (!pending) return
  state.remindedDay = today
  await audit(prisma, {
    action: 'CONSOLIDATE_AUTO_REMIND',
    entity: 'Consolidation',
    userId: null,
    note: AUTO_CONSOLIDATE_NOTE,
    after: JSON.stringify({ dayJalali: today, invoiceCount: pending })
  })
}

/** زمان‌سنج: باز شدن پنجره + مرز روز (همان سنجش بستن خودکار). */
let started = false
let timer: ReturnType<typeof setInterval> | null = null
let currentDay = jalaliToday()

export function startAutoConsolidate(initialDelayMs = 6000, intervalMs = 45000): void {
  if (started) return
  started = true
  const run = (reason: string) => {
    void autoConsolidateTick(reason).catch((e) => console.error('[auto-consolidate]', reason, e))
  }
  // پس از باز شدن پنجره — بعد از صف دستورهای ربات (۴-۱۱۰) و بستن خودکار.
  setTimeout(() => run('app-start'), initialDelayMs)
  // مرز روز: با عوض شدن روز تقویمی.
  timer = setInterval(() => {
    const day = jalaliToday()
    if (day !== currentDay) {
      currentDay = day
      run('day-boundary')
    } else {
      // در طول روز هم نگهبان ساعت و فهرست تاریخ‌آینده تازه بماند (بدون تجمیع امروز).
      run('clock-refresh')
    }
  }, intervalMs)
}

export function stopAutoConsolidate(): void {
  if (timer) clearInterval(timer)
  timer = null
  started = false
}

/**
 * ۴-۱۳۲ — دکمهٔ «ساعت درست است» (بی رمز): سقف فاکتورهای تاریخ‌آیندهٔ همان لحظه
 * پذیرفته می‌شود؛ از آن لحظه نگهبان کنار می‌رود و تجمیع خودکار عادی می‌شود.
 * در سابقه ( SETTINGS_UPDATE روی `clock.ack`) و پیام ربات ثبت می‌شود.
 */
export async function pressClockOk(): Promise<{ ackAt: string; ceilingAt: string | null }> {
  const now = new Date()
  const max = await prisma.saleInvoice.aggregate({ _max: { issuedAt: true }, where: { voidedAt: null } })
  const ceilingAt = (max._max.issuedAt ?? now).toISOString()
  await writeRaw(AUTO_SETTING_KEYS.clockAck, JSON.stringify({ at: now.toISOString(), ceilingAt }))
  const state = await readState()
  await refreshClock(state, now)
  await writeState(state)
  return { ackAt: now.toISOString(), ceilingAt: max._max.issuedAt ? ceilingAt : null }
}

/** وضعیت برای صفحه‌ها (خط زرد ساعت، «آخرین تجمیع خودکار»، فهرست تاریخ‌آینده). */
export async function autoConsolidateState(): Promise<AutoConsolidateState> {
  const state = await readState()
  await refreshClock(state, new Date())
  await writeState(state)
  return state
}

/** (متن شکست/ساعت اکنون در `@shared/autoConsolidate` است — همین‌جا بازصدا می‌شود.) */
