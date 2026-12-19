/**
 * طرح ۱۴۰۵ · ۴-۲ / ۴-۱۱ / ۴-۱۴ — دفتر شمارش‌های صندوق (مشترکِ گزارش مدیر، گوشی و خلاصهٔ روز).
 *
 * یک سازنده، همه‌جا یک شکل ردیف: هر شمارش یک ردیف با هر دو مغایرت («عدد مرجع صندوق» و
 * «شمارش قبلی + فروش نشست») + سطرِ مرزهای بی‌شمارش (افتتاح/بستن تجمیعی) + سطرِ «بستن خودکار»
 * برای نشستی که بدون شمارشِ بستن بسته شده («ثبت نشده»، نه صفر). پیوند شمارش ↔ مرز از payload
 * رویدادهاست؛ بی ستون تازه و بی مهاجرت. فقط خواندن؛ فرمول محاسبه دست نمی‌خورد.
 *
 * متن‌های مغایرت («۱۰۰۰ ریال کسری»/«بی‌مغایرت»/«سنجیده نشد»/«ثبت نشده») همین‌جا روی هر ردیف
 * ساخته می‌شود تا گوشی و خلاصهٔ روز یک کلمه هم تفاوت نداشته باشند.
 *
 * `db` همان شکل prisma است (کلاینت فرایندِ خواننده): گزارش مدیر با prisma اصلی، گوشی و خلاصهٔ روز
 * از راه `messengerDb` (همان‌طور که بقیهٔ خواندنی‌های گوشی).
 */
import { money } from './jalali'

export type CountLedgerPairs = {
  previousTotal: number | null
  previousDifference: number | null
  referenceTotal: number | null
  referenceDifference: number | null
  notMeasured: boolean
}

export type CountLedgerRow = CountLedgerPairs & {
  key: string
  source: 'COUNT' | 'BOUNDARY' | 'AUTOCLOSE' | 'MIDNIGHT'
  countId: number | null
  boundaryId: number | null
  at: unknown
  shiftId: number | null
  kind: string
  kindFa: string
  countedByName: string | null
  /** null برای «بستن خودکار» و رخدادهای رد/timeout = شمارش واقعی ثبت نشده */
  counted: number | null
  /** برآوردِ مقایسه با صفر فرضی؛ هیچ‌گاه مغایرت واقعی/بدهی قطعی نیست. */
  provisionalDifference?: number | null
  provisionalDifferenceText?: string | null
  /** «۱۰۰۰ ریال کسری» / «بی‌مغایرت» / «سنجیده نشد» / «ثبت نشده» */
  referenceDifferenceText: string
  previousDifferenceText: string
  authMethod: string | null
  note: string | null
}

/** نوع به فارسیِ همهٔ انواع شمارش و مرزهای دفتر (برچسب ثابت ۴-۲). */
export const CUSTODY_COUNT_KIND_FA: Record<string, string> = {
  OPENING: 'شمارش آغاز',
  MANAGER_EMERGENCY_OPENING: 'باز کردن اضطراری مدیر',
  CLOSING: 'شمارش نهایی',
  FINAL_CLOSE: 'بستن نهایی',
  AUTO_CLOSE: 'بستن خودکار',
  HANDOVER_OUT: 'شمارش تحویل‌دهنده',
  HANDOVER_RECOUNT: 'بازشمارش تحویل',
  HANDOVER_RECOUNT_DIFFERENCE: 'بازشمارش تحویل با اختلاف',
  HANDOVER_RECOUNT_DIFFERENCE_PENDING: 'بازشمارشِ اختلافِ فریز‌شده',
  HANDOVER_AGGREGATE_RECOUNT: 'بازشمارش تجمیعی تحویل',
  HANDOVER_AGGREGATE_ADOPTION_RECOUNT: 'بازشمارش پذیرش تجمیعی تحویل',
  HANDOVER_CANCELED: 'شاهد لغو تحویل',
  EMERGENCY_COVER_COUNT: 'شمارش پوشش اضطراری',
  EMERGENCY_COVER_AGGREGATE_COUNT: 'شمارش تجمیعی پوشش اضطراری',
  MASTER_OVERRIDE_COUNT: 'شمارش تحویل اضطراری به مدیر',
  MASTER_OVERRIDE_AGGREGATE_COUNT: 'شمارش تجمیعی تحویل اضطراری به مدیر',
  MORNING_WITNESS: 'شمارش شاهد صبح',
  ARCHIVED_CUSTODIAN_WITNESS: 'شمارش شاهدِ مسئول آرشیوشده',
  MIDNIGHT_COUNT: 'شمارش واقعی پایان روز',
  MIDNIGHT_SKIP: 'رد دستی · صفر فرضی',
  MIDNIGHT_TIMEOUT: 'timeout · صفر فرضی',
  MIDNIGHT_LATE_COUNT: 'بازشماری واقعی دیرهنگام'
}

export function custodyCountKindFa(kind: string): string {
  return CUSTODY_COUNT_KIND_FA[kind] ?? `شمارش ثبت‌شده (${kind})`
}

/** «۱۰۰۰ ریال کسری» / «۵۰۰ ریال اضافه» / «بی‌مغایرت»؛ null وقتی عددی نیست. */
export function countLedgerDiffText(value: number | null): string | null {
  if (value == null) return null
  if (value === 0) return 'بی‌مغایرت'
  return `${money(Math.abs(value))} ریال ${value < 0 ? 'کسری' : 'اضافه'}`
}

/** برچسب هر دو مغایرت یک ردیف؛ سنجیده‌نشده و شمارشِ ناموجود از جنس متن‌اند نه عدد. */
export function countLedgerPairTexts(row: { counted: number | null; notMeasured: boolean; referenceDifference: number | null; previousDifference: number | null }): { referenceDifferenceText: string; previousDifferenceText: string } {
  const state = row.notMeasured ? 'سنجیده نشد' : row.counted == null ? 'ثبت نشده' : null
  return {
    referenceDifferenceText: state ?? countLedgerDiffText(row.referenceDifference) ?? 'ثبت نشده',
    previousDifferenceText: state ?? countLedgerDiffText(row.previousDifference) ?? 'ثبت نشده'
  }
}

/** نشست‌هایی که بدون شمارشِ بستن/تحویلِ ثبت‌شده بسته شده‌اند ⇒ «بستن خودکار» با «ثبت نشده». */
const CLOSING_EVIDENCE_KINDS = new Set([
  'CLOSING', 'HANDOVER_OUT', 'HANDOVER_RECOUNT', 'HANDOVER_RECOUNT_DIFFERENCE',
  'HANDOVER_RECOUNT_DIFFERENCE_PENDING', 'HANDOVER_AGGREGATE_RECOUNT', 'HANDOVER_AGGREGATE_ADOPTION_RECOUNT',
  'HANDOVER_CANCELED', 'MORNING_WITNESS', 'ARCHIVED_CUSTODIAN_WITNESS',
  'EMERGENCY_COVER_COUNT', 'EMERGENCY_COVER_AGGREGATE_COUNT',
  'MASTER_OVERRIDE_COUNT', 'MASTER_OVERRIDE_AGGREGATE_COUNT'
])

const emptyPairs = (notMeasured: boolean): CountLedgerPairs => ({ previousTotal: null, previousDifference: null, referenceTotal: null, referenceDifference: null, notMeasured })

function pairsFromBoundary(boundary: any): CountLedgerPairs {
  if (!boundary) return emptyPairs(false)
  if (boundary.baselineSource === 'ADOPTION') return emptyPairs(true)
  return {
    previousTotal: Number(boundary.operationalExpectedTotal),
    previousDifference: Number(boundary.newDifference),
    referenceTotal: Number(boundary.theoreticalExpectedTotal),
    referenceDifference: Number(boundary.totalTheoreticalDifference),
    notMeasured: false
  }
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

export interface CountLedgerWindow {
  from: Date
  to: Date
  /** صفحه‌بندی هر stream مثل گزارش مدیر (پیش‌فرض ۱۵۰) */
  skip?: number
  take?: number
}

export interface CountLedgerResult {
  rows: CountLedgerRow[]
  hasMore: boolean
  /** تعداد کل ردیف‌های بازه (شمارش‌ها + مرزهای بی‌شمارش + بستن‌های خودکار) */
  totalCount: number
}

export async function readCountLedger(db: any, window: CountLedgerWindow): Promise<CountLedgerResult> {
  const from = window.from
  const to = window.to
  const skip = Math.max(0, Math.trunc(Number(window.skip ?? 0)) || 0)
  const take = Math.max(1, Math.trunc(Number(window.take ?? 150)) || 150)
  const queryTake = take + 1

  const [counts, terminalBoundaries, closedShifts, midnightEvents] = await Promise.all([
    db.custodyCount.findMany({ where: { at: { gte: from, lte: to } }, orderBy: { at: 'desc' }, skip, take: queryTake }),
    db.custodyAggregateBoundary.findMany({ where: { at: { gte: from, lte: to }, boundaryKind: { in: ['FINAL_CLOSE', 'OPENING'] } }, orderBy: { at: 'desc' }, skip, take: queryTake }),
    db.shift.findMany({ where: { closedAt: { gte: from, lte: to } }, orderBy: [{ closedAt: 'desc' }, { id: 'desc' }], select: { id: true, closedAt: true, userId: true } }),
    db.custodyEvent.findMany({ where: { at: { gte: from, lte: to }, type: { in: ['MIDNIGHT_COUNT', 'MIDNIGHT_SKIP', 'MIDNIGHT_TIMEOUT', 'MIDNIGHT_LATE_COUNT'] } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], skip, take: queryTake })
  ])
  const streamMore = counts.length > take || terminalBoundaries.length > take || midnightEvents.length > take

  // «بستن خودکار»: نشستِ بسته‌شدهٔ بازه بدون شمارشِ بستن/تحویل و بدون مرزِ از آن نشست.
  // همهٔ نشست‌های بازه خوانده می‌شوند: هم برای ردیفِ این صفحه، هم برای «تعداد در بازه».
  const closedIds = closedShifts.map((row: any) => Number(row.id))
  const evidenced = new Set<number>()
  for (const part of chunks(closedIds, 40)) {
    const [closingCounts, fromBoundaries] = await Promise.all([
      db.custodyCount.findMany({ where: { shiftId: { in: part }, kind: { in: Array.from(CLOSING_EVIDENCE_KINDS) } }, select: { shiftId: true } }),
      db.custodyAggregateBoundary.findMany({ where: { fromShiftId: { in: part } }, select: { fromShiftId: true } })
    ])
    for (const row of closingCounts) evidenced.add(Number(row.shiftId))
    for (const row of fromBoundaries) evidenced.add(Number(row.fromShiftId))
  }
  const autoCloseShifts = closedShifts.slice(skip, skip + queryTake).filter((row: any) => !evidenced.has(Number(row.id)) && row.closedAt != null)
  const autoTotal = closedIds.length - evidenced.size
  const hasMore = streamMore || closedShifts.length > skip + take
  const [countsTotal, boundariesTotal, midnightEventsTotal] = await Promise.all([
    db.custodyCount.count({ where: { at: { gte: from, lte: to } } }),
    db.custodyAggregateBoundary.count({ where: { at: { gte: from, lte: to }, boundaryKind: { in: ['FINAL_CLOSE', 'OPENING'] } } }),
    db.custodyEvent.count({ where: { at: { gte: from, lte: to }, type: { in: ['MIDNIGHT_COUNT', 'MIDNIGHT_SKIP', 'MIDNIGHT_TIMEOUT', 'MIDNIGHT_LATE_COUNT'] } } })
  ])

  // پیوند شمارش ↔ مرز از payload رویدادها (همان روش گزارش مدیر؛ پارسِ تأییدشده، رویداد خراب پیوند نمی‌سازد).
  const countIdSet = new Set<number>(counts.map((row: any) => Number(row.id)))
  const joinPayloadByCountId = new Map<number, any>()
  const countIdList: number[] = [...countIdSet]
  for (const part of chunks(countIdList, 40)) {
    const or = part.flatMap((id: number) => [
      { payloadJson: { contains: `"countId":${id}` } },
      { payloadJson: { contains: `"recountCountId":${id}` } },
      { payloadJson: { contains: `"outCountId":${id}` } }
    ])
    const joinRows = await db.custodyEvent.findMany({ where: { at: { gte: from, lte: to }, OR: or }, select: { payloadJson: true } })
    for (const joinRow of joinRows) {
      try {
        const payload = joinRow.payloadJson ? JSON.parse(joinRow.payloadJson) : null
        if (!payload || typeof payload !== 'object') continue
        const cid = Number(payload.countId ?? payload.recountCountId ?? payload.outCountId ?? 0)
        if (cid && countIdSet.has(cid)) joinPayloadByCountId.set(cid, payload)
      } catch { /* رویداد خراب پیوند نمی‌سازد */ }
    }
  }
  const boundaryIds = [...new Set([...joinPayloadByCountId.values()].map((payload: any) => Number(payload.aggregateBoundaryId ?? 0)).filter((id: number) => id > 0))]
  const joinedBoundaries = boundaryIds.length ? await db.custodyAggregateBoundary.findMany({ where: { id: { in: boundaryIds } } }) : []
  const boundaryById = new Map<number, any>(joinedBoundaries.map((row: any): [number, any] => [Number(row.id), row]))

  // نام شمارش‌کنندگان (شمارش‌ها، مرزها و مسئول نشست‌های بسته‌شده).
  const userIds = new Set<number>()
  for (const row of counts) if (row.countedByUserId) userIds.add(Number(row.countedByUserId))
  for (const row of terminalBoundaries) if (row.countedByUserId) userIds.add(Number(row.countedByUserId))
  for (const row of autoCloseShifts) if (row.userId) userIds.add(Number(row.userId))
  const users = userIds.size ? await db.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, displayName: true } }) : []
  const userName = new Map<number, string | null>(users.map((row: any): [number, string | null] => [Number(row.id), row.displayName ?? null]))

  const rows: CountLedgerRow[] = []
  const withTexts = (row: Omit<CountLedgerRow, 'referenceDifferenceText' | 'previousDifferenceText'>): CountLedgerRow => ({
    ...row,
    ...countLedgerPairTexts({ counted: row.counted, notMeasured: row.notMeasured, referenceDifference: row.referenceDifference, previousDifference: row.previousDifference })
  })
  for (const row of counts) {
    const payload = joinPayloadByCountId.get(Number(row.id))
    const boundary = payload && payload.aggregateBoundaryId ? boundaryById.get(Number(payload.aggregateBoundaryId)) : undefined
    let pairs: CountLedgerPairs
    if (row.kind === 'HANDOVER_OUT') {
      // ۴-۱۶ — جفت عملیاتی روی خود شمارش (پرکرده‌شده هنگام شروع)؛ جفت نظری از payload.
      pairs = row.expectedCash != null
        ? {
            previousTotal: Number(row.expectedCash),
            previousDifference: row.differenceCash != null ? Number(row.differenceCash) : null,
            referenceTotal: payload?.theoreticalExpectedTotal ?? null,
            referenceDifference: payload?.totalTheoreticalDifference ?? null,
            notMeasured: false
          }
        : payload?.aggregateAdoptionPending
          ? emptyPairs(true)
          : {
              previousTotal: payload?.operationalExpectedTotal ?? null,
              previousDifference: payload?.newDifference ?? null,
              referenceTotal: payload?.theoreticalExpectedTotal ?? null,
              referenceDifference: payload?.totalTheoreticalDifference ?? null,
              notMeasured: false
            }
    } else if (boundary) {
      pairs = pairsFromBoundary(boundary)
    } else {
      pairs = {
        previousTotal: row.expectedCash != null ? Number(row.expectedCash) : null,
        previousDifference: row.differenceCash != null ? Number(row.differenceCash) : null,
        referenceTotal: null,
        referenceDifference: null,
        notMeasured: false
      }
    }
    rows.push(withTexts({
      key: `c${row.id}`,
      source: 'COUNT',
      countId: Number(row.id),
      boundaryId: boundary ? Number(boundary.id) : null,
      at: row.at,
      shiftId: row.shiftId == null ? null : Number(row.shiftId),
      kind: String(row.kind),
      kindFa: custodyCountKindFa(String(row.kind)),
      countedByName: userName.get(row.countedByUserId ? Number(row.countedByUserId) : 0) ?? null,
      counted: Number(row.countedCash),
      ...pairs,
      authMethod: row.authMethod ?? null,
      note: row.note ?? null
    }))
  }
  for (const boundary of terminalBoundaries) {
    rows.push(withTexts({
      key: `b${boundary.id}`,
      source: 'BOUNDARY',
      countId: null,
      boundaryId: Number(boundary.id),
      at: boundary.at,
      shiftId: boundary.fromShiftId == null ? null : Number(boundary.fromShiftId),
      kind: String(boundary.boundaryKind),
      kindFa: custodyCountKindFa(String(boundary.boundaryKind)),
      countedByName: userName.get(boundary.countedByUserId ? Number(boundary.countedByUserId) : 0) ?? null,
      counted: Number(boundary.observedOperationalTotal),
      ...pairsFromBoundary(boundary),
      authMethod: boundary.authMethod ?? null,
      note: null
    }))
  }
  for (const shift of autoCloseShifts) {
    rows.push(withTexts({
      key: `s${shift.id}`,
      source: 'AUTOCLOSE',
      countId: null,
      boundaryId: null,
      at: shift.closedAt,
      shiftId: Number(shift.id),
      kind: 'AUTO_CLOSE',
      kindFa: custodyCountKindFa('AUTO_CLOSE'),
      countedByName: shift.userId ? userName.get(Number(shift.userId)) ?? null : null,
      counted: null,
      ...emptyPairs(false),
      authMethod: null,
      note: null
    }))
  }
  for (const event of midnightEvents) {
    let payload: any = null
    try { payload = event.payloadJson ? JSON.parse(String(event.payloadJson)) : null } catch { /* خراب‌بودن payload نباید شمارش ساختگی بسازد */ }
    if (!payload || typeof payload !== 'object') continue
    const kind = String(event.type)
    const late = kind === 'MIDNIGHT_LATE_COUNT'
    const counted = kind === 'MIDNIGHT_COUNT' || late ? Number(payload.counted) : null
    const reference = Number(late ? payload.officialReference : payload.reference)
    const difference = Number(late ? payload.difference : payload.difference)
    if (!Number.isSafeInteger(reference) || reference < 0 || !Number.isSafeInteger(difference)) continue
    const provisional = counted == null ? difference : null
    const provisionalText = provisional == null ? null
      : `صرفاً محاسبهٔ فرضی با شمارش ۰: ${money(Math.abs(provisional))} ریال ${provisional < 0 ? 'کسری' : provisional > 0 ? 'اضافه' : 'بی‌مغایرت'}؛ نه شمارش واقعی است و نه کسری/بدهی قطعی؛ بازهٔ فاقد داده نامعلوم می‌ماند.`
    rows.push(withTexts({
      key: `m${event.id}`,
      source: 'MIDNIGHT',
      countId: null,
      boundaryId: late && Number.isSafeInteger(Number(payload.boundaryId)) ? Number(payload.boundaryId) : null,
      at: event.at,
      shiftId: null,
      kind,
      kindFa: custodyCountKindFa(kind),
      countedByName: null,
      counted: counted != null && Number.isSafeInteger(counted) ? counted : null,
      previousTotal: null,
      previousDifference: null,
      referenceTotal: reference,
      referenceDifference: counted == null ? null : difference,
      notMeasured: counted == null,
      provisionalDifference: provisional,
      provisionalDifferenceText: provisionalText,
      authMethod: event.authMethod ?? null,
      note: late ? `بازشماری پیوندخورده با مرز ${payload.originalKind === 'MIDNIGHT_TIMEOUT' ? 'timeout' : 'رد دستی'} · روز ${payload.dayKey ?? '—'}` : null
    }))
  }
  rows.sort((a, b) => Number(new Date(b.at as any)) - Number(new Date(a.at as any)) || String(b.key).localeCompare(String(a.key)))
  return { rows, hasMore: hasMore || midnightEvents.length > take, totalCount: countsTotal + boundariesTotal + autoTotal + midnightEventsTotal }
}
