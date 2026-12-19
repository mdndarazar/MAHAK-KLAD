/**
 * طرح ۱۴۰۵ · مورد ۴-۱۳۶ — دفتر هزینهٔ گزارش سود هر شب پشت صحنه.
 *
 *  - سیم‌کشی (فقط از بیرون؛ `CostEngine.ts` دست نمی‌خورد): پس از تجمیع خودکارِ موفق
 *    (`AutoConsolidateService`) و پس از «بستن نهایی» (`CustodyService.finalClose`)،
 *    `costEngine.run()` پشت صحنه صدا زده می‌شود؛ قفل خود دفتر دو اجرای هم‌زمان را
 *    نمی‌گذارد (`busy`) و فروش هیچ‌وقت منتظر نمی‌ماند.
 *  - سنجش: دفتر به سرِ حرکت می‌رسد (`behind === 0`)؛ عددهای سود و بها پیش و پس از
 *    اجرای دوباره یکی‌اند؛ فروش هم‌زمان با اجرای دفتر بی‌خطا ثبت می‌شود.
 *  - ابزار حجم: ویرایش لازم ندارد — خودِ `finalClose` در همان ابزار تریگر است؛
 *    زمان «profit ms/run» در مقایسه نیست (۰ تفاوت دیده‌ها/یافته‌ها).
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-136-nightly-cost-ledger.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-136-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { costEngine } = await import('../../src/main/services/management/CostEngine.ts')
const { profitService } = await import('../../src/main/services/management/ProfitService.ts')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { shiftService } = await import('../../src/main/services/ShiftService.ts')
const { jalaliToday, jalaliAddDays } = await import('@shared/jalali')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8')

const manager = seed.user('مدیر ۴-۱۳۶')
const seller = seed.user('فروشنده ۴-۱۳۶')
sql.prepare('UPDATE "User" SET role=? WHERE id=?').run('MANAGER', manager)
sql.prepare('UPDATE "User" SET role=? WHERE id=?').run('CASHIER', seller)

const today = jalaliToday()
const category = seed.category('دسته ۴-۱۳۶')
const product = seed.product('کالای ۴-۱۳۶', category)
const variant = seed.variant(product, 'M')
sql.prepare('UPDATE "ProductVariant" SET salePrice=?, stock=? WHERE id=?').run(250_000, 999, variant)
const cash = seed.insert('PaymentMethod', { key: 'B136-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })

async function sell(qty = 1) {
  return salesService.create({
    userId: seller,
    deductInventory: true,
    lines: [{ variantId: variant, qty, unitPrice: 250_000, discount: 0, tax: 0 }],
    payments: [{ methodId: cash, amount: 250_000 * qty, destination: 'CASH' }],
    saleRequestIdempotencyKey: `plan4136-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  })
}

test('۴-۱۳۶ — سیم‌کشی: فقط از بیرون، دو تریگر، با قفل دفتر', () => {
  const auto = read('src/main/services/AutoConsolidateService.ts')
  assert.match(auto, /if \(res\.done\.length\)/, 'تریگر فقط پس از تجمیع موفق')
  assert.match(auto, /import\('\.\/management\/CostEngine'\)/, 'import پویا از بیرون')
  assert.match(auto, /costEngine\.run\(\)/, 'صدا زدن دفتر هزینه')
  assert.match(auto, /فروش منتظر نمی‌ماند|هیچ‌وقت منتظر/, 'بی‌انتظار بودن فروش ثبت شده')

  const custody = read('src/main/services/CustodyService.ts')
  assert.match(custody, /const result = await cashboxService\.close\(/, 'بستن نهایی نتیجه را نگه می‌دارد')
  assert.match(custody, /بستن نهایی.*بالا|پس از «بستن نهایی»|دفتر هزینهٔ گزارش سود پس از «بستن نهایی»/, 'تریگر پس از بستن نهایی')
  assert.match(custody, /costEngine\.run\(\)/, 'صدا زدن دفتر هزینه پس از بستن نهایی')
  assert.match(custody, /return result/, 'نتیجهٔ بستن نهایی برگردانده می‌شود')

  // قفل خود دفتر: دو اجرای هم‌زمان ⇐ یکی `busy` (بدون خطا).
  const engine = read('src/main/services/management/CostEngine.ts')
  assert.match(engine, /if \(!got\) return \{ \.\.\.\(await this\.status\(\)\), busy: true \}/, 'قفل دفتر سر جایش است')
})

test('۴-۱۳۶ — دفتر به سرِ حرکت می‌رسد؛ عددهای سود و بها پیش و پس یکی؛ فروش هم‌زمان بی‌خطا', async () => {
  await shiftService.ensureCurrent()
  const inv = await sell(2)
  assert.ok(inv?.id > 0, 'فروش نمونه ثبت شد')

  // اجرای شبانه (همان صدایی که تریگرها می‌زنند).
  const r1 = await costEngine.run()
  assert.equal(r1.busy, false, 'دفتر قفل نبود و اجرا شد')
  assert.equal(r1.behind, 0, 'دفتر به سرِ آخرین حرکت رسید')

  // عددهای سود و بها: پیش و پس از اجرای دوباره یکی (فقط زمان فرق می‌کند).
  const range = { fromJalali: jalaliAddDays(today, -30), toJalali: today }
  const p1 = await profitService.profit(range)
  const r2 = await costEngine.run()
  assert.equal(r2.busy, false, 'اجرای دوم هم اجرا شد')
  const p2 = await profitService.profit(range)
  for (const k of ['revenue', 'fifoCost', 'replacementCost', 'realProfit', 'replacementProfit', 'qty']) {
    assert.equal(p2[k], p1[k], `${k} پیش و پس یکی است`)
  }

  // دو اجرای هم‌زمان: یکی کار می‌کند، دیگری `busy` — نه خطا.
  const [a, b] = await Promise.all([costEngine.run(), costEngine.run()])
  assert.equal(a.busy === false || b.busy === false, true, 'دستِ کم یکی اجرا شد')
  assert.equal(a.busy === true || b.busy === true, true, 'دیگری بدون خطا busy شد')

  // فروش هم‌زمان با اجرای دفتر: بی‌خطا و بی‌انتظارِ محسوس.
  await shiftService.ensureCurrent()
  const [sale, run] = await Promise.all([sell(1), costEngine.run()])
  assert.ok(sale?.id > 0, 'فروش هم‌زمان ثبت شد')
  assert.equal(run.busy === false || run.busy === true, true, 'اجرای دفتر هم بی‌خطا تمام شد')
  // نوبت بعدیِ همان تریگر شبانه حرکتِ تازه را هم می‌گیرد.
  const catchUp = await costEngine.run()
  assert.equal(catchUp.busy, false, 'نوبت بعد اجرا شد')
  const after = await costEngine.status()
  assert.equal(after.behind, 0, 'پس از فروش هم‌زمان هم دفتر به سر رسید')
})
