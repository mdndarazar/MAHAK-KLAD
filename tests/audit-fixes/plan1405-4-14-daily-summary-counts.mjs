/**
 * طرح ۱۴۰۵ · مورد ۴-۱۴ — «شمارش‌های صندوق» در خلاصهٔ روز (معماری §۱۹-۲).
 *
 * جریان حضانت روی پایگاه دادهٔ موقت (افتتاح ۹۰۰ → فروش ۱۰۰ → تحویل/پذیرش ۹۰۰ با
 * snapshot رسمی مستقل Cashbox → بستن نهایی ۹۰۰) + شمارش شاهد صبح + تکلیفِ مدیر +
 * نشستِ بستهٔ بدون شمارش («بستن خودکار» با «ثبت نشده»):
 *
 *  - بخش «شمارش‌های صندوق» بلافاصله پس از «بستن‌های صندوق»: ساعت، نوع فارسی، شمارنده،
 *    شمرده، عدد مرجع صندوق و هر دو مغایرت در همان خط؛ «بی‌مغایرت» و «سنجیده نشد» و
 *    «ثبت نشده» با کلمهٔ خودشان؛ بی هیچ نام فنی؛
 *  - «شمارش شاهد صبح» با نام و نشست خودش (جدا از فهرست اصلی)؛
 *  - «تعیین تکلیف مدیر» با نام تصمیم‌گیرنده و نشستش؛
 *  - سازندهٔ واحد: همان `buildDailySummary` که پیام ساعت ۲۴ و «خلاصهٔ امروز» گوشی را
 *    می‌سازد (آزمون phone-reports هر دو سو را با هم می‌سنجد).
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-14-daily-summary-counts.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-14-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { custodyService } = await import('../../src/main/services/CustodyService.ts')
const { physicalMovementForCustodyShift } = await import('../../src/main/services/CustodyAggregateService.ts')
const { createMessengerDb } = await import('../../src/main/services/cloud/messenger/messengerDb.ts')
const { buildDailySummary } = await import('../../src/main/services/cloud/messenger/messengerSummary.ts')
const { toJalaliDate, money } = await import('../../src/shared/jalali.ts')
const diffText = (value) => value === 0 ? 'بی‌مغایرت' : `${money(Math.abs(value))} ریال ${value < 0 ? 'کسری' : 'اضافه'}`

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db

const manager = seed.user('مدیر تکلیف ۴-۱۴')
const giver = seed.user('تحویل‌دهنده ۴-۱۴')
const receiver = seed.user('تحویل‌گیرنده ۴-۱۴')
const witness = seed.user('شاهد صبح ۴-۱۴')
await custodyService.setPin({ userId: manager, newPassword: 'Manager44!', currentPassword: '1111' })
await custodyService.setConfig({ config: { enabled: true }, managerUserId: manager, managerPassword: 'Manager44!' })
for (const [id, temporary, permanent] of [[giver, 'Giver44!', 'Giver441!'], [receiver, 'Receiver44!', 'Receiver441!']]) {
  await custodyService.setPin({ userId: id, newPassword: temporary, managerUserId: manager, managerPassword: 'Manager44!', reason: 'راه‌اندازی آزمون خلاصهٔ شمارش‌ها' })
  await custodyService.setPin({ userId: id, currentPassword: temporary, newPassword: permanent })
}

function insertCashSale(shiftId, amount, receiptNo) {
  const method = seed.one('SELECT id FROM "PaymentMethod" WHERE kind = ?', 'CASH')
  let methodId = method ? Number(method.id) : null
  if (!methodId) {
    const r = sql.prepare('INSERT INTO "PaymentMethod" (key, label, kind, isActive, sortOrder) VALUES (?, ?, ?, 1, 0)').run('CASH', 'نقدی', 'CASH')
    methodId = Number(r.lastInsertRowid)
  }
  const inv = sql.prepare('INSERT INTO "SaleInvoice" (grandTotal, status, receiptNo, shiftId, paidTotal, issuedAtJalali) VALUES (?, ?, ?, ?, ?, ?)').run(amount, 'SETTLED', receiptNo, shiftId, amount, toJalaliDate(new Date()))
  const invId = Number(inv.lastInsertRowid)
  sql.prepare('INSERT INTO "Payment" (invoiceId, methodId, amount, kind, seq, destination, createdShiftId, paidAtJalali, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(invId, methodId, amount, 'CASH', 1, 'CASH', shiftId, toJalaliDate(new Date()), 'فروش نقدی آزمون ۴-۱۴')
}

const today = toJalaliDate(new Date())
const opened = await custodyService.open({ userId: giver, password: 'Giver441!', operationalTotal: 900 })
const flowShift = Number(opened.shiftId)
insertCashSale(flowShift, 100, 421401)
assert.equal(await physicalMovementForCustodyShift(flowShift), 100)
const started = await custodyService.handoverStart({ password: 'Giver441!', operationalTotal: 900, toUserId: receiver, idempotencyKey: 's414-first' })
await custodyService.handoverAccept({ handoverId: started.id, password: 'Receiver441!', operationalTotal: 900 })
await custodyService.finalClose({ password: 'Receiver441!', operationalTotal: 900 })

// شمارش شاهد صبح (با نام و نشست خودش)
seed.insert('CustodyCount', { shiftId: flowShift, kind: 'MORNING_WITNESS', countedCash: 900, countedByUserId: witness, at: new Date(), operationalDay: today })
// تکلیف مدیر روی همان نشست
seed.insert('CustodyResolution', { shiftId: flowShift, status: 'RESOLVED', decisionByUserId: manager, decisionReason: 'کسری شب پذیرفته شد', openedAt: new Date(Date.now() - 3_600_000), resolvedAt: new Date() })
// نشستِ بستهٔ بدون شمارش ⇒ «بستن خودکار» با «ثبت نشده»؛ لنگر = شروع همین روز (بیرون از نیمه‌شب نمی‌زند)
const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0)
const autoShift = seed.insert('Shift', { name: 'بسته‌خودکار', number: 9, dayJalali: today, openedAt: dayStart.getTime() - 3_600_000, closedAt: dayStart, userId: giver })

const deps = {
  db: createMessengerDb(db),
  salesSummary: async () => ({ count: 0, grandTotal: 0, cashTotal: 0, cardTotal: 0, managerAccountTotal: 0, otherTotal: 0, creditTotal: 0 }),
  staffPerformance: async () => ({ rows: [] }),
  abnormalDiscounts: async () => ({ rows: [], disabled: true }),
  lastBackupAt: async () => null
}

test('۴-۱۴ — خلاصهٔ روز: بخش شمارش‌های صندوق پس از بستن‌ها، با هر دو مغایرت، شاهد صبح و تکلیف مدیر', async () => {
  const summary = await buildDailySummary(today, deps, { offsetHours: 0, now: Date.now() })
  const lines = summary.lines
  const text = lines.join('\n')

  // جای درست بخش: پس از «بستن‌های صندوق» و پیش از «چاپ دوبارهٔ بارکد»
  const iClose = lines.findIndex((l) => l.startsWith('بستن‌های صندوق:'))
  const iCounts = lines.findIndex((l) => l.startsWith('شمارش‌های صندوق:'))
  const iWitness = lines.findIndex((l) => l.startsWith('شمارش شاهد صبح:'))
  const iRes = lines.findIndex((l) => l.startsWith('تعیین تکلیف مدیر:'))
  const iReprint = lines.findIndex((l) => l.startsWith('چاپ دوبارهٔ بارکد:'))
  assert.ok(iClose >= 0 && iCounts > iClose && iWitness > iCounts && iRes > iWitness && iReprint > iRes,
    'ترتیب بخش‌ها: ' + JSON.stringify(lines.map((l) => l.slice(0, 24))))

  // ۲ شمارش (تحویل‌دهنده، بازشماری گیرنده) + ۲ مرز (افتتاح/بستن نهایی) + ۱ بستن خودکار؛ شاهد صبح جدا
  assert.equal(lines[iCounts], `شمارش‌های صندوق: ${money(5)}`, 'فهرست اصلی بی شاهد صبح')
  assert.equal(lines[iWitness], `شمارش شاهد صبح: ${money(1)}`)
  assert.equal(lines[iRes], `تعیین تکلیف مدیر: ${money(1)}`)

  // قالب هر خط: ساعت · نوع · شمارنده · شمرده · عدد مرجع · هر دو مغایرت
  const countLines = lines.slice(iCounts + 1, iWitness).filter((l) => l.startsWith('  • '))
  assert.equal(countLines.length, 5)
  const shape = /^  • [۰-۹]{2}:[۰-۹]{2} · .+ · .+ · شمرده: .+ · عدد مرجع صندوق: .+ · مغایرت با عدد مرجع: .+ · مغایرت با شمارش قبلی: .+$/
  for (const l of countLines) assert.match(l, shape, l)

  const outLine = countLines.find((l) => l.includes('شمارش تحویل‌دهنده'))
  assert.ok(outLine, 'خط شمارش تحویل‌دهنده هست')
  // Policy §14: the report row must use its frozen official Cashbox snapshot,
  // not recompute the old chained shortage from a previous custody count.
  const outBoundary = await db.custodyAggregateBoundary.findFirst({
    where: { boundaryKind: 'HANDOVER', fromShiftId: flowShift },
    orderBy: { id: 'asc' }
  })
  assert.ok(outBoundary, 'مرز تحویلِ ثبت‌شده برای تطبیق snapshot رسمی هست')
  assert.ok(outLine.includes(`عدد مرجع صندوق: ${money(Number(outBoundary.theoreticalExpectedTotal))} ریال`), outLine)
  assert.ok(outLine.includes(`مغایرت با عدد مرجع: ${diffText(Number(outBoundary.newDifference))}`), outLine)
  assert.ok(outLine.includes(`مغایرت با شمارش قبلی: ${diffText(Number(outBoundary.observedOperationalTotal) - Number(outBoundary.operationalExpectedTotal))}`), outLine)

  const closeLine = countLines.find((l) => l.includes('بستن نهایی'))
  assert.ok(closeLine, 'خط مرز بستن نهایی هست')
  const finalBoundary = await db.custodyAggregateBoundary.findFirst({
    where: { boundaryKind: 'FINAL_CLOSE' },
    orderBy: { id: 'desc' }
  })
  assert.ok(finalBoundary, 'مرز بستن نهایی برای تطبیق با snapshot رسمی ثبت شده است')
  assert.ok(closeLine.includes(`عدد مرجع صندوق: ${money(Number(finalBoundary.theoreticalExpectedTotal))} ریال`), closeLine)
  assert.ok(closeLine.includes(`مغایرت با عدد مرجع: ${diffText(Number(finalBoundary.newDifference))}`), closeLine)
  assert.ok(closeLine.includes(`مغایرت با شمارش قبلی: ${diffText(Number(finalBoundary.observedOperationalTotal) - Number(finalBoundary.operationalExpectedTotal))}`), closeLine)

  const autoLine = countLines.find((l) => l.includes('بستن خودکار'))
  assert.ok(autoLine, 'خط بستن خودکار هست')
  assert.ok(autoLine.includes('شمرده: ثبت نشده'), 'ثبت نشده، نه صفر: ' + autoLine)
  assert.ok(autoLine.includes('مغایرت با عدد مرجع: ثبت نشده'), autoLine)
  assert.ok(autoLine.includes('مغایرت با شمارش قبلی: ثبت نشده'), autoLine)

  const openingLines = countLines.filter((l) => l.includes('شمارش آغاز'))
  const openingBoundaries = await db.custodyAggregateBoundary.findMany({
    where: { boundaryKind: 'OPENING' },
    orderBy: { id: 'asc' }
  })
  assert.ok(openingLines.length >= 1)
  assert.equal(openingLines.length, openingBoundaries.length, 'هر snapshot افتتاحی در خروجی دقیقاً یک خط دارد')
  for (let index = 0; index < openingLines.length; index++) {
    const line = openingLines[index]
    const boundary = openingBoundaries[index]
    assert.ok(line.includes(`عدد مرجع صندوق: ${money(Number(boundary.theoreticalExpectedTotal))} ریال`), line)
    assert.ok(line.includes(`مغایرت با عدد مرجع: ${diffText(Number(boundary.newDifference))}`), line)
    assert.ok(line.includes(`مغایرت با شمارش قبلی: ${diffText(Number(boundary.observedOperationalTotal) - Number(boundary.operationalExpectedTotal))}`), line)
  }

  // شاهد صبح: نام و نشست خودش، جدا از فهرست اصلی
  const witnessLine = lines[iWitness + 1]
  assert.ok(witnessLine?.startsWith('  • '), witnessLine)
  assert.ok(witnessLine.includes('شمارش شاهد صبح'), witnessLine)
  assert.ok(witnessLine.includes('شاهد صبح ۴-۱۴'), witnessLine)
  assert.ok(witnessLine.includes(`شمرده: ${money(900)} ریال`), witnessLine)

  // تکلیف مدیر: نام تصمیم‌گیرنده و نشست
  const resLine = lines[iRes + 1]
  assert.ok(resLine?.startsWith('  • '), resLine)
  assert.ok(resLine.includes(`نشست ${money(flowShift)}`), resLine)
  assert.ok(resLine.includes('مدیر تکلیف ۴-۱۴'), resLine)
  assert.ok(resLine.includes('کسری شب پذیرفته شد'), resLine)

  // بی هیچ نام فنی در کل پیام
  for (const code of ['HANDOVER', 'AUTO_CLOSE', 'MORNING_WITNESS', 'OPENING', 'CLOSING', 'FINAL_CLOSE', 'EMERGENCY', 'MASTER_OVERRIDE']) {
    assert.ok(!text.includes(code), `${code} نباید در خلاصه باشد`)
  }
  // نشستِ بستهٔ بدون شمارش فقط یک بار «بستن خودکار» می‌شود و نشستِ دارای شمارش خودکار نیست
  assert.equal(countLines.filter((l) => l.includes('بستن خودکار')).length, 1)
})
