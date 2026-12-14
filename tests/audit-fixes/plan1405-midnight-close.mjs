import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-midnight-close-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const db = harnessClient()
const seed = makeSeeder(db)
const managerUserId = seed.user('مدیر بازشماری نیمه‌شب')
db.$harness.db.prepare('UPDATE "User" SET role=? WHERE id=?').run('MANAGER', managerUserId)
const { cashboxService } = await import('../../src/main/services/CashboxService.ts')
const { midnightCloseService, midnightCloseInternals } = await import('../../src/main/services/MidnightCloseService.ts')
const { readCountLedger } = await import('../../src/shared/custodyCountLedger.ts')
const { PHONE_REPORT_READERS } = await import('../../src/main/services/cloud/phoneReports.ts')
const { parsePhoneReportRequest } = await import('../../src/main/services/cloud/phoneReportCatalog.ts')
const { buildDailySummary } = await import('../../src/main/services/cloud/messenger/messengerSummary.ts')
const { custodyService } = await import('../../src/main/services/CustodyService.ts')
const { settingsService } = await import('../../src/main/services/SettingsService.ts')
const { parseShiftConfig } = await import('../../src/shared/receipt.ts')
const { terminalChannelKind, validateTerminalRequest } = await import('../../src/main/services/terminal/terminalAllowlist.ts')

// Controlled official report number: cash 1,000 + POS 500 − actual POS refund 100.
let officialCash = 1_000
let officialCard = 500
let officialCardRefund = 100
const referenceReads = []
cashboxService.expected = async (filter = {}) => {
  referenceReads.push(filter)
  return {
    expectedCash: officialCash,
    components: { cardExpected: officialCard },
    accounting: { returns: { cardRefunds: officialCardRefund, exchangeCardRefunds: 0 } }
  }
}

const settingKey = 'custody.midnight-close.install-day.v1'
const atTehranMidnight = (gregorianDay) => new Date(`${gregorianDay}T20:30:00.000Z`)
const errCode = async (promise, code) => {
  try { await promise; assert.fail(`expected ${code}`) }
  catch (error) { assert.equal(error.code, code) }
}

await test('نیمه‌شب تهران، شمارش صفر، رد دستی، timeout و قفل فروش مستقل و ماندگارند', async () => {
  await db.setting.create({ data: { key: settingKey, value: '2026-11-28' } })
  const midnight = atTehranMidnight('2026-11-28') // 2026-11-29 00:00 Tehran
  const edge = midnightCloseInternals.openWindow(new Date(midnight.getTime() + 29 * 60_000 + 59_000))
  assert.equal(edge?.dayKey, '2026-11-28')
  assert.equal(midnightCloseInternals.openWindow(new Date(midnight.getTime() + 30 * 60_000)), null)
  assert.equal(midnightCloseInternals.validateCount('0'), 0)
  assert.throws(() => midnightCloseInternals.validateCount(''), { code: 'MIDNIGHT_COUNT_REQUIRED' })

  const open = await midnightCloseService.status(midnight)
  assert.equal(open.open, true, 'فرم دقیقاً از ۰۰:۰۰ تهران باز می‌شود')
  assert.equal(open.closeDay, midnightCloseInternals.jalaliDay('2026-11-28'), 'شمارش متعلق به روز قبل است')
  const stillOpen = await midnightCloseService.status(new Date(midnight.getTime() + 60_000))
  assert.equal(stillOpen.open, true, 'در ۰۰:۰۱ فرم هنوز باز است و timeout زودهنگام نداریم')
  assert.equal(stillOpen.remainingMs, 29 * 60_000)
  await errCode(midnightCloseService.assertSaleAllowed(midnight), 'MIDNIGHT_CLOSE_REQUIRED')
  await errCode(midnightCloseService.assertSaleAllowed(new Date(midnight.getTime() + 60_000)), 'MIDNIGHT_CLOSE_REQUIRED')

  const counted = await midnightCloseService.submit(0, new Date(midnight.getTime() + 5 * 60_000))
  assert.equal(counted.kind, 'MIDNIGHT_COUNT', 'صفر واردشده، شمارش واقعی و نه مقدار خالی است')
  assert.equal(counted.counted, 0)
  assert.equal(counted.reference, 1_400)
  assert.equal(counted.difference, -1_400)
  const immutable = await midnightCloseService.submit(900, new Date(midnight.getTime() + 6 * 60_000))
  assert.equal(immutable.counted, 0, 'ارسال دوباره نمی‌تواند مرز ثبت‌شده را اصلاح کند')
  await midnightCloseService.assertSaleAllowed(new Date(midnight.getTime() + 6 * 60_000))

  const nextDayMidnight = atTehranMidnight('2026-11-29') // 2026-11-30 Tehran
  const skipped = await midnightCloseService.skip(new Date(nextDayMidnight.getTime() + 60_000))
  assert.equal(skipped.kind, 'MIDNIGHT_SKIP')
  assert.equal(skipped.counted, null, 'رد دستی شمارش واقعی یا صفر فرضی نیست')
  const skipEvent = await db.custodyEvent.findFirst({ where: { type: 'MIDNIGHT_SKIP' } })
  assert.equal(JSON.parse(skipEvent.payloadJson).kind, 'MIDNIGHT_SKIP')
  assert.equal(await db.custodyDiscrepancyCase.count(), 1, 'رد دستی پروندهٔ کسری قطعی نمی‌سازد')
  await midnightCloseService.assertSaleAllowed(new Date(nextDayMidnight.getTime() + 2 * 60_000))

  const deadline = atTehranMidnight('2026-11-30') // 2026-12-01 00:00 Tehran
  const timeoutStatus = await midnightCloseService.status(new Date(deadline.getTime() + 30 * 60_000))
  assert.equal(timeoutStatus.open, false, 'در ۰۰:۳۰ timeout فرم را می‌بندد')
  const timeoutEvent = await db.custodyEvent.findFirst({ where: { type: 'MIDNIGHT_TIMEOUT' } })
  const timeout = JSON.parse(timeoutEvent.payloadJson)
  assert.equal(timeout.kind, 'MIDNIGHT_TIMEOUT', 'در پایان ۰۰:۳۰ timeout ثبت می‌شود')
  assert.equal(timeout.counted, null)
  assert.equal(timeout.difference, -1_400, 'صفر فرضی برای ثبت نتیجه از مرجع کم می‌شود')
  assert.equal(await db.custodyDiscrepancyCase.count(), 1, 'timeout به‌تنهایی پروندهٔ بدهی نمی‌سازد')
  const timeoutBoundary = await db.custodyAggregateBoundary.findUnique({ where: { idempotencyKey: 'midnight-close:2026-11-30' } })
  const cashierUserId = seed.user('فروشندهٔ بی‌اجازه برای بازشماری نیمه‌شب')
  db.$harness.db.prepare('UPDATE "User" SET role=? WHERE id=?').run('CASHIER', cashierUserId)
  await errCode(midnightCloseService.recount({ boundaryId: timeoutBoundary.id, countedTotal: 1_200, managerUserId: cashierUserId }), 'MIDNIGHT_RECOUNT_MANAGER_INVALID')
  const late = await midnightCloseService.recount({ boundaryId: timeoutBoundary.id, countedTotal: 1_200, managerUserId })
  assert.equal(late.replayed, false, 'بازشماری پس از timeout رویداد مستقل می‌سازد')
  assert.equal(late.originalBoundaryId, timeoutBoundary.id, 'بازشماری به مرز timeout اصلی پیوند دارد')
  assert.equal(late.reference, 1_400, 'بازشماری با مرجع رسمی در زمان واقعی خودش سنجیده می‌شود')
  assert.equal(late.difference, -200)
  const lateBoundary = await db.custodyAggregateBoundary.findUnique({ where: { idempotencyKey: 'midnight-late-count:2026-11-30' } })
  assert.equal(lateBoundary.boundaryKind, 'MIDNIGHT_LATE_COUNT')
  assert.equal(await db.custodyDiscrepancyCase.count(), 2, 'فقط بازشماری واقعیِ دارای مغایرت پروندهٔ تازه می‌سازد')
  const replayedLate = await midnightCloseService.recount({ boundaryId: timeoutBoundary.id, countedTotal: 999, managerUserId })
  assert.equal(replayedLate.replayed, true, 'بازشماری تکراری مرز را بازنویسی نمی‌کند')
  assert.equal(replayedLate.counted, 1_200)
  await midnightCloseService.assertSaleAllowed(new Date(deadline.getTime() + 30 * 60_000))

  const ledger = await readCountLedger(db, {
    from: new Date('2026-11-28T00:00:00.000Z'),
    to: new Date(Date.now() + 2 * 86_400_000)
  })
  const skipRow = ledger.rows.find((row) => row.kind === 'MIDNIGHT_SKIP')
  const timeoutRow = ledger.rows.find((row) => row.kind === 'MIDNIGHT_TIMEOUT')
  const lateRow = ledger.rows.find((row) => row.kind === 'MIDNIGHT_LATE_COUNT')
  const countRow = ledger.rows.find((row) => row.kind === 'MIDNIGHT_COUNT')
  assert.equal(skipRow?.counted, null, 'دفتر گزارش رد دستی را شمارش واقعی نشان نمی‌دهد')
  assert.match(skipRow?.kindFa ?? '', /رد دستی/)
  assert.equal(timeoutRow?.counted, null, 'دفتر گزارش صفر فرضی را شمارش واقعی نشان نمی‌دهد')
  assert.match(timeoutRow?.kindFa ?? '', /timeout/)
  assert.equal(timeoutRow?.referenceDifference, null, 'صفر فرضی به‌تنهایی مغایرت واقعی/بدهی گزارش نمی‌شود')
  assert.equal(timeoutRow?.referenceTotal, 1_400, 'مرجع رسمی timeout برای مدیر قابل‌مشاهده است')
  assert.equal(timeoutRow?.provisionalDifference, -1_400, 'برآورد صفر فرضی جدا از مغایرت واقعی می‌ماند')
  assert.match(timeoutRow?.provisionalDifferenceText ?? '', /فرضی.*نه شمارش واقعی.*کسری\/بدهی قطعی/)
  assert.match(timeoutRow?.provisionalDifferenceText ?? '', /بازهٔ فاقد داده نامعلوم می‌ماند/)
  assert.equal(skipRow?.provisionalDifference, -1_400, 'رد دستی هم برآورد را با برچسب غیرقطعی نشان می‌دهد')
  assert.equal(lateRow?.counted, 1_200, 'بازشماری واقعی در ردیف جداگانهٔ دفتر می‌آید')
  assert.equal(lateRow?.referenceDifference, -200, 'مغایرت بازشماری با مرجع واقعی همان لحظه است')
  assert.equal(lateRow?.note?.includes('timeout'), true, 'پیوند و سابقهٔ timeout در توضیح بازشماری می‌ماند')
  assert.equal(countRow?.counted, 0)
  assert.equal(countRow?.referenceDifference, -1_400, 'شمارش واقعی صفر با مرجع رسمی همان لحظه مقایسه می‌شود')

  const phone = await PHONE_REPORT_READERS.custodycounts(parsePhoneReportRequest({
    section: 'custodycounts', page: 0,
    fromDay: midnightCloseInternals.jalaliDay('2026-11-28'),
    toDay: midnightCloseInternals.jalaliDay('2026-12-01')
  }))
  const phoneTimeout = phone.rows.find((row) => row.kind === 'timeout · صفر فرضی')
  assert.ok(phoneTimeout, 'رد و timeout در گزارش گوشی نیز باقی می‌مانند')
  assert.equal(phoneTimeout.counted, null, 'گزارش گوشی timeout را شمارش واقعی نمی‌نامد')
  assert.equal(phoneTimeout.referenceTotal, '1400')
  assert.match(phoneTimeout.provisionalDifferenceText ?? '', /نه شمارش واقعی است و نه کسری\/بدهی قطعی/)

  // Simulate a multi-day power outage: every expired calendar boundary gets
  // its own timeout and stable idempotency key; replay produces no duplicates.
  const afterOutage = new Date('2026-12-04T21:05:00.000Z') // 00:35 Tehran, Dec 5
  await midnightCloseService.reconcile(afterOutage)
  const outageKeys = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']
  for (const key of outageKeys) {
    const event = await db.custodyEvent.findFirst({
      where: { type: 'MIDNIGHT_TIMEOUT', payloadJson: { contains: `"dayKey":"${key}"` } }
    })
    assert.ok(event, `خاموشی برای مرز ${key} رویداد مستقل دارد`)
    const boundary = await db.custodyAggregateBoundary.findUnique({ where: { idempotencyKey: `midnight-close:${key}` } })
    assert.ok(boundary, `مرز ${key} در دفتر تجمیعی هم پایدار است`)
  }
  const timeoutCount = await db.custodyEvent.count({ where: { type: 'MIDNIGHT_TIMEOUT' } })
  await midnightCloseService.reconcile(afterOutage)
  assert.equal(await db.custodyEvent.count({ where: { type: 'MIDNIGHT_TIMEOUT' } }), timeoutCount, 'بازیابی تکراری timeoutهای چندروزه رویداد تکراری نمی‌سازد')
})

test('پنجرهٔ نیمه‌شب در Shell و Main متصل است و فروش فقط پشت همین فرم گیت می‌شود', async () => {
  const ipc = readFileSync(new URL('../../src/main/ipc/index.ts', import.meta.url), 'utf8')
  const shell = readFileSync(new URL('../../src/renderer/src/components/Shell.tsx', import.meta.url), 'utf8')
  const dialog = readFileSync(new URL('../../src/renderer/src/components/MidnightCloseDialog.tsx', import.meta.url), 'utf8')
  const main = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  assert.ok(ipc.includes('handle(IPC.midnightCloseStatus'), 'Main وضعیت پنجره را به Renderer می‌دهد')
  assert.ok(ipc.includes('handle(IPC.midnightCloseSubmit'), 'ثبت شمارش به سرویس Main می‌رسد')
  assert.ok(ipc.includes('handle(IPC.midnightCloseSkip'), 'رد دستی بدون PIN به سرویس Main می‌رسد')
  assert.ok(ipc.includes('handle(IPC.custodyMorningStart'), 'شمارش آغاز روز از مسیر IPC در دسترس است')
  assert.ok((ipc.match(/midnightCloseService\.assertSaleAllowed\(\)/g) ?? []).length >= 2, 'ثبت فروش و تعویض در Main پشت همان پنجره گیت می‌شوند')
  assert.ok(shell.includes('<MidnightCloseDialog />'), 'فرم روی Shell اصلی و صندوق فرعی mount می‌شود')
  assert.ok(!shell.includes("clientMode === 'terminal' ? null : <MidnightCloseDialog />"), 'terminal دیگر از پنجرهٔ نیمه‌شب کنار گذاشته نشده است')
  assert.ok(dialog.includes('aria-modal="true"') && dialog.includes('رد شو (بدون PIN)'), 'فرم مزاحم است و رد دستی بدون PIN دارد')
  assert.ok(main.includes('midnightCloseService.start()'), 'بازیابی/timeout با شروع برنامه فعال می‌شود')
  assert.ok(ipc.includes('if (terminalChannelKind(channel) && isTerminalMode())'), 'کانال‌های مجاز در صندوق فرعی به Main مرکزی فرستاده می‌شوند')
  assert.equal(terminalChannelKind('midnight-close:status'), 'read')
  assert.equal(terminalChannelKind('midnight-close:submit'), 'write')
  assert.equal(terminalChannelKind('midnight-close:skip'), 'write')
  assert.deepEqual(await validateTerminalRequest('midnight-close:status', {}), { ok: true })
  assert.deepEqual(await validateTerminalRequest('midnight-close:skip', {}), { ok: true })
  assert.deepEqual(await validateTerminalRequest('midnight-close:submit', { countedTotal: 2_500_000 }), { ok: true })
  assert.equal((await validateTerminalRequest('midnight-close:submit', { countedTotal: 1, managerPassword: 'not-allowed' })).ok, false, 'صندوق فرعی نمی‌تواند فیلد ورود ناشناخته بفرستد')
  assert.equal(terminalChannelKind('midnight-close:recount'), null, 'بازشماری مدیر از صندوق فرعی در دسترس نیست')
})

test('خلاصهٔ مدیر در پیام، برآورد صفر فرضی را از مغایرت واقعی جدا می‌کند', async () => {
  const day = midnightCloseInternals.jalaliDay('2026-11-30')
  const provisional = 'صرفاً محاسبهٔ فرضی با شمارش ۰: ۱٬۴۰۰ ریال کسری؛ نه شمارش واقعی است و نه کسری/بدهی قطعی'
  const summary = await buildDailySummary(day, {
    db: {
      cashSessionsClosed: async () => [],
      openShiftsAt: async () => [],
      chequesDue: async () => ({ count: 0, total: 0 }),
      auditRowsInRange: async () => [],
      custodyCountsLedger: async () => ({ rows: [{
        key: 'timeout', kind: 'MIDNIGHT_TIMEOUT', kindFa: 'timeout نیمه‌شب', at: new Date('2026-12-01T00:00:00.000Z'),
        counted: null, countedByName: null, referenceTotal: 1_400, referenceDifference: null, provisionalDifference: -1_400,
        provisionalDifferenceText: provisional, previousTotal: null, previousDifference: null,
        referenceDifferenceText: 'ثبت نشده', previousDifferenceText: 'ثبت نشده', notMeasured: true
      }] }),
      custodyResolutionsDay: async () => [],
      userNames: async () => new Map()
    },
    salesSummary: async () => ({ count: 0, grandTotal: 0, cashTotal: 0, cardTotal: 0, otherTotal: 0, managerAccountTotal: 0, creditTotal: 0 }),
    physicalReference: async () => 0,
    staffPerformance: async () => ({ rows: [] }),
    abnormalDiscounts: async () => ({ rows: [] }),
    lastBackupAt: async () => null
  }, { offsetHours: 0, now: Date.now() })
  const line = summary.lines.find((entry) => entry.includes('timeout نیمه‌شب')) ?? ''
  assert.ok(line.includes('مرجع رسمی همان لحظه: ۱٬۴۰۰'), line)
  assert.ok(line.includes(provisional), line)
  assert.ok(line.includes('مغایرت با شمارش قبلی: ثبت نشده'), line)
})

test('مرز شروع روز پس از برداشت شب، فقط مرجع رسمی همان روز را می‌گیرد و نشست را اتمی می‌چرخاند', async () => {
  const custodian = seed.user('مسئول آغاز روز مستقل')
  db.$harness.db.prepare('UPDATE "User" SET role=? WHERE id=?').run('CASHIER', custodian)

  await custodyService.setPin({ userId: managerUserId, newPassword: 'ManagerMorning!', currentPassword: '1111' })
  await custodyService.setConfig({ config: { enabled: true }, managerUserId, managerPassword: 'ManagerMorning!' })
  await custodyService.setPin({ userId: custodian, newPassword: 'MorningTemp!', managerUserId, managerPassword: 'ManagerMorning!', reason: 'آزمون چرخش مرز آغاز روز' })
  await custodyService.setPin({ userId: custodian, currentPassword: 'MorningTemp!', newPassword: 'MorningFinal!' })

  const initial = parseShiftConfig(await settingsService.shiftConfig())
  const template = {
    ...initial.templates[0],
    id: 'owner-morning-opening-test',
    name: 'شروع روز',
    startTime: '00:00',
    endTime: '23:59',
    isActive: true,
    daysMask: 127,
    staffIds: [custodian]
  }
  await settingsService.saveCustodySchedulingWorkflow({
    shift: {
      ...initial,
      custodyMode: 'SINGLE_SHIFT',
      custodyModeConfigured: true,
      singleShiftCustodianUserId: custodian,
      templates: [template]
    },
    reason: 'تنظیم آزمون مرز آغاز روز مستقل'
  })

  // مدلِ مرجع Cashbox: شب قبل ۸۰M برداشته شده؛ گردش روز جدید به‌تنهایی ۲٫۵M است.
  officialCash = 1_000_000
  officialCard = 1_500_000
  officialCardRefund = 0
  const night = await custodyService.open({ userId: custodian, password: 'MorningFinal!', operationalTotal: 80_000_000 })
  const previousBoundary = await db.custodyAggregateBoundary.findFirst({ where: { toShiftId: night.shiftId }, orderBy: { id: 'desc' } })
  assert.ok(previousBoundary)
  assert.equal(Number(previousBoundary.observedOperationalTotal), 80_000_000, 'شمارش پایان شبِ تاریخی باقی می‌ماند')

  // A true Cashbox reference snapshot is requested with [Tehran day start, now],
  // not the previous aggregate count and not an all-day/future-inclusive range.
  const { tehranStartOfDay } = await import('../../src/shared/tehranTime.ts')
  const boundaryAt = new Date()
  const dayStart = tehranStartOfDay(boundaryAt)
  const result = await custodyService.startOfDayCount({ password: 'MorningFinal!', operationalTotal: 2_500_000 })
  assert.equal(result.replayed, false)
  assert.equal(result.referenceTotal, 2_500_000)
  assert.equal(result.difference, 0)
  const read = referenceReads.at(-1)
  assert.equal(read.from, dayStart.toISOString(), 'مرجع از ابتدای روز ثابت تهران شروع می‌شود')
  assert.ok(read.to && Math.abs(new Date(read.to).getTime() - boundaryAt.getTime()) < 5_000, 'مرجع تا همان timestamp شمارش محدود است')

  const boundary = await db.custodyAggregateBoundary.findUnique({ where: { idempotencyKey: `aggregate-morning-opening:${midnightCloseInternals.dayKeyAt(boundaryAt)}` } })
  assert.ok(boundary)
  assert.equal(boundary.boundaryKind, 'MORNING_OPENING')
  assert.equal(Number(boundary.theoreticalExpectedTotal), 2_500_000, 'مرجع رسمی روز جدید، نه شمارش ۸۰M شب')
  assert.equal(Number(boundary.newDifference), 0, '۲٫۵M گردش و شمارش روز جدید منطبق‌اند')
  assert.equal(Number(boundary.observedOperationalTotal), 2_500_000)
  assert.notEqual(Number(boundary.theoreticalExpectedTotal), Number(previousBoundary.observedOperationalTotal), 'ماندهٔ روز قبل به روز جدید منتقل نمی‌شود')

  const state = await db.custodyState.findUnique({ where: { key: 'MAIN' } })
  assert.equal(state.state, 'ACTIVE', 'فروش پس از مرز آغاز روز در نشست تازه ادامه‌پذیر است')
  assert.equal(Number(state.activeShiftId), Number(result.shiftId))
  const replay = await custodyService.startOfDayCount({ password: 'MorningFinal!', operationalTotal: 99_000_000 })
  assert.equal(replay.replayed, true, 'ارسال دوبارهٔ مرز idempotent است')
  assert.equal(Number(replay.boundaryId), Number(result.boundaryId))
  assert.equal(Number(replay.referenceTotal), 2_500_000, 'replay عدد snapshot اولیه را نگه می‌دارد')
  assert.equal(await db.custodyAggregateBoundary.count({ where: { boundaryKind: 'MORNING_OPENING' } }), 1)
})
