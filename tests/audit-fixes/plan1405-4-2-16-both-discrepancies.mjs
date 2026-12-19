/**
 * طرح ۱۴۰۵ · موردهای ۴-۲ و ۴-۱۶ — «هر دو مغایرت» در پیام‌ها و دفتر شمارش‌ها.
 *
 * سناریوی مالک (۲۰۲۶-۱۱-۲۹): افتتاح ۹۰۰ (پذیرش بدون پرونده) → فروش ۱۰۰ →
 * تحویل‌دهنده ۹۰۰ می‌شمارد ⇒ هر دو مرجع ۱٬۰۰۰ و هر دو مغایرت ۱۰۰ کسری؛ گیرنده
 * هم ۹۰۰ ⇒ فرق دو شمارش ۰؛ بستن ۹۰۰ ⇒ مغایرت با شمارش قبلی «بی‌مغایرت» ولی
 * مغایرت با عدد مرجع همچنان ۱۰۰ کسری دیده می‌شود. هیچ عددی به کارمند برنمی‌گردد.
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-2-16-both-discrepancies.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-2-16-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { custodyService } = await import('../../src/main/services/CustodyService.ts')
const { physicalMovementForCustodyShift } = await import('../../src/main/services/CustodyAggregateService.ts')
const { createMessengerDb } = await import('../../src/main/services/cloud/messenger/messengerDb.ts')
const { custodyEventToEvents } = await import('../../src/main/services/cloud/messenger/messengerEvents.ts')
const { rial } = await import('../../src/main/services/cloud/messenger/messengerFormat.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const noIds = () => ({ users: new Set(), shifts: new Set(), invoices: new Set(), customers: new Set(), payments: new Set(), credits: new Set(), redemptions: [], handovers: new Set() })

const manager = seed.user('مدیر ۴-۲')
const giver = seed.user('تحویل‌دهنده ۴-۱۶')
const receiver = seed.user('تحویل‌گیرنده ۴-۱۶')
await custodyService.setPin({ userId: manager, newPassword: 'Manager42!', currentPassword: '1111' })
await custodyService.setConfig({ config: { enabled: true }, managerUserId: manager, managerPassword: 'Manager42!' })
for (const [id, temporary, permanent] of [[giver, 'Giver42!', 'Giver422!'], [receiver, 'Receiver42!', 'Receiver422!']]) {
  await custodyService.setPin({ userId: id, newPassword: temporary, managerUserId: manager, managerPassword: 'Manager42!', reason: 'راه‌اندازی آزمون دو مغایرت' })
  await custodyService.setPin({ userId: id, currentPassword: temporary, newPassword: permanent })
}

/** فروش نقدی که گزارش فروشِ همان نشست می‌بیند (حرکت فیزیکی = مبلغ). */
function insertCashSale(shiftId, amount, receiptNo) {
  const method = seed.one('SELECT id FROM "PaymentMethod" WHERE kind = ?', 'CASH')
  let methodId = method ? Number(method.id) : null
  if (!methodId) {
    const r = db.$harness.db.prepare('INSERT INTO "PaymentMethod" (key, label, kind, isActive, sortOrder) VALUES (?, ?, ?, 1, 0)').run('CASH', 'نقدی', 'CASH')
    methodId = Number(r.lastInsertRowid)
  }
  const inv = db.$harness.db.prepare('INSERT INTO "SaleInvoice" (grandTotal, status, receiptNo, shiftId, paidTotal, issuedAtJalali) VALUES (?, ?, ?, ?, ?, ?)').run(amount, 'SETTLED', receiptNo, shiftId, amount, toJalaliDate(new Date()))
  const invId = Number(inv.lastInsertRowid)
  db.$harness.db.prepare('INSERT INTO "Payment" (invoiceId, methodId, amount, kind, seq, destination, createdShiftId, paidAtJalali, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(invId, methodId, amount, 'CASH', 1, 'CASH', shiftId, toJalaliDate(new Date()), 'فروش نقدی آزمون ۴-۱۶')
}

async function messages(threshold) {
  const mdb = createMessengerDb(db)
  const events = await mdb.custodyEventPage(0, 500)
  const data = await mdb.fetchLookups(noIds(), { events, counts: [] })
  const ctx = { offsetHours: 0, threshold, includeCustomerName: false, data }
  return { events, data, out: events.flatMap((e) => custodyEventToEvents(e, ctx)) }
}

const messageOf = (out, ev) => out.find((m) => m.code === `E-${ev.id}`)

test('۴-۲ + ۴-۱۶ — هر دو مغایرت در پیام‌ها و دفتر شمارش‌ها، بدون افشای عدد به کارمند', async () => {
  // ۱) افتتاح ۹۰۰ تجمیعی (پذیرش بدون پرونده — طرح: «مورد خاصی وجود ندارد»)
  const opened = await custodyService.open({ userId: giver, password: 'Giver422!', operationalTotal: 900 })
  assert.equal(opened.countStatus, 'COUNTED')
  assert.equal(Number(seed.one('SELECT COUNT(*) AS n FROM "CustodyDiscrepancyCase"')?.n ?? 0), 0, 'پذیرش افتتاح پرونده نمی‌سازد')
  const openBoundary = seed.one('SELECT baselineSource, newDifference, totalTheoreticalDifference FROM "CustodyAggregateBoundary" ORDER BY id DESC LIMIT 1')
  assert.equal(String(openBoundary?.baselineSource), 'ADOPTION')
  assert.equal(Number(openBoundary?.newDifference), 0)
  assert.equal(Number(openBoundary?.totalTheoreticalDifference), 0)

  // ۲) فروش نقدی ۱۰۰ در همان نشست ⇒ حرکت فیزیکی ۱۰۰
  insertCashSale(opened.shiftId, 100, 420001)
  assert.equal(await physicalMovementForCustodyShift(opened.shiftId), 100, 'گزارش فروش حرکت ۱۰۰ را می‌بیند')

  // ۳) شروع تحویل: کورِ ۹۰۰ تحویل‌دهنده، هر دو مرجع ۱٬۰۰۰ و هر دو مغایرت ۱۰۰ کسری — بدون افشای عدد
  const started = await custodyService.handoverStart({ password: 'Giver422!', operationalTotal: 900, toUserId: receiver, idempotencyKey: 's42-first' })
  assert.equal(Object.prototype.hasOwnProperty.call(started, 'expectedCash'), false, 'شروع تحویل عدد انتظار برنمی‌گرداند')
  assert.equal(Object.prototype.hasOwnProperty.call(started, 'differenceCash'), false, 'شروع تحویل اختلاف برنمی‌گرداند')
  const outCount = seed.one('SELECT id, expectedCash, differenceCash FROM "CustodyCount" WHERE kind = ? ORDER BY id DESC LIMIT 1', 'HANDOVER_OUT')
  assert.equal(Number(outCount?.expectedCash), 1_000, 'شمارش تحویل‌دهنده انتظار عملیاتی ۱٬۰۰۰ می‌گیرد')
  assert.equal(Number(outCount?.differenceCash), -100, 'شمارش تحویل‌دهنده مغایرت ۱۰۰ کسری دارد')
  const startPayload = JSON.parse(String(seed.one('SELECT payloadJson FROM "CustodyEvent" WHERE type = ? ORDER BY id DESC LIMIT 1', 'HANDOVER_START')?.payloadJson ?? '{}'))
  assert.equal(Number(startPayload.outCountId), Number(outCount?.id))
  assert.equal(Number(startPayload.operationalExpectedTotal), 1_000)
  assert.equal(Number(startPayload.newDifference), -100)
  assert.equal(Number(startPayload.theoreticalExpectedTotal), 1_000)
  assert.equal(Number(startPayload.totalTheoreticalDifference), -100)
  assert.equal(Number(startPayload.countedTotal), 900)

  // ۴) پذیرش: گیرنده هم ۹۰۰ ⇒ هر دو جفت یکسان، فرق دو شمارش ۰
  const accepted = await custodyService.handoverAccept({ handoverId: started.id, password: 'Receiver422!', operationalTotal: 900 })
  assert.equal(Object.prototype.hasOwnProperty.call(accepted, 'expectedCash'), false, 'پذیرش تحویل عدد انتظار برنمی‌گرداند')
  assert.equal(Object.prototype.hasOwnProperty.call(accepted, 'differenceCash'), false, 'پذیرش تحویل اختلاف برنمی‌گرداند')
  const handoverBoundary = seed.one('SELECT operationalExpectedTotal, theoreticalExpectedTotal, observedOperationalTotal, newDifference, totalTheoreticalDifference FROM "CustodyAggregateBoundary" WHERE boundaryKind = ? ORDER BY id DESC LIMIT 1', 'HANDOVER')
  assert.equal(Number(handoverBoundary?.operationalExpectedTotal), 1_000)
  assert.equal(Number(handoverBoundary?.theoreticalExpectedTotal), 1_000)
  assert.equal(Number(handoverBoundary?.observedOperationalTotal), 900)
  assert.equal(Number(handoverBoundary?.newDifference), -100)
  assert.equal(Number(handoverBoundary?.totalTheoreticalDifference), -100)
  const receiverCount = seed.one('SELECT expectedCash, differenceCash FROM "CustodyCount" WHERE kind = ? ORDER BY id DESC LIMIT 1', 'HANDOVER_AGGREGATE_RECOUNT')
  assert.equal(Number(receiverCount?.expectedCash), 1_000, 'شمارش گیرنده هم انتظار ۱٬۰۰۰ دارد')
  assert.equal(Number(receiverCount?.differenceCash), -100, 'شمارش گیرنده هم مغایرت ۱۰۰ کسری دارد')

  // ۵) بستن نهایی ۹۰۰: با شمارش قبلی بی‌مغایرت، با عدد مرجع همچنان ۱۰۰ کسری
  await custodyService.finalClose({ password: 'Receiver422!', operationalTotal: 900 })
  const closeBoundary = seed.one('SELECT operationalExpectedTotal, theoreticalExpectedTotal, newDifference, totalTheoreticalDifference FROM "CustodyAggregateBoundary" WHERE boundaryKind = ? ORDER BY id DESC LIMIT 1', 'FINAL_CLOSE')
  assert.equal(Number(closeBoundary?.operationalExpectedTotal), 900, 'انتظار عملیاتی بستن ۹۰۰ است')
  assert.equal(Number(closeBoundary?.newDifference), 0, 'بستن با شمارش قبلی بی‌مغایرت است')
  assert.equal(Number(closeBoundary?.theoreticalExpectedTotal), 1_000, 'عدد مرجع صندوق ۱٬۰۰۰ می‌ماند')
  assert.equal(Number(closeBoundary?.totalTheoreticalDifference), -100, 'مغایرت با عدد مرجع ۱۰۰ کسری است')

  // ۶) پیام‌ها: هر دو نام‌گذاری در همهٔ پیام‌ها
  const { events, out } = await messages(0)
  const openEvent = events.find((e) => e.type === 'OPEN')
  assert.ok(openEvent, 'رویداد افتتاح هست')
  const openMessage = messageOf(out, openEvent)
  assert.ok(openMessage, 'پیام افتتاح هست')
  assert.ok(openMessage.lines.some((l) => l.includes(`شمرده (کشو + کارت‌خوان): ${rial(900)}`)), openMessage.lines.join(' | '))
  assert.ok(openMessage.lines.some((l) => l.includes('مغایرت با شمارش قبلی: سنجیده نشد')), openMessage.lines.join(' | '))
  assert.ok(openMessage.lines.some((l) => l.includes('گردش نقد و کارت‌خوان این نشست')), openMessage.lines.join(' | '))

  const startEvent = events.find((e) => e.type === 'HANDOVER_START')
  assert.ok(startEvent, 'رویداد شروع تحویل هست')
  const startMessage = messageOf(out, startEvent)
  assert.ok(startMessage, 'پیام شروع تحویل هست')
  assert.ok(startMessage.lines.some((l) => l.includes(`شمارش تحویل‌دهنده · شمرده: ${rial(900)}`)), startMessage.lines.join(' | '))
  assert.ok(startMessage.lines.some((l) => l.includes(`شمارش قبلی + فروش نشست: ${rial(1_000)} · مغایرت با شمارش قبلی: ${rial(100)} کسری`)), startMessage.lines.join(' | '))
  assert.ok(startMessage.lines.some((l) => l.includes(`عدد مرجع صندوق (امروز): ${rial(1_000)} · مغایرت با عدد مرجع: ${rial(100)} کسری`)), startMessage.lines.join(' | '))

  const acceptEvent = events.find((e) => e.type === 'HANDOVER_ACCEPT' || e.type === 'HANDOVER_ACCEPT_WITH_DIFFERENCE')
  assert.ok(acceptEvent, 'رویداد پذیرش تحویل هست')
  const acceptMessage = messageOf(out, acceptEvent)
  assert.ok(acceptMessage, 'پیام پذیرش تحویل هست')
  assert.ok(acceptMessage.lines.some((l) => l.includes(`شمارش تحویل‌دهنده: تحویل‌دهنده ۴-۱۶ · شمرده: ${rial(900)}`)), acceptMessage.lines.join(' | '))
  assert.ok(acceptMessage.lines.some((l) => l.includes(`شمارش تحویل‌گیرنده: تحویل‌گیرنده ۴-۱۶ · شمرده: ${rial(900)}`)), acceptMessage.lines.join(' | '))
  assert.ok(acceptMessage.lines.filter((l) => l.includes(`شمارش قبلی + فروش نشست: ${rial(1_000)} · مغایرت با شمارش قبلی: ${rial(100)} کسری`)).length >= 2, 'هر دو شمارش مغایرت با شمارش قبلی دارند: ' + acceptMessage.lines.join(' | '))
  assert.ok(acceptMessage.lines.filter((l) => l.includes(`عدد مرجع صندوق (امروز): ${rial(1_000)} · مغایرت با عدد مرجع: ${rial(100)} کسری`)).length >= 2, 'هر دو شمارش مغایرت با عدد مرجع دارند: ' + acceptMessage.lines.join(' | '))
  assert.ok(acceptMessage.lines.some((l) => l.includes(`فرق دو شمارش: ${rial(0)}`)), acceptMessage.lines.join(' | '))

  const closeEvent = events.find((e) => e.type === 'FINAL_AGGREGATE_CLOSE')
  assert.ok(closeEvent, 'رویداد بستن نهایی هست')
  const closeMessage = messageOf(out, closeEvent)
  assert.ok(closeMessage, 'پیام بستن نهایی هست')
  assert.ok(closeMessage.lines.some((l) => l.includes(`شمرده (کشو + کارت‌خوان): ${rial(900)} · شمارش قبلی + فروش نشست: ${rial(900)}`)), closeMessage.lines.join(' | '))
  assert.ok(closeMessage.lines.some((l) => l.includes('مغایرت با شمارش قبلی: تطبیق کامل (۰)')), closeMessage.lines.join(' | '))
  assert.ok(closeMessage.lines.some((l) => l.includes(`عدد مرجع صندوق (امروز): ${rial(1_000)} · مغایرت با عدد مرجع: ${rial(100)} کسری`)), closeMessage.lines.join(' | '))

  // ۷) دفتر شمارش‌ها (۴-۲): هر ردیف هر دو جفت را دارد
  const report = await custodyService.report({ managerUserId: manager, managerPassword: 'Manager42!' })
  assert.ok(Array.isArray(report.countLedger) && report.countLedger.length > 0, 'دفتر شمارش‌ها هست')
  const ledger = report.countLedger
  const outRow = ledger.find((r) => r.kind === 'HANDOVER_OUT')
  assert.ok(outRow, 'ردیف شروع تحویل در دفتر هست')
  assert.equal(Number(outRow.referenceTotal), 1_000)
  assert.equal(Number(outRow.referenceDifference), -100)
  assert.equal(Number(outRow.previousTotal), 1_000)
  assert.equal(Number(outRow.previousDifference), -100)
  const recountRow = ledger.find((r) => r.kind === 'HANDOVER_AGGREGATE_RECOUNT')
  assert.ok(recountRow, 'ردیف بازشمارش گیرنده در دفتر هست')
  assert.equal(Number(recountRow.referenceTotal), 1_000)
  assert.equal(Number(recountRow.referenceDifference), -100)
  const closeRow = ledger.find((r) => r.kind === 'FINAL_CLOSE')
  assert.ok(closeRow, 'ردیف بستن نهایی در دفتر هست')
  assert.equal(Number(closeRow.counted), 900)
  assert.equal(Number(closeRow.referenceTotal), 1_000)
  assert.equal(Number(closeRow.referenceDifference), -100)
  assert.equal(Number(closeRow.previousTotal), 900)
  assert.equal(Number(closeRow.previousDifference), 0, 'بستن با شمارش قبلی بی‌مغایرت است')
  const openRow = ledger.find((r) => r.kind === 'OPENING')
  assert.ok(openRow, 'ردیف افتتاح در دفتر هست')
  assert.equal(openRow.notMeasured, true, 'پذیرش افتتاح «سنجیده نشد» است')
  // جریان کور دست‌نخورده (fix-s346/386/387/388)
  assert.ok(Array.isArray(report.counts) && report.counts.length > 0, 'جریان شمارش‌های قدیمی هست')
  // تحویل‌ها: شمارش گیرنده و فرق دو شمارش (۴-۱۶)
  const handovers = report.handovers ?? []
  const first = handovers.find((h) => Number(h.id) === Number(started.id))
  assert.ok(first, 'تحویل در گزارش هست')
  assert.equal(Number(first.countedAtStart), 900)
  assert.equal(Number(first.receiverCounted), 900, 'شمارش تحویل‌گیرنده در گزارش هست')
  assert.equal(Number(first.countGap), 0, 'فرق دو شمارش ۰ است')
})
