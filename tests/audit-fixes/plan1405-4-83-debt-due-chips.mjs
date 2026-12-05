/**
 * دفتر آزمون ۴-۸۳ — «موعد پرداخت» نسیه و چیپ‌های یادآوری (قاعدهٔ تازه).
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-83-debt-due-chips.mjs
 *
 * پوشش: موعد در AuditLog (تاریخچه، پاک کردن، ردِ تاریخ خراب، بی رمز) ·
 * پیش‌فرض از روز بعد · دکمه‌های ۱ هفته/۲ هفته/۱ ماه · چیپ نسیه فقط برای بخشِ
 * پوشیده‌نشدهٔ مانده · چک در جریانِ سررسیدشده/پاس/برگشتی · ✕ با شیفت یا ساعت ·
 * ۵ مورد ⇐ ۴ چیپ و «+۱ مورد دیگر» · قفل «نسیه» و نام بدهکار · ساعت تکرار ·
 * فروش تکی و عمده یکسان · بی‌تغییریِ پول.
 */
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-483-debt-due-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
process.env.HARNESS_BIGINT = '1'

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { debtReminderService, chipHidden, effectiveDue } = await import('../../src/main/services/DebtReminderService.ts')
const { toJalaliDate, jalaliAddDays, jalaliAddMonths, money } = await import('@shared/jalali')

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
const throws = async (label, fn, needle) => {
  try {
    await fn()
    bad++; console.log(`  ✗ ${label} · خطا پرتاب نشد`)
  } catch (e) {
    if (String(e?.message ?? e).includes(needle)) { ok++; console.log(`  ✓ ${label}`) }
    else { bad++; console.log(`  ✗ ${label} · پیام ${JSON.stringify(String(e?.message ?? e))} شامل ${JSON.stringify(needle)} نبود`) }
  }
}

const userId = seed.user('کارمند موعد')
const cat = seed.category('پوشاک')
const product = seed.product('کت', cat)
const variantId = seed.variant(product, 'سایز ۱')
sql.prepare('UPDATE "ProductVariant" SET stock = 200, salePrice = ? WHERE id = ?').run(1_000_000, variantId)
const cashMethodId = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
seed.insert('PaymentMethod', { key: 'CHEQUE', label: 'چک', kind: 'CUSTOM', isActive: 1, sortOrder: 90 })
const cashPay = (invoiceId, amount) => salesService.addPayment({ invoiceId, amount, kind: 'CASH', methodId: cashMethodId, destination: 'CASH', userId })
const shiftId = seed.insert('Shift', { name: 'شیفت اول', number: 1, dayJalali: today, openedAt: Date.now() - 3600_000, userId })

const openShiftId = () => sql.prepare('SELECT id FROM "Shift" WHERE closedAt IS NULL ORDER BY id DESC LIMIT 1').get()?.id ?? shiftId
const newSale = async (qty = 1) => salesService.create({
  debtor: { firstName: 'مریم', lastName: 'رضایی', phone: '09124440001' },
  userId, shiftId: openShiftId(),
  lines: [{ variantId, qty, unitPrice: 1_000_000, discount: 0, tax: 0 }],
  payments: []
})
const backdate = (id, day) =>
  sql.prepare('UPDATE "SaleInvoice" SET issuedAtJalali = ?, issuedAt = ? WHERE id = ?')
    .run(day, Date.now() - 86400_000, id)
const chip = async (view, prefix) => view.items.find((i) => i.key.startsWith(prefix)) ?? null

console.log('\n۰) قاعده‌های خالص: موعد مؤثر و ✕')
{
  eq('بدون موعد ثبت‌شده ⇐ روز بعدِ صدور', effectiveDue(yesterday, null), today)
  eq('موعد ثبت‌شده همان است', effectiveDue(yesterday, '1406/02/10'), '1406/02/10')
  eq('بدون تاریخ صدور و بدون موعد ⇐ هیچ', effectiveDue(null, null), null)
  const now = new Date()
  eq('بدون بستن ⇐ دیده می‌شود', chipHidden(undefined, 1, now, 4), false)
  eq('همان شیفت و کمتر از ۴ ساعت ⇐ پنهان', chipHidden({ key: 'k', shiftId: 1, at: now.getTime() - 3600_000 }, 1, now, 4), true)
  eq('همان شیفت و ۵ ساعت گذشته ⇐ دوباره', chipHidden({ key: 'k', shiftId: 1, at: now.getTime() - 5 * 3600_000 }, 1, now, 4), false)
  eq('شیفتِ بعد ⇐ همان لحظه دوباره', chipHidden({ key: 'k', shiftId: 1, at: now.getTime() - 60_000 }, 2, now, 4), false)
}

console.log('\n۱) موعد: نوشتن، خواندن، تاریخچه و ردِ تاریخ خراب')
{
  const sale = await newSale()
  backdate(sale.id, yesterday)
  eq('بدون ردیف ⇐ موعد ثبت‌شده نیست', (await debtReminderService.getDue(sale.id)).dueJalali, null)
  const saved = await debtReminderService.setDue({ invoiceId: sale.id, dueJalali: '1406/01/20', userId })
  eq('موعد ذخیره شد', saved.dueJalali, '1406/01/20')
  eq('خواندن همان موعد را می‌دهد', (await debtReminderService.getDue(sale.id)).dueJalali, '1406/01/20')
  const rows = () => sql.prepare("SELECT * FROM \"AuditLog\" WHERE action = 'DEBT_DUE_SET' AND entityId = ? ORDER BY id").all(sale.id)
  eq('یک ردیف سابقه با کاربر نشست', rows().length, 1)
  eq('کاربر همان کارمند است', String(rows()[0].userId), String(userId))
  eq('بعدِ ردیف همان موعد را دارد', JSON.parse(rows()[0].after).dueJalali, '1406/01/20')
  await debtReminderService.setDue({ invoiceId: sale.id, dueJalali: '1406/02/05', userId })
  eq('عوض کردن ردیف دوم می‌سازد (تاریخچه می‌ماند)', rows().length, 2)
  eq('اولین موعد در before می‌ماند', JSON.parse(rows()[1].before).dueJalali, '1406/01/20')
  await debtReminderService.setDue({ invoiceId: sale.id, dueJalali: null, userId })
  eq('حذف موعد ⇐ بعدِ ردیف سوم null', JSON.parse(rows()[2].after).dueJalali, null)
  await throws('تاریخ خراب رد می‌شود', () => debtReminderService.setDue({ invoiceId: sale.id, dueJalali: '1406/99/99', userId }), 'تاریخ شمسی')
  await throws('فاکتور ناموجود رد می‌شود', () => debtReminderService.setDue({ invoiceId: 99999999, dueJalali: today, userId }), 'پیدا نشد')
  const inv = sql.prepare('SELECT grandTotal, paidTotal FROM "SaleInvoice" WHERE id = ?').get(sale.id)
  const payCount = sql.prepare('SELECT COUNT(*) c FROM "Payment" WHERE invoiceId = ?').get(sale.id).c
  eq('پول فاکتور دست نخورد (grand)', String(inv.grandTotal), String(1_000_000))
  eq('پول فاکتور دست نخورد (paid)', String(inv.paidTotal), String(0))
  eq('هیچ پرداختی ساخته نشد', String(payCount), '0')
}

console.log('\n۲) چیپ نسیه: پیش‌فرض از روز بعد، موعد آینده، پرداخت کامل و موعد تازه')
{
  // فاکتور امروزی: پیش‌فرض موعد فرداست ⇐ امروز چیپ ندارد
  const todaySale = await newSale()
  eq('فاکتورِ امروز بدون موعد ⇐ امروز چیپ ندارد', (await chip(await debtReminderService.due(), `nasiyeh:${todaySale.id}`)), null)
  // دیروزی: موعد امروز ⇐ چیپ با جداکننده و نام
  const oldSale = await newSale()
  backdate(oldSale.id, yesterday)
  let v = await debtReminderService.due()
  let c = await chip(v, `nasiyeh:${oldSale.id}`)
  eq('نسیهٔ دیروز چیپ می‌آورد', !!c, true)
  // نام بدهکار پیش‌فرض داخل چیپ نیست (قفل «نسیه» روشن و بسته) — سنجشِ نام در بخش ۵
  eq('متن چیپ شماره فاکتور و موعدِ امروز دارد', !!c && c.text.includes('فاکتور') && c.text.includes(`موعد ${today}`), true)
  eq('مبلغ با جداکنندهٔ هزارگان است', !!c && c.text.includes(money(1_000_000)), true)
  // پرداخت کامل ⇐ چیپ می‌رود
  await cashPay(oldSale.id, 1_000_000)
  v = await debtReminderService.due()
  eq('پس از پرداخت کامل چیپ نسیه می‌رود', await chip(v, `nasiyeh:${oldSale.id}`), null)
  // موعد تازهٔ آینده ⇐ تا موعد نه
  const dueSale = await newSale()
  backdate(dueSale.id, yesterday)
  const nextMonth = jalaliAddMonths(today, 1)
  await debtReminderService.setDue({ invoiceId: dueSale.id, dueJalali: nextMonth, userId })
  v = await debtReminderService.due()
  eq('موعد ۱ ماه بعد ⇐ تا موعد چیپ نیست', await chip(v, `nasiyeh:${dueSale.id}`), null)
  // پرداخت بخشی با موعد آینده ⇐ باز هم نه
  await cashPay(dueSale.id, 400_000)
  v = await debtReminderService.due()
  eq('پرداخت بخشی و موعد تازه ⇐ تا موعد چیپ نیست', await chip(v, `nasiyeh:${dueSale.id}`), null)
}

console.log('\n۳) چک: سررسید ⇐ چیپ چک، پاس ⇐ پول آمد و همه‌چیز می‌رود، برگشت ⇐ چیپ برگشتی تا تسویه')
{
  const sale = await newSale()
  backdate(sale.id, yesterday)
  await salesService.addPayment({ invoiceId: sale.id, amount: 1_000_000, kind: 'CHEQUE', dueDateJalali: jalaliAddDays(today, 30), userId })
  let v = await debtReminderService.due()
  eq('چک ۳۰ روز آینده ⇐ چیپ چک نیست', await chip(v, 'cheque-pending:'), null)
  eq('همهٔ مانده با چکِ سررسیدنشده پوشیده ⇐ چیپ نسیه نیست', await chip(v, `nasiyeh:${sale.id}`), null)
  // سررسید: تاریخ چک را به دیروز می‌بریم
  sql.prepare('UPDATE "Payment" SET dueDateJalali = ?, dueDate = ? WHERE invoiceId = ?').run(yesterday, Date.now() - 86400_000, sale.id)
  v = await debtReminderService.due()
  const p = await chip(v, 'cheque-pending:')
  eq('چک سررسیدشده چیپ می‌آورد', !!p, true)
  eq('متن چیپ «سررسید» و مبلغ جداکننده‌دار دارد', !!p && p.text.includes('سررسید') && p.text.includes(money(1_000_000)), true)
  eq('پوشیده بودنِ مانده ⇐ باز هم چیپ نسیه نیست', await chip(v, `nasiyeh:${sale.id}`), null)
  // پاس شد ⇐ چیپ چک می‌رود و چون دیگر چکی نیست، نسیهٔ موعدرسیده برمی‌گردد
  const payId = sql.prepare('SELECT id FROM "Payment" WHERE invoiceId = ? AND kind = ?').get(sale.id, 'CHEQUE').id
  sql.prepare('UPDATE "Payment" SET chequeStatus = ?, clearedAt = ? WHERE id = ?').run('CLEARED', Date.now(), payId)
  v = await debtReminderService.due()
  eq('چک پاس‌شده چیپ ندارد', await chip(v, 'cheque-pending:'), null)
  eq('پاس شدن یعنی پول آمد ⇐ چیپ نسیه هم نیست', await chip(v, `nasiyeh:${sale.id}`), null)
  // برگشت ⇐ چیپ چک برگشتی
  sql.prepare('UPDATE "Payment" SET chequeStatus = ?, clearedAt = NULL WHERE id = ?').run('BOUNCED', payId)
  v = await debtReminderService.due()
  const b = v.items.filter((i) => i.key === `cheque-bounced:${payId}`)
  eq('چک برگشتی چیپ «پرداخت نشده» دارد', b.length, 1)
  eq('متن برگشتی درست است', b[0]?.text.includes('چک برگشتی') && b[0]?.text.includes('پرداخت نشده'), true)
  // تسویهٔ کامل ⇐ هم چیپ برگشتی می‌رود هم نسیه
  await cashPay(sale.id, 1_000_000)
  v = await debtReminderService.due()
  eq('پس از تسویه، چیپ برگشتی می‌رود', v.items.some((i) => i.key === `cheque-bounced:${payId}`), false)
  eq('پس از تسویه، چیپ نسیه هم نیست', await chip(v, `nasiyeh:${sale.id}`), null)
}

console.log('\n۴) ✕ هر چیپ: شیفت بعد یا ساعت تکرار (هر کدام زودتر)')
{
  const sale = await newSale()
  backdate(sale.id, yesterday)
  const key = `nasiyeh:${sale.id}`
  let v = await debtReminderService.due()
  eq('پیش از ✕ چیپ هست', !!(await chip(v, key)), true)
  v = await debtReminderService.dismiss({ itemKey: key, userId })
  eq('پس از ✕ همان مورد پنهان است', await chip(v, key), null)
  // دیگر موارد دست‌نخورده‌اند (اینجا فقط همین یکی هست)
  eq('شمارندهٔ ساعت تکرار از تنظیمات می‌آید', v.hours, 4)
  // ۵ ساعت بعد (یا ساعت کوچکتر از تنظیم) ⇐ برمی‌گردد
  const row = sql.prepare('SELECT value FROM "Setting" WHERE key = ?').get('debtReminder.log')
  const log = JSON.parse(row.value)
  log.items = log.items.map((x) => (x.key === key ? { ...x, at: x.at - 5 * 3600_000 } : x))
  sql.prepare('UPDATE "Setting" SET value = ? WHERE key = ?').run(JSON.stringify(log), 'debtReminder.log')
  v = await debtReminderService.due()
  eq('پس از ۵ ساعت چیپ برمی‌گردد', !!(await chip(v, key)), true)
  // دوباره ✕ و شیفتِ بعد ⇐ همان لحظه برمی‌گردد
  v = await debtReminderService.dismiss({ itemKey: key, userId })
  eq('✕ دوباره پنهان کرد', await chip(v, key), null)
  seed.insert('Shift', { name: 'شیفت دوم', number: 2, dayJalali: today, openedAt: Date.now(), userId })
  v = await debtReminderService.due()
  eq('شیفتِ بعد ⇐ بدون گذشتِ ساعت برمی‌گردد', !!(await chip(v, key)), true)
  // ساعت تکرارِ تنظیمی
  seed.setting('debtReminder.repeatHours', '2')
  eq('ساعت تکرار از تنظیمات خوانده می‌شود', await debtReminderService.due().then((x) => x.hours), 2)
  seed.setting('debtReminder.repeatHours', '999')
  eq('عددِ نامعتاد ⇐ پیش‌فرض ۴', await debtReminderService.due().then((x) => x.hours), 4)
  sql.prepare('DELETE FROM "Setting" WHERE key = ?').run('debtReminder.repeatHours')
}

console.log('\n۵) قفل «نسیه» و نام بدهکار')
{
  const sale = await newSale()
  backdate(sale.id, yesterday)
  const key = `nasiyeh:${sale.id}`
  // پیش‌فرض: قفل روشن و بسته ⇐ بدون نام
  let v = await debtReminderService.due()
  let c = await chip(v, key)
  eq('چیپ بدون نام است (قفل روشن و بسته)', !!c && !c.text.includes('مریم'), true)
  // قفل خاموش ⇐ با نام
  seed.setting('panel.locks', { 'sales-credit': false })
  v = await debtReminderService.due()
  c = await chip(v, key)
  eq('قفل «نسیه» خاموش ⇐ نام داخل چیپ', !!c && c.text.includes('مریم رضایی'), true)
  sql.prepare('DELETE FROM "Setting" WHERE key = ?').run('panel.locks')
}

console.log('\n۶) فروش تکی و عمده یکسان · ۵ مورد ⇐ ۴ چیپ و «+۱ مورد دیگر»')
{
  // فاکتور عمدهٔ نسیهٔ دیروزی (همان مسیر خواندن؛ orderType فقط برچسب است)
  const wsId = seed.insert('SaleInvoice', {
    receiptNo: 96001,
    issuedAt: Date.now() - 86400_000,
    issuedAtJalali: yesterday,
    grandTotal: 500_000,
    paidTotal: 0,
    status: 'SETTLED',
    orderType: 'WHOLESALE',
    debtorFirstName: 'مریم',
    debtorLastName: 'رضایی',
    debtorPhone: '09124440001'
  })
  const singles = []
  for (let i = 0; i < 4; i++) {
    const s = await newSale()
    backdate(s.id, yesterday)
    singles.push(s.id)
  }
  const v = await debtReminderService.due()
  const nasiyeh = v.items.filter((i) => i.kind === 'nasiyeh')
  eq('فاکتور عمده هم چیپ نسیه می‌آورد (مثل تکی)', nasiyeh.some((i) => i.key === `nasiyeh:${wsId}`), true)
  eq('پنج مورد نسیهٔ باز دیده می‌شود', nasiyeh.length >= 5, true)
  const banner = readFileSync('src/renderer/src/components/DebtReminderBanner.tsx', 'utf8')
  eq('سقف چیپ‌ها ۴ است (منبع)', /MAX_CHIPS\s*=\s*4/.test(banner), true)
  eq('دکمهٔ «مورد دیگر» در منبع هست', banner.includes('مورد دیگر'), true)
  const picker = readFileSync('src/renderer/src/components/DebtDuePicker.tsx', 'utf8')
  eq('دکمه‌های «۱ هفته»/«۲ هفته»/«۱ ماه»/«تاریخ» در منبع هست', ['۱ هفته', '۲ هفته', '۱ ماه', 'تاریخ'].every((t) => picker.includes(t)), true)
}

console.log('\n۷) قاعدهٔ کهنه حذف شده · دکمه‌های «۱ ماه»')
{
  const service = readFileSync('src/main/services/DebtReminderService.ts', 'utf8')
  eq('قاعدهٔ کهنه (سه شیفت/هفتگی) دیگر در کدِ سرویس نیست', service.includes('FIRST_SHIFTS') || service.includes('decideDebtReminderShow') || service.includes('WEEK_MS'), false)
  eq('جای موعد، AuditLog با DEBT_DUE_SET است', service.includes('DEBT_DUE_SET'), true)
  eq('۱ ماهِ فروردین ⇐ اردیبهشت', jalaliAddMonths('1405/01/15', 1), '1405/02/15')
  eq('۱ ماهِ آذر ⇐ دی', jalaliAddMonths('1405/09/20', 1), '1405/10/20')
  eq('۱ ماهِ بهمنِ سالِ غیرکبیسه ⇐ اسفندِ ۲۹ روزه', jalaliAddMonths('1404/11/30', 1), '1404/12/29')
}

console.log(`\nنتیجه: ${ok} موفق · ${bad} ناموفق`)
if (bad) process.exit(1)
