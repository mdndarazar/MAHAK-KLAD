/**
 * ۴-۱۵۷ — نشست دیروزِ «شمرده‌نشده» که امروز شمرده می‌شود.
 *  الف) شمارش دیرهنگام نشست بسته‌شده (حتی با انتخاب نشست) رد می‌شود؛ شیفت امروز دست‌نخورده است.
 *  ب) شمارش با انتخاب «بازه دیروز» (بدون انتخاب شیفت) ⇒ نباید به شیفت امروز منسوب شود،
 *      نباید شیفت امروز را ببندد، و خط زرد باید بیفتد (نشست دیروز شمرده شده).
 *  ج) در هر حال، بنر/یادآوری مانع فروش امروز نشود (فروش امروز ثبت می‌شود).
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-157-stale-uncounted-late-count.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-157-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { shiftService } = await import('../../src/main/services/ShiftService.ts')
const { cashboxService } = await import('../../src/main/services/CashboxService.ts')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { jalaliToday, jalaliAddDays } = await import('@shared/jalali')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db

const manager = seed.user('مدیر ۴-۱۵۷')
const seller = seed.user('فروشنده ۴-۱۵۷')
sql.prepare('UPDATE "User" SET role=? WHERE id=?').run('CASHIER', seller)
sql.prepare('UPDATE "User" SET role=? WHERE id=?').run('MANAGER', manager)

const today = jalaliToday()
const yesterday = jalaliAddDays(today, -1)
const twoDaysAgo = jalaliAddDays(today, -2)

const category = seed.category('دسته ۴-۱۵۷')
const product = seed.product('کالای ۴-۱۵۷', category)
const variant = seed.variant(product, 'M')
sql.prepare('UPDATE "ProductVariant" SET salePrice=?, stock=? WHERE id=?').run(1000, 999, variant)
const cash = seed.insert('PaymentMethod', { key: 'B157-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })

const closeAllOpen = () => sql.prepare('UPDATE "Shift" SET closedAt = ? WHERE closedAt IS NULL').run(Date.now())
const shiftRow = (id) => sql.prepare('SELECT * FROM "Shift" WHERE id = ?').get(id)
const sessionsOf = (shiftId) => sql.prepare('SELECT * FROM "CashSession" WHERE shiftId = ? ORDER BY id').all(shiftId)
const openShifts = () => sql.prepare('SELECT id, dayJalali FROM "Shift" WHERE closedAt IS NULL').all()

function rawShift(dayJalali, name, number, openedAt) {
  return seed.insert('Shift', { name, number, sessionSeq: number, dayJalali, openedAt, userId: seller })
}
function saleIn(shiftId, at, amount) {
  const inv = seed.insert('SaleInvoice', {
    receiptNo: Math.floor(Math.random() * 1e9),
    issuedAtJalali: dayOf(at),
    issuedAt: at,
    shiftId,
    status: 'SETTLED',
    grandTotal: amount,
    paidTotal: amount
  })
  seed.insert('Payment', { invoiceId: inv, methodId: cash, amount, destination: 'CASH', createdAt: at, paidAt: at })
  return inv
}
function dayOf(ms) {
  return ms >= Date.now() - 3_600_000 ? today : yesterday
}
async function sellToday() {
  return salesService.create({
    userId: seller,
    deductInventory: false,
    lines: [{ variantId: variant, qty: 1, unitPrice: 1000, discount: 0, tax: 0 }],
    payments: [{ methodId: cash, amount: 1000, destination: 'CASH' }]
  })
}

/** وضعیت: نشست دیروز با فروش ۱٬۸۰۰٬۰۰۰ که بی‌شمارش بسته شده، و فروش امروز ثبت‌شده. */
async function setupStaleAndToday(staleDay, staleNumber) {
  closeAllOpen()
  const stale = rawShift(staleDay, `نشست ${staleNumber}`, staleNumber, Date.now() - 86_400_000)
  saleIn(stale, Date.now() - 86_400_000, 1_800_000)
  sql.prepare('UPDATE "Shift" SET closedAt = ?, note = ? WHERE id = ?').run(Date.now() - 3_600_000, 'بسته‌شده، شمرده‌نشده', stale)
  const sale = await sellToday() // روز تازه ⇒ شیفت امروز باز می‌شود
  assert.ok(sale?.id > 0, 'فروش امروز ثبت شد')
  const todayShift = openShifts().find((r) => r.dayJalali === today)
  assert.ok(todayShift, 'شیفت امروز باز است')
  return { stale, todayShift: todayShift.id }
}

test('۴-۱۵۷ الف — شمارش دیرهنگام نشست دیروز (با انتخاب نشست) رد می‌شود؛ شیفت امروز و یادآوری دست‌نخورده', async () => {
  const { stale, todayShift } = await setupStaleAndToday(yesterday, 5)
  await assert.rejects(
    () => cashboxService.close({ shiftId: stale, explicitShift: true, userId: manager, countedCash: 1_800_000, closeShift: false }),
    (e) => e?.code === 'SHIFT_CLOSED_UNCOUNTED'
  )
  assert.equal(sessionsOf(stale).length, 0, 'هیچ شمارشی برای دیروز ثبت نشد')
  assert.equal(sessionsOf(todayShift).length, 0, 'شیفت امروز شمرده نشده است')
  assert.equal(shiftRow(todayShift).closedAt, null, 'شیفت امروز باز مانده')
  assert.equal((await shiftService.status()).uncounted?.id, stale, 'یادآوری باقی است تا مدیر تکلیفش را روشن کند')
})

test('۴-۱۵۷ ب — شمارش با «بازه دیروز» بدون انتخاب نشست: رد می‌شود و به شیفت امروز منسوب نمی‌شود', async () => {
  const dayBefore = twoDaysAgo
  const { stale, todayShift } = await setupStaleAndToday(dayBefore, 6)
  sql.prepare('UPDATE "Shift" SET userId = ? WHERE id = ?').run(seller, todayShift)
  const sessionsBefore = sql.prepare('SELECT COUNT(*) AS n FROM "CashSession"').get().n
  await assert.rejects(
    () =>
      cashboxService.close({ shiftId: null, explicitShift: false, fromJalali: dayBefore, toJalali: dayBefore, userId: seller, countedCash: 1_800_000, closeShift: false }),
    (e) => e?.code === 'SHIFT_RANGE_MISMATCH' || e?.code === 'SHIFT_CLOSED_UNCOUNTED'
  )
  assert.equal(shiftRow(todayShift).closedAt, null, 'شیفت امروز بسته نشد')
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM "CashSession"').get().n, sessionsBefore, 'هیچ شمارشی ثبت نشد')
  assert.equal((await shiftService.status()).uncounted?.id, stale, 'یادآوری باقی است')
})

test('۴-۱۵۷ ج — یادآوری مانع فروش امروز نمی‌شود', async () => {
  closeAllOpen()
  const stale = rawShift(yesterday, 'نشست ۷', 7, Date.now() - 86_400_000)
  saleIn(stale, Date.now() - 86_400_000, 500_000)
  sql.prepare('UPDATE "Shift" SET closedAt = ?, note = ? WHERE id = ?').run(Date.now() - 3_600_000, 'بسته‌شده، شمرده‌نشده', stale)
  const sale = await sellToday()
  assert.ok(sale?.id > 0, 'فروش امروز بدون مانع ثبت شد')
  assert.ok((await shiftService.status()).uncounted, 'یادآوری هست')
})
