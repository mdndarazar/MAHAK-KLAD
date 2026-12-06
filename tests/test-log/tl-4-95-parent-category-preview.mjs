/**
 * دفتر آزمون ۴-۹۵ — پیش‌نمایش کارتِ محدود به دستهٔ والد روی کالای زیردسته (`StoreCreditService.preview`؛ همان قاعدهٔ ثبت).
 *
 *  - پیش‌نمایش دستهٔ هر کالا را با همهٔ نیاکانش خودش از پایگاه داده می‌خواند (مثل `linesForInvoice` در ثبت فروش)، نه از صفحه؛
 *    پس پیش‌نمایش و ثبت همیشه یک جواب می‌دهند.
 *  - کارت «پوشاک» و سبد «مانتو زنانه + ماگ» ⇐ پیش‌نمایش ۳۰۰٬۰۰۰ و ماگ بیرون (پیش از این: «هیچ‌کدام از اقلام … نمی‌خواند»)؛
 *    کارت «مردانه» روی ماگ ⇐ همان رد امروز؛ دستهٔ دروغ در محمولهٔ صفحه اثری ندارد.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-95-parent-category-preview.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-95-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { posPreviewPayload } = await import('../../src/shared/creditUi.ts')
const { posMultiCreditPlan } = await import('../../src/shared/posMultiCreditPlan.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (v) => Number(v ?? 0)
const userId = seed.user('فروشنده ۴-۹۵')
const shiftId = seed.insert('Shift', { name: 'شیفت ۴-۹۵', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'TL495-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const clothes = seed.category('پوشاک ۴-۹۵')
const women = seed.category('زنانه ۴-۹۵', clothes)
const men = seed.category('مردانه ۴-۹۵', clothes)
const home = seed.category('خانه ۴-۹۵')
const variantOf = (categoryId, name, price) => {
  const id = seed.variant(seed.product(name, categoryId), name)
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ? WHERE id = ?').run(price, id)
  return { id, price, categoryId }
}
const MANTO = variantOf(women, 'مانتو زنانه', 400000)
const MUG = variantOf(home, 'ماگ', 100000)

const issue = async (amount, extra = {}) => {
  const safe = await storeCreditService.issueManual({ amount, multiUse: false, carryRemainder: true, userId, managerPassword: DEFAULT_MANAGER_PASSWORD, ...extra })
  return { id: safe.id, code: seed.one('SELECT code FROM "StoreCredit" WHERE id=?', safe.id).code }
}
/** همان ردیف‌هایی که دو صفحه برای پیش‌نمایش می‌فرستند: فقط دستهٔ خودِ کالا */
const pageLines = (vs) => vs.map((v) => ({ variantId: v.id, qty: 1, categoryId: v.categoryId, lineTotal: v.price }))
const preview = async (code, vs, lines = pageLines(vs)) => {
  const payable = vs.reduce((s, v) => s + v.price, 0)
  return storeCreditService.preview({ ...posPreviewPayload({ code, payable, requested: null, customerId: null, lines }), userId })
}
const NOT_FIT = /هیچ‌کدام از اقلام این فاکتور با محدودیت این اعتبار \(کالا\/دسته‌بندی\) نمی‌خواند/

test('a «clothes» card on «women\'s manto + mug» ⇒ the preview takes 300,000 and leaves the mug out, as the sale itself does (owner device test)', async () => {
  const c = await issue(300000, { restrictScope: 'CATEGORY', restrictCategoryIds: [clothes] })
  const p = await preview(c.code, [MANTO, MUG])
  assert.equal(p.ok, true, p.error ?? '')
  assert.equal(n(p.applied), 300000)
  assert.deepEqual(p.eligibleVariantIds, [MANTO.id])
  assert.deepEqual(p.excludedVariantIds, [MUG.id])

  // برنامهٔ صفحه با همین پیش‌نمایش: ۳۰۰٬۰۰۰ از کارت، ۲۰۰٬۰۰۰ نقد؛ و ثبت فروش همان عدد را برمی‌دارد
  const lines = pageLines([MANTO, MUG])
  const plan = posMultiCreditPlan({ payable: 500000, rows: [{ id: 'p', code: c.code, expiresAt: null, restrictScope: 'CATEGORY', preview: p }], lines, requestedInput: null })
  assert.deepEqual([plan.applied, plan.cashDue, plan.excludedVariantIds], [300000, 200000, [MUG.id]])
  const sale = await salesService.create({
    userId, shiftId,
    lines: [MANTO, MUG].map((v) => ({ variantId: v.id, qty: 1, unitPrice: v.price, discount: 0, tax: 0 })),
    payments: [{ methodId: cash, amount: plan.cashDue }],
    storeCredits: [{ code: c.code, requestedAmount: plan.appliedById.p }]
  })
  assert.equal(n(sale.storeCreditApplied), 300000, 'preview and sale give one answer')
  assert.equal(n(sale.paidTotal), 500000)
})

test('the wholesale page gets the same share (scenario D3 of the store-credit tool)', async () => {
  const c = await issue(300000, { restrictScope: 'CATEGORY', restrictCategoryIds: [clothes] })
  const p = await preview(c.code, [MANTO])
  assert.equal(n(p.applied), 300000)
  const sale = await salesService.create({
    userId, shiftId, customerId: null, orderType: 'WHOLESALE', issuedAtJalali: toJalaliDate(new Date()), deductInventory: true,
    wholesaleDiscountPercent: null, invoiceDiscount: 0, invoiceTax: 0, serviceCharge: 0,
    lines: [{ variantId: MANTO.id, qty: 1, unitPrice: MANTO.price, discount: 0, tax: 0 }],
    remoteCustomer: false, autoCentralWithdraw: false, storeCreditCode: c.code,
    payments: [{ methodId: cash, amount: MANTO.price - n(p.applied) }]
  })
  assert.equal(n(sale.storeCreditApplied), 300000)
})

test('a «men» card on the mug is refused as today, and a category the page made up changes nothing (the database decides)', async () => {
  const m = await issue(100000, { restrictScope: 'CATEGORY', restrictCategoryIds: [men] })
  const p = await preview(m.code, [MUG])
  assert.equal(p.ok, false)
  assert.match(p.error, NOT_FIT)
  assert.equal(n(p.applied), 0)

  const lie = await preview(m.code, [MUG], [{ variantId: MUG.id, qty: 1, categoryId: men, lineTotal: MUG.price }])
  assert.equal(lie.ok, false, 'the page cannot widen a card by sending another category')
  const c = await issue(300000, { restrictScope: 'CATEGORY', restrictCategoryIds: [clothes] })
  const missing = await preview(c.code, [MANTO], [{ variantId: MANTO.id, qty: 1, categoryId: null, lineTotal: MANTO.price }])
  assert.equal(n(missing.applied), 300000, 'nor narrow it by leaving the category out')
})

test('cards for one item or for every item are unchanged', async () => {
  const one = await issue(150000, { restrictScope: 'VARIANTS', restrictVariantIds: [MUG.id] })
  const p1 = await preview(one.code, [MANTO, MUG])
  assert.deepEqual([p1.ok, n(p1.applied), p1.excludedVariantIds], [true, 100000, [MANTO.id]])
  const all = await issue(50000)
  const p2 = await preview(all.code, [MANTO, MUG])
  assert.deepEqual([p2.ok, n(p2.applied)], [true, 50000])
})
