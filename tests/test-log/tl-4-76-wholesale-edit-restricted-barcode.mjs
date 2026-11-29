/**
 * دفتر آزمون ۴-۷۶ — ویرایش فاکتور عمده‌ای که با «بارکدِ مخصوص یک کالا یا دسته» پرداخت شده (`update` در `SalesService.ts`).
 *
 *  - اقلام تازه باید همان سهم مصرف بارکد را با همان قاعدهٔ ثبت بپوشانند (`evaluateEligibility` روی دستهٔ هر کالا از پایگاه داده)؛
 *    ویرایشی که کالای مجاز را برمی‌دارد، عوض می‌کند یا سهمش را از مبلغ بارکد کمتر می‌کند ⇐ رد با «این فاکتور با بارکدِ مخصوص
 *    کالای … پرداخت شده؛ این کالا را نمی‌توان از فاکتور برداشت یا عوض کرد. برای تغییر، برگشت یا تعویض بزنید.» و هیچ نوشتنی.
 *  - بقیهٔ ویرایش‌ها (کالاهای دیگر، بارکد همگانی، کالای هم‌دسته) مثل امروز؛ برگشت پس از ویرایش درست، بارکد برمی‌گردد.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-76-wholesale-edit-restricted-barcode.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-76-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (v) => Number(v ?? 0)
const userId = seed.user('فروشنده ۴-۷۶')
const shiftId = seed.insert('Shift', { name: 'شیفت ۴-۷۶', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'TL476-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const buyer = seed.insert('Customer', { code: 'W476', name: 'خریدار عمدهٔ ۴-۷۶', phone: '09121234567', isWholesale: 1 })
const shirts = seed.category('پیراهن ۴-۷۶')
const others = seed.category('متفرقه ۴-۷۶')
let vseq = 0
const V = (label, price, categoryId = others) => {
  const id = seed.variant(seed.product(`${label}-${++vseq}`, categoryId), `${label}-${vseq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ? WHERE id = ?').run(price, id)
  return { id, price }
}
const issue = async (amount, extra = {}) => {
  const safe = await storeCreditService.issueManual({ amount, multiUse: false, maxUses: 1, carryRemainder: true, days: 30, userId, managerPassword: DEFAULT_MANAGER_PASSWORD, ...extra })
  return { id: safe.id, code: seed.one('SELECT code FROM "StoreCredit" WHERE id=?', safe.id).code }
}
const line = (v, qty = 1) => ({ variantId: v.id, qty, unitPrice: v.price, discount: 0, tax: 0 })
const today = toJalaliDate(new Date())
/** همان محمولهٔ صفحهٔ عمده: ثبت با یک کادر بارکد، ویرایش با keepPayments */
const sell = (items, code, paid) => salesService.create({
  userId, shiftId, customerId: buyer, orderType: 'WHOLESALE', issuedAtJalali: today, deductInventory: true, wholesaleDiscountPercent: null,
  invoiceDiscount: 0, invoiceTax: 0, serviceCharge: 0, lines: items, remoteCustomer: false, autoCentralWithdraw: false,
  storeCreditCode: code, payments: paid > 0 ? [{ methodId: cash, amount: paid }] : []
})
const edit = (id, items) => salesService.update({
  id, orderType: 'WHOLESALE', issuedAtJalali: today, deductInventory: true, wholesaleDiscountPercent: null, invoiceDiscount: 0, invoiceTax: 0,
  serviceCharge: 0, lines: items, remoteCustomer: false, autoCentralWithdraw: false, storeCreditCode: null, keepPayments: true, userId, shiftId
})
const snapshot = (invoiceId) => ({
  items: seed.rows('SELECT variantId, qty, unitPrice FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', invoiceId).map((r) => `${r.variantId}:${r.qty}:${n(r.unitPrice)}`).join(','),
  invoice: JSON.stringify(seed.one('SELECT grandTotal, paidTotal, status FROM "SaleInvoice" WHERE id=?', invoiceId), (k, v) => (typeof v === 'bigint' ? Number(v) : v)),
  payments: seed.count('Payment'), redemptions: seed.rows('SELECT amount, reversedAt FROM "StoreCreditRedemption" WHERE invoiceId=?', invoiceId).map((r) => `${n(r.amount)}:${r.reversedAt ?? '-'}`).join(','),
  stock: seed.rows('SELECT id, stock FROM "ProductVariant" ORDER BY id').map((r) => `${r.id}:${n(r.stock)}`).join(','),
  movements: seed.count('StockMovement'), audits: seed.count('AuditLog')
})
const nameOf = (invoiceId, variantId) => seed.one('SELECT variantName FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?', invoiceId, variantId).variantName
const refused = async (id, items) => {
  const before = snapshot(id)
  let message = null
  await assert.rejects(() => edit(id, items), (e) => { message = String(e?.message); return true })
  assert.deepEqual(snapshot(id), before, 'nothing is written')
  return message
}

test('owner device test: a 30,000 barcode only for A pays A 60,000 + B 40,000; editing A → C is refused with the barcode message and nothing changes', async () => {
  const A = V('A', 60000), B = V('B', 40000), C = V('C', 60000)
  const c = await issue(30000, { restrictScope: 'VARIANTS', restrictVariantIds: [A.id] })
  const inv = await sell([line(A), line(B)], c.code, 70000)
  assert.equal(n(inv.storeCreditApplied), 30000)
  const msg = await refused(inv.id, [line(C), line(B)])
  assert.equal(msg, `این فاکتور با بارکدِ مخصوص کالای «${nameOf(inv.id, A.id)}» پرداخت شده؛ این کالا را نمی‌توان از فاکتور برداشت یا عوض کرد. برای تغییر، برگشت یا تعویض بزنید.`)
  assert.equal(await refused(inv.id, [line(B)]), msg, 'removing A: the same message')
})

test('editing the other item (B → C) is accepted as today, and the full return afterwards gives the cash back and restores the 30,000 barcode', async () => {
  const A = V('A', 60000), B = V('B', 40000), C = V('C', 40000)
  const c = await issue(30000, { restrictScope: 'VARIANTS', restrictVariantIds: [A.id] })
  const inv = await sell([line(A), line(B)], c.code, 70000)
  await edit(inv.id, [line(A), line(C)])
  assert.equal(seed.one('SELECT variantId FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id DESC', inv.id).variantId, C.id)
  const r = await salesService.createReturn({ userId, shiftId, invoiceId: inv.id, full: true, refundDecision: 'METHOD', refundMethod: 'CASH' })
  assert.equal(n(r.refundAmount), 70000, 'the cash part back')
  assert.equal(n(r.sourceCreditRestoredAmount), 30000, 'the barcode part back')
})

test('lowering the covered share below the barcode amount is refused; keeping it is accepted', async () => {
  const A = V('A', 60000), B = V('B', 40000)
  const c = await issue(100000, { restrictScope: 'VARIANTS', restrictVariantIds: [A.id] })
  const inv = await sell([line(A, 2), line(B)], c.code, 60000)
  assert.equal(n(inv.storeCreditApplied), 100000)
  const msg = await refused(inv.id, [line(A, 1), line(B)])
  assert.match(msg, /^این فاکتور با بارکدِ مخصوص کالای «/)
  await edit(inv.id, [line(A, 2), line(B, 2)])
  assert.equal(n(seed.one('SELECT grandTotal FROM "SaleInvoice" WHERE id=?', inv.id).grandTotal), 200000)
})

test('a barcode for every item, or for a category the new item is also in, is edited as today; another category is refused', async () => {
  const A = V('A', 60000), B = V('B', 40000), C = V('C', 60000)
  const all = await issue(30000)
  const inv = await sell([line(A), line(B)], all.code, 70000)
  await edit(inv.id, [line(C), line(B)])
  const D = V('D', 20000)
  let allMsg = null
  try { await edit(inv.id, [line(D)]) } catch (e) { allMsg = String(e?.message) }
  assert.doesNotMatch(String(allMsg), /بارکدِ مخصوص/, 'a card for every item never gets the barcode message, even when the total drops below it (today\'s rules decide)')

  const S1 = V('S1', 60000, shirts), S2 = V('S2', 60000, shirts)
  const cat = await issue(30000, { restrictScope: 'CATEGORY', restrictCategoryIds: [shirts] })
  const inv2 = await sell([line(S1), line(B)], cat.code, 70000)
  await edit(inv2.id, [line(S2), line(B)])
  const msg = await refused(inv2.id, [line(C), line(B)])
  assert.match(msg, new RegExp(`کالای «${nameOf(inv2.id, S2.id)}»`), 'names the item the barcode now covers')
})

test('two restricted barcodes on one invoice share the covered items, as in the sale itself: 2 × 30,000 need 60,000 of A, so one A of 40,000 is refused', async () => {
  const A = V('A', 40000), B = V('B', 40000)
  const c1 = await issue(30000, { restrictScope: 'VARIANTS', restrictVariantIds: [A.id] })
  const c2 = await issue(30000, { restrictScope: 'VARIANTS', restrictVariantIds: [A.id] })
  const inv = await salesService.create({
    userId, shiftId, lines: [line(A, 2), line(B)], payments: [{ methodId: cash, amount: 60000 }],
    storeCredits: [{ code: c1.code, requestedAmount: 30000 }, { code: c2.code, requestedAmount: 30000 }]
  })
  assert.equal(n(inv.storeCreditApplied), 60000)
  const editRetail = (items) => salesService.update({ id: inv.id, lines: items, keepPayments: true, userId, shiftId, invoiceDiscount: 0, invoiceTax: 0, serviceCharge: 0 })
  const before = snapshot(inv.id)
  await assert.rejects(() => editRetail([line(A, 1), line(B)]), (e) => /^این فاکتور با بارکدِ مخصوص کالای «/.test(e.message))
  assert.deepEqual(snapshot(inv.id), before)
  await editRetail([line(A, 2), line(B, 2)])
})
