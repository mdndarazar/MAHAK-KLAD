/**
 * دفتر آزمون ۴-۹۹ — متن‌های اعتبار با عدد فارسی و جداکننده.
 *
 *  - فقط سه پیام `decideRedeem` (TL-D27): حداقل خرید («دست‌کم»، چون مبلغ برابر پذیرفته می‌شود)، «فقط روی … قلم» و سقف «هر خرید».
 *  - مرز TL-D27: پیام «دفعات مجاز … بار مجاز بود» (fix-r2-b02)، پیام «مبلغ درخواستی …» (ابزار فروش بارکدی) و برچسب فرم
 *    «سقف مصرف در هر تراکنش» (fix-s179) همان می‌مانند.
 *  - برگهٔ اعتبار: «(۲ دسته)» و «(۲ کالا)»؛ پایین فاکتور فروش، سند تعویض و رسید برگشت: تلفن در یک تکهٔ چپ‌به‌راست.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-99-credit-texts.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-99-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
register('../audit-fixes/support/s129-hooks.mjs', import.meta.url)

await import('../audit-fixes/support/s129-electron-mock.mjs')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { printService } = await import('../../src/main/services/PrintService.ts')
const { exchangeReceiptHtml, returnReceiptHtml } = await import('../../src/main/print/templates.ts')
const { decideRedeem } = await import('../../src/shared/credit.ts')
const { posPreviewPayload } = await import('../../src/shared/creditUi.ts')
const { DEFAULT_MANAGER_PASSWORD: PW, DEFAULT_RECEIPT_TEMPLATE } = await import('../../src/shared/receipt.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('مدیر ۴-۹۹')
const catA = seed.category('پوشاک ۴-۹۹')
const catB = seed.category('کفش ۴-۹۹')
const variantOf = (categoryId, name, price) => {
  const id = seed.variant(seed.product(name, categoryId), name)
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ? WHERE id = ?').run(price, id)
  return { id, price, categoryId }
}
const SHIRT = variantOf(catA, 'پیراهن ۴-۹۹', 300000)
const SHOE = variantOf(catB, 'کفش ۴-۹۹', 800000)
const MUG = variantOf(catB, 'ماگ ۴-۹۹', 100000)

const issue = async (amount, extra = {}) => {
  const safe = await storeCreditService.issueManual({ amount, multiUse: false, carryRemainder: true, userId, managerPassword: PW, ...extra })
  return { id: safe.id, code: seed.one('SELECT code FROM "StoreCredit" WHERE id=?', safe.id).code }
}
const preview = (code, vs) =>
  storeCreditService.preview({
    ...posPreviewPayload({ code, payable: vs.reduce((s, v) => s + v.price, 0), requested: null, customerId: null, lines: vs.map((v) => ({ variantId: v.id, qty: 1, categoryId: v.categoryId, lineTotal: v.price })) }),
    userId
  })
const LATIN = /[0-9]/

test('the three preview texts at the till: Persian digits with separators, «at least», and «per purchase» (owner device test)', async () => {
  const min = await issue(500000, { minPurchase: 1000000 })
  const short = await preview(min.code, [SHIRT])
  assert.equal(short.ok, false)
  assert.equal(short.error, 'این اعتبار حداقل مبلغ خرید دارد: جمع فاکتور باید دست‌کم ۱٬۰۰۰٬۰۰۰ ریال باشد (جمع فعلی ۳۰۰٬۰۰۰ ریال).')
  const enough = await preview(min.code, [SHIRT, SHOE])
  assert.equal(enough.ok, true, 'a basket above the minimum is accepted as today')

  const scoped = await issue(500000, { restrictScope: 'VARIANTS', restrictVariantIds: [SHIRT.id] })
  const sp = await preview(scoped.code, [SHIRT, MUG])
  assert.equal(sp.ok, true)
  assert.deepEqual(sp.notes, ['این اعتبار فقط روی ۱ قلم از اقلام این فاکتور قابل استفاده است، پس حداکثر تا ۳۰۰٬۰۰۰ ریال جذب می‌شود.'])

  const capped = await issue(500000, { maxPerTransaction: 150000 })
  const cp = await preview(capped.code, [SHIRT])
  assert.deepEqual([cp.ok, Number(cp.applied)], [true, 150000], 'the cap itself is unchanged')
  assert.deepEqual(cp.notes, ['سقف مصرف این اعتبار در هر خرید ۱۵۰٬۰۰۰ ریال است.'])
  for (const t of [short.error, ...sp.notes, ...cp.notes]) assert.doesNotMatch(t, LATIN, t)
})

test('decideRedeem: the minimum is inclusive (the equal total is accepted), and big amounts keep their separators', () => {
  const card = { amount: 2000000, usedAmount: 0, usedCount: 0, maxUses: 1, multiUse: false, carryRemainder: true, status: 'ACTIVE' }
  const equal = decideRedeem({ ...card, minPurchase: 1000000 }, { applicable: 1000000 })
  assert.deepEqual([equal.ok, equal.applied, equal.error], [true, 1000000, null], 'equal ⇒ accepted, so «باید دست‌کم» is the truth')
  const below = decideRedeem({ ...card, minPurchase: 1000000 }, { applicable: 999999 })
  assert.equal(below.error, 'این اعتبار حداقل مبلغ خرید دارد: جمع فاکتور باید دست‌کم ۱٬۰۰۰٬۰۰۰ ریال باشد (جمع فعلی ۹۹۹٬۹۹۹ ریال).')
  const capped = decideRedeem({ ...card, amount: 20000000, maxPerTransaction: 12500000 }, { applicable: 15000000 })
  assert.deepEqual(capped.notes, ['سقف مصرف این اعتبار در هر خرید ۱۲٬۵۰۰٬۰۰۰ ریال است.'])
})

test('TL-D27 boundary: the usage message, the requested-amount message and the form label stay as they are', () => {
  const used = decideRedeem({ amount: 300000, usedAmount: 0, usedCount: 3, maxUses: 3, multiUse: true, status: 'PARTIALLY_USED' }, { applicable: 100 })
  assert.equal(used.error, 'دفعات مجاز مصرف این اعتبار تمام شده است (3 بار مجاز بود).', 'fix-r2-b02 measures it')
  const asked = decideRedeem({ amount: 500000, usedAmount: 0, usedCount: 0, maxUses: 1, multiUse: false, status: 'ACTIVE' }, { applicable: 100000, requested: 200000 })
  assert.equal(asked.error, 'مبلغ درخواستی 200000 ریال بیشتر از سقف قابل‌مصرف این اعتبار روی این فاکتور (100000 ریال) است.', 'the sales-barcode tool records it')
  const ui = readFileSync(new URL('../../src/shared/creditUi.ts', import.meta.url), 'utf8')
  assert.ok(ui.includes("formIntField(draft.maxPerTransaction, 'سقف مصرف در هر تراکنش', 'ریال')"), 'fix-s179 measures the form label')
})

test('the credit sheet scope row: «(۲ دسته)» and «(۲ کالا)»', async () => {
  const cats = await issue(400000, { restrictScope: 'CATEGORY', restrictCategoryIds: [catA, catB] })
  const vars = await issue(400000, { restrictScope: 'VARIANTS', restrictVariantIds: [SHIRT.id, MUG.id] })
  // برگهٔ امروز (نه کارت هدیهٔ ۴-۹۴): اعتبار برگشت
  sql.prepare('UPDATE "StoreCredit" SET source = \'RETURN\' WHERE id IN (?, ?)').run(cats.id, vars.id)
  const hc = await printService.creditHtml(cats.id)
  const hv = await printService.creditHtml(vars.id)
  assert.ok(!hc.includes('class="gc"') && !hv.includes('class="gc"'), 'today\'s sheet')
  assert.ok(hc.includes(' (۲ دسته)') && !hc.includes('(2 دسته)'), 'categories')
  assert.ok(hv.includes(' (۲ کالا)') && !hv.includes('(2 کالا)'), 'items')
})

test('the phone under the sale invoice, the exchange sheet and the return receipt sits in one left-to-right piece', async () => {
  const tpl = { ...DEFAULT_RECEIPT_TEMPLATE, phone: '021-22334455', showPhone: true }
  const want = '<div class="c">تلفن <bdi dir="ltr">۰۲۱-۲۲۳۳۴۴۵۵</bdi></div>'
  assert.ok((await printService.previewHtml({ template: tpl })).includes(want), 'sale invoice')
  assert.ok((await printService.previewHtml({ template: tpl, profile: 'WHOLESALE' })).includes(want), 'wholesale invoice')
  const ex = exchangeReceiptHtml({
    exchangeReceiptNo: 7, sourceReceiptNo: 6, dateJalali: '1405/09/08', time: '12:00:00', returnedItems: [], returnTotal: 0,
    replacementItems: [], exchangeTotal: 0, diff: 0, settlementLabel: 'بی تفاوت', cashReceived: 0
  }, tpl)
  assert.ok(ex.includes(want), 'exchange sheet')
  const ret = returnReceiptHtml({
    returnId: 12, sourceReceiptNo: 345, dateJalali: '1404/07/16', time: '12:00:00', shopName: 'فروشگاه', customerName: 'عمومی', cashierName: 'فروشنده',
    shiftName: null, items: [{ name: 'کالا', qty: 1, unitPrice: 100000, lineTotal: 100000 }], total: 100000, refundMethod: 'CASH',
    refundMethodLabel: 'نقدی از صندوق', refundAmount: 100000, refundReference: null, voidedAt: null, voidReason: null, restocked: true,
    restockedQty: 1, hasRemovedItems: false, storeCredits: [], note: undefined
  }, tpl)
  assert.ok(ret.includes(want), 'return receipt')
  assert.ok(!(await printService.previewHtml({ template: { ...tpl, showPhone: false } })).includes('تلفن <bdi'), 'phone off ⇒ no line, as today')
})
