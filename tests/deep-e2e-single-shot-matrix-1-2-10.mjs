/**
 * ===========================================================================
 * ماتریسِ «یک برگشت یا یک تعویض» — فاکتورهای نسیه/چکی در همهٔ تعدادها
 * (خواستهٔ مالک: ۱ قلم · ۲ قلم · ۱۰ قلم — ۱↔۱ · ۲↔۲ · ۱۰↔۱۰ · جزئی و کامل)
 *
 *  قرارداد: فاکتورِ نسیه یا چکی فقط «یکبار» برگشت یا تعویض می‌شود —
 *  چه برگشتِ جزئیِ ۱ از ۱۰، چه تعویضِ ۱۰ با ۱۰. عملِ دوم (هر نوع و هر تعداد)
 *  باید با پیامِ واحد رد شود و هیچ نوشتنی جا نماند. سندِ تعویضیِ نسیه/چکی
 *  اصلاً برگشت یا تعویض ندارد. نقدی آزاد می‌ماند: زنجیرهٔ چند برگشت/تعویض
 *  و برگشتِ کالایِ جایگزین در فاکتورهای بعدی.
 *
 *     node --import ./test/harness/register.mjs tests/deep-e2e-single-shot-matrix-1-2-10.mjs
 * ===========================================================================
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-single-shot-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../test/harness/seed.mjs')
const { salesService } = await import('../src/main/services/SalesService.ts')
const { DEFAULT_MANAGER_PASSWORD: PW } = await import('../src/shared/receipt.ts')
const { toJalaliDate } = await import('../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (x) => Number(x ?? 0)
const today = toJalaliDate(new Date())

let ok = 0
let bad = 0
const eq = (label, got, want) => {
  if (got === want) { ok++; console.log(`  ✓ ${label}`) }
  else { bad++; console.log(`  ✗ ${label} — انتظار ${JSON.stringify(want)}، دریافت ${JSON.stringify(got)}`) }
}
const truthy = (label, v) => (v ? (ok++, console.log(`  ✓ ${label}`)) : (bad++, console.log(`  ✗ ${label}`)))
const phase = (t) => console.log(`\n━━ ${t} ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`)

const userId = seed.user('ماتریسِ یکبارمصرف')
const shiftId = seed.insert('Shift', {
  name: 'صبحِ ماتریس', number: 9200, dayJalali: today,
  openedAt: Date.now() - 3600_000, userId, staffConfirmed: 1
})
const cash = seed.insert('PaymentMethod', { key: 'SS-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })

const pid = seed.product('کالای ماتریس', seed.category('دستهٔ ماتریس'))
const mkVariant = (price) => {
  const id = seed.variant(pid, `قلم ${price}-${Math.random().toString(36).slice(2, 6)}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 100, salePrice = ? WHERE id = ?').run(price, id)
  return id
}
const line = (variantId, price, qty = 1) => ({ variantId, qty, unitPrice: price, discount: 0, tax: 0 })
const itemsOf = (invoiceId) => seed.rows('SELECT id, variantId, unitPrice FROM "SaleInvoiceItem" WHERE invoiceId = ? ORDER BY id', invoiceId)
const liveReturnsOf = (invoiceId) => seed.count('SaleReturn', 'invoiceId = ? AND voidedAt IS NULL', invoiceId)
const invoiceTotal = (id) => n(sql.prepare('SELECT grandTotal FROM "SaleInvoice" WHERE id = ?').get(id).grandTotal)

const debtor = { firstName: 'مشتری', lastName: 'ماتریس', phone: '09120000000' }
const nasiyehSale = (lines) => salesService.create({ debtor, userId, shiftId, deductInventory: false, lines, payments: [] })
const cashSale = (lines) => salesService.create({
  userId, shiftId, deductInventory: false, lines,
  payments: [{ methodId: cash, amount: lines.reduce((s, l) => s + l.qty * l.unitPrice, 0), destination: 'CASH' }]
})
const retNone = (invoiceId, saleItemId, qty = 1) => salesService.createReturn({
  invoiceId, full: false, lines: [{ saleItemId, qty }], refundMethod: 'NONE', userId, confirmOverpay: true
})
const retCash = (invoiceId, saleItemId, amount) => salesService.createReturn({
  invoiceId, full: false, lines: [{ saleItemId, qty: 1 }], refundMethod: 'CASH', refundAmount: amount, confirmOverpay: true, userId
})
const exchange = (invoiceId, srcItems, repl, extra = {}) => salesService.createExchange({
  invoiceId,
  lines: srcItems.map((s) => ({ saleItemId: s.id ?? s.saleItemId, qty: s.qty ?? 1 })),
  replacements: repl, userId, shiftId, ...extra
})

/** پیامِ (الف): یک بار بیشتر ممکن نیست — همان قرارداد ۴-۷۷ */
const isBlockA = (msg) => /یک بار برگشت یا تعویض شده/.test(msg) && /\(سند شماره/.test(msg) && /در تاریخ/.test(msg) && /اصلاح\/ابطال برگشت/.test(msg)
/** پیامِ (ب): سندِ تعویضیِ نسیه/چکی اصلاً برگشت یا تعویض ندارد */
const isBlockB = (msg) => /تعویض ندارد/.test(msg) && /چکی یا نسیه/.test(msg)

const expectBlockA = async (label, fn) => {
  try { await fn(); bad++; console.log(`  ✗ ${label} — رد نشد!`) }
  catch (e) {
    const m = String(e?.message ?? e)
    if (isBlockA(m)) { ok++; console.log(`  ✓ ${label} (رد شد)`) }
    else { bad++; console.log(`  ✗ ${label} — پیامِ غیرمنتظره: ${m.split('\n')[0].slice(0, 140)}`) }
  }
}
const expectBlockB = async (label, fn) => {
  try { await fn(); bad++; console.log(`  ✗ ${label} — رد نشد!`) }
  catch (e) {
    const m = String(e?.message ?? e)
    if (isBlockB(m)) { ok++; console.log(`  ✓ ${label} (رد شد)`) }
    else { bad++; console.log(`  ✗ ${label} — پیامِ غیرمنتظره: ${m.split('\n')[0].slice(0, 140)}`) }
  }
}

/* ═══════════ ۱) نسیه — ۱۰ قلم: برگشتِ جزئیِ اول، بعد همهچیز بسته ═══════════ */
phase('نسیه · ۱۰ قلم · برگشتِ جزئیِ اول (۱ از ۱۰)')
{
  const prices = Array.from({ length: 10 }, (_, i) => (i + 1) * 100_000)
  const sale = await nasiyehSale(prices.map((p) => line(mkVariant(p), p)))
  const items = itemsOf(sale.id)
  eq('فاکتورِ ۱۰ قلمی ثبت شد', items.length, 10)
  eq('نسیه: پرداختی ثبت نشد (کل بدهی)', invoiceTotal(sale.id), prices.reduce((a, b) => a + b, 0))

  const r1 = await retNone(sale.id, items[0].id)
  truthy('برگشتِ اول (۱ از ۱۰) ایستاد', r1?.id)
  eq('دقیقاً یک سندِ برگشت زنده دارد', liveReturnsOf(sale.id), 1)

  const writes = seed.count('SaleReturn') + seed.count('SaleInvoice')
  await expectBlockA('برگشتِ قلمِ دوم (از ۹ باقی‌مانده) رد می‌شود', () => retNone(sale.id, items[1].id))
  await expectBlockA('تعویضِ قلمِ سوم رد می‌شود', () => exchange(sale.id, [items[2]],
    [line(mkVariant(50_000), 50_000)]))
  await expectBlockA('برگشتِ کاملِ فاکتور رد می‌شود', () => salesService.createReturn({
    invoiceId: sale.id, full: true, refundMethod: 'NONE', userId, confirmOverpay: true
  }))
  eq('ردیها هیچ سندی جا نگذاشتند', seed.count('SaleReturn') + seed.count('SaleInvoice'), writes)
  eq('هنوز فقط همان برگشتِ اول زنده است', liveReturnsOf(sale.id), 1)
}

/* ═══════════ ۲) نسیه — ۲ قلم: تعویضِ ۲↔۲ اول، بعد همهچیز بسته ═══════════ */
phase('نسیه · ۲ قلم · تعویضِ ۲ با ۲ اول')
{
  const sale = await nasiyehSale([line(mkVariant(300_000), 300_000), line(mkVariant(200_000), 200_000)])
  const items = itemsOf(sale.id)
  const ra = mkVariant(300_000), rb = mkVariant(200_000)
  const ex = await exchange(sale.id, items, [line(ra, 300_000), line(rb, 200_000)])
  truthy('تعویضِ ۲↔۲ ایستاد', ex?.exchangeInvoiceId)
  eq('ارزشِ برگشتِ منبع = جمعِ هر دو قلمِ فاکتور', n(ex.returnTotal), 500_000)
  eq('اختلافِ هم‌ارزش صفر است', n(ex.diff), 0)
  eq('سندِ برگشتِ تعویضی زنده شد', liveReturnsOf(sale.id), 1)

  const writes = seed.count('SaleReturn') + seed.count('SaleInvoice')
  await expectBlockA('برگشتِ قلمی از همان فاکتورِ منبع رد می‌شود', () => retNone(sale.id, items[0].id))
  await expectBlockA('تعویضِ دوباره از همان فاکتورِ منبع رد می‌شود', () => exchange(sale.id, [items[1]],
    [line(mkVariant(100_000), 100_000)]))
  const child = itemsOf(n(ex.exchangeInvoiceId))
  await expectBlockB('برگشتِ کالایِ جایگزین از سندِ تعویضیِ نسیه رد می‌شود', () => retNone(n(ex.exchangeInvoiceId), child[0].id))
  await expectBlockB('تعویضِ کالایِ جایگزین از سندِ تعویضیِ نسیه رد می‌شود', () => exchange(n(ex.exchangeInvoiceId), [child[0]],
    [line(mkVariant(100_000), 100_000)]))
  eq('ردیها هیچ سندی جا نگذاشتند', seed.count('SaleReturn') + seed.count('SaleInvoice'), writes)
}

/* ═══════════ ۳) نسیه — ۱۰ قلم: تعویضِ ۱۰↔۱۰ اول ═══════════ */
phase('نسیه · ۱۰ قلم · تعویضِ ۱۰ با ۱۰ اول')
{
  const prices = Array.from({ length: 10 }, (_, i) => (i + 1) * 50_000)
  const sale = await nasiyehSale(prices.map((p) => line(mkVariant(p), p)))
  const items = itemsOf(sale.id)
  const total = prices.reduce((a, b) => a + b, 0)
  const repl = prices.map((p) => line(mkVariant(p), p))
  const ex = await exchange(sale.id, items, repl)
  truthy('تعویضِ ۱۰↔۱۰ ایستاد', ex?.exchangeInvoiceId)
  eq('ارزشِ برگشت = کلِ فاکتور', n(ex.returnTotal), total)
  eq('فاکتورِ جایگزین ۱۰ قلم دارد', itemsOf(n(ex.exchangeInvoiceId)).length, 10)
  eq('سندِ برگشتِ تعویضی زنده', liveReturnsOf(sale.id), 1)

  await expectBlockA('عملِ دوم روی فاکتورِ منبع رد می‌شود', () => retNone(sale.id, items[0].id))
  const child = itemsOf(n(ex.exchangeInvoiceId))
  await expectBlockB('برگشتِ کالایِ جایگزین از سندِ نسیه‌ای رد می‌شود', () => retNone(n(ex.exchangeInvoiceId), child[0].id))
}

/* ═══════════ ۴) نسیه — ۱۰ قلم: ابطالِ برگشتِ اول ⇒ اجازهٔ تازه ═══════════ */
phase('نسیه · ۱۰ قلم · ابطالِ برگشتِ اول دوباره باز می‌کند')
{
  const prices = Array.from({ length: 10 }, (_, i) => (i + 1) * 10_000)
  const sale = await nasiyehSale(prices.map((p) => line(mkVariant(p), p)))
  const items = itemsOf(sale.id)
  const r1 = await retNone(sale.id, items[0].id)
  truthy('برگشتِ اول ایستاد', r1?.id)
  await expectBlockA('قبل از ابطال، قلمِ دوم رد می‌شود', () => retNone(sale.id, items[1].id))
  await salesService.returnDelete({
    id: n(r1.id), userId, reason: 'ابطالِ تستِ ماتریس', managerPassword: PW, overrideReason: 'اصلاح تست'
  })
  eq('بعد از ابطال، سندِ زنده صفر شد', liveReturnsOf(sale.id), 0)
  const r2 = await retNone(sale.id, items[1].id)
  truthy('بعد از ابطال، برگشتِ دوم (یک اجازهٔ تازه) ایستاد', r2?.id)
  eq('دوباره دقیقاً یک سندِ زنده', liveReturnsOf(sale.id), 1)
}

/* ═══════════ ۵) چک — ۲ قلم: برگشتِ اول، بعد بسته ═══════════ */
phase('چک · ۲ قلم · برگشتِ اول')
{
  const sale = await nasiyehSale([line(mkVariant(700_000), 700_000), line(mkVariant(300_000), 300_000)])
  await salesService.addPayment({
    invoiceId: n(sale.id), kind: 'CHEQUE', amount: 1_000_000, chequeNo: 'CHQ-MATRIX-1',
    bankName: 'ملت', dueDateJalali: today, userId
  })
  const items = itemsOf(sale.id)
  const r1 = await retNone(sale.id, items[0].id)
  truthy('برگشتِ اولِ فاکتورِ چکی ایستاد', r1?.id)
  await expectBlockA('تعویضِ قلمِ دومِ فاکتورِ چکی رد می‌شود', () => exchange(sale.id, [items[1]],
    [line(mkVariant(300_000), 300_000)]))
  await expectBlockA('برگشتِ دومِ فاکتورِ چکی رد می‌شود', () => retNone(sale.id, items[1].id))
  eq('فقط همان برگشتِ اول زنده است', liveReturnsOf(sale.id), 1)
}

/* ═══════════ ۶) نقدی — ۱۰ قلم: کنترلِ آزادیِ زنجیره ═══════════ */
phase('نقدی · ۱۰ قلم · زنجیرهٔ آزاد (برگشت + تعویض + برگشتِ جایگزین)')
{
  const prices = Array.from({ length: 10 }, (_, i) => (i + 1) * 100_000)
  const sale = await cashSale(prices.map((p) => line(mkVariant(p), p)))
  const items = itemsOf(sale.id)
  eq('فاکتورِ نقدیِ ۱۰ قلمی کامل پرداخت شد', invoiceTotal(sale.id), prices.reduce((a, b) => a + b, 0))

  // ۱) برگشتِ قلمِ اول
  const r1 = await retCash(sale.id, items[0].id, prices[0])
  truthy('برگشتِ اول نقدی ایستاد', r1?.id)
  // ۲) تعویضِ دو قلم (۲↔۲) — اختلافِ مثبت ⇒ روشِ دریافت باید صریح باشد (بدونِ پیش‌فرض)
  const ra = mkVariant(999_000), rb = mkVariant(888_000)
  const ex = await exchange(sale.id, [items[1], items[2]], [line(ra, 999_000), line(rb, 888_000)], { methodId: cash })
  truthy('تعویضِ ۲↔۲ روی فاکتورِ نقدی ایستاد', ex?.exchangeInvoiceId)
  eq('ما‌به‌التفاوتِ مثبت با روشِ صریح دریافت شد', n(ex.cashReceived), 999_000 + 888_000 - prices[1] - prices[2])
  // ۳) برگشتِ قلمِ چهارم — زنجیره ادامه دارد
  const r3 = await retCash(sale.id, items[3].id, prices[3])
  truthy('برگشتِ سوم روی همان فاکتور ایستاد', r3?.id)
  eq('نقدی: دو برگشتِ ساده + یک سندِ تعویضی = ۳ زنده (زنجیره آزاد)', liveReturnsOf(sale.id), 3)

  // ۴) کالایِ جایگزینِ تعویض (از قفسه بیرون رفته و دستِ مشتری) در فاکتور بعدی برگشت می‌خورد
  const child = itemsOf(n(ex.exchangeInvoiceId))
  eq('فاکتورِ جایگزین ۲ قلم دارد', child.length, 2)
  const childRet = await retCash(n(ex.exchangeInvoiceId), child[0].id, 999_000)
  truthy('برگشتِ کالایِ جایگزین در سندِ بعدی آزاد است', childRet?.id)
  // ۵) و تعویضِ کالایِ جایگزینِ دیگر هم آزاد است — اختلافِ منفی ⇒ بازپرداختِ صریح
  const rc = mkVariant(777_000)
  const ex2 = await exchange(n(ex.exchangeInvoiceId), [child[1]], [line(rc, 777_000)], { refundMode: 'CASH' })
  truthy('تعویضِ کالایِ جایگزینِ دیگر در سندِ بعدی آزاد است', ex2?.exchangeInvoiceId)
  eq('بازپرداختِ اختلافِ منفی پرداخت شد', n(ex2.cashRefunded), 888_000 - 777_000)
}

/* ═══════════ جمع‌بندی ═══════════ */
console.log(`\n════════════════════════════════════════`)
console.log(`نتیجهٔ ماتریسِ یکبارمصرف: ${ok} PASS · ${bad} FAIL`)
if (bad > 0) process.exitCode = 1
