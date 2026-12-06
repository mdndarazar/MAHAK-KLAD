/**
 * ===========================================================================
 * دفتر آزمون ۴-۱۱۵/۴-۱۱۷/۴-۱۱۶/۴-۱۲۴/۴-۱۲۸ — خرید و انبار (دستهٔ ۹، گام ۴).
 *
 *  · ۴-۱۱۵ «قیمت خرید» کارت فقط از تازه‌ترین فاکتور خرید: ثبت/ویرایشِ غیرتازه
 *    کارت را عوض نمی‌کند؛ برداشتن ردیف از تازه‌ترین ⇐ کارت از بعدی؛ بی فاکتور،
 *    قیمت دستی دست نمی‌خورد.
 *  · ۴-۱۱۷ نخستین فاکتور خریدِ نصب تازه شمارهٔ ۱؛ پرداخت‌شده ≤ جمع (پیام با عدد)؛
 *    تاریخ آینده ⇐ پرسش (بی تأیید رد)؛ ویرایش منفی‌کننده ⇐ فهرست کالاها (بی تأیید رد).
 *  · ۴-۱۱۶ «ثبت مازاد»: سقف = اختلاف شمارش، شرح ≥۳، رمز «اصلاح دستی موجودی»،
 *    حرکت STOCKTAKE با ارجاع جلسه؛ «افزایش دستی» از پنل کالاها با پیام تازه رد.
 *  · ۴-۱۲۴ هدف اعمال کسری = «موجودی الان − اختلاف لحظهٔ شمارش» (کانال stock:adjust).
 *  · ۴-۱۲۸ زمان آغاز اختیاری ⇐ جمع حرکت‌ها در فاصله به تفکیک دلیل، در
 *    auditLog.after و پاسخ ثبت/مغایرت (خط «در فاصلهٔ شمارش…»)؛ بی زمان ⇐ خالی.
 *
 *     node --import ./test/harness/register.mjs tests/test-log/tl-4-115-128-buy-stocktake.mjs
 * ===========================================================================
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl4115x-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
process.env.HARNESS_BIGINT = '1'

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { purchaseService } = await import('../../src/main/services/PurchaseService.ts')
const { stockCountService } = await import('../../src/main/services/StockCountService.ts')
const { productService } = await import('../../src/main/services/ProductService.ts')
const { toJalaliDate, faDigits, jalaliToday } = await import('@shared/jalali')
const { DEFAULT_MANAGER_PASSWORD: PW } = await import('@shared/receipt')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db

let ok = 0
let bad = 0
const eq = (label, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) {
    ok++
    console.log(`  ✓ ${label}`)
  } else {
    bad++
    console.log(`  ✗ ${label} — انتظار ${JSON.stringify(want)}، دریافت ${JSON.stringify(got)}`.slice(0, 320))
  }
}
const has = (label, text, needle) => {
  const found = String(text ?? '').includes(needle)
  eq(label + (found ? '' : ` · متن: ${String(text).slice(0, 200)}`), found, true)
}
const refuses = async (label, fn, needle) => {
  try {
    await fn()
    bad++
    console.log(`  ✗ ${label} — انتظار رد، اما اجرا شد`)
  } catch (e) {
    if (needle == null || String(e.message ?? '').includes(needle)) {
      ok++
      console.log(`  ✓ ${label}`)
    } else {
      bad++
      console.log(`  ✗ ${label} — پیام: ${String(e.message).slice(0, 200)}`)
    }
  }
}
const card = (variantId) => {
  const r = sql.prepare('SELECT purchasePrice FROM "ProductVariant" WHERE id = ?').get(variantId)
  return Number(r?.purchasePrice ?? -1)
}
const stockOf = (variantId) =>
  Number(sql.prepare('SELECT stock FROM "ProductVariant" WHERE id = ?').get(variantId)?.stock ?? NaN)

// --------------------------------------------------------------------------- بستر
console.log('\n۱) بستر: کالاها و نصب تازه')
const userId = seed.user('خرید و انبار ۴-۱۱x')
const cat = seed.category('شلوار')
const pA = seed.product('شلوار جین', cat)
const vA = seed.variant(pA, 'J-32')
const pD = seed.product('شلوار پارچه‌ای', cat)
const vD = seed.variant(pD, 'P-1')
const pE = seed.product('کلاه بافتنی', cat)
const vE = seed.variant(pE, 'H-1')
const pM = seed.product('کیف مسافرتی', cat)
const vM = seed.variant(pM, 'M-1')

// ۴-۱۱۷ — نخستین فاکتور نصب تازه = ۱ (قبلاً ۳۶۵)
eq('۴-۱۱۷ نخستین شمارهٔ فاکتور خرید در نصب تازه', await purchaseService.nextNo(), 1)

// --------------------------------------------------------------------------- ۴-۱۱۵
console.log('\n۲) ۴-۱۱۵ کارت از تازه‌ترین فاکتور خرید')
const today = jalaliToday()
const yest = toJalaliDate(new Date(Date.now() - 86_400_000))
const inv1 = await purchaseService.create({
  panelPassword: PW, supplierName: 'تولیدی نمونه', settlementType: 'CASH', discountTotal: 0, paidTotal: 3_000_000,
  issuedAtJalali: today, userId,
  lines: [{ variantId: vA, qty: 5, unitPrice: 600_000 }]
})
eq('فاکتور ۱ شمارهٔ ۱', inv1.invoiceNo, 1)
eq('کارت بعد از فاکتور ۱', card(vA), 600_000)

const inv2 = await purchaseService.create({
  panelPassword: PW, supplierName: 'تولیدی نمونه', settlementType: 'CASH', discountTotal: 0, paidTotal: 1_400_000,
  issuedAtJalali: today, userId,
  lines: [
    { variantId: vA, qty: 2, unitPrice: 650_000 },
    { variantId: vD, qty: 1, unitPrice: 100_000 }
  ]
})
eq('کارت بعد از فاکتور ۲ (تازه‌ترین)', card(vA), 650_000)

// ویرایش فاکتور قدیمی‌تر (قیمت) ⇒ کارت دست‌نخورده
await purchaseService.update({
  panelPassword: PW, id: inv1.id, supplierName: 'تولیدی نمونه', settlementType: 'CASH', discountTotal: 0, paidTotal: 3_000_000,
  issuedAtJalali: today, userId,
  lines: [{ variantId: vA, qty: 5, unitPrice: 610_000 }]
})
eq('۴-۱۱۵ ویرایش قیمت فاکتور قدیمی کارت را عوض نمی‌کند', card(vA), 650_000)

// فقط پرداختِ فاکتور قدیمی ⇒ کارت دست‌نخورده
await purchaseService.update({
  panelPassword: PW, id: inv1.id, supplierName: 'تولیدی نمونه', settlementType: 'CASH', discountTotal: 0, paidTotal: 1_000_000,
  issuedAtJalali: today, userId,
  lines: [{ variantId: vA, qty: 5, unitPrice: 610_000 }]
})
eq('۴-۱۱۵ ویرایش فقط پرداخت کارت را عوض نمی‌کند', card(vA), 650_000)

// ثبتِ تاریخ‌گذشته (قدیمی‌تر) ⇒ کارت دست‌نخورده
await purchaseService.create({
  panelPassword: PW, supplierName: 'تولیدی نمونه', settlementType: 'CASH', discountTotal: 0, paidTotal: 500_000,
  issuedAtJalali: yest, userId,
  lines: [{ variantId: vA, qty: 1, unitPrice: 500_000 }]
})
eq('۴-۱۱۵ ثبتِ تاریخ‌گذشته کارت را عوض نمی‌کند', card(vA), 650_000)

// فقط-پرداختِ فاکتور تازه‌تر (بدون تغییر ردیف) ⇒ کارت دست‌نخورده
await purchaseService.update({
  panelPassword: PW, id: inv2.id, supplierName: 'تولیدی نمونه', settlementType: 'CASH', discountTotal: 0, paidTotal: 1_000_000,
  issuedAtJalali: today, userId,
  lines: [
    { variantId: vA, qty: 2, unitPrice: 650_000 },
    { variantId: vD, qty: 1, unitPrice: 100_000 }
  ]
})
eq('۴-۱۱۵ ویرایش پرداختِ فاکتور تازه‌تر کارت را عوض نمی‌کند', card(vA), 650_000)

// برداشتن ردیف از تازه‌ترین ⇐ کارت از بعدی (۶۱۰٬۰۰۰ فاکتور ۱)
await purchaseService.update({
  panelPassword: PW, id: inv2.id, supplierName: 'تولیدی نمونه', settlementType: 'CASH', discountTotal: 0, paidTotal: 100_000,
  issuedAtJalali: today, userId,
  lines: [{ variantId: vD, qty: 1, unitPrice: 100_000 }]
})
eq('۴-۱۱۵ برداشتن ردیف از تازه‌ترین ⇐ کارت از فاکتور بعدی', card(vA), 610_000)

// کالای بی‌فاکتور: قیمت دستی دست نمی‌خورد
sql.prepare('UPDATE "ProductVariant" SET purchasePrice = 999000 WHERE id = ?').run(vM)
await purchaseService.create({
  panelPassword: PW, supplierName: 'تولیدی نمونه', settlementType: 'CASH', discountTotal: 0, paidTotal: 100_000,
  issuedAtJalali: today, userId,
  lines: [{ variantId: vE, qty: 1, unitPrice: 100_000 }]
})
eq('۴-۱۱۵ قیمت دستی کالای بی‌فاکتور دست نمی‌خورد', card(vM), 999_000)

// --------------------------------------------------------------------------- ۴-۱۱۷
console.log('\n۳) ۴-۱۱۷ کنترل‌های نرم خرید')
await refuses(
  '۴-۱۱۷ پرداخت بیش از جمع با پیامِ عدد رد می‌شود',
  () =>
    purchaseService.create({
      panelPassword: PW, supplierName: 'تولیدی نمونه', settlementType: 'CASH', discountTotal: 0, paidTotal: 5_000_000,
      lines: [{ variantId: vD, qty: 1, unitPrice: 500_000 }]
    }),
  `مبلغ پرداخت‌شده (${faDigits('5000000')} ریال) از جمع فاکتور (${faDigits('500000')} ریال) بیشتر است`
)

const futureDate = toJalaliDate(new Date(Date.now() + 3 * 86_400_000))
await refuses(
  '۴-۱۱۷ تاریخ آینده بی تأیید رد می‌شود (پرسش)',
  () =>
    purchaseService.create({
      panelPassword: PW, supplierName: 'تولیدی نمونه', settlementType: 'CASH', discountTotal: 0, paidTotal: 0,
      issuedAtJalali: futureDate,
      lines: [{ variantId: vD, qty: 1, unitPrice: 100_000 }]
    }),
  'تاریخ فاکتور از امروز جلوتر است؛ با همین تاریخ ثبت شود؟'
)
const invF = await purchaseService.create({
  panelPassword: PW, supplierName: 'تولیدی نمونه', settlementType: 'CASH', discountTotal: 0, paidTotal: 0,
  issuedAtJalali: futureDate, confirmFutureDate: true,
  lines: [
    { variantId: vE, qty: 3, unitPrice: 50_000 },
    { variantId: vD, qty: 1, unitPrice: 100_000 }
  ]
})
eq('۴-۱۱۷ تاریخ آینده با تأیید ثبت می‌شود', invF.issuedAtJalali, futureDate)

// ویرایش منفی‌کننده: موجودی vE را کوچک‌تر از حذف ردیف می‌کنیم (۱ − ۳ = ۲−)
sql.prepare('UPDATE "ProductVariant" SET stock = 1 WHERE id = ?').run(vE)
await refuses(
  '۴-۱۱۷ ویرایش منفی‌کننده بی تأیید با فهرست کالاها رد می‌شود',
  () =>
    purchaseService.update({
      panelPassword: PW, id: invF.id, supplierName: 'تولیدی نمونه', settlementType: 'CASH', discountTotal: 0, paidTotal: 0,
      issuedAtJalali: futureDate, confirmFutureDate: true,
      lines: [{ variantId: vD, qty: 1, unitPrice: 100_000 }]
    }),
  'می‌رسد'
)
await purchaseService.update({
  panelPassword: PW, id: invF.id, supplierName: 'تولیدی نمونه', settlementType: 'CASH', discountTotal: 0, paidTotal: 0,
  issuedAtJalali: futureDate, confirmFutureDate: true, confirmNegativeStock: true,
  lines: [{ variantId: vD, qty: 1, unitPrice: 100_000 }]
})
eq('۴-۱۱۷ ویرایش منفی‌کننده با تأیید ثبت می‌شود', stockOf(vE), -2)

// --------------------------------------------------------------------------- ۴-۱۱۶ + ۴-۱۲۴ + ۴-۱۲۸
console.log('\n۴) ۴-۱۱۶ ثبت مازاد · ۴-۱۲۴ هدف کسری · ۴-۱۲۸ پنجرهٔ شمارش')
await refuses(
  '۴-۱۱۶ «افزایش دستی» از پنل کالاها با پیام تازه رد می‌شود',
  () =>
    productService.adjustStock({
      variantId: vA, newQty: stockOf(vA) + 1, kind: 'CORRECTION', note: 'تست', managerPassword: PW
    }),
  'افزایش موجودی از این‌جا ممکن نیست. مازاد شمارش را از «انبارگردانی ← مغایرت ← ثبت مازاد» ثبت کنید'
)

// پنجرهٔ شمارش: دو حرکت در فاصله (سفارش سایت −۱، فروش مغازه −۱) روی vA
const openedAt = new Date(Date.now() - 3_600_000)
sql.prepare(
  `INSERT INTO "StockMovement" (variantId, delta, reason, state, note, createdAt) VALUES (?, ?, ?, 'FINAL', ?, ?)`
).run(vA, -1, 'WOO_SYNC_OUT', 'همگام‌سازی موجودی سایت · سفارش 7771', openedAt.getTime() + 60_000)
sql.prepare(
  `INSERT INTO "StockMovement" (variantId, delta, reason, state, note, createdAt) VALUES (?, ?, ?, 'FINAL', ?, ?)`
).run(vA, -1, 'SALE', 'فروش میز', openedAt.getTime() + 120_000)

const sysA = stockOf(vA)
const sc = await stockCountService.submit({
  userId, openedAt: openedAt.toISOString(),
  items: [{ variantId: vA, countedQty: sysA + 2 }]
})
eq('۴-۱۲۸ پاسخ ثبت، پنجرهٔ حرکت‌ها را دارد', Array.isArray(sc.countWindow), true)
const winA = (sc.countWindow ?? []).find((w) => w.variantId === vA)
eq('۴-۱۲۸ سفارش سایت در پنجره', winA?.siteOrderOut, 1)
eq('۴-۱۲۸ فروش مغازه در پنجره', winA?.shopSaleOut, 1)
has('۴-۱۲۸ خط آگاهی سفارش سایت', (winA?.lines ?? []).join('\n'), 'در فاصلهٔ شمارش ۱ عدد در سایت فروخته شد')
has('۴-۱۲۸ خط آگاهی فروش مغازه', (winA?.lines ?? []).join('\n'), 'در فاصلهٔ شمارش ۱ عدد در مغازه فروخته شد')

// ثبت بدون زمان آغاز ⇐ فیلد خالی (و ردیف کسری برای سنجش «بدون مازاد»)
const sc2 = await stockCountService.submit({ userId, items: [{ variantId: vD, countedQty: Math.max(0, stockOf(vD) - 1) }] })
eq('۴-۱۲۸ بی زمان آغاز، پنجره خالی (null) است', sc2.countWindow, null)

// نگه‌داری در auditLog.after + خواندن در تب مغایرت
const disc = await stockCountService.discrepancy({ onlyMismatched: false })
eq('۴-۱۱۶ نگاشت جلسهٔ هر واریانت برای «ثبت مازاد»', disc.sessionsByVariant?.[vA], sc.id)
const discWin = disc.countWindowByVariant?.[vA]
has('۴-۱۲۸ خط آگاهی از auditLog در گزارش مغایرت', (discWin?.lines ?? []).join('\n'), 'در فاصلهٔ شمارش')

// ۴-۱۱۶ — سقف، شرح و ثبت
await refuses(
  '۴-۱۱۶ شرح کمتر از ۳ حرف رد می‌شود',
  () => stockCountService.recordSurplus({ sessionId: sc.id, variantId: vA, qty: 1, reason: 'ع', managerPassword: PW }),
  'دست‌کم ۳ نویسه'
)
await refuses(
  '۴-۱۱۶ بیش از اختلاف شمارش رد می‌شود',
  () =>
    stockCountService.recordSurplus({ sessionId: sc.id, variantId: vA, qty: 3, reason: 'شمارش اشتباه', managerPassword: PW }),
  'بیشتر از اختلاف شمارش'
)
const beforeA = stockOf(vA)
await stockCountService.recordSurplus({
  sessionId: sc.id, variantId: vA, qty: 1, reason: 'شمارش اشتباه', managerPassword: PW
})
eq('۴-۱۱۶ ثبت مازاد موجودی را ۱ بالا می‌برد', stockOf(vA), beforeA + 1)
const mov = sql
  .prepare(`SELECT reason, refType, refId, note FROM "StockMovement" WHERE variantId = ? ORDER BY id DESC LIMIT 1`)
  .get(vA)
eq('۴-۱۱۶ حرکت با دلیل STOCKTAKE', mov?.reason, 'STOCKTAKE')
eq('۴-۱۱۶ ارجاع جلسهٔ شمارش روی حرکت', [mov?.refType, String(mov?.refId)], ['StockCountSession', String(sc.id)])
has('۴-۱۱۶ یادداشت حرکت، دلیل کاربر را دارد', mov?.note, 'شمارش اشتباه')

// مازاد فقط برای ردیف مازاد (sc2: vD کسری دارد، نه مازاد)
await refuses(
  '۴-۱۱۶ برای ردیف بدون مازاد رد می‌شود',
  () =>
    stockCountService.recordSurplus({
      sessionId: sc2.id, variantId: vD, qty: 1, reason: 'شمارش اشتباه', managerPassword: PW
    }),
  'شمرده بیشتر از سیستم'
)

// ۴-۱۲۴ — هدف اعمال کسری = «موجودی الان − اختلاف لحظهٔ شمارش» از کانال stock:adjust
sql.prepare('UPDATE "ProductVariant" SET stock = 5 WHERE id = ?').run(vM)
const scShort = await stockCountService.submit({
  userId,
  items: [{ variantId: vM, countedQty: 3 }]
})
// بعد از شمارش، موجودی عوض می‌شود (فروش/خطای شمردن) تا «موجودی الان» ≠ عدد شمرده
sql.prepare('UPDATE "ProductVariant" SET stock = 6 WHERE id = ?').run(vM)
const dShort = (await stockCountService.discrepancy({ onlyMismatched: false })).rows.find((r) => r.variantId === vM)
eq('۴-۱۲۴ اختلاف لحظهٔ شمارش منفی است', (dShort?.diffAtCount ?? 0) < 0, true)
const nowM = stockOf(vM)
const targetM = nowM + dShort.diffAtCount // کم کردن اختلاف از موجودی الان
await productService.adjustStock({
  variantId: vM, newQty: targetM, kind: 'DAMAGE', note: 'طبق انبارگردانی', managerPassword: PW
})
eq('۴-۱۲۴ هدف = موجودی الان + اختلاف (نه عدد شمرده)', stockOf(vM), targetM)
eq('۴-۱۲۴ هدف با عدد شمرده فرق دارد (موجودی بعد از شمارش عوض شده)', targetM === (dShort.countedQty ?? -1), false)

console.log(`\n${bad === 0 ? '✓' : '✗'} ${ok} بررسی موفق · ${bad} ناموفق`)
process.exit(bad === 0 ? 0 : 1)
