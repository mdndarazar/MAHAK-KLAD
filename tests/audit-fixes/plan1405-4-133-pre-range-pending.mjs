/**
 * طرح ۱۴۰۵ · مورد ۴-۱۳۳ — «روز تجمیع‌نشدهٔ پیش از بازه» در صفحهٔ «تجمیع و انتقال».
 *
 *  - کانال امروز (`consolidation:days`) برای یک سال پیش تا روز پیش از «از تاریخ»
 *    همان روزهای تجمیع‌نشده را برمی‌گرداند (همان چیزی که خط زرد صفحه می‌خواند).
 *  - صفحه: خط «N روز تجمیع‌نشده پیش از این بازه: <تاریخ>» + دکمهٔ «نمایش» که بازه را
 *    از همان روز می‌گذارد. `CashboxService.ts` (پروندهٔ ثابت) دست نمی‌خورد.
 *  - ابزار سال کانال را می‌سنجد نه صفحه را ⇒ یافتهٔ `PREVIOUS_MONTH_PENDING_HIDDEN`
 *    آن می‌ماند (۰ تفاوت).
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-133-pre-range-pending.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-133-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { cashboxService } = await import('../../src/main/services/CashboxService.ts')
const { jalaliToday, jalaliMonthStart, jalaliAddDays, jalaliStartOfDay } = await import('@shared/jalali')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db

const manager = seed.user('مدیر ۴-۱۳۳')
const seller = seed.user('فروشنده ۴-۱۳۳')
sql.prepare('UPDATE "User" SET role=? WHERE id=?').run('MANAGER', manager)

const today = jalaliToday()
const monthStart = jalaliMonthStart()
const category = seed.category('دسته ۴-۱۳۳')
const product = seed.product('کالای ۴-۱۳۳', category)
const variant = seed.variant(product, 'M')
sql.prepare('UPDATE "ProductVariant" SET salePrice=?, stock=? WHERE id=?').run(400_000, 999, variant)
const cash = seed.insert('PaymentMethod', { key: 'B133-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })

/** روز تجمیع‌نشدهٔ «پیش از بازه» (ماه قبل) — درست مثل آزمون مالک با عوض کردن ماه. */
const pendingDay = jalaliAddDays(monthStart, -5)
assert.ok(pendingDay < monthStart, 'روز نمونه قبل از اول ماه است')

const shift = seed.insert('Shift', {
  name: 'ماه قبل ۴-۱۳۳',
  number: 1,
  sessionSeq: 1,
  dayJalali: pendingDay,
  openedAt: Date.now() - 30 * 86_400_000,
  userId: seller
})
const inv = seed.insert('SaleInvoice', {
  receiptNo: 913301,
  issuedAtJalali: pendingDay,
  issuedAt: jalaliStartOfDay(pendingDay).getTime() + 12 * 3_600_000,
  shiftId: shift,
  status: 'SETTLED',
  grandTotal: 400_000,
  paidTotal: 400_000
})
seed.insert('Payment', {
  invoiceId: inv,
  methodId: cash,
  amount: 400_000,
  destination: 'CASH',
  createdAt: Date.now() - 30 * 86_400_000,
  paidAt: Date.now() - 30 * 86_400_000
})

test('۴-۱۳۳ — کانال consolidation:days برای بازهٔ پیش از «از تاریخ» روز تجمیع‌نشده را برمی‌گرداند', async () => {
  // بازهٔ صفحه (از اول ماه) روز ما را نمی‌بیند — همان چیزی که خط زرد باید جبران کند.
  const main = await cashboxService.days({ fromJalali: monthStart, toJalali: today })
  assert.ok(!main.days.some((d) => d.dayJalali === pendingDay && d.pendingInvoiceCount > 0), 'بازهٔ پیش‌فرض روز قبل از ماه را ندارد')

  // نگاهِ خط زرد: یک سال پیش تا روز پیش از «از تاریخ» — همان کانال، بدون تغییر سرویس.
  const early = await cashboxService.days({
    fromJalali: jalaliAddDays(monthStart, -365),
    toJalali: jalaliAddDays(monthStart, -1)
  })
  const pend = early.days
    .filter((d) => d.pendingInvoiceCount > 0)
    .sort((a, b) => String(a.dayJalali).localeCompare(String(b.dayJalali)))
  assert.ok(pend.length >= 1, 'روز تجمیع‌نشدهٔ پیش از بازه دیده می‌شود')
  // همان محاسبهٔ صفحه: شمارش + تاریخ نخستین روز.
  const view = { count: pend.length, earliest: pend[0].dayJalali }
  assert.equal(view.earliest, pendingDay, 'نخستین روز همان روز نمونه است')
  assert.ok(view.count >= 1, 'شمار روزها برای متن خط هست')
})

test('۴-۱۳۳ — صفحه: خط «روز تجمیع‌نشده پیش از این بازه» و دکمهٔ «نمایش» با همان محاسبه', () => {
  const src = readFileSync(new URL('../../src/renderer/src/pages/Consolidation.tsx', import.meta.url), 'utf8')
  // نگاه یک‌ساله به روز پیش از «از تاریخ» (همان کانال).
  assert.match(src, /jalaliAddDays\(fromJalali, -365\)/, 'نگاه یک سال پیش')
  assert.match(src, /jalaliAddDays\(fromJalali, -1\)/, 'تا روز پیش از بازه')
  assert.match(src, /setBeforeRange\(/, 'وضعیت خط زرد نگه داشته می‌شود')
  // متن خط + دکمه.
  assert.match(src, /روز تجمیع‌نشده پیش از این بازه/, 'متن خط')
  assert.match(src, /pickRange\(beforeRange\.earliest, to\)/, '«نمایش» بازه را از همان روز می‌گذارد')
  assert.match(src, />[\s\n]+نمایش[\s\n]+<\/button>/, 'دکمهٔ نمایش')
  // CashboxService دست نخورده برای این بند: پرسش فقط از همان کانال امروز است.
  const cashbox = readFileSync(new URL('../../src/main/services/CashboxService.ts', import.meta.url), 'utf8')
  assert.equal(/۴-۱۳۳/.test(cashbox), false, 'CashboxService برای ۴-۱۳۳ دست نمی‌خورد')
})
