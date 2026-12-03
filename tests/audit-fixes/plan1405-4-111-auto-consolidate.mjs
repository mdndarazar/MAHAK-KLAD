/**
 * طرح ۱۴۰۵ · مورد ۴-۱۱۱ — «تجمیع خودکار روزهای تمام‌شده» و «فروش هرگز نمی‌ایستد».
 *
 * چهار بند (طبق دفتر، گروه G3):
 *  ۱) الف — تجمیع خودکار: اجرا روی روزهای پیش از امروز با شاخص «تجمیع‌نشده»؛
 *     تکرار = بی‌اثر؛ امروز هرگز خودکار؛ ساعت عقب ⇐ اجرا نه + پیام «ساعت رایانه عقب
 *     است»؛ دکمهٔ «ساعت درست است» بی‌رمز سقف می‌گذارد و نگهبان برمی‌گردد؛ تیک
 *     `consolidation.auto` پیش‌فرض روشن و `consolidation.remind` پیش‌فرض خاموش.
 *  ۲) ب — پس از اجرا، فروش (و برگشت/تعویض) با روز بسته بی‌رمز ثبت می‌شود.
 *  ۳) عمدهٔ دیروز ⇐ ثبت بی‌رمز + نشانهٔ قفل (خط زرد) + سابقهٔ «بی رمز، قاعدهٔ
 *     مالک» با newDoc + پیام تلگرام/بله؛ اجرای بعد ⇐ سند دوم همان روز (تجمیع دوباره).
 *  ۴) ویرایش فاکتور تجمیع‌شده همچنان رد می‌شود (رمز مدیر/دوره بسته) — قفل‌های
 *     موجود دست نمی‌خورند (ابزارهای cash-close / day-boundary / year پایه سبز).
 *
 * CashboxService فقط صدا زده می‌شود (پیمانهٔ ثابت)؛ این آزمون سرویس‌ها را مستقیم
 * از هارنس (بدون بوت الکترون) صدا می‌زند — الگوی plan1405-4-102-103.
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-111-auto-consolidate.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-111-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { shiftService } = await import('../../src/main/services/ShiftService.ts')
const { periodLockService } = await import('../../src/main/services/PeriodLockService.ts')
const autoMod = await import('../../src/main/services/AutoConsolidateService.ts')
const { jalaliToday, jalaliAddDays } = await import('@shared/jalali')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db

const manager = seed.user('مدیر ۴-۱۱۱')
const seller = seed.user('فروشنده ۴-۱۱۱')
sql.prepare('UPDATE "User" SET role=? WHERE id=?').run('CASHIER', seller)
sql.prepare('UPDATE "User" SET role=? WHERE id=?').run('MANAGER', manager)

const today = jalaliToday()
const yesterday = jalaliAddDays(today, -1)
const day2 = jalaliAddDays(today, -2)
const tomorrow = jalaliAddDays(today, 1)

const category = seed.category('دسته ۴-۱۱۱')
const product = seed.product('کالای ۴-۱۱۱', category)
const variant = seed.variant(product, 'M')
sql.prepare('UPDATE "ProductVariant" SET salePrice=?, stock=? WHERE id=?').run(500_000, 999, variant)
const cash = seed.insert('PaymentMethod', { key: 'B111-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })

const rawShift = (dayJalali, userId, name, number = 1, openedAt = Date.now()) =>
  seed.insert('Shift', { name, number, sessionSeq: number, dayJalali, openedAt, userId })
const closeAllOpen = () => sql.prepare('UPDATE "Shift" SET closedAt = ? WHERE closedAt IS NULL').run(Date.now())

/** فاکتور + پرداخت نقدیِ آمادهٔ تجمیع (بدون مسیر فروش — تمرکز روی لایهٔ تجمیع). */
function seedInvoice(dayJalali, shiftId, receiptNo, amount, issuedAt = Date.now()) {
  const inv = seed.insert('SaleInvoice', {
    receiptNo,
    issuedAtJalali: dayJalali,
    issuedAt,
    shiftId,
    status: 'SETTLED',
    grandTotal: amount,
    paidTotal: amount
  })
  seed.insert('Payment', { invoiceId: inv, methodId: cash, amount, destination: 'CASH', createdAt: issuedAt, paidAt: issuedAt })
  return inv
}

const line = (qty = 1) => [{ variantId: variant, qty, unitPrice: 500_000, discount: 0, tax: 0 }]
const pay = (amount) => [{ methodId: cash, amount, destination: 'CASH' }]
const key = (n) => `plan4111-${n}-0001`

test('۴-۱۱۱ الف — تجمیع خودکار: اجرا، تکرار بی‌اثر، امروز/آینده هرگز، ساعت عقب ⇐ نه، «ساعت درست است»، تیک پیش‌فرض', async () => {
  closeAllOpen()
  // پیش‌فرض تیک‌ها (استثنای صریح ۴-۸۵ بند۳): کلیدی نیست ⇒ خودکار روشن؛ یادآوری خاموش.
  const autoKey = sql.prepare('SELECT value FROM "Setting" WHERE key=?').get('consolidation.auto')
  const remindKey = sql.prepare('SELECT value FROM "Setting" WHERE key=?').get('consolidation.remind')
  assert.equal(autoKey?.value ?? null, null, 'کلید تیک خودکار نیست (پیش‌فرض روشن از نبودِ کلید)')
  assert.equal(remindKey?.value ?? null, null, 'کلید یادآوری نیست (پیش‌فرض خاموش)')

  // روز دیروزِ تجمیع‌نشده (با شاخص consolidationId — بند ۱۷ ج).
  const shiftY = rawShift(yesterday, seller, 'دیروز ۴-۱۱۱', 1, Date.now() - 86_400_000)
  seedInvoice(yesterday, shiftY, 911101, 1_500_000, Date.now() - 86_400_000)

  const r1 = await autoMod.autoConsolidateTick('test-start')
  assert.equal(r1.ran, true, 'نوبت اجرا شد')
  const day1 = r1.consolidated.find((d) => d.day === yesterday)
  assert.ok(day1 && day1.invoiceCount >= 1, 'دیروز تجمیع شد')
  const cons1 = sql.prepare('SELECT * FROM "Consolidation" WHERE dayJalali=?').all(yesterday)
  assert.equal(cons1.length, 1, 'یک سند تجمیع')
  // یادداشت «سیستم (تجمیع خودکار)» روی ردیف سابقهٔ همان تجمیع است (نه جدول).
  const audit1 = sql.prepare('SELECT * FROM "AuditLog" WHERE action=? ORDER BY id DESC LIMIT 1').get('CONSOLIDATE')
  assert.ok(audit1, 'سابقهٔ تجمیع ثبت شد')
  assert.equal(String(audit1.note), 'سیستم (تجمیع خودکار)', 'یادداشت سیستم')
  assert.equal(audit1.userId ?? null, null, 'کاربر سیستم، نه کاربر انسانی')
  // پیام تلگرام/بله: «📦 تجمیع خودکار روز X انجام شد · N فاکتور · M قلم کالا قطعی شد».
  const { auditPageToEvents, emptyLookups } = await import('../../src/main/services/cloud/messenger/messengerEvents.ts')
  const autoEvents = auditPageToEvents(
    [{ id: audit1.id, at: Number(audit1.at), userId: audit1.userId, action: audit1.action, entity: audit1.entity, entityId: audit1.entityId, after: audit1.after, note: audit1.note }],
    { offsetHours: 3.5, threshold: 0, includeCustomerName: false, data: emptyLookups() },
    { closeShiftIds: [] }
  )
  const autoBlob = JSON.stringify(autoEvents)
  assert.ok(/📦 تجمیع خودکار روز .* انجام شد/.test(autoBlob), 'پیام 📦 خودکار رفت')
  assert.ok(/فاکتور/.test(autoBlob) && /قلم کالا قطعی شد/.test(autoBlob), 'شمار فاکتور و قلم کالا در پیام هست')

  // تکرار = بی‌اثر.
  const r2 = await autoMod.autoConsolidateTick('test-repeat')
  assert.equal(r2.consolidated.length, 0, 'تکرار هیچ روزی را دوباره نمی‌برد')
  assert.equal(sql.prepare('SELECT COUNT(*) c FROM "Consolidation" WHERE dayJalali=?').get(yesterday).c, 1, 'سند دوم ساخته نشد')

  // امروز هرگز خودکار نمی‌شود.
  const shiftT = rawShift(today, seller, 'امروز ۴-۱۱۱', 2)
  seedInvoice(today, shiftT, 911102, 700_000)
  const r3 = await autoMod.autoConsolidateTick('test-today')
  assert.ok(!r3.consolidated.some((d) => d.day === today), 'امروز هرگز خودکار نمی‌شود')
  assert.equal(sql.prepare('SELECT COUNT(*) c FROM "Consolidation" WHERE dayJalali=?').get(today).c, 0)

  // ساعت عقب: فاکتور آینده (+روز ۲ که هنوز تجمیع‌نشده) ⇒ اجرا نه و خط زرد.
  const shiftD2 = rawShift(day2, seller, 'پریروز ۴-۱۱۱', 3, Date.now() - 2 * 86_400_000)
  seedInvoice(day2, shiftD2, 911103, 300_000, Date.now() - 2 * 86_400_000)
  const shiftF = rawShift(tomorrow, seller, 'آینده ۴-۱۱۱', 4, Date.now() + 86_400_000)
  seedInvoice(tomorrow, shiftF, 911104, 200_000, Date.now() + 86_400_000)
  const r4 = await autoMod.autoConsolidateTick('test-clock-back')
  assert.equal(r4.skipped, 'clock', 'ساعت عقب ⇒ اجرا نه')
  assert.ok(!r4.consolidated.some((d) => d.day === day2), 'با ساعت عقب هیچ روزی تجمیع نمی‌شود')
  const st1 = await autoMod.autoConsolidateState()
  assert.equal(st1.clock.active, true, 'نگهبان ساعت فعال (خط زرد)')
  assert.ok(Array.isArray(st1.clock.futureInvoices) && st1.clock.futureInvoices.length >= 1, 'فهرست فاکتورهای تاریخ‌آینده برای صفحه')
  assert.equal(
    autoMod.autoFailureText({ failReason: 'clock' }),
    'ساعت رایانه عقب است؛ تجمیع خودکار انجام نشد',
    'متن خط زرد ۴-۱۱۱'
  )

  // «ساعت درست است» بی‌رمز: سقف همان لحظه؛ نگهبان برمی‌گردد؛ اجرای بعد روز ۲ را می‌برد.
  const ack = await autoMod.pressClockOk()
  assert.ok(ack.ackAt, 'ack ثبت شد')
  const st2 = await autoMod.autoConsolidateState()
  assert.equal(st2.clock.active, false, 'نگهبان با دکمه کنار رفت')
  const r5 = await autoMod.autoConsolidateTick('test-after-ack')
  const day2Hit = r5.consolidated.find((d) => d.day === day2)
  assert.ok(day2Hit && day2Hit.invoiceCount >= 1, 'پس از «ساعت درست است» تجمیع خودکار ادامه یافت')
  assert.ok(!r5.consolidated.some((d) => d.day === today || d.day === tomorrow), 'امروز/آینده باز هم تجمیع نشد')

  // تیک خاموش ⇐ هیچ؛ روشن ⇐ اجرا (کلید فقط همین‌جاست؛ پیش‌فرض روشن از نبودِ کلید).
  sql.prepare('INSERT INTO "Setting"(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run('consolidation.auto', '0')
  const shiftD3 = rawShift(jalaliAddDays(today, -3), seller, 'سه‌پیش ۴-۱۱۱', 5, Date.now() - 3 * 86_400_000)
  seedInvoice(jalaliAddDays(today, -3), shiftD3, 911105, 100_000, Date.now() - 3 * 86_400_000)
  const r6 = await autoMod.autoConsolidateTick('test-tick-off')
  assert.equal(r6.skipped, 'tick-off', 'تیک خاموش ⇐ هیچ کاری')
  sql.prepare('UPDATE "Setting" SET value=? WHERE key=?').run('1', 'consolidation.auto')
  const r7 = await autoMod.autoConsolidateTick('test-tick-on')
  assert.ok(r7.consolidated.some((d) => d.day === jalaliAddDays(today, -3)), 'با تیک روشن اجرا شد')

  closeAllOpen()
})

test('۴-۱۱۱ ب — پس از اجرا: فروش امروز و فروش با تاریخ دیروز بی‌رمز ثبت می‌شود', async () => {
  closeAllOpen()
  await shiftService.ensureCurrent() // نشست امروز
  const invToday = await salesService.create({
    userId: seller,
    deductInventory: false,
    lines: line(1),
    payments: pay(500_000),
    saleRequestIdempotencyKey: key('sale-today')
  })
  assert.ok(invToday?.id > 0, 'فروش امروز بدون رمز مدیر ثبت شد')

  const invYday = await salesService.create({
    userId: seller,
    deductInventory: false,
    issuedAtJalali: yesterday,
    lines: line(1),
    payments: pay(500_000),
    saleRequestIdempotencyKey: key('sale-yday')
  })
  assert.ok(invYday?.id > 0, 'فروش با تاریخ دیروز (روز بستهٔ تجمیع‌شده) بی‌رمز ثبت شد')
  closeAllOpen()
})

test('۴-۱۱۱ ب — عمدهٔ دیروز: ثبت بی‌رمز + نشانهٔ قفل + سابقهٔ «بی رمز، قاعدهٔ مالک» + پیام؛ اجرای بعد ⇐ سند دوم', async () => {
  closeAllOpen()
  // نشانهٔ قفل همان روز (خط زرد صفحه از همین state می‌آید).
  const stLock = await periodLockService.status({ atJalali: yesterday })
  assert.equal(stLock.locked, true, 'روز تجمیع‌شده قفل است (خط زرد)')
  assert.equal(stLock.enforced, true, 'سیاست قفل روشن است')
  assert.ok(stLock.reasons.length > 0, 'دلیل قفل برای نمایش هست')

  // عمده با تاریخ دیروز، بی رمز.
  const w = await salesService.create({
    userId: seller,
    deductInventory: false,
    issuedAtJalali: yesterday,
    orderType: 'WHOLESALE',
    lines: line(2),
    payments: pay(1_000_000),
    saleRequestIdempotencyKey: key('wholesale-yday')
  })
  assert.ok(w?.id > 0, 'فاکتور عمدهٔ دیروز بی‌رمز ثبت شد')

  const ov = sql.prepare('SELECT * FROM "AuditLog" WHERE action=? ORDER BY id DESC LIMIT 1').get('CLOSED_PERIOD_OVERRIDE')
  assert.ok(ov, 'ردیف سابقه ثبت شد')
  assert.match(String(ov.note), /بی رمز، قاعدهٔ مالک/, 'برچسب «بی رمز، قاعدهٔ مالک»')
  const after = JSON.parse(ov.after || '{}')
  assert.equal(after.newDoc, true, 'نشانهٔ «سند تازه»')

  // پیام تلگرام/بله از همان ردیف سابقه.
  const { auditPageToEvents, emptyLookups } = await import('../../src/main/services/cloud/messenger/messengerEvents.ts')
  const events = auditPageToEvents(
    [{ id: ov.id, at: Number(ov.at), userId: ov.userId, action: ov.action, entity: ov.entity, entityId: ov.entityId, after: ov.after, note: ov.note }],
    { offsetHours: 3.5, threshold: 0, includeCustomerName: false, data: emptyLookups() },
    { closeShiftIds: [] }
  )
  assert.ok(events.length >= 1, 'پیامی برای این ثبت رفت')
  const blob = JSON.stringify(events)
  assert.ok(/بی رمز|ثبت شد/.test(blob), 'متن پیام نشانهٔ ثبت/بی‌رمز دارد')

  // اجرای بعد: سند دوم همان روز هم تجمیع می‌شود (تجمیع دوبارهٔ روز با سند تازه).
  const before = sql.prepare('SELECT COUNT(*) c FROM "Consolidation" WHERE dayJalali=?').get(yesterday).c
  const r = await autoMod.autoConsolidateTick('second-doc')
  const afterCount = sql.prepare('SELECT COUNT(*) c FROM "Consolidation" WHERE dayJalali=?').get(yesterday).c
  assert.ok(r.consolidated.some((d) => d.day === yesterday), 'سند تازهٔ دیروز تجمیع شد')
  assert.ok(afterCount > before, 'تجمیع دوبارهٔ همان روز با سند دوم ثبت شد')
  closeAllOpen()
})

test('۴-۱۱۱ ب — ویرایش فاکتور تجمیع‌شده همچنان رد می‌شود؛ قفل‌های موجود دست نمی‌خورند', async () => {
  closeAllOpen()
  const done = sql.prepare('SELECT id, issuedAt FROM "SaleInvoice" WHERE issuedAtJalali=? AND consolidationId IS NOT NULL ORDER BY id LIMIT 1').get(yesterday)
  assert.ok(done?.id, 'فاکتور تجمیع‌شده برای سنجش ویرایش هست')

  // همان مسیر ویرایش (update ⇒ preverify/assertOpen دوره) بدون رمز مدیر.
  await assert.rejects(
    () => salesService.update({
      id: done.id,
      userId: seller,
      deductInventory: false,
      lines: line(1),
      payments: pay(500_000),
      saleRequestIdempotencyKey: key('edit-consolidated')
    }),
    (e) => /تجمیع|بسته|رمز مدیر/.test(String(e?.message ?? e)),
    'ویرایش تجمیع‌شده رد شد'
  )

  // قفل خودِ روز هم همچنان سر جایش است (preverify همان دروازهٔ ویرایش/پرداخت).
  await assert.rejects(
    () => periodLockService.preverify({ at: new Date(done.issuedAt), what: 'ویرایش فاکتور' }),
    /تجمیع|بسته|رمز مدیر/,
    'preverify روز تجمیع‌شده رد می‌کند'
  )

  closeAllOpen()
})
