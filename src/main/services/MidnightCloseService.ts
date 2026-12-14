import { prisma } from '../db/client'
import { BusinessError } from '../errors'
import { cashboxService } from './CashboxService'
import { recordAggregateBoundary } from './CustodyAggregateService'
import { tehranDateKey, tehranStartOfDay } from '@shared/tehranTime'
import { toJalaliDate } from '@shared/jalali'

const INSTALL_DAY_KEY = 'custody.midnight-close.install-day.v1'
const CLOSE_KEY_PREFIX = 'midnight-close:'
const WINDOW_MS = 30 * 60_000
const POLL_FALLBACK_MS = 60_000

type CloseKind = 'MIDNIGHT_COUNT' | 'MIDNIGHT_SKIP' | 'MIDNIGHT_TIMEOUT'
type CloseRecord = {
  dayKey: string
  dayJalali: string
  kind: CloseKind
  counted: number | null
  reference: number | null
  difference: number | null
  at: string
  deadlineAt: string
}

function dayKeyAt(value: Date): string {
  const key = tehranDateKey(value)
  if (!key) throw new BusinessError('تاریخ تهران برای بستن روز معتبر نیست.', 'MIDNIGHT_DATE_INVALID')
  return key
}

function shiftDayKey(key: string, amount: number): string {
  const [year, month, day] = key.split('-').map(Number)
  const shifted = new Date(Date.UTC(year, month - 1, day + amount, 12))
  return `${String(shifted.getUTCFullYear()).padStart(4, '0')}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`
}

function jalaliDay(key: string): string {
  // Noon UTC is safely within the same Tehran calendar date.
  return toJalaliDate(new Date(`${key}T12:00:00.000Z`))
}

function deadlineForToday(now: Date): Date {
  return new Date(tehranStartOfDay(now).getTime() + WINDOW_MS)
}

function validateCount(value: unknown): number {
  if (value == null || (typeof value === 'string' && !value.trim()))
    throw new BusinessError('مجموع واقعیِ نقد کشو و کارت‌خوان را وارد کنید؛ برای صفر، عدد ۰ را صریح بنویسید.', 'MIDNIGHT_COUNT_REQUIRED')
  const count = typeof value === 'string' ? Number(value.trim()) : value
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)
    throw new BusinessError('مبلغ شمارش باید عدد صحیحِ صفر یا مثبت و به ریال باشد.', 'MIDNIGHT_COUNT_INVALID')
  return count
}

function parseRecord(row: any): CloseRecord | null {
  try {
    const parsed = JSON.parse(String(row?.payloadJson ?? ''))
    if (!parsed || typeof parsed !== 'object' || typeof parsed.dayKey !== 'string') return null
    return parsed as CloseRecord
  } catch { return null }
}

async function officialReferenceForDay(day: string): Promise<number> {
  try { return (await cashboxService.expectedPhysicalTotal({ fromJalali: day, toJalali: day })).total }
  catch (error) {
    if (error instanceof BusinessError) throw error
    throw new BusinessError('عدد مرجع رسمی صندوق و کارت‌خوان برای پایان روز معتبر نیست.', 'MIDNIGHT_REFERENCE_INVALID')
  }
}

async function settingValue(key: string): Promise<string | null> {
  const row = await prisma.setting.findUnique({ where: { key }, select: { value: true } })
  return row?.value == null ? null : String(row.value)
}

async function installDay(now: Date): Promise<string> {
  const existing = await settingValue(INSTALL_DAY_KEY)
  if (existing && /^\d{4}-\d{2}-\d{2}$/.test(existing)) return existing
  const today = dayKeyAt(now)
  try { await prisma.setting.create({ data: { key: INSTALL_DAY_KEY, value: today } }) }
  catch (error: any) {
    if (error?.code !== 'P2002' && !/unique constraint/i.test(String(error?.message ?? ''))) throw error
  }
  return (await settingValue(INSTALL_DAY_KEY)) ?? today
}

async function existingClose(dayKey: string): Promise<CloseRecord | null> {
  const row = await prisma.custodyEvent.findFirst({
    where: { type: { in: ['MIDNIGHT_COUNT', 'MIDNIGHT_SKIP', 'MIDNIGHT_TIMEOUT'] }, payloadJson: { contains: `\"dayKey\":\"${dayKey}\"` } },
    orderBy: [{ at: 'desc' }, { id: 'desc' }]
  })
  return parseRecord(row)
}

async function recordClose(dayKey: string, kind: CloseKind, counted: number | null, eventAt: Date): Promise<CloseRecord> {
  const previous = await existingClose(dayKey)
  if (previous) return previous
  const day = jalaliDay(dayKey)
  const deadlineAt = new Date(tehranStartOfDay(new Date(`${shiftDayKey(dayKey, 1)}T12:00:00.000Z`)).getTime() + WINDOW_MS)
  const reference = await officialReferenceForDay(day)
  const observed = counted ?? 0
  const difference = observed - reference
  const record: CloseRecord = {
    dayKey,
    dayJalali: day,
    kind,
    counted,
    reference,
    difference,
    at: eventAt.toISOString(),
    deadlineAt: deadlineAt.toISOString()
  }
  const idempotencyKey = `${CLOSE_KEY_PREFIX}${dayKey}`
  try {
    return await prisma.$transaction(async (tx: any) => {
      const replay = await tx.custodyAggregateBoundary.findUnique({ where: { idempotencyKey } })
      if (replay) {
        const event = await tx.custodyEvent.findFirst({ where: { type: { in: ['MIDNIGHT_COUNT', 'MIDNIGHT_SKIP', 'MIDNIGHT_TIMEOUT'] }, payloadJson: { contains: `\"dayKey\":\"${dayKey}\"` } }, orderBy: [{ at: 'desc' }, { id: 'desc' }] })
        const prior = parseRecord(event)
        if (prior) return prior
        throw new BusinessError('مرز نیمه‌شب قبلاً ثبت شده اما سابقهٔ آن ناقص است؛ مدیر باید بررسی کند.', 'MIDNIGHT_RECORD_INCOMPLETE')
      }
      await recordAggregateBoundary(tx, {
        boundaryKind: kind,
        observedOperationalTotal: observed,
        officialReferenceTotal: reference,
        countedByUserId: 0, // unverified local form/system event; never attribute to a staff member
        authMethod: kind === 'MIDNIGHT_TIMEOUT' ? 'SYSTEM_TIMEOUT' : 'UNAUTHENTICATED_MIDNIGHT_FORM',
        idempotencyKey,
        physicalMovement: reference,
        operationalDay: day,
        suppressDiscrepancyCase: kind !== 'MIDNIGHT_COUNT',
        at: eventAt
      })
      await tx.custodyEvent.create({ data: {
        type: kind,
        actorKind: kind === 'MIDNIGHT_TIMEOUT' ? 'SYSTEM' : 'LOCAL_OPERATOR',
        authMethod: kind === 'MIDNIGHT_TIMEOUT' ? 'SYSTEM_TIMEOUT' : 'UNAUTHENTICATED_MIDNIGHT_FORM',
        operationalDay: day,
        at: eventAt,
        payloadJson: JSON.stringify(record)
      } })
      return record
    })
  } catch (error: any) {
    // A competing form submit / deadline timer is resolved by the unique boundary
    // key. The first durable decision wins and can never be overwritten.
    if (error?.code === 'P2002' || /unique constraint/i.test(String(error?.message ?? ''))) {
      const winner = await existingClose(dayKey)
      if (winner) return winner
    }
    throw error
  }
}

async function reconcileThroughYesterday(now: Date): Promise<void> {
  const first = await installDay(now)
  const today = dayKeyAt(now)
  const todayStart = tehranStartOfDay(now)
  const beforeTodayDeadline = now.getTime() < todayStart.getTime() + WINDOW_MS
  const last = shiftDayKey(today, beforeTodayDeadline ? -2 : -1)
  if (first > last) return
  // Catch each missed close separately after power loss/restart. Bound the
  // pathological loop while still covering more than a decade of test history.
  let cursor = first
  for (let n = 0; cursor <= last && n < 4000; n++, cursor = shiftDayKey(cursor, 1)) {
    if (await existingClose(cursor)) continue
    const deadline = new Date(tehranStartOfDay(new Date(`${shiftDayKey(cursor, 1)}T12:00:00.000Z`)).getTime() + WINDOW_MS)
    await recordClose(cursor, 'MIDNIGHT_TIMEOUT', null, deadline)
  }
}

function openWindow(now: Date): { dayKey: string; deadline: Date } | null {
  const start = tehranStartOfDay(now)
  const elapsed = now.getTime() - start.getTime()
  if (elapsed < 0 || elapsed >= WINDOW_MS) return null
  return { dayKey: shiftDayKey(dayKeyAt(now), -1), deadline: new Date(start.getTime() + WINDOW_MS) }
}

let scheduler: ReturnType<typeof setTimeout> | null = null
let schedulerStarted = false

export const midnightCloseService = {
  async status(now = new Date()) {
    try { await reconcileThroughYesterday(now) }
    catch (error) { console.error('[midnight-close] missed-boundary recovery failed', error) }
    const window = openWindow(now)
    if (!window) return { open: false, closeDay: null, deadlineAt: null, remainingMs: 0 }
    const first = await installDay(now)
    if (window.dayKey < first || await existingClose(window.dayKey))
      return { open: false, closeDay: null, deadlineAt: null, remainingMs: 0 }
    return {
      open: true,
      closeDay: jalaliDay(window.dayKey),
      deadlineAt: window.deadline.toISOString(),
      remainingMs: Math.max(0, window.deadline.getTime() - now.getTime())
    }
  },

  async submit(countedValue: unknown, now = new Date()) {
    const count = validateCount(countedValue)
    try { await reconcileThroughYesterday(now) }
    catch (error) { console.error('[midnight-close] missed-boundary recovery failed', error) }
    const window = openWindow(now)
    if (!window) throw new BusinessError('مهلت فرم بستن روز پایان یافته است؛ فروش اکنون آزاد است.', 'MIDNIGHT_CLOSE_EXPIRED')
    const first = await installDay(now)
    if (window.dayKey < first) throw new BusinessError('این روز پیش از شروع استفاده از نرم‌افزار بوده و فرم بستن آن لازم نیست.', 'MIDNIGHT_CLOSE_NOT_APPLICABLE')
    if (now.getTime() >= window.deadline.getTime()) {
      await recordClose(window.dayKey, 'MIDNIGHT_TIMEOUT', null, window.deadline)
      throw new BusinessError('مهلت تا ساعت ۰۰:۳۰ تمام شده است؛ صفر فرضی timeout ثبت شد.', 'MIDNIGHT_CLOSE_EXPIRED')
    }
    const result = await recordClose(window.dayKey, 'MIDNIGHT_COUNT', count, now)
    if (result.kind !== 'MIDNIGHT_COUNT')
      throw new BusinessError('فرم نیمه‌شب قبلاً با رد شو یا timeout نهایی شده و قابل تغییر نیست.', 'MIDNIGHT_ALREADY_CLOSED')
    return result
  },

  async recount(input: { boundaryId: unknown; countedTotal: unknown; managerUserId: unknown }) {
    const boundaryId = Number(input.boundaryId)
    const managerUserId = Number(input.managerUserId)
    if (!Number.isSafeInteger(boundaryId) || boundaryId <= 0)
      throw new BusinessError('شناسهٔ مرز نیمه‌شب معتبر نیست.', 'MIDNIGHT_RECOUNT_BOUNDARY_INVALID')
    if (!Number.isSafeInteger(managerUserId) || managerUserId <= 0)
      throw new BusinessError('شناسهٔ مدیر معتبر نیست.', 'MIDNIGHT_RECOUNT_MANAGER_INVALID')
    const manager = await prisma.user.findUnique({ where: { id: managerUserId }, select: { id: true, role: true, isActive: true } })
    if (!manager?.isActive || manager.role !== 'MANAGER')
      throw new BusinessError('بازشماری دیرهنگام فقط با تأیید مدیر فعال مجاز است.', 'MIDNIGHT_RECOUNT_MANAGER_INVALID')
    const counted = validateCount(input.countedTotal)
    const originalBoundary = await prisma.custodyAggregateBoundary.findUnique({ where: { id: boundaryId } })
    if (!originalBoundary || !['MIDNIGHT_SKIP', 'MIDNIGHT_TIMEOUT'].includes(String(originalBoundary.boundaryKind)))
      throw new BusinessError('فقط مرز ردشده یا timeout‌شدهٔ نیمه‌شب بازشماری مدیر می‌پذیرد.', 'MIDNIGHT_RECOUNT_NOT_ELIGIBLE')
    const dayKey = String(originalBoundary.idempotencyKey ?? '').startsWith(CLOSE_KEY_PREFIX)
      ? String(originalBoundary.idempotencyKey).slice(CLOSE_KEY_PREFIX.length)
      : ''
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey))
      throw new BusinessError('پیوند مرز نیمه‌شب ناقص است؛ بازشماری ثبت نشد.', 'MIDNIGHT_RECOUNT_LINK_MISSING')
    const original = await existingClose(dayKey)
    if (!original || original.kind !== originalBoundary.boundaryKind)
      throw new BusinessError('سابقهٔ اصلی رد/timeout پیدا نشد یا با مرز ثبت‌شده همخوان نیست.', 'MIDNIGHT_RECOUNT_LINK_MISSING')
    const idempotencyKey = `midnight-late-count:${dayKey}`
    const already = await prisma.custodyAggregateBoundary.findUnique({ where: { idempotencyKey } })
    if (already) return { replayed: true, boundaryId: Number(already.id), originalBoundaryId: boundaryId, counted: Number(already.observedOperationalTotal), reference: Number(already.theoreticalExpectedTotal), difference: Number(already.totalTheoreticalDifference) }

    const at = new Date()
    const currentDay = dayKeyAt(at)
    const officialReference = (await cashboxService.expectedPhysicalTotal({
      from: tehranStartOfDay(at).toISOString(),
      to: at.toISOString()
    })).total
    const difference = counted - officialReference
    try {
      return await prisma.$transaction(async (tx: any) => {
        const replay = await tx.custodyAggregateBoundary.findUnique({ where: { idempotencyKey } })
        if (replay) return { replayed: true, boundaryId: Number(replay.id), originalBoundaryId: boundaryId, counted: Number(replay.observedOperationalTotal), reference: Number(replay.theoreticalExpectedTotal), difference: Number(replay.totalTheoreticalDifference) }
        const boundary = await recordAggregateBoundary(tx, {
          boundaryKind: 'MIDNIGHT_LATE_COUNT',
          observedOperationalTotal: counted,
          officialReferenceTotal: officialReference,
          countedByUserId: managerUserId,
          authMethod: 'MANAGER_CUSTODY_PIN',
          idempotencyKey,
          physicalMovement: officialReference,
          operationalDay: jalaliDay(currentDay),
          at,
          priorScope: 'GLOBAL_LATEST',
          bootstrapWithoutBaseline: true
        })
        await tx.custodyEvent.create({ data: {
          type: 'MIDNIGHT_LATE_COUNT',
          actorUserId: managerUserId,
          actorKind: 'MANAGER',
          authMethod: 'MANAGER_CUSTODY_PIN',
          operationalDay: jalaliDay(currentDay),
          at,
          payloadJson: JSON.stringify({ dayKey, lateCountDayKey: currentDay, originalBoundaryId: boundaryId, originalKind: original.kind, originalReference: original.reference, originalDifference: original.difference, boundaryId: Number(boundary.id), counted, officialReference, difference })
        } })
        return { replayed: false, boundaryId: Number(boundary.id), originalBoundaryId: boundaryId, counted, reference: officialReference, difference }
      })
    } catch (error: any) {
      if (error?.code === 'P2002' || /unique constraint/i.test(String(error?.message ?? ''))) {
        const winner = await prisma.custodyAggregateBoundary.findUnique({ where: { idempotencyKey } })
        if (winner) return { replayed: true, boundaryId: Number(winner.id), originalBoundaryId: boundaryId, counted: Number(winner.observedOperationalTotal), reference: Number(winner.theoreticalExpectedTotal), difference: Number(winner.totalTheoreticalDifference) }
      }
      throw error
    }
  },

  async skip(now = new Date()) {
    try { await reconcileThroughYesterday(now) }
    catch (error) { console.error('[midnight-close] missed-boundary recovery failed', error) }
    const window = openWindow(now)
    if (!window) throw new BusinessError('مهلت فرم بستن روز پایان یافته است؛ فروش اکنون آزاد است.', 'MIDNIGHT_CLOSE_EXPIRED')
    const first = await installDay(now)
    if (window.dayKey < first) throw new BusinessError('این روز پیش از شروع استفاده از نرم‌افزار بوده و فرم بستن آن لازم نیست.', 'MIDNIGHT_CLOSE_NOT_APPLICABLE')
    if (now.getTime() >= window.deadline.getTime()) {
      await recordClose(window.dayKey, 'MIDNIGHT_TIMEOUT', null, window.deadline)
      throw new BusinessError('مهلت تا ساعت ۰۰:۳۰ تمام شده است؛ صفر فرضی timeout ثبت شد.', 'MIDNIGHT_CLOSE_EXPIRED')
    }
    const result = await recordClose(window.dayKey, 'MIDNIGHT_SKIP', null, now)
    if (result.kind !== 'MIDNIGHT_SKIP')
      throw new BusinessError('فرم نیمه‌شب قبلاً نهایی شده و قابل تغییر نیست.', 'MIDNIGHT_ALREADY_CLOSED')
    return result
  },

  async assertSaleAllowed(now = new Date()) {
    // Unlike the UI's best-effort status poll, this guard never swallows a
    // persistence/recovery error. In particular, after 00:30 the timeout must
    // be durably recorded before the first sale can pass the gate.
    await reconcileThroughYesterday(now)
    const window = openWindow(now)
    if (!window) return
    const first = await installDay(now)
    if (window.dayKey < first || await existingClose(window.dayKey)) return
    throw new BusinessError('فروش تا ثبت شمارش یا انتخاب «رد شو» در فرم نیمه‌شب متوقف است.', 'MIDNIGHT_CLOSE_REQUIRED')
  },

  async reconcile(now = new Date()) {
    await reconcileThroughYesterday(now)
    const window = openWindow(now)
    if (!window || now.getTime() < window.deadline.getTime()) return null
    const first = await installDay(now)
    if (window.dayKey < first) return null
    return recordClose(window.dayKey, 'MIDNIGHT_TIMEOUT', null, window.deadline)
  },

  start() {
    if (schedulerStarted) return
    schedulerStarted = true
    const tick = async () => {
      try { await this.reconcile(new Date()) } catch (error) { console.error('[midnight-close] deadline reconciliation failed', error) }
      const now = new Date()
      const start = tehranStartOfDay(now)
      const currentDeadline = new Date(start.getTime() + WINDOW_MS)
      const nextDeadline = now.getTime() < currentDeadline.getTime()
        ? currentDeadline
        : new Date(start.getTime() + 24 * 60 * 60_000 + WINDOW_MS)
      const delay = Math.max(1_000, Math.min(POLL_FALLBACK_MS, nextDeadline.getTime() - now.getTime()))
      scheduler = setTimeout(tick, delay)
    }
    void tick()
  },

  stop() {
    schedulerStarted = false
    if (scheduler) clearTimeout(scheduler)
    scheduler = null
  }
}

export const midnightCloseInternals = { dayKeyAt, shiftDayKey, jalaliDay, deadlineForToday, openWindow, validateCount, officialReferenceForDay }
