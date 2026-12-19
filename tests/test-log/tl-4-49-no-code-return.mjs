/**
 * دفتر آزمون ۴-۴۹ — فاکتور عمدهٔ بی کد برگشت: هشدار همان لحظهٔ جست‌وجو و
 * برگشت/تعویض با شمارهٔ رسید از همان دروازهٔ ۴-۴۸.
 *
 *  • گزینهٔ «کد فاکتور عمده» خاموش ⇐ فاکتور عمده بدون کد ثبت می‌شود (پیش‌فرض
 *    روشن می‌ماند: `DEFAULT_SALE_DEFAULTS.wholesaleReturnCode === true` و
 *    `!== false` در سرویس).
 *  • جست‌وجو با شماره رسید ⇐ `codeState: NOT_ISSUED` با همان شکل امروز
 *    (`fix-r1-b07` دست نمی‌خورد) و هشدارِ فقط‌نمایشِ ۴-۴۹ در صفحه.
 *  • ثبت بی‌مجوز ⇐ رد با همان پیام و هیچ نوشتنی؛ با رمز مدیر + دلیل ⇐ ثبت
 *    و حساب‌ها عینِ برگشتِ عادی (آزمون مالی).
 *  • متن تنظیمات: فاکتور تجمیع‌شده ویرایش نمی‌شود؛ راه برگشتش همین مجوز است.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-4-49-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'isolated.db')

const [{ harnessClient }, { makeSeeder }, { salesService }, { toJalaliDate }] = await Promise.all([
  import('../../test/harness/stubs/prismaClient.mjs'),
  import('../../test/harness/seed.mjs'),
  import('../../src/main/services/SalesService.ts'),
  import('../../src/shared/jalali.ts')
])
const { DEFAULT_SALE_DEFAULTS, SETTING_KEYS, parseSaleDefaults } = await import('../../src/shared/receipt.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('TL-4-49 no-code warning')
const cashMethodId = seed.insert('PaymentMethod', {
  key: 'TL449-CASH', label: 'نقدی تست', kind: 'CASH', isActive: 1, sortOrder: 1
})
const categoryId = seed.category('TL-4-49 category')
const today = toJalaliDate(new Date())
const shiftId = seed.insert('Shift', {
  name: 'TL-4-49 shift', number: 949, dayJalali: today, openedAt: Date.now(), userId
})
const customerId = seed.insert('Customer', { code: 'W449', name: 'خریدار عمدهٔ ۴-۴۹', phone: '09120004490', isWholesale: 1 })
const REASON = 'کد فاکتور عمده هنگام صدور خاموش بود؛ مدیر با برگشت موافقت کرد'
let serial = 0

function makeVariant(price = 80000) {
  const productId = seed.product(`TL-4-49 product ${++serial}`, categoryId)
  const variantId = seed.variant(productId, `TL449-${serial}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 20, salePrice = ? WHERE id = ?').run(price, variantId)
  return { id: variantId, price }
}

/** فروش عمده با گزینهٔ خاموش (همان شکل محمولهٔ `save` فاکتور عمده). */
async function makeWholesaleSale(price = 80000) {
  const variant = makeVariant(price)
  const invoice = await salesService.create({
    userId, shiftId, customerId, orderType: 'WHOLESALE', issuedAtJalali: today, deductInventory: true,
    wholesaleDiscountPercent: null, invoiceDiscount: 0, invoiceTax: 0, serviceCharge: 0,
    lines: [{ variantId: variant.id, code: 'K', barcode: null, name: `کالای ۴-۴۹ ${serial}`, qty: 1, unitPrice: price, discount: 0, tax: 0 }],
    remoteCustomer: false, autoCentralWithdraw: false, storeCreditCode: null,
    payments: [{ methodId: cashMethodId, amount: price, destination: 'CASH' }]
  })
  const item = seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId = ? ORDER BY id LIMIT 1', invoice.id)
  return { invoice, variant, itemId: Number(item.id) }
}

/** فروش تکی عادی (کد دارد، داخل مهلت) برای سنجش مالی. */
async function makePlainSale(price = 80000) {
  const variant = makeVariant(price)
  const invoice = await salesService.create({
    userId, shiftId,
    lines: [{ variantId: variant.id, qty: 1, unitPrice: price, discount: 0, tax: 0 }],
    payments: [{ methodId: cashMethodId, amount: price, destination: 'CASH' }]
  })
  const item = seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId = ? ORDER BY id LIMIT 1', invoice.id)
  return { invoice, variant, itemId: Number(item.id) }
}

function snapshot(variantIds) {
  const count = (table) => Number(seed.one(`SELECT COUNT(*) AS count FROM "${table}"`).count)
  const cashSum = Number(seed.one('SELECT COALESCE(SUM(amount), 0) AS s FROM "CashMovement"').s)
  return {
    invoices: count('SaleInvoice'),
    returns: count('SaleReturn'),
    payments: count('Payment'),
    cashMovements: count('CashMovement'),
    cashSum,
    stockMovements: count('StockMovement'),
    stock: variantIds.map((id) => Number(seed.one('SELECT stock FROM "ProductVariant" WHERE id = ?', id).stock))
  }
}

// ── ۱) پیش‌فرض روشن می‌ماند؛ گزینهٔ ذخیره‌نشده هم «روشن» خوانده می‌شود ──
{
  assert.equal(DEFAULT_SALE_DEFAULTS.wholesaleReturnCode, true, 'fresh install default stays on')
  assert.equal(parseSaleDefaults(null).wholesaleReturnCode, true, 'missing saved value reads as on')
  assert.equal(parseSaleDefaults({}).wholesaleReturnCode, true, 'empty object reads as on')
}

// ── ۲) گزینه خاموش ⇐ فاکتور عمده بدون کد ثبت می‌شود؛ جست‌وجو همان شکل امروز ──
{
  seed.setting(SETTING_KEYS.saleDefaults, { ...DEFAULT_SALE_DEFAULTS, wholesaleReturnCode: false })
  const source = await makeWholesaleSale()
  const row = seed.one('SELECT returnCode, returnCodeExpiresAt FROM "SaleInvoice" WHERE id = ?', source.invoice.id)
  assert.equal(row.returnCode, null, 'wholesale invoice issued without a return code')
  assert.equal(row.returnCodeExpiresAt, null, 'no expiry either')

  const lookup = await salesService.findByReturnCode(String(source.invoice.receiptNo))
  assert.equal(lookup.lookupKind, 'RECEIPT_NUMBER')
  assert.equal(lookup.codeState, 'NOT_ISSUED')
  assert.equal(lookup.returnCode, null)
  assert.equal(lookup.expiryState, 'NOT_APPLICABLE')
  assert.equal(lookup.expired, false)
}

// ── ۳) سیم‌کشی هشدار و متن تنظیمات ──
{
  const root = resolve(new URL('../../', import.meta.url).pathname)
  const read = (p) => readFileSync(join(root, p), 'utf8')
  const page = read('src/renderer/src/pages/SalesReturn.tsx')
  assert.match(page, /lookup\.codeState === 'NOT_ISSUED'/, 'warning is gated on codeState')
  assert.ok(
    page.includes('این فاکتور کد برگشت ندارد (هنگام صدور، کد فاکتور عمده خاموش بوده). برگشت و تعویض آن فقط با مجوز ممکن است.'),
    'exact warning sentence exists'
  )
  const settings = read('src/renderer/src/pages/Settings.tsx')
  assert.ok(settings.includes('فاکتور تجمیع‌شده ویرایش نمی‌شود'), 'settings explain the aggregated invoice is not editable')
  assert.ok(settings.includes('فقط با مجوز'), 'settings name the permission as the way back')
  assert.ok(
    !settings.includes('فاکتورهای عمده‌ی قدیمی که کد نداشتند، با اولین ویرایش کد می‌گیرند.'),
    'the old misleading sentence is gone'
  )
  const svc = read('src/main/services/SalesService.ts')
  assert.match(svc, /defaults\.wholesaleReturnCode !== false/, 'the !== false default check stays')
  assert.match(svc, /withCode = isWholesale \? defaults\.wholesaleReturnCode !== false : true/, 'single sales always get a code')
}

// ── ۴) بی‌مجوز: رد با همان پیام و هیچ نوشتنی — برگشت و تعویض ──
{
  const source = await makeWholesaleSale()
  const before = snapshot([source.variant.id])
  await assert.rejects(
    () => salesService.createReturn({
      userId, invoiceId: Number(source.invoice.id), full: false,
      lines: [{ saleItemId: source.itemId, qty: 1 }],
      refundMethod: 'CASH', confirmOverpay: true,
      afterDeadlineReason: REASON
    }),
    (error) => String(error?.message ?? error).includes('کد برگشت معتبر ندارد')
  )
  const replacement = makeVariant(source.variant.price)
  const beforeEx = snapshot([source.variant.id, replacement.id])
  await assert.rejects(
    () => salesService.createExchange({
      userId, shiftId, invoiceId: Number(source.invoice.id),
      lines: [{ saleItemId: source.itemId, qty: 1 }],
      replacements: [{ variantId: replacement.id, qty: 1, unitPrice: replacement.price, discount: 0, tax: 0 }],
      afterDeadlineReason: REASON
    }),
    (error) => String(error?.message ?? error).includes('کد برگشت معتبر ندارد')
  )
  assert.deepEqual(snapshot([source.variant.id, replacement.id]), beforeEx, 'unpermitted exchange must not write anything')
  assert.deepEqual(snapshot([source.variant.id]), before, 'unpermitted return must not write anything')
}

// ── ۵) با مجوز (رمز مدیر + دلیل): ثبت می‌شود و حساب‌ها عینِ برگشتِ عادی ──
{
  const control = await makePlainSale()
  const beforeControl = snapshot([control.variant.id])
  await salesService.createReturn({
    userId, invoiceId: Number(control.invoice.id), full: false,
    lines: [{ saleItemId: control.itemId, qty: 1 }],
    refundMethod: 'CASH', confirmOverpay: true
  })
  const afterControl = snapshot([control.variant.id])
  const controlDelta = {
    returns: afterControl.returns - beforeControl.returns,
    cashMovements: afterControl.cashMovements - beforeControl.cashMovements,
    cashSum: afterControl.cashSum - beforeControl.cashSum,
    stock: afterControl.stock[0] - beforeControl.stock[0]
  }

  const late = await makeWholesaleSale()
  const beforeLate = snapshot([late.variant.id])
  await salesService.createReturn({
    userId, invoiceId: Number(late.invoice.id), full: false,
    lines: [{ saleItemId: late.itemId, qty: 1 }],
    refundMethod: 'CASH', confirmOverpay: true,
    managerPassword: '1111',
    afterDeadlineReason: REASON
  })
  const afterLate = snapshot([late.variant.id])
  assert.equal(afterLate.returns - beforeLate.returns, controlDelta.returns, 'same return registration')
  assert.equal(afterLate.cashMovements - beforeLate.cashMovements, controlDelta.cashMovements, 'same cash movement count')
  assert.equal(afterLate.cashSum - beforeLate.cashSum, controlDelta.cashSum, 'same money as an ordinary return')
  assert.equal(afterLate.stock[0] - beforeLate.stock[0], controlDelta.stock, 'same stock movement')
}

console.log('✓ TL-4-49 no-code wholesale: default stays on, lookup warning, gate-only writes, ordinary-return money passed')
await db.$disconnect?.()
