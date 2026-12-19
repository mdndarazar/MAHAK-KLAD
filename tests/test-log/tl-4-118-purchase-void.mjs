/**
 * ===========================================================================
 * دفتر آزمون ۴-۱۱۸ — «ابطال فاکتور خرید» (دستهٔ ۹، گام ۵).
 *
 *  · دکمه/کانال ابطال با رمز «ثبت فاکتور خرید» و دلیل اجباری (≥۳ نویسه).
 *  · برگشت موجودی مثل «برداشتن ردیف»: حرکت منفی PURCHASE_EDIT با ارجاع همین
 *    فاکتور؛ لات‌های فاکتور صفر می‌شوند؛ منفی‌شدن ⇐ همان خط زرد و تأیید ۴-۱۱۷.
 *  · فاکتور می‌ماند + مهر VOIDED؛ از جمع خرید بیرون؛ «قیمت خرید» کارت از
 *    تازه‌ترین فاکتورِ باطل‌نشده (۴-۱۱۵) بازخوانی می‌شود.
 *  · سود فروش‌های قبلی دست نمی‌خورد؛ ویرایش/ابطال دوبارهٔ فاکتور باطل ⇐ رد.
 *  · پیام «مهم» تلگرام/بله: «🧾 فاکتور خرید … باطل شد · مبلغ … · دلیل … · تأیید: …».
 *  · بازسازی دفتر بها از صفر ⇐ همان اعداد پیش از بازسازی.
 *
 *     node --import ./test/harness/register.mjs tests/test-log/tl-4-118-purchase-void.mjs
 * ===========================================================================
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl4118-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
process.env.HARNESS_BIGINT = '1'

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { purchaseService } = await import('../../src/main/services/PurchaseService.ts')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { costEngine } = await import('../../src/main/services/management/CostEngine.ts')
const { auditPageToEvents, emptyLookups } = await import('../../src/main/services/cloud/messenger/messengerEvents.ts')
const { toJalaliDate, jalaliToday } = await import('@shared/jalali')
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
const card = (variantId) =>
  Number(sql.prepare('SELECT purchasePrice FROM "ProductVariant" WHERE id = ?').get(variantId)?.purchasePrice ?? -1)
const stockOf = (variantId) =>
  Number(sql.prepare('SELECT stock FROM "ProductVariant" WHERE id = ?').get(variantId)?.stock ?? NaN)
const lotLeftOfInvoice = (invoiceId) =>
  Number(
    sql.prepare('SELECT COALESCE(SUM("qtyLeft"),0) q FROM "PurchaseLot" WHERE "purchaseInvoiceId" = ?').get(invoiceId)
      ?.q ?? -1
  )
const listTotals = async () => {
  const r = await purchaseService.list({})
  return { grand: Number(r.totals.grandTotal), paid: Number(r.totals.paidTotal), rows: [...r] }
}
const saleCostRows = () =>
  sql
    .prepare(
      'SELECT "saleItemId", "variantId", qty, "fifoCost", revenue, "costStatus" FROM "SaleItemCost" ORDER BY "saleItemId"'
    )
    .all()
    .map((r) => ({ ...r, fifoCost: Number(r.fifoCost), revenue: Number(r.revenue) }))

// --------------------------------------------------------------------------- بستر
console.log('\n۱) بستر: کالاها، فاکتور A و فاکتور تازه‌ترین B')
const userId = seed.user('ابطال خرید ۴-۱۱۸')
const shiftId = seed.insert('Shift', {
  name: 'شیفت ۴-۱۱۸',
  number: 1,
  dayJalali: toJalaliDate(new Date()),
  openedAt: Date.now(),
  userId
})
const cash = seed.insert('PaymentMethod', { key: 'TL4118-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const cat = seed.category('شلوار ۴-۱۱۸')
const pJ = seed.product('جین ۴-۱۱۸', cat)
const vJ = seed.variant(pJ, 'J-V')
const pK = seed.product('کلاه ۴-۱۱۸', cat)
const vK = seed.variant(pK, 'K-V')
const today = jalaliToday()

const invA = await purchaseService.create({
  panelPassword: PW,
  supplierName: 'تولیدی نمونه',
  settlementType: 'CASH',
  issuedAtJalali: toJalaliDate(new Date(Date.now() - 2 * 86_400_000)),
  discountTotal: 0,
  paidTotal: 5_800_000,
  userId,
  lines: [
    { variantId: vJ, qty: 10, unitPrice: 500_000 },
    { variantId: vK, qty: 4, unitPrice: 200_000 }
  ]
})
eq('موجودی پس از A', [stockOf(vJ), stockOf(vK)], [10, 4])
const invB = await purchaseService.create({
  panelPassword: PW,
  supplierName: 'تولیدی نمونه',
  settlementType: 'CASH',
  discountTotal: 0,
  paidTotal: 3_000_000,
  userId,
  lines: [{ variantId: vJ, qty: 5, unitPrice: 600_000 }]
})
eq('موجودی پس از B', stockOf(vJ), 15)
eq('کارت از تازه‌ترین (B)', card(vJ), 600_000)
const beforeVoid = await listTotals()
eq('جمع خرید پیش از ابطال = A + B', beforeVoid.grand, Number(invA.grandTotal) + Number(invB.grandTotal))

// --------------------------------------------------------------------------- فروش جزئی
console.log('\n۲) فروش جزئی از لات‌ها (سود فروش باید پس از ابطال همان بماند)')
await salesService.create({
  userId,
  shiftId,
  lines: [{ variantId: vJ, qty: 3, unitPrice: 1_000_000, discount: 0, tax: 0 }],
  payments: [{ methodId: cash, amount: 3_000_000 }]
})
await costEngine.run()
const costBefore = saleCostRows()
eq('فروش جزئی ساخته شد', costBefore.length >= 1, true)
eq('موجودی پس از فروش', stockOf(vJ), 12)

// --------------------------------------------------------------------------- گیت‌ها
console.log('\n۳) گیت‌ها: دلیل اجباری، رمز «ثبت فاکتور خرید»')
await refuses(
  'ابطال بدون دلیل رد می‌شود',
  () => purchaseService.void({ id: invB.id, panelPassword: PW, userId }),
  'دلیل ابطال فاکتور خرید الزامی'
)
await refuses(
  'ابطال بدون رمز رد می‌شود',
  () => purchaseService.void({ id: invB.id, reason: 'ثبت اشتباه', userId }),
  'تأیید مدیر لازم دارد'
)
eq('پس از دو رد، فاکتور سر جایش است', stockOf(vJ), 12)

// --------------------------------------------------------------------------- ابطال عادی
console.log('\n۴) ابطال B: موجودی/لات‌ها برمی‌گردند، جمع خرید کم می‌شود، کارت از بعدی')
const voidedB = await purchaseService.void({ id: invB.id, reason: 'ثبت اشتباه', panelPassword: PW, userId })
eq('وضعیت VOIDED', String(voidedB.status), 'VOIDED')
eq('موجودی J پس از ابطال B (۱۲−۵)', stockOf(vJ), 7)
await costEngine.run()
eq('لات‌های B صفر شد', lotLeftOfInvoice(invB.id), 0)
eq('کارت به تازه‌ترینِ باطل‌نشده (A) برگشت', card(vJ), 500_000)
const afterVoid = await listTotals()
eq('جمع خرید کم شد (= فقط A)', afterVoid.grand, Number(invA.grandTotal))
const rowB = afterVoid.rows.find((r) => r.invoiceNo === invB.invoiceNo)
eq('ردیف B در فهرست می‌ماند', !!rowB, true)
eq('مهر VOIDED روی ردیف B', String(rowB?.status), 'VOIDED')
eq('مهر با دلیل و نام تأییدکننده', rowB?.voidInfo, { reason: 'ثبت اشتباه', confirmedBy: 'ابطال خرید ۴-۱۱۸' })
const costAfterB = saleCostRows()
eq('سود/بهای فروش قبل از ابطال همان می‌ماند', costAfterB, costBefore)

// --------------------------------------------------------------------------- سابقه و پیام مهم
console.log('\n۵) سابقه: ردیع PURCHASE_VOID با دلیل و نام تأییدکننده + پیام «مهم»')
const arow = sql
  .prepare(
    `SELECT id, at, userId, action, entity, entityId, after, note FROM "AuditLog" WHERE action = 'PURCHASE_VOID' ORDER BY id DESC LIMIT 1`
  )
  .get()
eq('ردیف AuditLog ثبت شد', !!arow, true)
const afterJson = JSON.parse(String(arow?.after ?? '{}'))
eq('دلیل در سابقه', afterJson.voidCause, 'ثبت اشتباه')
eq('نام تأییدکننده در سابقه', afterJson.confirmedBy, 'ابطال خرید ۴-۱۱۸')
has('یادداشت حاوی دلیل است', arow?.note, 'دلیل: ثبت اشتباه')
{
  const ctx = { offsetHours: 0, threshold: 100_000, includeCustomerName: false, data: emptyLookups() }
  const evs = auditPageToEvents(
    [
      {
        id: arow.id,
        at: Number(arow.at),
        userId: arow.userId,
        action: arow.action,
        entity: arow.entity,
        entityId: arow.entityId,
        after: arow.after,
        note: arow.note
      }
    ],
    ctx,
    { closeShiftIds: [] }
  )
  eq('یک رویداد پیام', evs.length, 1)
  eq('پیام «مهم» است', evs[0]?.important, true)
  has('عنوان: باطل شد', evs[0]?.title, 'باطل شد')
  const line = (evs[0]?.lines ?? []).join(' ')
  has('خط: مبلغ', line, 'مبلغ')
  has('خط: دلیل', line, 'دلیل: ثبت اشتباه')
  has('خط: تأیید', line, 'تأیید: ابطال خرید ۴-۱۱۸')
}

// --------------------------------------------------------------------------- بایگانی
console.log('\n۶) فاکتور باطل: نه ویرایش می‌شود نه دوباره باطل')
await refuses(
  'ویرایش فاکتور باطل رد می‌شود',
  () =>
    purchaseService.update({
      id: invB.id,
      panelPassword: PW,
      supplierName: 'تولیدی نمونه',
      settlementType: 'CASH',
      discountTotal: 0,
      paidTotal: 3_000_000,
      lines: [{ variantId: vJ, qty: 5, unitPrice: 600_000 }]
    }),
  'قابل ویرایش نیست'
)
await refuses(
  'ابطال دوباره رد می‌شود',
  () => purchaseService.void({ id: invB.id, reason: 'دوباره', panelPassword: PW, userId }),
  'قبلاً باطل شده'
)

// --------------------------------------------------------------------------- بازسازی دفتر
console.log('\n۷) بازسازی دفتر بها از صفر ⇐ همان اعداد پیش از بازسازی')
const costBeforeRebuild = saleCostRows()
const rb = await costEngine.rebuild()
eq('بازسازی انجام شد', rb?.rebuilt, true)
const costAfterRebuild = saleCostRows()
eq('بهای فروش/سود پس از بازسازی همان است', costAfterRebuild, costBeforeRebuild)

// --------------------------------------------------------------------------- ابطال پس از فروش بخشی
console.log('\n۸) ابطال پس از فروش بخشی: خط زرد و تأیید «بله، ذخیره کن»')
await salesService.create({
  userId,
  shiftId,
  lines: [{ variantId: vK, qty: 3, unitPrice: 1_000_000, discount: 0, tax: 0 }],
  payments: [{ methodId: cash, amount: 3_000_000 }]
})
await costEngine.run()
const costBeforeVoidA = saleCostRows()
eq('موجودی K پس از فروش جزئی', stockOf(vK), 1)
await refuses(
  'ابطال A با موجودی منفی بدون تأیید رد می‌شود (فهرست کالاها)',
  () => purchaseService.void({ id: invA.id, reason: 'اشتباه در ثبت', panelPassword: PW, userId }),
  'بله، ذخیره کن'
)
eq('پس از رد بدون تأیید، موجودی‌ها دست نخورده', [stockOf(vJ), stockOf(vK)], [7, 1])
const voidedA = await purchaseService.void({
  id: invA.id,
  reason: 'اشتباه در ثبت',
  panelPassword: PW,
  userId,
  confirmNegativeStock: true
})
eq('ابطال A با تأیید ثبت شد', String(voidedA.status), 'VOIDED')
eq('موجودی‌های منفی پس از ابطال A', [stockOf(vJ), stockOf(vK)], [-3, -3])
await costEngine.run()
eq('لات‌های A صفر شد', lotLeftOfInvoice(invA.id), 0)
const finalTotals = await listTotals()
eq('جمع خرید پس از هر دو ابطال صفر', finalTotals.grand, 0)
eq('ردیف‌ها با مهر باطل می‌مانند', finalTotals.rows.map((r) => String(r.status)), ['VOIDED', 'VOIDED'])
eq('بهای فروش‌های قبلی پس از ابطال منفی همان است', saleCostRows(), costBeforeVoidA)
eq('کارتِ بی‌فاکتور دست نمی‌خورد', [card(vJ), card(vK)], [500_000, 200_000])

// --------------------------------------------------------------------------- جمع‌بندی
console.log(`\nنتیجه: ${ok} درست، ${bad} نادرست`)
if (bad > 0) process.exitCode = 1
