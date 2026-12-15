/**
 * ۴-۱۵۸ — فرم شمارش نیمه‌شب (۰۰:۰۰ تا ۰۰:۳۰) تنها استثنای شمارش روز قبل است.
 *  الف) اگر فروشنده در فرم نیمه‌شب شمارش روز قبل را ثبت کند، نشست آن روز نباید بعداً
 *      «بسته‌شده، شمرده‌نشده» شود و خط زرد نباید بیفتد (روز شمرده شده است).
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-158-midnight-count-stale-shift.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-158-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { shiftService } = await import('../../src/main/services/ShiftService.ts')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { midnightCloseService, midnightCloseInternals } = await import('../../src/main/services/MidnightCloseService.ts')
const { jalaliToday, jalaliAddDays } = await import('@shared/jalali')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db

const seller = seed.user('فروشنده ۴-۱۵۸')
sql.prepare('UPDATE "User" SET role=? WHERE id=?').run('CASHIER', seller)
const category = seed.category('دسته ۴-۱۵۸')
const product = seed.product('کالای ۴-۱۵۸', category)
const variant = seed.variant(product, 'M')
sql.prepare('UPDATE "ProductVariant" SET salePrice=?, stock=? WHERE id=?').run(1000, 999, variant)
const cash = seed.insert('PaymentMethod', { key: 'B158-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })

const today = jalaliToday()
const yesterday = jalaliAddDays(today, -1)

test('۴-۱۵۸ الف — شمارش فرم نیمه‌شب روز قبل، نشست آن روز را «شمرده‌نشده» نمی‌کند', async () => {
  sql.prepare('UPDATE "Shift" SET closedAt = ? WHERE closedAt IS NULL').run(Date.now())
  const { dayKeyAt, shiftDayKey } = midnightCloseInternals
  const now = new Date()
  const windowNow = new Date(Date.now())
  // فرم نیمه‌شب را در پنجرهٔ ۰۰:۰۰ تا ۰۰:۳۰ امروز (به وقت تهران) فرض می‌کنیم
  const startOfToday = new Date(new Date(`${dayKeyAt(now)}T00:00:00+03:30`).getTime())
  const formNow = new Date(startOfToday.getTime() + 10 * 60_000)
  const yesterdayKey = shiftDayKey(dayKeyAt(formNow), -1)
  seed.setting('custody.midnight-close.install-day.v1', yesterdayKey)

  const stale = seed.insert('Shift', { name: 'نشست دیروز', number: 1, sessionSeq: 1, dayJalali: yesterday, openedAt: Date.now() - 86_400_000, userId: seller })
  const inv = seed.insert('SaleInvoice', { receiptNo: 158001, issuedAtJalali: yesterday, issuedAt: Date.now() - 86_400_000, shiftId: stale, status: 'SETTLED', grandTotal: 1_800_000, paidTotal: 1_800_000 })
  seed.insert('Payment', { invoiceId: inv, methodId: cash, amount: 1_800_000, destination: 'CASH', createdAt: Date.now() - 86_400_000, paidAt: Date.now() - 86_400_000 })

  const st = await midnightCloseService.status(formNow)
  assert.equal(st.open, true, 'پنجرهٔ فرم نیمه‌شب باز است')
  await midnightCloseService.submit(1_800_000, formNow)

  // نخستین فروش روز تازه: نشست دیروز خودکار بسته می‌شود
  await salesService.create({
    userId: seller,
    deductInventory: false,
    lines: [{ variantId: variant, qty: 1, unitPrice: 1000, discount: 0, tax: 0 }],
    payments: [{ methodId: cash, amount: 1000, destination: 'CASH' }]
  })
  const row = sql.prepare('SELECT * FROM "Shift" WHERE id = ?').get(stale)
  assert.notEqual(row.note, 'بسته‌شده، شمرده‌نشده', 'روزی که در فرم نیمه‌شب شمرده شد، شمرده‌نشده نیست')
  assert.equal((await shiftService.status()).uncounted ?? null, null, 'خط زرد نمی‌افتد')
  void windowNow
})
