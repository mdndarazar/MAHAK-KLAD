import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-category-min-purchase-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'isolated.sqlite')

const [{ harnessClient }, { makeSeeder }, { salesService }, { storeCreditService }, { DEFAULT_MANAGER_PASSWORD }, { toJalaliDate }] = await Promise.all([
  import('../../test/harness/stubs/prismaClient.mjs'),
  import('../../test/harness/seed.mjs'),
  import('../../src/main/services/SalesService.ts'),
  import('../../src/main/services/StoreCreditService.ts'),
  import('../../src/shared/receipt.ts'),
  import('../../src/shared/jalali.ts')
])

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('category credit minimum purchase audit')
const shiftId = seed.insert('Shift', {
  name: 'isolated category/minimum chain', number: 10010,
  dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId
})
const cashId = seed.insert('PaymentMethod', {
  key: 'MIN-CATEGORY-CASH', label: 'cash', kind: 'CASH', isActive: 1, sortOrder: 1
})
const kids = seed.category('Children')
const kidsPants = seed.category('Children trousers', kids)
const mens = seed.category('Menswear')
const accessories = seed.category('Accessories')
let sequence = 0
const variant = (categoryId, name, price) => {
  const productId = seed.product(`${name}-${++sequence}`, categoryId)
  const variantId = seed.variant(productId, `MINCAT-${sequence}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=40,salePrice=? WHERE id=?').run(price, variantId)
  return { id: variantId, price, categoryId, name }
}
const kidsLine = price => variant(kidsPants, 'Kids trousers', price)
const menLine = price => variant(mens, 'Mens trousers', price)
const accessoryLine = price => variant(accessories, 'Accessory', price)
const rawCredit = id => seed.one(
  'SELECT id,code,amount,usedAmount,status,restrictScope,restrictCategoryIdsJson,minPurchase FROM "StoreCredit" WHERE id=?', id
)
const issueKidsGift = async (amount = 4_000_000) => {
  const issued = await storeCreditService.issueManual({
    amount, multiUse: false, carryRemainder: true,
    restrictScope: 'CATEGORY', restrictCategoryIds: [kids], minPurchase: 10_000_000,
    userId, managerPassword: DEFAULT_MANAGER_PASSWORD
  })
  return { id: issued.id, code: rawCredit(issued.id).code }
}
const sale = ({ lines, cash, credit, key }) => salesService.create({
  userId, shiftId,
  lines: lines.map(line => ({ variantId: line.id, qty: 1, unitPrice: line.price, discount: 0, tax: 0 })),
  payments: cash > 0 ? [{ methodId: cashId, amount: cash, destination: 'CASH' }] : [],
  storeCredits: credit ? [{ code: credit.code }] : [],
  saleRequestIdempotencyKey: key
})
const itemFor = (invoiceId, item) => Number(seed.one(
  'SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?', invoiceId, item.id
).id)

// Boundary matrix: minPurchase is tested against full invoiceTotal; CATEGORY then independently caps usage.
const faceValueGift = await issueKidsGift()
const belowByOneKids = kidsLine(9_000_000)
const belowByOneOther = menLine(999_999)
const belowByOnePreview = await storeCreditService.preview({
  code: faceValueGift.code, invoiceTotal: 9_999_999,
  lines: [
    { variantId: belowByOneKids.id, qty: 1, lineTotal: 9_000_000 },
    { variantId: belowByOneOther.id, qty: 1, lineTotal: 999_999 }
  ], userId
})
assert.equal(belowByOnePreview.ok, false, '9,999,999 is one rial below the whole-invoice minimum')
assert.equal(belowByOnePreview.applied, 0)
const belowByOneSale = await sale({
  lines: [belowByOneKids, belowByOneOther], cash: 9_999_999, credit: faceValueGift,
  key: 'kids-min-under-by-one-2026'
})
assert.equal(Number(belowByOneSale.grandTotal), 9_999_999)
assert.equal(Number(belowByOneSale.storeCreditApplied), 0)
assert.equal(belowByOneSale.storeCreditOutcomes[0].status, 'UNUSED')
assert.equal(Number(rawCredit(faceValueGift.id).usedAmount), 0)

// Even an all-children basket does not qualify when it is one rial below the whole-invoice minimum.
const allKidsGift = await issueKidsGift()
const allKidsBelow = kidsLine(9_999_999)
const allKidsBelowPreview = await storeCreditService.preview({
  code: allKidsGift.code, invoiceTotal: 9_999_999,
  lines: [{ variantId: allKidsBelow.id, qty: 1, lineTotal: 9_999_999 }], userId
})
assert.equal(allKidsBelowPreview.ok, false)
assert.equal(allKidsBelowPreview.applied, 0)
const allKidsBelowSale = await sale({
  lines: [allKidsBelow], cash: 9_999_999, credit: allKidsGift,
  key: 'kids-min-all-children-under-one-2026'
})
assert.equal(Number(allKidsBelowSale.storeCreditApplied), 0)
assert.equal(Number(rawCredit(allKidsGift.id).usedAmount), 0)

// Exact threshold, but only 4M is children's goods: qualifies by 10M invoice total; the 4M scope cap still applies.
const rootKids = kidsLine(4_000_000)
const rootMen = menLine(3_000_000)
const rootAccessories = accessoryLine(3_000_000)
const exactMixedPreview = await storeCreditService.preview({
  code: faceValueGift.code, invoiceTotal: 10_000_000,
  lines: [rootKids, rootMen, rootAccessories].map(row => ({ variantId: row.id, qty: 1, lineTotal: row.price })), userId
})
assert.equal(exactMixedPreview.ok, true)
assert.equal(Number(exactMixedPreview.applied), 4_000_000,
  'preview uses invoice total for minPurchase, then category subtotal for credit cap')
const root = await sale({
  lines: [rootKids, rootMen, rootAccessories], cash: 6_000_000, credit: faceValueGift,
  key: 'kids-min-exact-total-mixed-category-2026'
})
assert.equal(Number(root.grandTotal), 10_000_000)
assert.equal(Number(root.storeCreditApplied), 4_000_000,
  "10M whole invoice passes the minimum although only 4M is eligible children's merchandise")
assert.equal(Number(root.paidTotal), 10_000_000)
assert.equal(Number(rawCredit(faceValueGift.id).usedAmount), 4_000_000)

const allKidsExactGift = await issueKidsGift()
const allKidsExact = kidsLine(10_000_000)
const allKidsExactSale = await sale({
  lines: [allKidsExact], cash: 6_000_000, credit: allKidsExactGift,
  key: 'kids-min-all-children-exact-2026'
})
assert.equal(Number(allKidsExactSale.grandTotal), 10_000_000)
assert.equal(Number(allKidsExactSale.storeCreditApplied), 4_000_000)
assert.equal(Number(allKidsExactSale.paidTotal), 10_000_000)

// A different 10M invoice containing no children's line cannot use the same-category gift at all.
const noKidsGift = await issueKidsGift()
const noKidsLines = [menLine(6_000_000), accessoryLine(4_000_000)]
const noKids = await storeCreditService.preview({
  code: noKidsGift.code, invoiceTotal: 10_000_000,
  lines: noKidsLines.map(row => ({ variantId: row.id, qty: 1, lineTotal: row.price })), userId
})
assert.equal(noKids.ok, false)
assert.equal(noKids.applied, 0)
assert.deepEqual(noKids.eligibleVariantIds, [])
const noKidsSale = await sale({
  lines: noKidsLines, cash: 10_000_000, credit: noKidsGift,
  key: 'kids-min-no-eligible-line-2026'
})
assert.equal(Number(noKidsSale.storeCreditApplied), 0)
assert.equal(Number(rawCredit(noKidsGift.id).usedAmount), 0)

// Full-return the qualifying kids line: the successor must retain both the category and 10M threshold.
const rootKidsItem = itemFor(root.id, rootKids)
const returnedKids = await salesService.createReturn({
  userId, shiftId, invoiceId: root.id, full: false,
  lines: [{ saleItemId: rootKidsItem, qty: 1 }], refundMethod: 'NONE', refundAmount: 0
})
assert.equal(Number(returnedKids.total), 4_000_000)
assert.equal(Number(returnedKids.sourceCreditRestoredAmount), 4_000_000)
assert.equal(returnedKids.sourceCreditSuccessors.length, 1)
const firstSuccessor = rawCredit(returnedKids.sourceCreditSuccessors[0].id)
assert.equal(Number(firstSuccessor.amount), 4_000_000)
assert.equal(firstSuccessor.restrictScope, 'CATEGORY')
assert.equal(firstSuccessor.restrictCategoryIdsJson, JSON.stringify([kids]))
assert.equal(Number(firstSuccessor.minPurchase), 10_000_000)

// Spend the returned barcode: still fails below 10M, but at exactly 10M mixed cart applies only the kids line.
const returnedGift = { id: Number(firstSuccessor.id), code: firstSuccessor.code }
const childNine = kidsLine(9_000_000)
const unrelatedOneLess = menLine(999_999)
const successorBelow = await sale({
  lines: [childNine, unrelatedOneLess], cash: 9_999_999, credit: returnedGift,
  key: 'returned-gift-still-minimum-2026'
})
assert.equal(Number(successorBelow.storeCreditApplied), 0)
assert.equal(successorBelow.storeCreditOutcomes[0].status, 'UNUSED')
assert.equal(Number(rawCredit(returnedGift.id).usedAmount), 0)
const childFour = kidsLine(4_000_000)
const otherSix = menLine(6_000_000)
const successorQualifying = await sale({
  lines: [childFour, otherSix], cash: 6_000_000, credit: returnedGift,
  key: 'returned-gift-qualifying-mixed-2026'
})
assert.equal(Number(successorQualifying.grandTotal), 10_000_000)
assert.equal(Number(successorQualifying.storeCreditApplied), 4_000_000)
assert.equal(Number(successorQualifying.paidTotal), 10_000_000)

// Return the redeemed successor again: chain restoration must preserve minPurchase on the next successor too.
const successorSaleItem = itemFor(successorQualifying.id, childFour)
const returnedSecondGeneration = await salesService.createReturn({
  userId, shiftId, invoiceId: successorQualifying.id, full: false,
  lines: [{ saleItemId: successorSaleItem, qty: 1 }], refundMethod: 'NONE', refundAmount: 0
})
assert.equal(Number(returnedSecondGeneration.sourceCreditRestoredAmount), 4_000_000)
assert.equal(returnedSecondGeneration.sourceCreditSuccessors.length, 1)
const secondSuccessor = rawCredit(returnedSecondGeneration.sourceCreditSuccessors[0].id)
assert.equal(Number(secondSuccessor.minPurchase), 10_000_000)
assert.equal(secondSuccessor.restrictScope, 'CATEGORY')

// Separate exchange lineage: valid 10M root → equal kids exchange → 5M kids replacement with 1M cash top-up → return.
const exchangeGift = await issueKidsGift()
const exchangeRootKids = kidsLine(4_000_000)
const exchangeRootOther = menLine(6_000_000)
const exchangeRoot = await sale({
  lines: [exchangeRootKids, exchangeRootOther], cash: 6_000_000, credit: exchangeGift,
  key: 'kids-min-exchange-root-2026'
})
const exchangeKids1 = kidsLine(4_000_000)
const exchange1 = await salesService.createExchange({
  userId, shiftId, invoiceId: exchangeRoot.id,
  lines: [{ saleItemId: itemFor(exchangeRoot.id, exchangeRootKids), qty: 1 }],
  replacements: [{ variantId: exchangeKids1.id, qty: 1, unitPrice: 4_000_000, discount: 0, tax: 0 }]
})
assert.equal(Number(exchange1.diff), 0)
const childInvoice1Items = seed.rows('SELECT id,variantId FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', exchange1.exchangeInvoiceId)
assert.equal(childInvoice1Items.length, 1)
const exchangeKids2 = kidsLine(5_000_000)
const exchange2 = await salesService.createExchange({
  userId, shiftId, invoiceId: exchange1.exchangeInvoiceId,
  lines: [{ saleItemId: Number(childInvoice1Items[0].id), qty: 1 }],
  replacements: [{ variantId: exchangeKids2.id, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
  methodId: cashId, destination: 'CASH'
})
assert.equal(Number(exchange2.diff), 1_000_000)
assert.equal(Number(exchange2.cashReceived), 1_000_000)
const childInvoice2Item = Number(seed.one(
  'SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?', exchange2.exchangeInvoiceId
).id)
const finalChainReturn = await salesService.createReturn({
  userId, shiftId, invoiceId: exchange2.exchangeInvoiceId, full: true,
  lines: [{ saleItemId: childInvoice2Item, qty: 1 }],
  refundMethod: 'STORE_CREDIT', refundAmount: 1_000_000
})
assert.equal(Number(finalChainReturn.total), 5_000_000)
assert.equal(Number(finalChainReturn.sourceCreditRestoredAmount), 4_000_000)
assert.equal(Number(finalChainReturn.refundAmount), 1_000_000)
assert.equal(Number(finalChainReturn.storeCredit?.amount), 1_000_000)
assert.equal(finalChainReturn.sourceCreditSuccessors.length, 1)
const exchangeSuccessor = rawCredit(finalChainReturn.sourceCreditSuccessors[0].id)
assert.equal(Number(exchangeSuccessor.amount), 4_000_000)
assert.equal(exchangeSuccessor.restrictScope, 'CATEGORY')
assert.equal(exchangeSuccessor.restrictCategoryIdsJson, JSON.stringify([kids]))
assert.equal(Number(exchangeSuccessor.minPurchase), 10_000_000,
  'minimum purchase survives both exchange generations and the final source-credit return')
const chainGift = { id: Number(exchangeSuccessor.id), code: exchangeSuccessor.code }
const chainBelowKids = kidsLine(9_000_000)
const chainBelowOther = menLine(999_999)
const chainBelowSale = await sale({
  lines: [chainBelowKids, chainBelowOther], cash: 9_999_999, credit: chainGift,
  key: 'kids-min-exchange-chain-below-threshold-2026'
})
assert.equal(Number(chainBelowSale.storeCreditApplied), 0)
assert.equal(Number(rawCredit(chainGift.id).usedAmount), 0)
const chainQualifyingKids = kidsLine(4_000_000)
const chainQualifyingOther = menLine(6_000_000)
const chainQualifyingSale = await sale({
  lines: [chainQualifyingKids, chainQualifyingOther], cash: 6_000_000, credit: chainGift,
  key: 'kids-min-exchange-chain-qualifying-2026'
})
assert.equal(Number(chainQualifyingSale.storeCreditApplied), 4_000_000)
assert.equal(Number(chainQualifyingSale.paidTotal), 10_000_000)

console.log(JSON.stringify({
  verdict: 'PASS', isolatedDatabase: true, productionDatabaseTouched: false,
  businessRuleConfirmed: 'minPurchase checks whole invoice total; category scope independently caps eligible credit to children-category line value',
  boundary: { min: 10_000_000, belowByOne: 9_999_999, belowRejected: true, exactMixedTotalAccepted: true, eligibleChildrenSubtotal: 4_000_000, creditApplied: 4_000_000, nonChildrenRemainCash: 6_000_000 },
  returns: [
    { total: Number(returnedKids.total), sourceShare: Number(returnedKids.sourceCreditRestoredAmount), successorMinPurchase: Number(firstSuccessor.minPurchase) },
    { total: Number(returnedSecondGeneration.total), sourceShare: Number(returnedSecondGeneration.sourceCreditRestoredAmount), successorMinPurchase: Number(secondSuccessor.minPurchase) }
  ],
  exchangeChain: { firstDiff: Number(exchange1.diff), secondDiff: Number(exchange2.diff), cashTopUp: Number(exchange2.cashReceived), finalReturn: Number(finalChainReturn.total), sourceCreditRestored: Number(finalChainReturn.sourceCreditRestoredAmount), cashBackedCreditIssued: Number(finalChainReturn.refundAmount), successorMinPurchase: Number(exchangeSuccessor.minPurchase) }
}, null, 2))
await db.$disconnect?.()
