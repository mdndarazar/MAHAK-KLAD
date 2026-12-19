import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-20line-7credit-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'isolated.sqlite')

const [{ harnessClient }, { makeSeeder }, { salesService }, { storeCreditService }, { DEFAULT_MANAGER_PASSWORD }, { toJalaliDate }, { planReturnCreditSources }] = await Promise.all([
  import('../../test/harness/stubs/prismaClient.mjs'),
  import('../../test/harness/seed.mjs'),
  import('../../src/main/services/SalesService.ts'),
  import('../../src/main/services/StoreCreditService.ts'),
  import('../../src/shared/receipt.ts'),
  import('../../src/shared/jalali.ts'),
  import('../../src/shared/returnCreditPolicy.ts')
])

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('20-line seven-credit return/exchange matrix')
const shiftId = seed.insert('Shift', {
  name: 'isolated 20-line credit chain', number: 20512,
  dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId
})
const cashId = seed.insert('PaymentMethod', {
  key: 'MATRIX-20-LINE-CASH', label: 'cash', kind: 'CASH', isActive: 1, sortOrder: 1
})
const n = value => Number(value ?? 0)

// 512 deterministic return subsets × 20 invoice lines × 3 scoped + 4 pooled source tenders.
// An independent conservation oracle checks source caps, scope matching, ALL pooling, and cash remainder.
const modelLines = Array.from({ length: 20 }, (_, index) => ({
  saleItemId: index + 1,
  variantId: index + 101,
  value: 50_000 + index * 137,
  categoryPath: [1 + Math.floor(index / 5)]
}))
const modelSources = [
  ...[1, 2, 3].map((categoryId, index) => ({
    redemptionId: index + 1, creditId: index + 1, amount: 15_000 + index * 317,
    expiresAt: `2028-0${index + 1}-01T00:00:00.000Z`, restrictScope: 'CATEGORY',
    restrictCategoryIdsJson: JSON.stringify([categoryId])
  })),
  ...[4, 5, 6, 7].map((id, index) => ({
    redemptionId: id, creditId: id, amount: 5_000 + index * 113,
    expiresAt: `2029-0${index + 1}-01T00:00:00.000Z`, restrictScope: 'ALL'
  }))
]
for (let scenario = 0; scenario < 512; scenario++) {
  const returnedLines = modelLines.filter((_, index) => ((scenario >> (index % 9)) & 1) === 1)
  if (!returnedLines.length) returnedLines.push(modelLines[scenario % modelLines.length])
  const sources = modelSources.map(source => ({
    ...source,
    priorAmount: (scenario * (source.redemptionId + 3)) % (source.amount + 1)
  }))
  const debtReduction = (scenario % 4) * 1_000
  const plan = planReturnCreditSources({ lines: returnedLines, sources, debtReduction })
  const returnedTotal = returnedLines.reduce((sum, line) => sum + line.value, 0)
  const credited = plan.shares.reduce((sum, share) => sum + share.amount, 0)
  assert.equal(plan.fundedReturning, returnedTotal - debtReduction, `scenario ${scenario}: debt-adjusted returned value`)
  assert.equal(plan.credit, credited, `scenario ${scenario}: shares reconcile`)
  assert.equal(plan.realMoneyRight, returnedTotal - debtReduction - credited, `scenario ${scenario}: net real-money right`)
  assert.ok(credited + debtReduction <= returnedTotal, `scenario ${scenario}: no over-refund`)
  for (const share of plan.shares) {
    const source = sources.find(row => row.redemptionId === share.redemptionId)
    assert.ok(source, `scenario ${scenario}: source exists`)
    assert.ok(share.amount <= source.amount - source.priorAmount, `scenario ${scenario}: source is not restored twice`)
    if (source.restrictScope === 'ALL') {
      assert.equal(share.saleItemId, null, `scenario ${scenario}: ALL remains invoice pooled`)
    } else {
      const line = returnedLines.find(row => row.saleItemId === share.saleItemId)
      assert.ok(line, `scenario ${scenario}: restricted share tied to a returned line`)
      assert.ok(line.categoryPath.includes(Number(JSON.parse(source.restrictCategoryIdsJson)[0])),
        `scenario ${scenario}: restricted source matches the returned item's database category path`)
    }
  }
  for (const source of sources) {
    const allocated = plan.shares.filter(row => row.redemptionId === source.redemptionId).reduce((sum, row) => sum + row.amount, 0)
    assert.ok(allocated <= source.amount - source.priorAmount, `scenario ${scenario}: aggregate source cap`)
  }
}

// One real service-layer chain: 20 sold lines, exactly 3 CATEGORY + 4 ALL codes.
const categories = [
  seed.category('restricted A'), seed.category('restricted B'), seed.category('restricted C'),
  seed.category('unrestricted D')
]
const products = Array.from({ length: 20 }, (_, index) => {
  const categoryId = categories[index < 5 ? 0 : index < 10 ? 1 : index < 15 ? 2 : 3]
  const productId = seed.product(`matrix product ${index + 1}`, categoryId)
  const variantId = seed.variant(productId, `MATRIX-20-${String(index + 1).padStart(2, '0')}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=50,salePrice=100000 WHERE id=?').run(variantId)
  return { index, categoryId, variantId, price: 100000 }
})
const issue = async ({ amount, categoryId = null }) => {
  const credit = await storeCreditService.issueManual({
    amount, multiUse: false, carryRemainder: true,
    restrictScope: categoryId == null ? 'ALL' : 'CATEGORY',
    restrictCategoryIds: categoryId == null ? [] : [categoryId],
    userId, managerPassword: DEFAULT_MANAGER_PASSWORD
  })
  const row = seed.one('SELECT id,code,amount,restrictScope FROM "StoreCredit" WHERE id=?', credit.id)
  return { id: n(row.id), code: row.code, amount: n(row.amount), scope: row.restrictScope }
}
const categoryCredits = []
for (let index = 0; index < 3; index++) categoryCredits.push(await issue({ amount: 15000, categoryId: categories[index] }))
const allCredits = []
for (let index = 0; index < 4; index++) allCredits.push(await issue({ amount: 5000 }))
const allSeven = [...categoryCredits, ...allCredits]
assert.deepEqual(allSeven.map(row => row.scope).sort(), ['ALL', 'ALL', 'ALL', 'ALL', 'CATEGORY', 'CATEGORY', 'CATEGORY'].sort())

const root = await salesService.create({
  userId, shiftId,
  lines: products.map(item => ({ variantId: item.variantId, qty: 1, unitPrice: item.price, discount: 0, tax: 0 })),
  payments: [{ methodId: cashId, amount: 1_935_000, destination: 'CASH' }],
  storeCredits: allSeven.map(({ code }) => ({ code })),
  saleRequestIdempotencyKey: '20-line-seven-credit-root-512-matrix'
})
assert.equal(n(root.grandTotal), 2_000_000)
assert.equal(n(root.storeCreditApplied), 65_000)
assert.equal(n(root.paidTotal), 2_000_000)
const rootItems = seed.rows('SELECT id,variantId,lineTotal FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', root.id)
assert.equal(rootItems.length, 20)
const rootRedemptions = seed.rows(
  'SELECT r.id,r.creditId,r.amount,c.restrictScope FROM "StoreCreditRedemption" r JOIN "StoreCredit" c ON c.id=r.creditId WHERE r.invoiceId=? AND r.reversedAt IS NULL ORDER BY r.seq',
  root.id
)
assert.equal(rootRedemptions.length, 7)
assert.equal(rootRedemptions.reduce((sum, row) => sum + n(row.amount), 0), 65_000)
assert.equal(rootRedemptions.filter(row => row.restrictScope === 'CATEGORY').length, 3)
assert.equal(rootRedemptions.filter(row => row.restrictScope === 'ALL').length, 4)

const rootItem = index => rootItems.find(row => n(row.variantId) === products[index].variantId)
const ret1 = await salesService.createReturn({
  userId, shiftId, invoiceId: root.id, full: false,
  lines: [{ saleItemId: n(rootItem(0).id), qty: 1 }, { saleItemId: n(rootItem(15).id), qty: 1 }],
  refundMethod: 'STORE_CREDIT', refundAmount: 165_000
})
assert.equal(n(ret1.total), 200_000)
assert.equal(n(ret1.sourceCreditRestoredAmount), 35_000,
  'first mixed return restores A-category share 15k plus all four pooled ALL shares 20k')
assert.equal(n(ret1.refundAmount), 165_000, 'only the remaining real-money right becomes the chosen refund barcode')
assert.equal(n(ret1.storeCredit?.amount), 165_000)
assert.equal(ret1.sourceCreditSuccessors.length, 5, 'one scoped and four ALL source barcode successors are handed out')
assert.deepEqual(ret1.sourceCreditSuccessors.map(row => n(row.amount)).sort((a,b) => a-b), [5_000, 5_000, 5_000, 5_000, 15_000])
assert.ok(ret1.sourceCreditSuccessors.every(row => row.publicReference === `اعتبار #${row.id}`),
  'every restored source share appears as a successor for the seller handoff panel')
assert.equal(ret1.handoffCredits.length, 6, 'the handoff panel receives all 5 source successors and the real-money refund credit')
assert.ok(ret1.handoffCredits.every(row => ['ACTIVE', 'DRAFT'].includes(row.status)))
const ret1IssuedCredits = seed.rows('SELECT id,code,amount FROM "StoreCredit" WHERE returnId=? ORDER BY id', ret1.id)
assert.equal(ret1IssuedCredits.length, 6, '5 source successors + 1 real-money refund barcode are independently recorded')
assert.ok(ret1IssuedCredits.every(row => String(row.code ?? '').length >= 6), 'each successor/refund barcode has a persistent code')
assert.deepEqual(ret1.handoffCredits.map(row => n(row.id)).sort((a,b) => a-b), ret1IssuedCredits.map(row => n(row.id)).sort((a,b) => a-b),
  'all persistent barcodes are passed to the seller handoff/print panel')
assert.equal(ret1.handoffCredits.reduce((sum,row) => sum + n(row.amount),0), 200_000)
assert.equal(ret1IssuedCredits.reduce((sum, row) => sum + n(row.amount), 0), 200_000,
  'all newly issued barcodes exactly reconcile to the 200k returned item value')
const ret1Allocations = seed.rows('SELECT * FROM "CreditReturnAllocation" WHERE returnId=? ORDER BY id', ret1.id)
assert.equal(ret1Allocations.filter(row => n(row.amount) > 0).reduce((sum,row) => sum + n(row.amount),0), 35_000)
assert.equal(ret1Allocations.filter(row => row.restrictScope === 'ALL' && n(row.amount) > 0).length, 4)
assert.ok(ret1Allocations.filter(row => row.restrictScope === 'ALL' && n(row.amount) > 0).every(row => row.saleItemId == null),
  'ALL return allocations are pooled, never falsely assigned to a particular returned SKU')
assert.ok(ret1Allocations.some(row => row.restrictScope === 'CATEGORY' && n(row.amount) === 15_000 && n(row.saleItemId) === n(rootItem(0).id)))

// Returning another unrelated line cannot restore any of the four ALL sources a second time.
const ret2 = await salesService.createReturn({
  userId, shiftId, invoiceId: root.id, full: false,
  lines: [{ saleItemId: n(rootItem(16).id), qty: 1 }],
  refundMethod: 'STORE_CREDIT', refundAmount: 100_000
})
assert.equal(n(ret2.total), 100_000)
assert.equal(n(ret2.sourceCreditRestoredAmount), 0)
assert.equal(ret2.sourceCreditSuccessors.length, 0)
assert.equal(n(ret2.refundAmount), 100_000)

// The second scoped category is returned later: only its own source share reprints, ALL stays exhausted.
const ret3 = await salesService.createReturn({
  userId, shiftId, invoiceId: root.id, full: false,
  lines: [{ saleItemId: n(rootItem(5).id), qty: 1 }],
  refundMethod: 'STORE_CREDIT', refundAmount: 85_000
})
assert.equal(n(ret3.total), 100_000)
assert.equal(n(ret3.sourceCreditRestoredAmount), 15_000)
assert.equal(ret3.sourceCreditSuccessors.length, 1)
assert.equal(n(ret3.sourceCreditSuccessors[0].amount), 15_000)
assert.equal(n(ret3.refundAmount), 85_000)

// Two generations of exchanges on category C; a final return verifies lineage restores the same
// restricted source share once, while the actual-money share (including the 20k top-up) stays separate.
const exchangeReplacement1 = products[10]
const exchange1 = await salesService.createExchange({
  userId, shiftId, invoiceId: root.id,
  lines: [{ saleItemId: n(rootItem(10).id), qty: 1 }],
  replacements: [{ variantId: exchangeReplacement1.variantId, qty: 1, unitPrice: 100_000, discount: 0, tax: 0 }]
})
assert.equal(n(exchange1.diff), 0)
const childItems1 = seed.rows('SELECT id,variantId FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', exchange1.exchangeInvoiceId)
assert.equal(childItems1.length, 1)
const exchangeReplacement2 = products[11]
const exchange2 = await salesService.createExchange({
  userId, shiftId, invoiceId: exchange1.exchangeInvoiceId,
  lines: [{ saleItemId: n(childItems1[0].id), qty: 1 }],
  replacements: [{ variantId: exchangeReplacement2.variantId, qty: 1, unitPrice: 120_000, discount: 0, tax: 0 }],
  methodId: cashId, destination: 'CASH'
})
assert.equal(n(exchange2.diff), 20_000)
assert.equal(n(exchange2.cashReceived), 20_000)
const grandchildItems = seed.rows('SELECT id,variantId FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', exchange2.exchangeInvoiceId)
assert.equal(grandchildItems.length, 1)
const chainReturn = await salesService.createReturn({
  userId, shiftId, invoiceId: exchange2.exchangeInvoiceId, full: true,
  lines: [{ saleItemId: n(grandchildItems[0].id), qty: 1 }],
  refundMethod: 'STORE_CREDIT', refundAmount: 105_000
})
assert.equal(n(chainReturn.total), 120_000)
assert.equal(n(chainReturn.sourceCreditRestoredAmount), 15_000)
assert.equal(n(chainReturn.refundAmount), 105_000)
assert.equal(chainReturn.sourceCreditSuccessors.reduce((sum,row) => sum + n(row.amount),0), 15_000)
assert.equal(n(chainReturn.storeCredit?.amount), 105_000)
assert.equal(chainReturn.handoffCredits.length, 2, 'chain return hands off both the 15k source successor and 105k real-money barcode')
assert.equal(chainReturn.handoffCredits.reduce((sum,row) => sum + n(row.amount),0), 120_000)
const chainAllocations = seed.rows('SELECT amount,restrictScope,saleItemId,creditRestored FROM "CreditReturnAllocation" WHERE returnId=?', chainReturn.id)
assert.equal(chainAllocations.filter(row => n(row.amount) > 0).reduce((sum,row) => sum + n(row.amount),0), 15_000)
assert.ok(chainAllocations.filter(row => n(row.amount) > 0).every(row => row.restrictScope === 'CATEGORY'))

console.log(JSON.stringify({
  verdict: 'PASS', isolatedDatabase: true, productionDatabaseTouched: false,
  matrix: { cases: 512, invoiceLinesPerCase: 20, sourcesPerCase: 7, restricted: 3, all: 4, checked: 'scope, pooled-vs-item allocation, source/line caps, prior partial returns, debt and cash conservation' },
  serviceFlow: {
    root: { invoiceId: n(root.id), items: rootItems.length, gross: n(root.grandTotal), credit: n(root.storeCreditApplied), cash: 1_935_000, restrictedSources: 3, allSources: 4 },
    returns: [ret1, ret2, ret3].map(row => ({ id: n(row.id), returned: n(row.total), sourceCreditRestored: n(row.sourceCreditRestoredAmount), moneyRefundAsCredit: n(row.refundAmount), sourceSuccessors: row.sourceCreditSuccessors.length })),
    exchangeChain: { exchange1Diff: n(exchange1.diff), exchange2Diff: n(exchange2.diff), cashTopUp: n(exchange2.cashReceived), finalReturn: n(chainReturn.total), sourceCreditReprinted: n(chainReturn.sourceCreditRestoredAmount), realMoneyReissued: n(chainReturn.refundAmount) }
  }
}, null, 2))
await db.$disconnect?.()
