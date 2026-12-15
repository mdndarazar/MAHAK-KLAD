/**
 * طرح ۱۴۰۵ · موارد ۴-۱۰۲ و ۴-۱۰۳ — «نشست صندوق» فروش را قفل نکند و بستن خالیِ واقعی (معماری §21).
 *
 * ۴-۱۰۳ — شرط «بستن خالی»: فقط وقتی هیچ فاکتور، دریافت، برگشت یا گردش صندوقی
 * نباشد یادداشت لازم است؛ شیفتِ فقط‌وصول بی‌یادداشت بسته می‌شود.
 *
 * ۴-۱۰۲ (حالت بی‌حضانت):
 *  - الف) نشستِ خالیِ دیروز با نخستین کار روز تازه بی‌صدا بسته می‌شود (بی پیام).
 *  - ب) نشستِ دارای سندِ دیروز با نخستین فروشِ امروز «بی‌شمارش» بسته می‌شود؛ فروش
 *    بدون رمز مدیر ثبت می‌شود؛ خط زرد «نشست دیروز شمرده نشد» + پیام تلگرام/بله؛
 *    F10 بعدی توسط مدیر مجاز است و خط زرد با شمارش می‌افتد.
 *  - ج) تجمیع بدون کارمندِ نشست (پس از F10) انجام می‌شود؛ سیم‌کشی ipc از بازیگر
 *    اختیاری است (assertions ایستا روی ipc/index.ts).
 *  - د) در حضانت resolve هیچ‌کاری نمی‌کند.
 *  - مرز روز (۴-۱۷/۴-۱۸) در گروه دوم پوشش داشته و دست نمی‌خورد.
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-102-103-session-unblock.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-102-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { shiftService } = await import('../../src/main/services/ShiftService.ts')
const { cashboxService } = await import('../../src/main/services/CashboxService.ts')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { custodyService } = await import('../../src/main/services/CustodyService.ts')
const { jalaliToday, jalaliAddDays } = await import('@shared/jalali')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db

const manager = seed.user('مدیر ۴-۱۰۲')
const seller = seed.user('فروشنده ۴-۱۰۲')
const other = seed.user('فروشنده دیگر ۴-۱۰۲')
sql.prepare('UPDATE "User" SET role=? WHERE id IN (?,?)').run('CASHIER', seller, other)
sql.prepare('UPDATE "User" SET role=? WHERE id=?').run('MANAGER', manager)

const today = jalaliToday()
const yesterday = jalaliAddDays(today, -1)

const category = seed.category('دسته ۴-۱۰۲')
const product = seed.product('کالای ۴-۱۰۲', category)
const variant = seed.variant(product, 'M')
sql.prepare('UPDATE "ProductVariant" SET salePrice=?, stock=? WHERE id=?').run(1000, 999, variant)
const cash = seed.insert('PaymentMethod', { key: 'B102-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })

const rawShift = (dayJalali, userId, name, number = 1, openedAt = Date.now()) =>
  seed.insert('Shift', { name, number, sessionSeq: number, dayJalali, openedAt, userId })

const closeAllOpen = () => sql.prepare('UPDATE "Shift" SET closedAt = ? WHERE closedAt IS NULL').run(Date.now())
const shiftRow = (id) => sql.prepare('SELECT * FROM "Shift" WHERE id = ?').get(id)
const auditOf = (entityId) =>
  sql.prepare('SELECT * FROM "AuditLog" WHERE action = ? AND entityId = ? ORDER BY id DESC LIMIT 1').get('SHIFT_CLOSE', entityId)

async function sellToday(userId) {
  return salesService.create({
    userId,
    deductInventory: false,
    lines: [{ variantId: variant, qty: 1, unitPrice: 1000, discount: 0, tax: 0 }],
    payments: [{ methodId: cash, amount: 1000, destination: 'CASH' }]
  })
}

test('۴-۱۰۲ الف — نشست خالیِ دیروز با نخستین کار بی‌صدا بسته می‌شود؛ بی پیام', async () => {
  closeAllOpen()
  const stale = rawShift(yesterday, seller, 'خالی دیروز', 1, Date.now() - 86_400_000)
  await shiftService.ensureCurrent() // نخستین کار روز تازه
  const row = shiftRow(stale)
  assert.ok(row.closedAt != null, 'نشست خالی خودکار بسته شد')
  assert.equal(row.note, 'نشست خالی روز قبل خودکار بسته شد', 'یک خط سابقه')
  const audit = auditOf(stale)
  assert.ok(audit, 'سابقهٔ بستن ثبت شد')
  const after = JSON.parse(audit.after)
  assert.equal(after.autoClosedEmpty, true)
  // پیام تلگرام/بله ندارد
  const { auditPageToEvents, emptyLookups } = await import('../../src/main/services/cloud/messenger/messengerEvents.ts')
  const events = auditPageToEvents(
    [{ id: audit.id, at: Number(audit.at), userId: audit.userId, action: audit.action, entity: audit.entity, entityId: audit.entityId, after: audit.after, note: audit.note }],
    { offsetHours: 3.5, threshold: 0, includeCustomerName: false, data: emptyLookups() },
    { closeShiftIds: [] }
  )
  assert.equal(events.length, 0, 'نشست خالی پیام ندارد')
  const st = await shiftService.status()
  assert.notEqual(st.state, 'STALE', 'دیگر جامانده نیست')
  assert.equal(st.uncounted ?? null, null, 'خط زرد ندارد')
  closeAllOpen()
})

test('۴-۱۰۲ ب — نخستین فروشِ صبح بدون رمز ثبت می‌شود؛ شمرده‌نشده + خط زرد + پیام؛ F10 مدیر مجاز', async () => {
  closeAllOpen()
  const stale = rawShift(yesterday, seller, 'دارای فروش دیروز', 3, Date.now() - 86_400_000)
  const inv = seed.insert('SaleInvoice', {
    receiptNo: 910202,
    issuedAtJalali: yesterday,
    issuedAt: Date.now() - 86_400_000,
    shiftId: stale,
    status: 'SETTLED',
    grandTotal: 1_800_000,
    paidTotal: 1_800_000
  })
  // پرداخت نقدی همان فاکتور ⇒ نقد مورد انتظارِ نشست دیروز ۱٬۸۰۰٬۰۰۰ می‌شود
  seed.insert('Payment', { invoiceId: inv, methodId: cash, amount: 1_800_000, destination: 'CASH', createdAt: Date.now() - 86_400_000, paidAt: Date.now() - 86_400_000 })

  // نخستین کار روز تازه = ثبت فروش (همان مسیر currentId → ensureCurrent → resolve)
  const invoice = await sellToday(seller)
  assert.ok(invoice?.id > 0, 'فروش صبح بدون رمز مدیر ثبت شد')

  const row = shiftRow(stale)
  assert.ok(row.closedAt != null, 'نشست دیروز خودکار بسته شد')
  assert.equal(row.note, 'بسته‌شده، شمرده‌نشده', 'علامت شمرده‌نشده')

  const audit = auditOf(stale)
  const after = JSON.parse(audit.after)
  assert.equal(after.autoUncounted, true, 'سابقه: بسته‌شده، شمرده‌نشده')
  assert.equal(typeof after.expectedCash, 'number', 'نقد مورد انتظار همان فرمول بستن صندوق')

  // خط زرد در status
  const st = await shiftService.status()
  assert.ok(st.uncounted, 'uncounted در status هست')
  assert.equal(st.uncounted.id, stale)
  assert.equal(st.uncounted.dayJalali, yesterday)
  assert.equal(st.uncounted.userId, seller, 'شناسهٔ کارمند')
  assert.equal(st.uncounted.userName, 'فروشنده ۴-۱۰۲', 'نام کارمند')

  // پیام تلگرام/بله
  const { auditPageToEvents, emptyLookups } = await import('../../src/main/services/cloud/messenger/messengerEvents.ts')
  const events = auditPageToEvents(
    [{ id: audit.id, at: Number(audit.at), userId: audit.userId, action: audit.action, entity: audit.entity, entityId: audit.entityId, after: audit.after, note: audit.note }],
    { offsetHours: 3.5, threshold: 0, includeCustomerName: false, data: emptyLookups() },
    { closeShiftIds: [] }
  )
  assert.equal(events.length, 1)
  assert.ok(events[0].title.startsWith('⚠️ نشست دیروز شمرده نشد'), events[0].title)
  assert.equal(events[0].important, true)
  assert.ok(events[0].lines.some((l) => l.includes('نقد مورد انتظار')), 'نقد مورد انتظار در پیام هست')

  // ۴-۱۵۸ — شمارش دیرهنگام نشست بسته‌شده ممنوع است؛ حتی مدیر. تنها استثنا فرم نیمه‌شب (۰۰:۰۰–۰۰:۳۰) است.
  await assert.rejects(
    () => cashboxService.close({ shiftId: stale, explicitShift: true, userId: manager, countedCash: 1_800_000, closeShift: false }),
    (e) => e?.code === 'SHIFT_CLOSED_UNCOUNTED'
  )
  const st2 = await shiftService.status()
  assert.equal(st2.uncounted?.id, stale, 'خط زرد با شمارش دیرهنگام نمی‌افتد')

  // مالکیت نشستِ باز همچنان سخت‌گیرانه؛ نشستِ بسته فقط کارمند خودش یا مدیر
  await assert.rejects(
    () => shiftService.assertClosingActor({ id: stale, userId: seller, closedAt: row.closedAt }, other, 'بستن صندوق'),
    (err) => err.code === 'SHIFT_OWNERSHIP_REQUIRED'
  )
  assert.equal(await shiftService.assertClosingActor({ id: stale, userId: seller, closedAt: row.closedAt }, seller, 'بستن صندوق'), seller)
  assert.equal(await shiftService.assertClosingActor({ id: stale, userId: seller, closedAt: row.closedAt }, manager, 'بستن صندوق'), manager, 'مدیر برای نشست بسته مجاز است')
  closeAllOpen()
})

test('۴-۱۰۲ ج — تجمیع بدون کارمندِ نشست انجام می‌شود؛ ipc با بازیگر اختیاری سیم‌کشی شده', async () => {
  closeAllOpen()
  await shiftService.ensureCurrent(undefined, { userId: seller })
  await sellToday(seller)
  closeAllOpen() // مثل پس از F10: نشستی باز نیست
  const finalized = await cashboxService.finalize({ fromJalali: today, toJalali: today, dayJalali: today, userId: null })
  assert.ok(finalized.consolidation?.id > 0 || finalized.retryNoOp === true, 'تجمیع بدون نشستِ کارمند ثبت شد')

  // سیم‌کشی ایستای ipc (همان چیزی که رندرر از آن عبور می‌کند)
  const ipc = readFileSync(resolve('src/main/ipc/index.ts'), 'utf8')
  assert.ok(ipc.includes('shiftService.resolveStaleSession()'), 'withSessionActor نشست جامانده را resolve می‌کند')
  assert.ok(ipc.includes("withCustodyFenceOrOptionalActor(p ?? {}, 'نهایی کردن تجمیع')"), 'تجمیع با بازیگر اختیاری')
  assert.ok(ipc.includes("withCustodyFenceOrOptionalActor(p ?? { days: [] }, 'نهایی کردن تجمیع چند روز')"), 'تجمیع چند روز با بازیگر اختیاری')
  const cardStart = ipc.indexOf('async function cardTransferActor')
  const cardEnd = ipc.indexOf('async function', cardStart + 10)
  const cardBody = ipc.slice(cardStart, cardEnd)
  assert.ok(cardBody.includes('withCustodyFenceOrOptionalActor'), 'کارت‌به‌کارت با بازیگر اختیاری')
  assert.ok(!cardBody.includes('withSessionActor('), 'کارت‌به‌کارت دیگر به نشست وابسته نیست')
  closeAllOpen()
})

test('۴-۱۰۲ د — در حضانت resolve هیچ‌کاری نمی‌کند', async () => {
  closeAllOpen()
  await custodyService.setPin({ userId: manager, newPassword: 'Manager4102!', currentPassword: '1111' })
  await custodyService.setConfig({ config: { enabled: true }, managerUserId: manager, managerPassword: 'Manager4102!' })
  try {
    const stale = rawShift(yesterday, seller, 'جامانده در حضانت')
    const resolved = await shiftService.resolveStaleSession()
    assert.equal(resolved, null, 'در حضانت بسته نمی‌شود')
    assert.equal(shiftRow(stale).closedAt, null, 'نشست جامانده دست‌نخورده ماند')
  } finally {
    closeAllOpen()
    await custodyService.setConfig({ config: { enabled: false }, managerUserId: manager, managerPassword: 'Manager4102!' })
  }
})

test('۴-۱۰۳ — شیفت واقعاً خالی با متن تازه رد می‌شود؛ فقط‌وصول بی‌یادداشت بسته می‌شود', async () => {
  // واقعاً خالی
  const emptyShift = rawShift(today, seller, 'خالی ۴-۱۰۳')
  await assert.rejects(
    () => cashboxService.close({ shiftId: emptyShift, explicitShift: true, userId: seller, countedCash: 0, closeShift: false }),
    (err) => {
      assert.equal(
        err.message,
        'این نشست هیچ فاکتور، دریافت، برگشت یا گردش صندوقی ندارد؛ اگر آگاهانه بستن خالی ثبت می‌کنید، یادداشت بنویسید.'
      )
      return true
    },
    'خالیِ واقعی بدون یادداشت رد می‌شود'
  )
  const withNote = await cashboxService.close({
    shiftId: emptyShift,
    explicitShift: true,
    userId: seller,
    countedCash: 0,
    note: 'آگاهانه خالی',
    closeShift: false
  })
  assert.ok(withNote.session.id > 0, 'با یادداشت ثبت می‌شود')
  closeAllOpen()

  // فقط‌وصول: فاکتورِ روزِ قبل + پرداختِ ثبت‌شده در بازهٔ نشست امروز
  const paidShift = rawShift(today, seller, 'وصولی ۴-۱۰۳', 2)
  const invoice = seed.insert('SaleInvoice', {
    receiptNo: 910201,
    issuedAtJalali: yesterday,
    issuedAt: Date.now() - 86_400_000,
    status: 'SETTLED',
    grandTotal: 600_000,
    paidTotal: 600_000
  })
  seed.insert('Payment', { invoiceId: invoice, methodId: cash, amount: 600_000, createdAt: Date.now(), paidAt: Date.now() })
  const closed = await cashboxService.close({
    shiftId: paidShift,
    explicitShift: true,
    userId: seller,
    countedCash: 600_000,
    closeShift: false
  })
  assert.ok(closed.session.id > 0, 'شیفتِ فقط‌وصول بدون یادداشت بسته می‌شود')
  closeAllOpen()
})
