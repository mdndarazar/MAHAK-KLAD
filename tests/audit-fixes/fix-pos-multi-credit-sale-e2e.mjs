import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-pos-multi-credit-sale-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const { posMultiCreditPlan } = await import('../../src/shared/posMultiCreditPlan.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('POS multi-credit')
const categoryId = seed.category('POS multi-credit category')
const productId = seed.product('POS multi-credit item', categoryId)
const variantId = seed.variant(productId, 'POS-MULTI-01')
sql.prepare('UPDATE "ProductVariant" SET stock=20,salePrice=1000 WHERE id=?').run(variantId)
const shiftId = seed.insert('Shift', { name: 'POS multi-credit', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cashMethod = seed.insert('PaymentMethod', { key: 'POS-MULTI-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const newCredit = async (amount) => {
  const safe = await storeCreditService.issueManual({
    amount, multiUse: false, carryRemainder: true, userId, managerPassword: DEFAULT_MANAGER_PASSWORD
  })
  return { id: safe.id, code: seed.one('SELECT code FROM "StoreCredit" WHERE id=?', safe.id).code }
}
const used = await newCredit(200)
const intentionallyUnused = await newCredit(100)
sql.prepare('UPDATE "StoreCredit" SET expiresAt=? WHERE id=?').run('2099-01-01T00:00:00.000Z', used.id)
sql.prepare('UPDATE "StoreCredit" SET expiresAt=? WHERE id=?').run('2099-02-01T00:00:00.000Z', intentionallyUnused.id)
const key = 'pos-multi-credit-retry-2026'
const input = {
  userId,
  shiftId,
  lines: [{ variantId, qty: 1, unitPrice: 1000, discount: 0, tax: 0 }],
  payments: [{ methodId: cashMethod, amount: 800, destination: 'CASH' }],
  storeCredits: [
    { code: intentionallyUnused.code },
    { code: used.code },
    { code: 'NOT-A-REAL-CREDIT' }
  ],
  saleRequestIdempotencyKey: key
}
const created = await salesService.create(input)
assert.equal(Number(created.grandTotal), 1000)
assert.equal(Number(created.storeCreditApplied), 200)
assert.equal(Number(created.paidTotal), 1000)
assert.equal(created.idempotentReplay, false)
assert.deepEqual(created.storeCreditOutcomes.map((row) => row.status).sort(), ['APPLIED', 'REJECTED', 'UNUSED'])
assert.equal(Number(seed.one('SELECT usedAmount FROM "StoreCredit" WHERE id=?', used.id).usedAmount), 200)
assert.equal(seed.one('SELECT status FROM "StoreCredit" WHERE id=?', used.id).status, 'USED')
assert.equal(Number(seed.one('SELECT usedAmount FROM "StoreCredit" WHERE id=?', intentionallyUnused.id).usedAmount), 0,
  'a valid but unneeded barcode remains wholly unused')
assert.equal(seed.one('SELECT status FROM "StoreCredit" WHERE id=?', intentionallyUnused.id).status, 'ACTIVE')
assert.equal(seed.one('SELECT COUNT(*) n FROM "StoreCreditRedemption" WHERE invoiceId=? AND reversedAt IS NULL', created.id).n, 1)

const replay = await salesService.create({
  ...input,
  storeCredits: [...input.storeCredits].reverse()
})
assert.equal(replay.id, created.id, 'retry with barcode order changed resolves the same invoice')
assert.equal(replay.idempotentReplay, true)
assert.equal(seed.one('SELECT COUNT(*) n FROM "SaleInvoice" WHERE saleRequestKey=?', key).n, 1,
  'idempotent retry cannot create a second invoice')
assert.equal(seed.one('SELECT COUNT(*) n FROM "StoreCreditRedemption" WHERE invoiceId=? AND reversedAt IS NULL', created.id).n, 1,
  'idempotent retry cannot consume credit twice')

// The server, not just the renderer, enforces the wholesale one-barcode cap.
const wholesaleA = await newCredit(100)
const wholesaleB = await newCredit(100)
const invoicesBeforeRejectedWholesale = seed.count('SaleInvoice', '1=1')
await assert.rejects(() => salesService.create({
  userId,
  shiftId,
  orderType: 'WHOLESALE',
  lines: [{ variantId, qty: 1, unitPrice: 1000, discount: 0, tax: 0 }],
  payments: [],
  storeCredits: [{ code: wholesaleA.code }, { code: wholesaleB.code }]
}), /فقط یک بارکد/)
assert.equal(seed.count('SaleInvoice', '1=1'), invoicesBeforeRejectedWholesale,
  'wholesale multi-barcode input is rejected before any invoice is written')

const restrictedA = await storeCreditService.issueManual({
  amount: 800, multiUse: false, carryRemainder: true, restrictScope: 'VARIANTS',
  restrictVariantIds: [variantId], userId, managerPassword: DEFAULT_MANAGER_PASSWORD
})
const restrictedB = await storeCreditService.issueManual({
  amount: 800, multiUse: false, carryRemainder: true, restrictScope: 'VARIANTS',
  restrictVariantIds: [variantId], userId, managerPassword: DEFAULT_MANAGER_PASSWORD
})
const restrictedCodeA = seed.one('SELECT code FROM "StoreCredit" WHERE id=?', restrictedA.id).code
const restrictedCodeB = seed.one('SELECT code FROM "StoreCredit" WHERE id=?', restrictedB.id).code
const restrictedSale = await salesService.create({
  userId,
  shiftId,
  lines: [{ variantId, qty: 1, unitPrice: 1000, discount: 0, tax: 0 }],
  payments: [],
  storeCredits: [{ code: restrictedCodeA }, { code: restrictedCodeB }],
  saleRequestIdempotencyKey: 'pos-restricted-credit-capacity-2026'
})
assert.equal(Number(restrictedSale.storeCreditApplied), 1000,
  'restricted credits cumulatively cover no more than the matching sale-line value')
const restrictedRedemptions = seed.rows(
  'SELECT creditId,amount FROM "StoreCreditRedemption" WHERE invoiceId=? AND reversedAt IS NULL ORDER BY seq',
  restrictedSale.id
)
assert.deepEqual(restrictedRedemptions.map((row) => Number(row.amount)), [800, 200])
assert.equal(Number(seed.one('SELECT usedAmount FROM "StoreCredit" WHERE id=?', restrictedB.id).usedAmount), 200)

const expired = await newCredit(100)
sql.prepare('UPDATE "StoreCredit" SET expiresAt=? WHERE id=?').run('2000-01-01T00:00:00.000Z', expired.id)
const expiredSale = await salesService.create({
  userId,
  shiftId,
  lines: [{ variantId, qty: 1, unitPrice: 1000, discount: 0, tax: 0 }],
  payments: [{ methodId: cashMethod, amount: 1000, destination: 'CASH' }],
  storeCredits: [{ code: expired.code }],
  saleRequestIdempotencyKey: 'pos-multi-credit-expired-sale-2026'
})
assert.equal(expiredSale.settled, true, 'an expired barcode does not block a fully paid sale')
assert.equal(expiredSale.storeCreditOutcomes[0].status, 'REJECTED')
assert.equal(Number(seed.one('SELECT usedAmount FROM "StoreCredit" WHERE id=?', expired.id).usedAmount), 0)

// CATEGORY-scoped children's credit must never spill onto unrelated men's/apparel lines.
const kidsCategoryId = seed.category('POS restricted credit — children')
const mensCategoryId = seed.category('POS restricted credit — menswear')
const accessoriesCategoryId = seed.category('POS restricted credit — accessories')
const kidsVariantId = seed.variant(seed.product('Kids trousers', kidsCategoryId), 'POS-KIDS-TROUSER')
const mensVariantId = seed.variant(seed.product('Mens trousers', mensCategoryId), 'POS-MENS-TROUSER')
const socksVariantId = seed.variant(seed.product('Socks', accessoriesCategoryId), 'POS-ACCESSORY-SOCKS')
sql.prepare('UPDATE "ProductVariant" SET stock=20,salePrice=500 WHERE id=?').run(kidsVariantId)
sql.prepare('UPDATE "ProductVariant" SET stock=20,salePrice=700 WHERE id=?').run(mensVariantId)
sql.prepare('UPDATE "ProductVariant" SET stock=20,salePrice=300 WHERE id=?').run(socksVariantId)
const kidsCredit = async (amount = 800) => {
  const safe = await storeCreditService.issueManual({
    amount, multiUse: false, carryRemainder: true, restrictScope: 'CATEGORY',
    restrictCategoryIds: [kidsCategoryId], userId, managerPassword: DEFAULT_MANAGER_PASSWORD
  })
  return { id: safe.id, code: seed.one('SELECT code FROM "StoreCredit" WHERE id=?', safe.id).code }
}
const creditLines = (variantIds) => variantIds.map((id) => ({ variantId: id, qty: 1, unitPrice: id === kidsVariantId ? 500 : id === mensVariantId ? 700 : 300, discount: 0, tax: 0 }))
const unrelatedOnlyCredit = await kidsCredit()
const unrelatedOnlyLines = [mensVariantId, socksVariantId].map((variantId) => ({
  variantId, qty: 1, lineTotal: variantId === mensVariantId ? 700 : 300
}))
const unrelatedOnlyPreview = await storeCreditService.preview({
  code: unrelatedOnlyCredit.code, invoiceTotal: 1000, lines: unrelatedOnlyLines, userId
})
assert.equal(unrelatedOnlyPreview.ok, false)
assert.equal(unrelatedOnlyPreview.applied, 0)
assert.deepEqual(unrelatedOnlyPreview.eligibleVariantIds, [])
assert.match(unrelatedOnlyPreview.error, /هیچ‌کدام از اقلام/)
const unrelatedOnlySale = await salesService.create({
  userId, shiftId, lines: creditLines([mensVariantId, socksVariantId]),
  payments: [{ methodId: cashMethod, amount: 1000, destination: 'CASH' }],
  storeCredits: [{ code: unrelatedOnlyCredit.code }],
  saleRequestIdempotencyKey: 'pos-category-credit-no-matching-lines-2026'
})
assert.equal(Number(unrelatedOnlySale.storeCreditApplied), 0)
assert.equal(unrelatedOnlySale.storeCreditOutcomes[0].status, 'UNUSED',
  'a valid restricted barcode with no eligible lines is ignored, not consumed')
assert.equal(Number(unrelatedOnlySale.paidTotal), 1000)
assert.equal(Number(seed.one('SELECT usedAmount FROM "StoreCredit" WHERE id=?', unrelatedOnlyCredit.id).usedAmount), 0)
assert.equal(seed.one('SELECT COUNT(*) n FROM "StoreCreditRedemption" WHERE invoiceId=? AND reversedAt IS NULL', unrelatedOnlySale.id).n, 0)

const mixedCredit = await kidsCredit()
const mixedLineIds = [kidsVariantId, mensVariantId, socksVariantId]
const mixedPreviewLines = mixedLineIds.map((variantId) => ({
  variantId, qty: 1, lineTotal: variantId === kidsVariantId ? 500 : variantId === mensVariantId ? 700 : 300
}))
const mixedPreview = await storeCreditService.preview({
  code: mixedCredit.code, invoiceTotal: 1500, lines: mixedPreviewLines, userId
})
assert.equal(mixedPreview.ok, true)
assert.equal(mixedPreview.applied, 500, "only the eligible children's line value is covered")
assert.deepEqual(mixedPreview.eligibleVariantIds, [kidsVariantId])
assert.deepEqual(mixedPreview.excludedVariantIds, [mensVariantId, socksVariantId])
const mixedPlan = posMultiCreditPlan({
  payable: 1500, requestedInput: null,
  lines: mixedPreviewLines.map(({ variantId, lineTotal }) => ({ variantId, lineTotal })),
  rows: [{ id: String(mixedCredit.id), code: mixedCredit.code, restrictScope: 'CATEGORY', preview: mixedPreview }]
})
assert.equal(mixedPlan.applied, 500)
assert.equal(mixedPlan.cashDue, 1000, 'POS asks for the uncovered amount, not the whole basket total')
const mixedSale = await salesService.create({
  userId, shiftId, lines: creditLines(mixedLineIds),
  payments: [{ methodId: cashMethod, amount: mixedPlan.cashDue, destination: 'CASH' }],
  storeCredits: [{ code: mixedCredit.code }],
  saleRequestIdempotencyKey: 'pos-category-credit-mixed-basket-2026'
})
assert.equal(Number(mixedSale.storeCreditApplied), 500)
assert.equal(Number(mixedSale.paidTotal), 1500)
assert.equal(Number(seed.one('SELECT usedAmount FROM "StoreCredit" WHERE id=?', mixedCredit.id).usedAmount), 500)
assert.deepEqual(seed.rows(
  'SELECT amount FROM "StoreCreditRedemption" WHERE invoiceId=? AND reversedAt IS NULL', mixedSale.id
).map((row) => Number(row.amount)), [500])

// Stress the true net eligible amount: multi-quantity with a line discount; unrelated lines remain cash-only.
const discountedCredit = await kidsCredit(1200)
const discountedSaleLines = [
  { variantId: kidsVariantId, qty: 2, unitPrice: 500, discount: 200, tax: 0 },
  { variantId: mensVariantId, qty: 1, unitPrice: 700, discount: 0, tax: 0 },
  { variantId: socksVariantId, qty: 1, unitPrice: 300, discount: 0, tax: 0 }
]
const discountedPreviewLines = [
  { variantId: kidsVariantId, qty: 2, lineTotal: 800 },
  { variantId: mensVariantId, qty: 1, lineTotal: 700 },
  { variantId: socksVariantId, qty: 1, lineTotal: 300 }
]
const discountedPreview = await storeCreditService.preview({
  code: discountedCredit.code, invoiceTotal: 1800, lines: discountedPreviewLines, userId
})
assert.equal(discountedPreview.applied, 800, 'the credit cap follows the discounted eligible line total')
const discountedPlan = posMultiCreditPlan({
  payable: 1800, requestedInput: null, lines: discountedPreviewLines,
  rows: [{ id: String(discountedCredit.id), code: discountedCredit.code, restrictScope: 'CATEGORY', preview: discountedPreview }]
})
assert.equal(discountedPlan.applied, 800)
assert.equal(discountedPlan.cashDue, 1000)
const discountedSale = await salesService.create({
  userId, shiftId, lines: discountedSaleLines,
  payments: [{ methodId: cashMethod, amount: discountedPlan.cashDue, destination: 'CASH' }],
  storeCredits: [{ code: discountedCredit.code }],
  saleRequestIdempotencyKey: 'pos-category-credit-discounted-quantity-2026'
})
assert.equal(Number(discountedSale.grandTotal), 1800)
assert.equal(Number(discountedSale.storeCreditApplied), 800)
assert.equal(Number(discountedSale.paidTotal), 1800)

// Adversarial client requests 1,500 against a cart with only 500 eligible: backend must cap at 500.
const forgedRequestCredit = await kidsCredit()
const invoicesBeforeForgedRequest = seed.count('SaleInvoice', '1=1')
const redemptionsBeforeForgedRequest = seed.count('StoreCreditRedemption', '1=1')
await assert.rejects(() => salesService.create({
  userId, shiftId, lines: creditLines(mixedLineIds),
  payments: [{ methodId: cashMethod, amount: 1000, destination: 'CASH' }],
  storeCredits: [{ code: forgedRequestCredit.code, requestedAmount: 1500 }],
  saleRequestIdempotencyKey: 'pos-category-credit-forged-request-rejected-2026'
}), /سقف قابل‌مصرف/)
assert.equal(seed.count('SaleInvoice', '1=1'), invoicesBeforeForgedRequest)
assert.equal(seed.count('StoreCreditRedemption', '1=1'), redemptionsBeforeForgedRequest)
assert.equal(Number(seed.one('SELECT usedAmount FROM "StoreCredit" WHERE id=?', forgedRequestCredit.id).usedAmount), 0)
// Correcting the requested amount to the eligible limit lets the cash-settled sale proceed.
const correctedRequestSale = await salesService.create({
  userId, shiftId, lines: creditLines(mixedLineIds),
  payments: [{ methodId: cashMethod, amount: 1000, destination: 'CASH' }],
  storeCredits: [{ code: forgedRequestCredit.code, requestedAmount: 500 }],
  saleRequestIdempotencyKey: 'pos-category-credit-forged-request-corrected-2026'
})
assert.equal(Number(correctedRequestSale.storeCreditApplied), 500)
assert.equal(Number(correctedRequestSale.grandTotal), 1500)
assert.equal(Number(correctedRequestSale.paidTotal), 1500)

// Adversarial client with no cash: must reject and atomically roll back instead of leaving debt or consuming credit.
const overclaimCredit = await kidsCredit()
const invoicesBeforeOverclaim = seed.count('SaleInvoice', '1=1')
const redemptionsBeforeOverclaim = seed.count('StoreCreditRedemption', '1=1')
await assert.rejects(() => salesService.create({
  userId, shiftId, lines: creditLines(mixedLineIds), payments: [],
  storeCredits: [{ code: overclaimCredit.code, requestedAmount: 1500 }],
  saleRequestIdempotencyKey: 'pos-category-credit-tampered-overclaim-2026'
}))
assert.equal(seed.count('SaleInvoice', '1=1'), invoicesBeforeOverclaim,
  'failed underfunded attempt must not leave an invoice behind')
assert.equal(Number(seed.one('SELECT usedAmount FROM "StoreCredit" WHERE id=?', overclaimCredit.id).usedAmount), 0,
  'failed/tampered attempt cannot consume the restricted credit')
assert.equal(seed.count('StoreCreditRedemption', '1=1'), redemptionsBeforeOverclaim,
  'failed/tampered attempt must not leave a redemption behind')

// Two valid category barcodes compete for one eligible 500 line: total redemption must stay at 500.
const overlapCreditA = await kidsCredit()
const overlapCreditB = await kidsCredit()
const overlapSale = await salesService.create({
  userId, shiftId, lines: creditLines(mixedLineIds),
  payments: [{ methodId: cashMethod, amount: 1000, destination: 'CASH' }],
  storeCredits: [{ code: overlapCreditA.code }, { code: overlapCreditB.code }],
  saleRequestIdempotencyKey: 'pos-category-credit-two-codes-one-line-2026'
})
assert.equal(Number(overlapSale.storeCreditApplied), 500,
  'overlapping eligible credits cannot redeem more than the eligible basket value')
assert.equal(Number(overlapSale.paidTotal), 1500)
assert.equal(overlapSale.storeCreditOutcomes.reduce((sum, row) => sum + Number(row.amount ?? 0), 0), 500)
assert.deepEqual(overlapSale.storeCreditOutcomes.map((row) => row.status).sort(), ['APPLIED', 'UNUSED'])
assert.equal(Number(seed.one('SELECT usedAmount FROM "StoreCredit" WHERE id=?', overlapCreditA.id).usedAmount) +
  Number(seed.one('SELECT usedAmount FROM "StoreCredit" WHERE id=?', overlapCreditB.id).usedAmount), 500)
console.log('✓ POS category-credit extremes: wrong-category items excluded, mixed cap enforced, overclaim rejected atomically, overlapping barcodes cannot double-cover a line')
