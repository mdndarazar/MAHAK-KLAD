/**
 * ===========================================================================
 * دفتر آزمون ۴-۱۲۵/۴-۱۲۶/۴-۱۲۷ — سایت (دستهٔ ۹، گام ۳).
 *
 *  · ۴-۱۲۵ خط «از راه سایت» زیر کارت «انباشت در کالا»: فروش سایت و تغییر
 *    دستی دو عدد جدا؛ هیچ عددی از خود کارت (انباشت/خرید/فروش/سود) عوض
 *    نمی‌شود؛ بی حرکت سایت خطی نمی‌آید.
 *  · ۴-۱۲۶ ستون «فروش سایت ۳۰روز» + ستون‌های قفسه (پوشش/خواب/نرخ/حراج/
 *    پیشنهاد سفارش) با مغازه+سایت؛ «فروش ۳۰/۹۰ روز» فقط مغازه؛ بی اتصال
 *    سایت، گزارش عین امروز و ستون تازه نمی‌آید.
 *  · ۴-۱۲۷ متن‌های «سایت مرجع» (کم/زیاد)، خط راهنمای «جنس تازه با فاکتور
 *    خرید» و پسوند یادداشت « · ویرایش در پنل سایت».
 *
 *     node --import ./test/harness/register.mjs tests/test-log/tl-4-125-127-site.mjs
 * ===========================================================================
 */
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl412x-site-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
process.env.HARNESS_BIGINT = '1'

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { stockInsightService } = await import('../../src/main/services/management/StockInsightService.ts')
const { toJalaliDate } = await import('@shared/jalali')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const today = toJalaliDate(new Date())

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
  eq(label + (found ? '' : ` · متن: ${String(text).slice(0, 160)}`), found, true)
}

const root = resolve(process.cwd())
const read = (rel) => readFileSync(join(root, rel), 'utf8')

// --------------------------------------------------------------------------- بستر
console.log('\n۱) بستر: کالا، خرید با لات، بدون سایت')
// ---------------------------------------------------------------------------
const userId = seed.user('گزارش سایت ۴-۱۲x')
const cat = seed.category('روسری')
const p = seed.product('شال نمونه', cat)
const vSite = seed.variant(p, 'S-1') // به سایت وصل می‌شود
const vShop = seed.variant(p, 'B-1') // فقط مغازه
sql.prepare('UPDATE "ProductVariant" SET stock = 3, salePrice = 3500000, purchasePrice = 2000000 WHERE id = ?').run(vSite)
sql.prepare('UPDATE "ProductVariant" SET stock = 2, salePrice = 7000000, purchasePrice = 4000000 WHERE id = ?').run(vShop)

const buyNo = seed.insert('PurchaseInvoice', {
  invoiceNo: 2901,
  issuedAtJalali: today,
  issuedAt: Date.now(),
  goodsTotal: 6_000_000,
  discountTotal: 0,
  grandTotal: 6_000_000,
  status: 'CONFIRMED'
})
seed.insert('PurchaseInvoiceItem', { invoiceId: buyNo, variantId: vSite, qty: 3, unitPrice: 2_000_000, lineTotal: 6_000_000 })
seed.insert('PurchaseLot', {
  variantId: vSite,
  qtyIn: 3,
  qtyLeft: 3,
  unitCost: 2_000_000,
  lotDate: Date.now() - 86_400_000,
  source: 'PURCHASE',
  purchaseInvoiceId: buyNo,
  approx: 0
})

const pvs0 = await stockInsightService.purchaseVsSale({ fromJalali: today, toJalali: today }, { withCost: true })
eq('۴-۱۲۵ بدون حرکت سایت: خط «از راه سایت» نیست', pvs0.siteNote ?? null, null)

const st0 = await stockInsightService.stock({ fromJalali: today, toJalali: today }, { withCost: true })
const st0Site = st0.rows.find((r) => r.variantId === vSite)
eq('۴-۱۲۶ بدون اتصال: siteConnected خاموش', st0.siteConnected, false)
eq('۴-۱۲۶ بدون اتصال: ستون تازه در ردیف نیست', 'siteSold30' in (st0Site ?? {}), false)

// --------------------------------------------------------------------------- اتصال + حرکت سایت
console.log('\n۲) اتصال سایت + فروش سایت ۳ و تغییر دستی +۱')
// ---------------------------------------------------------------------------
seed.insert('WooProductLink', {
  variantId: vSite,
  wooProductId: 301,
  holderKey: 'p:301',
  sku: 'S-1',
  remoteName: 'Shawl',
  manageStock: true,
  status: 'ACTIVE',
  lastWooQty: 1,
  lastMahakQty: 1
})

const now = Date.now()
const siteSale = seed.insert('StockMovement', {
  variantId: vSite,
  delta: -3,
  reason: 'WOO_SYNC_OUT',
  state: 'FINAL',
  refType: 'WooSync',
  note: 'همگام‌سازی موجودی سایت · سفارش 5001',
  createdAt: now
})
seed.insert('StockMovement', {
  variantId: vSite,
  delta: 1,
  reason: 'WOO_SYNC_ADJUST',
  state: 'FINAL',
  refType: 'WooSync',
  note: 'همگام‌سازی موجودی سایت · ویرایش در پنل سایت',
  createdAt: now + 1000
})
sql.prepare('UPDATE "ProductVariant" SET stock = 1 WHERE id = ?').run(vSite) // ۳ − ۳ + ۱

const pvs1 = await stockInsightService.purchaseVsSale({ fromJalali: today, toJalali: today }, { withCost: true })
console.log(`    · siteNote: ${pvs1.siteNote}`)
has('۴-۱۲۵ خط هست و «فروش سایت ۳ عدد» می‌گوید', pvs1.siteNote, 'فروش سایت ۳ عدد')
has('۴-۱۲۵ بهای خرید فروش سایت از لات (۳×۲م = ۶م)', pvs1.siteNote, 'بهای خرید ۶٬۰۰۰٬۰۰۰ ریال')
has('۴-۱۲۵ تغییر دستی جدا با علامت +', pvs1.siteNote, 'تغییر دستی از راه سایت +۱ عدد')
has('۴-۱۲۵ بهای تغییر دستی (۲م از همان لات)', pvs1.siteNote, '۲٬۰۰۰٬۰۰۰ ریال')
has('۴-۱۲۵ جملهٔ «انباشت آن‌ها را نمی‌بیند»', pvs1.siteNote, '«انباشت» آن‌ها را نمی‌بیند')
has('۴-۱۲۵ «در سود و زیان مغازه نیستند»', pvs1.siteNote, 'در سود و زیان مغازه نیستند')

eq('۴-۱۲۵ انباشت عوض نشد (قبل = بعد)', pvs1.accumulation, pvs0.accumulation)
eq('۴-۱۲۵ بهای فروختهٔ مغازه عوض نشد', pvs1.fifoSoldCost, pvs0.fifoSoldCost)
eq('۴-۱۲۵ خرید تأییدشده عوض نشد', pvs1.purchaseTotal, pvs0.purchaseTotal)

const st1 = await stockInsightService.stock({ fromJalali: today, toJalali: today }, { withCost: true })
const s1 = st1.rows.find((r) => r.variantId === vSite)
const b1 = st1.rows.find((r) => r.variantId === vShop)
eq('۴-۱۲۶ با اتصال: siteConnected روشن', st1.siteConnected, true)
eq('۴-۱۲۶ ستون تازه: فروش سایت ۳۰روز = ۳', s1?.siteSold30, 3)
eq('۴-۱۲۶ «فروش ۳۰روز» فقط مغازه می‌ماند (۰)', s1?.netSold30, 0)
eq('۴-۱۲۶ «فروش ۹۰روز» فقط مغازه می‌ماند (۰)', s1?.netSold90, 0)
eq('۴-۱۲۶ پوشش روز قفسه: موجودی ۱ با ۳ فروش ۳۰روزه ⇒ ۱۰ روز', s1?.coverDays, 10)
eq('۴-۱۲۶ «هرگز فروش» با فروش سایت از بین رفت', s1?.neverSold, false)
eq('۴-۱۲۶ در «پیشنهاد سفارش» آمد (پوشش ۱۰ ≤ ۱۰)', (st1.reorder ?? []).some((r) => r.variantId === vSite), true)
eq('۴-۱۲۶ کالای بدون سایت: ستونش صفر است', b1?.siteSold30, 0)
eq('۴-۱۲۶ نرخ فروش قفسه‌ای (۳÷ (۳+۱) = ۷۵٪)', s1?.sellThrough, 75)

// --------------------------------------------------------------------------- ۴-۱۲۷ — متن‌ها
console.log('\n۳) ۴-۱۲۷ — متن‌های «سایت مرجع»، راهنما و پسوند یادداشت')
// ---------------------------------------------------------------------------
const page = read('src/renderer/src/pages/WooSync.tsx')
const svc = read('src/main/services/WooSyncService.ts')
const reports = read('src/renderer/src/pages/ManagementReports.tsx')

has('۴-۱۲۷ خط کاهش (سایت مرجع)', page, 'موجودی فروشگاه از')
has('۴-۱۲۷ «… عدد کم می‌شود» + هشدار سود/انبارگردانی', page, 'عدد کم می‌شود. این فروش یا کسری مغازه نیست')
has('۴-۱۲۷ «… عدد بی فاکتور خرید و با آخرین قیمت خرید اضافه می‌شود»', page, 'عدد بی فاکتور خرید و با آخرین قیمت خرید اضافه می‌شود')
has('۴-۱۲۷ جنس تازه با فاکتور خرید (راهنما، هر دو بخش)', page, 'جنس تازه را با فاکتور خرید در برنامه وارد کنید')
eq('۴-۱۲۷ راهنما دو بار آمده (اتصال کالاها + نصب)', (page.match(/جنس تازه را با فاکتور خرید/g) ?? []).length >= 2, true)
eq('۴-۱۲۷ خط زندهٔ پیش‌نمایش وصل دوباره', page.includes('siteAlignLine(resumePreview.mahakStock'), true)
eq('۴-۱۲۷ خط زندهٔ ردیف صف تأیید', page.includes('siteAlignLine((a.payload as any).mahakStock'), true)
eq('۴-۱۲۷ خط زندهٔ مبنای اتصال اولیه فقط با «سایت مرجع»', page.includes('decision === WooResumeDecision.WOO_WINS && selectedVariantId'), true)
eq('۴-۱۲۷ برابر ⇐ بدون خط (null در siteAlignLine)', /a === b\) return null/.test(page), true)
has('۴-۱۲۷ پسوند یادداشت « · ویرایش در پنل سایت»', svc, " : ' · ویرایش در پنل سایت'")
has('۴-۱۲۷ آغاز یادداشت همان می‌ماند', svc, 'همگام‌سازی موجودی سایت${raw.order_id')
has('۴-۱۲۶ ستون تازه در جدول صفحه', reports, 'فروش سایت ۳۰روز')
eq('۴-۱۲۶ ستون فقط با siteConnected', reports.includes('{data?.siteConnected ? <th>فروش سایت ۳۰روز</th> : null}'), true)

// --------------------------------------------------------------------------- جمع
console.log(`\nنتیجه: ${ok} درست، ${bad} خطا`)
if (bad > 0) process.exitCode = 1
