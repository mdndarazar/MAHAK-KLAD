/**
 * یادآوری نسیه/چک — دفتر آزمون ۴-۸۳: قاعدهٔ تازهٔ «یک چیپ برای هر مورد»
 * (به جای «سه شیفت اول، بعد هفتگی»، به خواست مالک).
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/fix-s198-debt-cheque-reminder.mjs
 */
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-s198-debt-rem-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
process.env.HARNESS_BIGINT = '1'

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { debtReminderService, chipHidden } = await import('../../src/main/services/DebtReminderService.ts')
const { toJalaliDate, jalaliAddDays } = await import('@shared/jalali')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const today = toJalaliDate(new Date())
const yesterday = jalaliAddDays(today, -1)

let ok = 0
let bad = 0
const eq = (label, got, want) => {
  if (got === want) { ok++; console.log(`  ✓ ${label}`) }
  else { bad++; console.log(`  ✗ ${label} · دریافت ${JSON.stringify(got)} · انتظار ${JSON.stringify(want)}`) }
}

const userId = seed.user('کارمند یادآوری')
const cat = seed.category('پوشاک')
const product = seed.product('کت', cat)
const cashMethodId = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
seed.insert('PaymentMethod', { key: 'CHEQUE', label: 'چک', kind: 'CUSTOM', isActive: 1, sortOrder: 90 })
const variantId = seed.variant(product, 'سایز ۱')
sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ? WHERE id = ?').run(1_000_000, variantId)
const shiftId = seed.insert('Shift', { name: 'شیفت اول', number: 1, dayJalali: today, openedAt: Date.now() - 3600_000, userId })
const newSale = () => salesService.create({
  debtor: { firstName: 'مشتری', lastName: 'تستی', phone: '09120000000' },
  userId, shiftId,
  lines: [{ variantId, qty: 1, unitPrice: 1_000_000, discount: 0, tax: 0 }],
  payments: []
})
const backdate = (id, day) =>
  sql.prepare('UPDATE "SaleInvoice" SET issuedAtJalali = ?, issuedAt = ? WHERE id = ?')
    .run(day, Date.now() - 86400_000, id)

console.log('\n۰) قاعدهٔ نمایشِ تازه (هر چیپ جدا)')
{
  const now = new Date()
  eq('بدون بستن ⇐ نشان بده', chipHidden(undefined, 1, now, 4), false)
  eq('همان شیفت، کمتر از ۴ ساعت ⇐ پنهان', chipHidden({ key: 'k', shiftId: 7, at: now.getTime() - 60_000 }, 7, now, 4), true)
  eq('همان شیفت، ۴ ساعت گذشته ⇐ دوباره', chipHidden({ key: 'k', shiftId: 7, at: now.getTime() - 4 * 3600_000 - 1 }, 7, now, 4), false)
  eq('شیفتِ بعد ⇐ همان لحظه دوباره', chipHidden({ key: 'k', shiftId: 7, at: now.getTime() - 60_000 }, 8, now, 4), false)
}

console.log('\n۱) نسیهٔ دیروز پرداخت‌نشده → چیپ؛ ✕ همان مورد را می‌بندد')
{
  const sale = await newSale()
  backdate(sale.id, yesterday)
  const key = `nasiyeh:${sale.id}`
  let due = await debtReminderService.due()
  eq('نسیه شمرده شد', due.items.some((i) => i.key === key), true)
  eq('چیپ متنِ موعد دارد', (due.items.find((i) => i.key === key)?.text ?? '').includes(`موعد ${today}`), true)
  due = await debtReminderService.dismiss({ itemKey: key, userId })
  eq('بعد از ✕ در همان شیفت پنهان است', due.items.some((i) => i.key === key), false)
}

console.log('\n۲) چک سررسید → چیپ چک؛ پاس شد → می‌رود')
{
  const sale = await newSale()
  backdate(sale.id, yesterday)
  await salesService.addPayment({
    invoiceId: sale.id, amount: 1_000_000, kind: 'CHEQUE', dueDateJalali: yesterday, userId
  })
  let due = await debtReminderService.due()
  eq('چک سررسیدشده چیپ دارد', due.items.some((i) => i.kind === 'chequePending'), true)
  const payId = sql.prepare('SELECT id FROM "Payment" WHERE invoiceId = ? AND kind = ?').get(sale.id, 'CHEQUE').id
  sql.prepare('UPDATE "Payment" SET chequeStatus = ?, clearedAt = ? WHERE id = ?').run('CLEARED', Date.now(), payId)
  due = await debtReminderService.due()
  eq('چک پاس‌شده دیگر چیپ ندارد', due.items.some((i) => i.key === `cheque-pending:${payId}`), false)
}

console.log('\n۳) قاعدهٔ کهنه حذف شد و ساعت تکرار از تنظیمات است')
{
  const service = readFileSync('src/main/services/DebtReminderService.ts', 'utf8')
  eq('decideDebtReminderShow / FIRST_SHIFTS دیگر نیست', service.includes('decideDebtReminderShow') || service.includes('FIRST_SHIFTS'), false)
  eq('چیپ‌ها با AuditLog و DEBT_DUE_SET موعد می‌گیرند', service.includes('DEBT_DUE_SET'), true)
  seed.setting('debtReminder.repeatHours', '3')
  eq('ساعت تکرار از تنظیمات خوانده می‌شود', (await debtReminderService.due()).hours, 3)
  sql.prepare('DELETE FROM "Setting" WHERE key = ?').run('debtReminder.repeatHours')
  eq('بدون تنظیم ⇐ پیش‌فرض ۴', (await debtReminderService.due()).hours, 4)
}

console.log(`\nنتیجه: ${ok} موفق · ${bad} ناموفق`)
if (bad) process.exit(1)
