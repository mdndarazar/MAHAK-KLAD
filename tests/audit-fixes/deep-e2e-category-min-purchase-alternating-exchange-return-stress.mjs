import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-category-alt-chain-'))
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
const userId = seed.user('alternating category credit chain stress')
const shiftId = seed.insert('Shift', {
  name: 'isolated alternating credit chain', number: 10011,
  dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId
})
const cashId = seed.insert('PaymentMethod', {
  key: 'ALT-CHAIN-CASH', label: 'cash', kind: 'CASH', isActive: 1, sortOrder: 1
})
const kids = seed.category('Children')
const kidsPants = seed.category('Children trousers', kids)
const mens = seed.category('Menswear')
let sku = 0
const variant = (categoryId, name, price) => {
  const productId = seed.product(`${name}-${++sku}`, categoryId)
  const variantId = seed.variant(productId, `ALT-${sku}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=100,salePrice=? WHERE id=?').run(price, variantId)
  return { id: variantId, price, name }
}
const kidsLine = price => variant(kidsPants, 'Kids trousers', price)
const menLine = price => variant(mens, 'Mens trousers', price)
const rawCredit = id => seed.one(
  'SELECT id,code,amount,usedAmount,usedCount,status,restrictScope,restrictCategoryIdsJson,minPurchase,source,returnId,exchangeInvoiceId FROM "StoreCredit" WHERE id=?', id
)
const issueRestricted = async () => {
  const issued = await storeCreditService.issueManual({
    amount: 4_000_000, multiUse: false, carryRemainder: true,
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
const invoiceItemId = (invoiceId, line) => Number(seed.one(
  'SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?', invoiceId, line.id
).id)
const invoiceLines = invoiceId => seed.rows(
  'SELECT id,variantId,qty,unitPrice,lineTotal FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', invoiceId
)

// Start from a genuine eligible mixed basket; credit covers the eligible 4M only.
let lineage = await issueRestricted()
const firstKids = kidsLine(4_000_000)
const firstMen = menLine(6_000_000)
const firstSale = await sale({
  lines: [firstKids, firstMen], cash: 6_000_000, credit: lineage,
  key: 'alt-chain-seed-sale'
})
assert.equal(Number(firstSale.grandTotal), 10_000_000)
assert.equal(Number(firstSale.storeCreditApplied), 4_000_000)
assert.equal(Number(firstSale.paidTotal), 10_000_000)

const rounds = []
let invoiceToExchange = firstSale.id
let kidsItem = firstKids

// Four full cycles: spend restricted successor at the exact invoice threshold,
// exchange the eligible item for 5M (+1M cash), return the exchange child,
// then carry its 4M source-credit successor into the next cycle.
for (let round = 1; round <= 4; round++) {
  if (round > 1) {
    // Deliberately attempt the same successor at 9,999,999 first. It must remain
    // unused, then be valid at exactly 10M; category scope still limits it to 4M.
    const belowKids = kidsLine(4_000_000)
    const belowMen = menLine(5_999_999)
    const below = await sale({
      lines: [belowKids, belowMen], cash: 9_999_999, credit: lineage,
      key: `alt-chain-${round}-below-by-one`
    })
    assert.equal(Number(below.grandTotal), 9_999_999)
    assert.equal(Number(below.storeCreditApplied), 0, `round ${round}: below threshold must not consume successor`)
    assert.equal(below.storeCreditOutcomes[0].status, 'UNUSED')
    assert.equal(Number(rawCredit(lineage.id).usedAmount), 0)

    const nextKids = kidsLine(4_000_000)
    const nextMen = menLine(6_000_000)
    const nextSale = await sale({
      lines: [nextKids, nextMen], cash: 6_000_000, credit: lineage,
      key: `alt-chain-${round}-exact-threshold`
    })
    assert.equal(Number(nextSale.grandTotal), 10_000_000)
    assert.equal(Number(nextSale.storeCreditApplied), 4_000_000)
    assert.equal(Number(nextSale.paidTotal), 10_000_000)
    assert.equal(Number(rawCredit(lineage.id).usedAmount), 4_000_000)
    invoiceToExchange = nextSale.id
    kidsItem = nextKids
  }

  // Exchange only the restricted-category item. The exchange replacement is
  // 5M (1M cash top-up), preserving the original 4M credit provenance.
  const replacement = kidsLine(5_000_000)
  const exchange = await salesService.createExchange({
    userId, shiftId, invoiceId: invoiceToExchange,
    lines: [{ saleItemId: invoiceItemId(invoiceToExchange, kidsItem), qty: 1 }],
    replacements: [{ variantId: replacement.id, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
    methodId: cashId, destination: 'CASH'
  })
  assert.equal(Number(exchange.returnTotal), 4_000_000, `round ${round}: returned kids value`)
  assert.equal(Number(exchange.exchangeTotal), 5_000_000, `round ${round}: replacement value`)
  assert.equal(Number(exchange.diff), 1_000_000, `round ${round}: exchange difference`)
  assert.equal(Number(exchange.cashReceived), 1_000_000, `round ${round}: real cash top-up`)
  assert.equal(Number(exchange.sourceCreditRestoredAmount), 0,
    `round ${round}: no surplus source credit on a positive exchange difference`)

  const replacementItems = invoiceLines(exchange.exchangeInvoiceId)
  assert.equal(replacementItems.length, 1)
  assert.equal(Number(replacementItems[0].lineTotal), 5_000_000)
  const exchangeChildItemId = Number(replacementItems[0].id)
  const returned = await salesService.createReturn({
    userId, shiftId, invoiceId: exchange.exchangeInvoiceId, full: true,
    lines: [{ saleItemId: exchangeChildItemId, qty: 1 }],
    refundMethod: 'STORE_CREDIT', refundAmount: 1_000_000
  })
  assert.equal(Number(returned.total), 5_000_000, `round ${round}: full return amount`)
  assert.equal(Number(returned.sourceCreditRestoredAmount), 4_000_000,
    `round ${round}: only the original source-credit share is restored as restricted credit`)
  assert.equal(Number(returned.refundAmount), 1_000_000,
    `round ${round}: cash-backed top-up is returned separately`)
  assert.equal(Number(returned.storeCredit?.amount), 1_000_000,
    `round ${round}: cash-backed refund voucher amount`)
  assert.equal(returned.sourceCreditSuccessors.length, 1)

  const successor = rawCredit(returned.sourceCreditSuccessors[0].id)
  assert.equal(Number(successor.amount), 4_000_000)
  assert.equal(Number(successor.usedAmount), 0)
  assert.equal(successor.restrictScope, 'CATEGORY')
  assert.equal(successor.restrictCategoryIdsJson, JSON.stringify([kids]))
  assert.equal(Number(successor.minPurchase), 10_000_000,
    `round ${round}: category and whole-invoice minimum survive exchange→return`)
  assert.equal(Number(rawCredit(lineage.id).usedAmount), 4_000_000,
    `round ${round}: consumed ancestor is not reused/refunded twice`)

  rounds.push({
    round,
    saleInvoiceTotal: round === 1 ? Number(firstSale.grandTotal) : 10_000_000,
    categoryCreditUsed: 4_000_000,
    exchange: { returned: Number(exchange.returnTotal), replacement: Number(exchange.exchangeTotal), cashTopUp: Number(exchange.cashReceived) },
    return: { total: Number(returned.total), sourceCreditRestored: Number(returned.sourceCreditRestoredAmount), cashBackedVoucher: Number(returned.refundAmount) },
    successor: { id: Number(successor.id), amount: Number(successor.amount), minPurchase: Number(successor.minPurchase), scope: successor.restrictScope }
  })

  // Each round's cash-backed voucher is independently accounted for: it may
  // not be silently folded into the restricted source-credit successor.
  const cashBacked = rawCredit(returned.storeCredit.id)
  assert.equal(Number(cashBacked.amount), 1_000_000)
  assert.notEqual(Number(cashBacked.id), Number(successor.id))

  lineage = { id: Number(successor.id), code: successor.code }
}

console.log(JSON.stringify({
  verdict: 'PASS', isolatedDatabase: true, productionDatabaseTouched: false,
  stressPattern: 'four repetitions of exact-threshold mixed sale → category-only credit allocation → positive-difference exchange → full return → restricted successor reuse',
  checks: {
    alternatingExchangeReturnRounds: rounds.length,
    belowThresholdAttemptsRejectedWithoutConsumption: 3,
    exactThresholdSuccessorSales: 3,
    categoryCapPerSale: 4_000_000,
    positiveExchangeCashTopUpPerRound: 1_000_000,
    sourceCreditRestoredPerReturn: 4_000_000,
    separateCashBackedVoucherPerReturn: 1_000_000,
    policyRetainedOnEverySuccessor: true
  },
  rounds
}, null, 2))
await db.$disconnect?.()
