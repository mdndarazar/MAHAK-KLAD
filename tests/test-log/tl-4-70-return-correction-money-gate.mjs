/**
 * دفتر آزمون ۴-۷۰ — الف: خاموش‌بودن قفل «اصلاح/ابطال برگشت» دیگر برای اصلاحِ
 * دارای اثر پولی بی‌رمز نیست؛ رمز قفل «برگشت از فروش» را می‌خواهد (اگر آن قفل
 * هم خاموش باشد، بی‌رمز — قاعدهٔ خود مالک). ب: نمایش دفتر و پیام ابطال.
 *
 *  • نصب تازه (قفل اصلاح روشن) ⇐ عین امروز: بدون رمز رد می‌شود.
 *  • قفل اصلاح خاموش + برگشتِ اعتباری (اثر پولی) بدون رمز ⇐ رد با پیام
 *    «تأیید مدیر لازم دارد» و هیچ نوشتنی؛ با رمز ⇐ ثبت و عددهای ردیف
 *    اصلاح/موجودی/اعتبار عینِ انتظارِ امروز.
 *  • اعتبار کاملاً خرج‌شده (CONSUMED) هم همین‌طور؛ هر دو قفل خاموش ⇐ بی‌رمز.
 *  • بدون اثر پولی (برگشت بدون بازپرداخت) ⇐ مثل امروز بی‌رمز.
 *  • دفتر: ستون «اعتبار» فارسی + خط قرمز «اعتبار خرج‌شده، بازیافت‌نشده» +
 *    `creditAffectedAmount` در فهرست؛ پیام: رویداد VOID مبلغ ردیف را می‌دهد؛
 *    صفحه‌ها: خط راهنمای رمز زیر کادر ابطال (برچسب‌های موجود دست‌نخورده).
 */
import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-4-70-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { auditPageToEvents, emptyLookups } = await import('../../src/main/services/cloud/messenger/messengerEvents.ts')
const { RefundMethod } = await import('@shared/enums')
const { toJalaliDate, money } = await import('@shared/jalali')
const { SETTING_KEYS, DEFAULT_MANAGER_PASSWORD } = await import('@shared/receipt')
const { PANEL_KEYS } = await import('@shared/panels')
const { DEFAULT_CREDIT_SETTINGS } = await import('../../src/shared/credit.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const src = (p) => (existsSync(join(ROOT, p)) ? readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n') : '')

let ok = 0
let bad = 0
const eq = (label, got, want) => {
  if (got === want) { ok++; console.log(`  ✓ ${label} = ${want}`) }
  else { bad++; console.log(`  ✗ ${label} — انتظار ${want}، دریافت ${got}`) }
}
const truthy = (label, cond, extra = '') => {
  if (cond) { ok++; console.log(`  ✓ ${label}`) } else { bad++; console.log(`  ✗ ${label} ${extra}`) }
}
const throwsWith = async (label, fn, needle) => {
  try { await fn(); bad++; console.log(`  ✗ ${label} — هیچ خطایی پرتاب نشد`) }
  catch (e) {
    const m = String(e?.message ?? e)
    if (!m.startsWith('HARNESS:') && (!needle || m.includes(needle))) { ok++; console.log(`  ✓ ${label} (رد شد: ${m.split('\n')[0]})`) }
    else { bad++; console.log(`  ✗ ${label} — پیام نامنتظره: ${m.split('\n')[0]}`) }
  }
}
const safe = async (label, fn) => {
  try { return await fn() } catch (e) { bad++; console.log(`  ✗ ${label} — خطای نامنتظره: ${String(e?.message ?? e).split('\n')[0]}`); return null }
}

const userId = seed.user('مدیر تست ۴-۷۰')
const cat = seed.category('پوشاک ۴-۷۰')
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const today = toJalaliDate(new Date())
const shiftId = seed.insert('Shift', { name: 'صبح', number: 70, dayJalali: today, openedAt: Date.now() - 3600_000, userId })
seed.creditSettings(DEFAULT_CREDIT_SETTINGS)

let vseq = 0
const variant = (price) => {
  const product = seed.product(`کالای ۴-۷۰-${++vseq}`, cat)
  const id = seed.variant(product, `سایز ${vseq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 20, salePrice = ? WHERE id = ?').run(price, id)
  return id
}
const stockOf = (v) => Number(seed.one('SELECT stock FROM "ProductVariant" WHERE id = ?', v)?.stock ?? -1)
const retRow = (id) => seed.one('SELECT * FROM "SaleReturn" WHERE id = ?', id)
const correctionsOf = (returnId) => seed.rows('SELECT * FROM "ReturnCorrection" WHERE returnId = ?', returnId)
const line = (variantId, price) => ({ variantId, qty: 1, unitPrice: price, discount: 0, tax: 0 })
const sale = async (lines, payments = []) =>
  salesService.create({ userId, shiftId, lines, payments })
const creditOf = (returnId) => seed.one('SELECT * FROM "StoreCredit" WHERE returnId = ?', returnId)

console.log('\n۱) نصب تازه — قفل اصلاح روشن: عین امروز بدون رمز رد می‌شود')
{
  const v = variant(600)
  const inv = await safe('فروش ۶۰۰', () => sale([line(v, 600)], [{ methodId: cash, amount: 600, destination: 'CASH' }]))
  const r = await safe('برگشت قلم', () => salesService.createReturn({ invoiceId: inv.id, full: false, lines: [{ saleItemId: seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId = ?', inv.id).id, qty: 1 }], refundMethod: RefundMethod.STORE_CREDIT, refundAmount: 600, userId }))
  await throwsWith('قفل اصلاح روشن: بدون رمز رد می‌شود', () => salesService.returnReconcileVoid({ id: r.id, userId, reason: 'تست نصب تازه', creditOutcome: 'REMAINS_ACTIVE' }), 'تأیید مدیر لازم دارد')
  eq('هیچ اصلاحی ثبت نشد', correctionsOf(r.id).length, 0)
  truthy('برگشت سالم ماند', retRow(r.id)?.voidedAt == null)
}

console.log('\n۲) قفل اصلاح خاموش + برگشت اعتباری (اثر پولی): بدون رمز رد، با رمز ثبت')
seed.setting(SETTING_KEYS.panelLocks, { [PANEL_KEYS.salesReturnCorrection]: false })
{
  const v = variant(60000)
  const inv = await safe('فروش ۶۰٬۰۰۰', () => sale([line(v, 60000)], [{ methodId: cash, amount: 60000, destination: 'CASH' }]))
  const stockAfterSale = stockOf(v)
  const item = seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId = ?', inv.id)
  const r = await safe('برگشت ۶۰٬۰۰۰ با اعتبار', () => salesService.createReturn({ invoiceId: inv.id, full: false, lines: [{ saleItemId: item.id, qty: 1 }], refundMethod: RefundMethod.STORE_CREDIT, refundAmount: 60000, userId }))
  const credit = creditOf(r.id)
  truthy('اعتبار ۶۰٬۰۰۰ صادر شد', Number(credit?.amount ?? 0) === 60000)
  await throwsWith('قفل اصلاح خاموش + اثر پولی: بدون رمز رد می‌شود', () => salesService.returnReconcileVoid({ id: r.id, userId, reason: 'بدون رمز باید رد شود', creditOutcome: 'REMAINS_ACTIVE' }), 'تأیید مدیر لازم دارد')
  eq('پس از رد، هیچ اصلاحی ثبت نشد', correctionsOf(r.id).length, 0)
  truthy('برگشت سالم ماند', retRow(r.id)?.voidedAt == null)
  eq('کالای برگشتی به قفسه آمد (فروش ۱۹، برگشت ۲۰)', stockOf(v), stockAfterSale + 1)
  const fixed = await safe('با رمز «برگشت از فروش» ثبت می‌شود', () => salesService.returnReconcileVoid({ id: r.id, userId, reason: 'اصلاح با رمز قفل برگشت', panelPassword: DEFAULT_MANAGER_PASSWORD, cashRecovered: 0, cardRecovered: 0, creditOutcome: 'REMAINS_ACTIVE' }))
  truthy('ردیف اصلاح ثبت شد', !!fixed?.id)
  const row = correctionsOf(r.id)[0]
  eq('ستون نقد بازیافتی عین امروز', Number(row?.cashRecovered ?? -1), 0)
  eq('مغایرت عین امروز', Number(row?.unrecoveredAmount ?? -1), 0)
  eq('سرنوشت اعتبار: باقی می‌ماند', row?.creditOutcome, 'REMAINS_ACTIVE')
  eq('مبلغ اعتبار ردیف ۶۰٬۰۰۰', Number(row?.creditAffectedAmount ?? -1), 60000)
  eq('موجودی به حالت بعد از فروش برگشت', stockOf(v), stockAfterSale)
  const creditAfter = creditOf(r.id)
  truthy('اعتبار سالم ماند (باقی می‌ماند)', creditAfter?.status === 'ACTIVE' && creditAfter?.voidedAt == null)
  await throwsWith('اصلاح دوباره رد می‌شود', () => salesService.returnReconcileVoid({ id: r.id, userId, reason: 'دوباره', panelPassword: DEFAULT_MANAGER_PASSWORD, creditOutcome: 'REMAINS_ACTIVE' }), 'قبلاً اصلاح جبرانی')
}

console.log('\n۳) اعتبار کاملاً خرج‌شده (CONSUMED): بدون رمز رد، با رمز ثبت')
{
  const v = variant(60000)
  const inv = await safe('فروش ۶۰٬۰۰۰ (دوم)', () => sale([line(v, 60000)], [{ methodId: cash, amount: 60000, destination: 'CASH' }]))
  const stockAfterSale = stockOf(v)
  const item = seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId = ?', inv.id)
  const r = await safe('برگشت ۶۰٬۰۰۰ با اعتبار (دوم)', () => salesService.createReturn({ invoiceId: inv.id, full: false, lines: [{ saleItemId: item.id, qty: 1 }], refundMethod: RefundMethod.STORE_CREDIT, refundAmount: 60000, userId }))
  const credit = creditOf(r.id)
  const v2 = variant(60000)
  // خرج واقعی اعتبار: فروشِ هم‌ارزِ کامل با بارکد اعتبار
  const spend = await safe('فروش با کد اعتبار', () => salesService.create({ userId, shiftId, lines: [line(v2, 60000)], payments: [], storeCreditCode: credit.code, storeCreditIdempotencyKey: 'tl470-spend-1' }))
  truthy('فروش با اعتبار ثبت شد', !!spend?.id)
  const creditSpent = creditOf(r.id)
  eq('اعتبار کاملاً مصرف شد', Number(creditSpent?.usedAmount ?? 0), 60000)
  await throwsWith('CONSUMED بدون رمز: رد می‌شود', () => salesService.returnReconcileVoid({ id: r.id, userId, reason: 'مصرف‌شده بدون رمز', creditOutcome: 'CONSUMED' }), 'تأیید مدیر لازم دارد')
  eq('پس از رد، هیچ اصلاحی ثبت نشد', correctionsOf(r.id).length, 0)
  const fixed = await safe('CONSUMED با رمز ثبت می‌شود', () => salesService.returnReconcileVoid({ id: r.id, userId, reason: 'اعتبار کامل خرج شد', panelPassword: DEFAULT_MANAGER_PASSWORD, cashRecovered: 0, cardRecovered: 0, creditOutcome: 'CONSUMED' }))
  truthy('ردیف اصلاح CONSUMED ثبت شد', !!fixed?.id)
  const row = correctionsOf(r.id)[0]
  eq('سرنوشت اعتبار: کامل خرج شده', row?.creditOutcome, 'CONSUMED')
  eq('مبلغ اعتبار ردیف ۶۰٬۰۰۰ برای خط قرمز دفتر', Number(row?.creditAffectedAmount ?? -1), 60000)
  eq('موجودی به حالت بعد از فروش برگشت', stockOf(v), stockAfterSale)
}

console.log('\n۴) هر دو قفل خاموش: بدون رمز ثبت می‌شود (قاعدهٔ مالک)')
seed.setting(SETTING_KEYS.panelLocks, { [PANEL_KEYS.salesReturnCorrection]: false, [PANEL_KEYS.salesReturn]: false })
{
  const v = variant(60000)
  const inv = await safe('فروش ۶۰٬۰۰۰ (سوم)', () => sale([line(v, 60000)], [{ methodId: cash, amount: 60000, destination: 'CASH' }]))
  const item = seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId = ?', inv.id)
  const r = await safe('برگشت اعتباری (سوم)', () => salesService.createReturn({ invoiceId: inv.id, full: false, lines: [{ saleItemId: item.id, qty: 1 }], refundMethod: RefundMethod.STORE_CREDIT, refundAmount: 60000, userId }))
  const fixed = await safe('هر دو قفل خاموش: بدون رمز ثبت می‌شود', () => salesService.returnReconcileVoid({ id: r.id, userId, reason: 'قفل‌ها خاموش', creditOutcome: 'REMAINS_ACTIVE' }))
  truthy('بدون رمز ثبت شد', !!fixed?.id)
  eq('یک ردیف اصلاح دارد', correctionsOf(r.id).length, 1)
  eq('مبلغ اعتبار عین امروز', Number(correctionsOf(r.id)[0]?.creditAffectedAmount ?? -1), 60000)
}

console.log('\n۵) بدون اثر پولی: مثل امروز بی‌رمز ثبت می‌شود')
{
  const v = variant(400)
  const inv = await safe('فروش نسیه ۴۰۰', () => salesService.create({ userId, shiftId, debtor: { firstName: 'بدهکار', lastName: 'تست ۴-۷۰', phone: '09120000070' }, lines: [line(v, 400)], payments: [] }))
  const item = seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId = ?', inv.id)
  const r = await safe('برگشت بدون بازپرداخت', () => salesService.createReturn({ invoiceId: inv.id, full: false, lines: [{ saleItemId: item.id, qty: 1 }], refundMethod: RefundMethod.NONE, userId }))
  const fixed = await safe('بدون اثر پولی: بدون رمز ثبت می‌شود', () => salesService.returnReconcileVoid({ id: r.id, userId, reason: 'کاهش بدهی بدون پول', creditOutcome: 'NONE' }))
  truthy('بدون رمز ثبت شد', !!fixed?.id)
}

console.log('\n۶) دفتر (ب): `creditAffectedAmount` در فهرست + سورس نمایش')
{
  const list = await safe('فهرست دفتر اصلاحات', () => salesService.returnCorrectionList({ fromJalali: today, toJalali: today }))
  const rows = list?.rows ?? []
  eq('امروز چهار اصلاح ثبت شده (بخش‌های ۲ تا ۵)', rows.length, 4)
  truthy('همهٔ ردیف‌ها مبلغ اعتبار دارند', rows.every((x) => typeof x.creditAffectedAmount === 'number'))
  eq('ردیف CONSUMED مبلغش ۶۰٬۰۰۰', rows.find((x) => x.creditOutcome === 'CONSUMED')?.creditAffectedAmount, 60000)
  const ledger = src('src/renderer/src/components/ReturnCorrectionLedger.tsx')
  truthy('خط قرمز دفتر: «اعتبار خرج‌شده، بازیافت‌نشده»', ledger.includes('اعتبار خرج‌شده، بازیافت‌نشده:'))
  truthy('شرط خط قرمز: فقط CONSUMED با مبلغ', ledger.includes("row.creditOutcome === 'CONSUMED' && row.creditAffectedAmount > 0"))
  for (const [code, label] of [['NONE', 'ندارد'], ['CANCELED_UNUSED', 'اعتبار مصرف‌نشده لغو شد'], ['REMAINS_ACTIVE', 'اعتبار هنوز باقی است'], ['CONSUMED', 'کامل خرج شده']])
    truthy(`ستون فارسی ${code} ⇒ «${label}»`, ledger.includes(`${code}: '${label}'`))
  truthy('ستون کد خام انگلیسی حذف شد', !ledger.includes('<td>{row.creditOutcome}</td>'))
}

console.log('\n۷) پیام (ب): رویداد VOID اصلاح برگشت، مبلغ ردیف را می‌دهد')
{
  const ctx = { offsetHours: 0, threshold: 0, includeCustomerName: false, data: emptyLookups() }
  const row = {
    id: 9, at: Date.now(), userId: null, action: 'VOID', entity: 'ReturnCorrection', entityId: 3,
    after: JSON.stringify({
      returnId: 5,
      reconciliation: { creditAmount: 60000, cashRecovered: 0, cardRecovered: 0, cashPaidOut: 0, cardPaidOut: 0, unrecoveredAmount: 0 }
    }),
    note: null
  }
  const [ev] = auditPageToEvents([row], ctx, { closeShiftIds: [] })
  truthy('عنوان: ابطال اصلاح برگشت', ev?.title?.includes('ابطال') && ev?.title?.includes('اصلاح برگشت'))
  truthy('خط مبلغ اعتبار با عدد امروز', ev?.lines?.some((l) => l === `مبلغ اعتبار: ${money(60000)} ریال`), JSON.stringify(ev?.lines))
  const row2 = {
    id: 10, at: Date.now(), userId: null, action: 'VOID', entity: 'ReturnCorrection', entityId: 4,
    after: JSON.stringify({ reconciliation: { creditAmount: 0, cashRecovered: 120000, cardRecovered: 0, cashPaidOut: 0, cardPaidOut: 0, unrecoveredAmount: 0 } }),
    note: null
  }
  const [ev2] = auditPageToEvents([row2], ctx, { closeShiftIds: [] })
  truthy('خط بازیافتی نقد/کارت با عدد', ev2?.lines?.some((l) => l === `بازیافتی نقد/کارت: ${money(120000)} ریال`), JSON.stringify(ev2?.lines))
}

console.log('\n۸) صفحه‌ها (الف): خط راهنمای رمز زیر کادر ابطال؛ برچسب‌های موجود دست‌نخورده')
{
  const sr = src('src/renderer/src/pages/SalesReturn.tsx')
  const rep = src('src/renderer/src/pages/SalesReports.tsx')
  const HINT = 'رمز بخش «برگشت از فروش» را اینجا وارد کنید'
  truthy('SalesReturn راهنما را دارد', sr.includes(HINT))
  truthy('SalesReports راهنما را دارد', rep.includes(HINT))
  truthy('برچسب SalesReturn عین امروز (fix-s354:146)', sr.includes('رمز تأیید ابطال (در نصب تازه اجباری)'))
  truthy('برچسب SalesReports عین امروز (fix-s354:148)', rep.includes('رمز تأیید ابطال (اجباری مگر مدیر قفل را خاموش کرده باشد)'))
}

console.log(`\n${bad === 0 ? '✓' : '✗'} ${ok} بررسی موفق · ${bad} ناموفق`)
process.exit(bad === 0 ? 0 : 1)
