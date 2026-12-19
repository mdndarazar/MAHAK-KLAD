/**
 * طرح ۱۴۰۵ · مورد ۴-۴۱ — «تجمیع و انتقال» بی قفل کردنِ فروش (معماری §22).
 *
 *  - الف) سندِ تجمیع فقط تا لحظهٔ `finalizedAt` خودش را می‌بندد: فروشِ بعد از آن
 *    لحظه (همان روز) بدون رمز مدیر ثبت می‌شود؛ سندِ با زمانِ قبل از لحظه همچنان
 *    رمز و دلیل می‌خواهد. روزِ گذشته و شاخهٔ صندوقِ بسته دست‌نخورده.
 *  - خط آخر پیام قفل («با تاریخ امروز ثبت کنید») فقط برای ثبتِ گذشته‌نگر می‌آید.
 *  - ب) `status` امروز پس از تجمیع: `locked=false` ولی `todayConsolidation` پر است
 *    (خط زردِ صفحهٔ فروش)؛ رویداد `CONSOLIDATE` پیام ⚠️ تلگرام/بله دارد.
 *  - ج) جملهٔ پنجرهٔ تأیید `Consolidation.tsx`؛ د) `ManagerGate` مسیر consolidation؛
 *    فراخوانی `salePeriodLock` در `Pos.tsx` و `SalesInvoice.tsx` (پین‌های ساختاری).
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-41-consolidation-same-day.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-41-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { shiftService } = await import('../../src/main/services/ShiftService.ts')
const { cashboxService } = await import('../../src/main/services/CashboxService.ts')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { periodLockService } = await import('../../src/main/services/PeriodLockService.ts')
const { jalaliToday, jalaliAddDays, jalaliStartOfDay, jalaliEndOfDay, faDigits } = await import('@shared/jalali')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db

const manager = seed.user('مدیر ۴-۴۱')
const seller = seed.user('فروشنده ۴-۴۱')
sql.prepare('UPDATE "User" SET role=? WHERE id=?').run('CASHIER', seller)
sql.prepare('UPDATE "User" SET role=? WHERE id=?').run('MANAGER', manager)

const today = jalaliToday()
const yesterday = jalaliAddDays(today, -1)

const category = seed.category('دسته ۴-۴۱')
const product = seed.product('کالای ۴-۴۱', category)
const variant = seed.variant(product, 'M')
sql.prepare('UPDATE "ProductVariant" SET salePrice=?, stock=? WHERE id=?').run(100_000, 999, variant)
const cash = seed.insert('PaymentMethod', { key: 'B441-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })

const closeAllOpen = () => sql.prepare('UPDATE "Shift" SET closedAt = ? WHERE closedAt IS NULL').run(Date.now())
const consRows = (day) => sql.prepare('SELECT * FROM "Consolidation" WHERE dayJalali = ? ORDER BY id').all(day)
const setFinalizedAt = (id, ms) => sql.prepare('UPDATE "Consolidation" SET finalizedAt = ? WHERE id = ?').run(ms, id)

async function sellToday(userId = seller) {
  return salesService.create({
    userId,
    deductInventory: false,
    lines: [{ variantId: variant, qty: 1, unitPrice: 100_000, discount: 0, tax: 0 }],
    payments: [{ methodId: cash, amount: 100_000, destination: 'CASH' }]
  })
}

const atHour = (day, hour) => new Date(jalaliStartOfDay(day).getTime() + hour * 3_600_000)

test('۴-۴۱ الف — بعد از لحظهٔ تجمیع آزاد؛ سند همین لحظه با ساعت نادرست بی‌رمز (۴-۱۱۱)؛ تجمیع دوم همان روز', async () => {
  closeAllOpen()
  await shiftService.ensureCurrent()
  // فروش اولِ امروز و تجمیع
  const a = await sellToday()
  assert.ok(a.id, 'فروش اول ثبت شد')
  const f1 = await cashboxService.finalize({ fromJalali: today, toJalali: today, dayJalali: today, userId: manager })
  assert.ok(f1.consolidation?.id, 'سند تجمیع ساخته شد')
  const t1 = f1.consolidation.finalizedAt.getTime()

  // (۱) فروشِ بعد از لحظهٔ تجمیع — بدون رمز مدیر
  const b = await sellToday()
  assert.ok(b.id, 'فروش بعد از تجمیع بدون رمز مدیر ثبت شد')

  // (۲) ۴-۱۱۱ (ب) — «سند همین لحظه» با ساعت نادرست (لحظهٔ تجمیع «آینده» ⇒ now قبل از
  // لحظه است) بی‌رمز ثبت می‌شود؛ فروش هرگز نمی‌ایستد. انتظار قدیمیِ «رد» با پذیرش
  // ۴-۱۱۱ جایگزین شد (تأیید ۲۰۲۶-۱۲-۰۳). ویرایش/ابطال همچنان رد می‌شوند (آزمون ۴-۱۱۱).
  setFinalizedAt(f1.consolidation.id, Date.now() + 7_200_000) // لحظهٔ تجمیع «آینده» ⇒ now قبل از لحظه است
  const b2 = await sellToday()
  assert.ok(b2.id, 'فروشِ قبل از لحظهٔ تجمیع (ساعت نادرست) بی‌رمز ثبت شد')
  const ovrBypass = sql.prepare(`SELECT * FROM "AuditLog" WHERE action='CLOSED_PERIOD_OVERRIDE' ORDER BY id DESC LIMIT 1`).get()
  assert.ok(ovrBypass, 'سابقهٔ عبور ثبت شد')
  assert.match(String(ovrBypass.note ?? ''), /بی رمز، قاعدهٔ مالک/, 'برچسب «بی رمز، قاعدهٔ مالک»')
  // رمز مدیر + دلیل همچنان راه عبور است (بدون تغییر)
  const c = await salesService.create({
    userId: seller,
    deductInventory: false,
    lines: [{ variantId: variant, qty: 1, unitPrice: 100_000, discount: 0, tax: 0 }],
    payments: [{ methodId: cash, amount: 100_000, destination: 'CASH' }],
    managerPassword: DEFAULT_MANAGER_PASSWORD,
    overrideReason: 'فروش کاغذی قبل از تجمیع'
  })
  assert.ok(c.id, 'عبور با رمز مدیر + دلیل')
  const ovr = sql.prepare(`SELECT * FROM "AuditLog" WHERE action='CLOSED_PERIOD_OVERRIDE' ORDER BY id DESC LIMIT 1`).get()
  assert.ok(ovr, 'سابقهٔ عبور از دورهٔ بسته ثبت شد')
  setFinalizedAt(f1.consolidation.id, t1) // بازگردانی

  // (۳) تجمیع دوم همان روز فقط فاکتورهای تجمیع‌نشده را می‌گیرد
  const f2 = await cashboxService.finalize({ fromJalali: today, toJalali: today, dayJalali: today, userId: manager })
  assert.ok(f2.consolidation.id !== f1.consolidation.id, 'سند دوم همان روز')
  // فاکتورهای بی‌گره: فروشِ آزادِ بعد از تجمیع + فروشِ بی‌رمزِ ساعت نادرست (۴-۱۱۱) +
  // فروشِ عبورِ رمزی (فروشِ اول به سندِ اول گره خورده)
  assert.equal(f2.invoiceCount, 3, 'فقط تجمیع‌نشده‌ها: آزاد + بی‌رمز (۴-۱۱۱) + رمزی')
  assert.equal(consRows(today).length, 2, 'دو سند تجمیع برای امروز')
})

test('۴-۴۱ الف — روز گذشته: قبل از لحظه رمز؛ شاخهٔ صندوقِ بسته دست‌نخورده', async () => {
  const yNoon = atHour(yesterday, 13)
  // سند تجمیعِ دیروز که ساعت ۱۵ قطعی شده (سندِ ۱۳:۰۰ قبل از لحظه است)
  const yCons = seed.insert('Consolidation', {
    fromDate: jalaliStartOfDay(yesterday),
    toDate: jalaliEndOfDay(yesterday),
    dayJalali: yesterday,
    invoiceCount: 1,
    finalizedAt: atHour(yesterday, 15).getTime()
  })
  // (۱) قبل از لحظهٔ تجمیعِ دیروز ⇒ رمز لازم + خط آخرِ پیام (backdated)
  await assert.rejects(
    () => periodLockService.preverify({ at: yNoon, what: 'ثبت فاکتور فروش', managerPassword: null, overrideReason: null }),
    (e) => {
      assert.match(String(e.message), /این دوره بسته شده است/)
      assert.ok(String(e.message).includes('با تاریخ امروز ثبت کنید'), 'خط آخر فقط برای گذشته می‌آید')
      return true
    },
    'سند دیروزِ پیش از لحظهٔ تجمیع رمز می‌خواهد'
  )
  // (۲) بعد از لحظهٔ تجمیعِ دیروز، بدون صندوقِ بسته ⇒ آزاد (تجمیع دیگر نمی‌بندد)
  const stFree = await periodLockService.status({ at: atHour(yesterday, 16) })
  assert.equal(stFree.locked, false, 'بعد از لحظهٔ تجمیعِ دیروز آزاد است')
  // (۳) شاخهٔ صندوقِ بسته: همان لحظهٔ ۱۶:۰۰ داخل بازهٔ صندوق بسته ⇒ بسته می‌ماند
  seed.insert('CashSession', {
    dayJalali: yesterday,
    fromDate: atHour(yesterday, 8).getTime(),
    toDate: atHour(yesterday, 22).getTime(),
    closedAt: atHour(yesterday, 22).getTime(),
    shiftId: null
  })
  const stSession = await periodLockService.status({ at: atHour(yesterday, 16) })
  assert.equal(stSession.locked, true, 'شاخهٔ صندوقِ بسته دست‌نخورده کل روزِ گذشته را می‌بندد')
  assert.ok(stSession.reasons.some((r) => r.includes('صندوق')), 'دلیل از صندوق است')
  sql.prepare('DELETE FROM "Consolidation" WHERE id = ?').run(yCons)
  sql.prepare('DELETE FROM "CashSession" WHERE dayJalali = ?').run(yesterday)
})

test('۴-۴۱ ب — status امروز: بعد از تجمیع locked=false ولی todayConsolidation پر است', async () => {
  closeAllOpen()
  await shiftService.ensureCurrent()
  await sellToday()
  const f = await cashboxService.finalize({ fromJalali: today, toJalali: today, dayJalali: today, userId: manager })
  const st = await periodLockService.status({})
  assert.equal(st.locked, false, 'فروشِ بعد از لحظه قفل نیست')
  assert.ok(st.todayConsolidation, 'امروز تجمیع شده ⇒ خط زردِ صفحهٔ فروش')
  assert.equal(st.todayConsolidation.id, f.consolidation.id)
  assert.equal(typeof st.todayConsolidation.finalizedAt, 'string', 'برای رندرر')
  // پیام تلگرام/بله: رویداد CONSOLIDATE
  const row = sql.prepare(`SELECT * FROM "AuditLog" WHERE action='CONSOLIDATE' ORDER BY id DESC LIMIT 1`).get()
  assert.ok(row, 'سابقهٔ تجمیع ثبت شد')
  const { auditPageToEvents, emptyLookups } = await import('../../src/main/services/cloud/messenger/messengerEvents.ts')
  const events = auditPageToEvents(
    [{ id: row.id, at: Number(row.at ?? row.createdAt ?? Date.now()), userId: row.userId, action: row.action, entity: row.entity, entityId: row.entityId, after: row.after, note: row.note }],
    { offsetHours: 3.5, threshold: 0, includeCustomerName: false, data: emptyLookups() },
    { closeShiftIds: [] }
  )
  assert.equal(events.length, 1, 'یک پیام')
  assert.ok(events[0].title.startsWith('⚠️ تجمیع و انتقالِ'), events[0].title)
  assert.ok(events[0].title.includes('به دست'), 'نام انجام‌دهنده در پیام هست')
  assert.ok(events[0].title.includes('ساعت'), 'ساعت در پیام هست')
  assert.equal(events[0].important, true)
  assert.ok(events[0].lines.some((l) => l.startsWith('فاکتور:')), 'شمار فاکتور در پیام هست')
  // دیگر فروشِ امروز آزاد می‌ماند
  const after = await sellToday()
  assert.ok(after.id, 'پس از پیام هم فروش آزاد است')
  closeAllOpen()
})

test('۴-۴۱ ج/د — پین‌های ساختاری پنجرهٔ تأیید، ManagerGate و خط زرد صفحات فروش', () => {
  const cons = readFileSync(resolve('src/renderer/src/pages/Consolidation.tsx'), 'utf8')
  assert.ok(
    cons.includes('امروز هنوز تمام نشده؛ بهتر است آخر شب تجمیع کنید. ادامه می‌دهید؟'),
    'جملهٔ (ج) در پنجرهٔ تأیید هست'
  )
  assert.ok(cons.includes('confirm?.includes(jalaliToday())'), 'شرط: فقط وقتی امروز میان روزهای انتخاب باشد')

  const mainTsx = readFileSync(resolve('src/renderer/src/main.tsx'), 'utf8')
  assert.match(
    mainTsx,
    /<ManagerGate panel=\{PANEL_KEYS\.consolidation\}/,
    '(د) قفل ماژول «تجمیع و انتقال» سر جایش است'
  )

  const pos = readFileSync(resolve('src/renderer/src/pages/Pos.tsx'), 'utf8')
  assert.ok(pos.includes('CH.salePeriodLock'), 'Pos از salePeriodLock می‌خواند')
  assert.ok(pos.includes('امروز یک بار تجمیع شده؛ این فروش در تجمیع بعدی حساب می‌شود'), 'متن خط زرد (ب) در Pos')

  const si = readFileSync(resolve('src/renderer/src/pages/SalesInvoice.tsx'), 'utf8')
  assert.ok(si.includes('CH.salePeriodLock'), 'فاکتور عمده از salePeriodLock می‌خواند')
  assert.ok(si.includes('امروز یک بار تجمیع شده؛ این فروش در تجمیع بعدی حساب می‌شود'), 'متن خط زرد (ب) در فاکتور عمده')
})
