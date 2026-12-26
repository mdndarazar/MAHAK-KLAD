import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'credit-chain-four-stage-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'isolated.sqlite')
process.env.TZ = 'Asia/Tehran'

const [
  { harnessClient }, { makeSeeder }, { salesService }, { storeCreditService },
  { runWithTerminalNumber }, { toJalaliDate }, { DEFAULT_MANAGER_PASSWORD }
] = await Promise.all([
  import('../../test/harness/stubs/prismaClient.mjs'),
  import('../../test/harness/seed.mjs'),
  import('../../src/main/services/SalesService.ts'),
  import('../../src/main/services/StoreCreditService.ts'),
  import('../../src/main/services/locks/callContext.ts'),
  import('../../src/shared/jalali.ts'),
  import('../../src/shared/receipt.ts')
])

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (x) => Number(x ?? 0)
const userId = seed.user('four-stage global-credit owner-rule regression')
const shiftId = seed.insert('Shift', {
  name: 'four-stage global-credit regression', number: 41904,
  dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId
})
const cash = seed.insert('PaymentMethod', { key: 'FC4-CASH', label: 'Cash', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'FC4-CARD', label: 'Card', kind: 'CARD', isActive: 1, sortOrder: 2 })
const categoryA = seed.category('FC4 group A restricted credit')
const categoryB = seed.category('FC4 group B outside restricted credit')

function makeVariant(name, price, categoryId) {
  const productId = seed.product(name, categoryId)
  const variantId = seed.variant(productId, name)
  sql.prepare('UPDATE "ProductVariant" SET stock=30,salePrice=? WHERE id=?').run(price, variantId)
  return variantId
}
const line = (variantId, price) => ({ variantId, qty: 1, unitPrice: price, discount: 0, tax: 0 })
const at = (terminal, work) => runWithTerminalNumber(terminal, work)
const products = [
  ['A1', 1_240_000, categoryA], ['A2', 870_000, categoryA],
  ['A3', 1_560_000, categoryA], ['A4', 1_100_000, categoryA],
  ['B1', 2_080_000, categoryB], ['B2', 690_000, categoryB],
  ['B3', 430_000, categoryB], ['B4', 1_370_000, categoryB],
  ['B5', 2_450_000, categoryB], ['B6', 980_000, categoryB]
].map(([name, price, categoryId]) => ({ name, price, variantId: makeVariant(name, price, categoryId) }))

async function issue(amount, scope, restrictCategoryIds, note) {
  const issued = await storeCreditService.issueManual({
    amount, multiUse: scope === 'CATEGORY', maxUses: 5, carryRemainder: true, days: 30,
    restrictScope: scope, restrictCategoryIds, userId, managerPassword: DEFAULT_MANAGER_PASSWORD, note
  })
  return seed.one('SELECT id,code,amount,restrictScope FROM "StoreCredit" WHERE id=?', issued.id)
}
const allCredits = []
for (let i = 1; i <= 4; i++) allCredits.push(await issue(100_000, 'ALL', [], `FC4 ALL ${i}`))
const categoryCredit = await issue(300_000, 'CATEGORY', [categoryA], 'FC4 CATEGORY group A')
sql.prepare('INSERT INTO \"Setting\"(key,value) VALUES(?,?)').run('credit.reward',JSON.stringify({enabled:true,thresholdX:10_000_000,rewardY:50_000}))
const rewardVariant = makeVariant('FC4 reward qualifier', 10_000_000, categoryA)
const qualifying = await at(7, () => salesService.create({ userId, shiftId, lines:[line(rewardVariant,10_000_000)], payments:[{methodId:cash,amount:10_000_000,destination:'CASH'}] }))
const rewardGrant = seed.one('SELECT id,storeCreditId,rewardAmount,status,clawbackAmount FROM SaleRewardGrant WHERE invoiceId=?', qualifying.id)
assert.ok(rewardGrant, 'a real qualifying sale issued the reward')
assert.equal(n(rewardGrant.rewardAmount), 50_000)
const rewardCredit = seed.one('SELECT id,code,amount,source,usedAmount,status FROM StoreCredit WHERE id=?', rewardGrant.storeCreditId)
assert.equal(rewardCredit.source,'REWARD')
assert.equal(n(rewardCredit.amount),50_000)
sql.prepare('UPDATE \"Setting\" SET value=? WHERE key=?').run(JSON.stringify({enabled:false,thresholdX:10_000_000,rewardY:50_000}),'credit.reward')

const root = await at(7, () => salesService.create({
  userId, shiftId,
  lines: products.map((p) => line(p.variantId, p.price)),
  storeCredits: [rewardCredit, ...allCredits, categoryCredit].map((credit) => ({ code: credit.code, requestedAmount: n(credit.amount) })),
  payments: [
    { methodId: cash, amount: 6_010_000, destination: 'CASH' },
    { methodId: card, amount: 6_010_000, destination: 'CARD' }
  ]
}))
assert.equal(n(root.grandTotal), 12_770_000)
assert.equal(n(root.storeCreditApplied), 750_000)
const rootItems = seed.rows('SELECT id,variantId,lineTotal FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', root.id)
assert.equal(rootItems.length, 10)

async function previewReturn(invoiceId, itemRows, label) {
  const result = await salesService.previewReturnFunding({
    invoiceId, lines: itemRows.map((item) => ({ saleItemId: n(item.id), qty: 1 }))
  })
  assert.equal(result.ok, true, `${label}: ${result.error ?? ''}`)
  return result
}
async function returnItems(invoiceId, itemRows, label) {
  const lines = itemRows.map((item) => ({ saleItemId: n(item.id), qty: 1 }))
  const preview = await previewReturn(invoiceId, itemRows, label)
  const result = await at(7, () => salesService.createReturn({
    userId, shiftId, invoiceId, full: false, lines,
    refundDecision: 'METHOD', refundMethod: 'STORE_CREDIT',
    refundAmount: n(preview.fourLines?.money), refundNote: label
  }))
  assert.equal(n(result.total), n(preview.returnTotal), `${label}: return total matches preview`)
  assert.equal(n(result.sourceCreditRestoredAmount), n(preview.fourLines?.barcode), `${label}: returned-source credit matches preview`)
  assert.equal(n(result.refundAmount), n(preview.fourLines?.money), `${label}: money share matches preview`)
  assert.equal(n(result.sourceCreditRestoredAmount) + n(result.refundAmount), n(result.total), `${label}: no missing/double value`)
  return { preview, result }
}
async function exchange(invoiceId, sourceItems, replacementSpecs, label, { terminal = 7, creditCode = null } = {}) {
  const lines = sourceItems.map((item) => ({ saleItemId: n(item.id), qty: 1 }))
  const replacements = replacementSpecs.map((spec) => line(spec.variantId, spec.price))
  const preview = await salesService.previewExchangeFunding({ invoiceId, lines, replacements, discountTransferOption: 'NO' })
  assert.equal(preview.ok, true, `${label}: ${preview.error ?? ''}`)
  const input = {
    userId, shiftId, invoiceId, lines, replacements, discountTransferOption: 'NO',
    expectedDiscountTransferAmount: n(preview.discountTransfer?.selectedAmount ?? 0),
    expectedSettlementDiff: n(preview.effectiveDiff),
    expectedRewardClawback: n(preview.rewardClawback),
    idempotencyKey: `FC4-${label}`,
    ...(n(preview.effectiveDiff) > 0 ? { methodId: card } : {}),
    ...(creditCode ? { exchangeCreditCode: creditCode } : {})
  }
  const result = await at(terminal, () => salesService.createExchange(input))
  assert.equal(n(result.diff), n(preview.effectiveDiff), `${label}: commit equals preview`)
  return { preview, result }
}
function childItems(invoiceId) {
  return seed.rows('SELECT id,variantId,lineTotal FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', invoiceId)
}
function replacementPair(stage, sourceRows, nonEligible = false) {
  return sourceRows.map((source, index) => {
    const sourcePrice = n(source.lineTotal)
    const price = nonEligible ? sourcePrice + 100_000 : sourcePrice
    const categoryId = nonEligible ? categoryB : (index === 0 ? categoryA : categoryB)
    return { variantId: makeVariant(`FC4-S${stage}-replacement-${index + 1}`, price, categoryId), price }
  })
}

const stage1Source = [rootItems[0], rootItems[4]] // A1 + B1 from R
const stage1Replacements = [
  { variantId: makeVariant('FC4-green-shirt', 1_500_000, categoryA), price: 1_500_000 },
  { variantId: makeVariant('FC4-medium-bag', 1_900_000, categoryB), price: 1_900_000 }
]
const beforeExchange = await previewReturn(root.id, [rootItems[5], rootItems[6]], 'before stage-1 exchange: B2+B3')
assert.equal(n(beforeExchange.returnTotal), 1_120_000)
assert.equal(n(beforeExchange.fourLines?.barcode), 450_000)
assert.equal(n(beforeExchange.fourLines?.money), 670_000)

const stage1 = await exchange(root.id, stage1Source, stage1Replacements, 'stage-1 root exchange A1+B1, +80k card')
assert.equal(n(stage1.result.diff), 80_000)
const afterExchange = await previewReturn(root.id, [rootItems[5], rootItems[6]], 'after stage-1 exchange: B2+B3')
assert.equal(n(afterExchange.returnTotal), 1_120_000)
assert.equal(n(afterExchange.fourLines?.barcode), 400_000, `transferred source allocations must not erase pooled ALL return entitlement; preview=${JSON.stringify(afterExchange)} allocations=${JSON.stringify(seed.rows('SELECT invoiceId,returnId,redemptionId,sourceCreditId,amount,creditRestored,settlementAdjusted,restrictScope,saleItemId FROM CreditReturnAllocation WHERE invoiceId=? ORDER BY id',root.id))}`)
assert.equal(n(afterExchange.fourLines?.money), 720_000, 'only remaining real-money right is settled by seller choice')
const stage1Return = await returnItems(root.id, [rootItems[5], rootItems[6]], 'stage-1 return B2+B3 from root')
assert.equal(n(stage1Return.result.sourceCreditRestoredAmount), 400_000)
assert.equal(n(stage1Return.result.refundAmount), 720_000)

const stages = [{ stage: 1, exchangeInvoiceId: n(stage1.result.exchangeInvoiceId), returnBarcode: 400_000, returnMoney: 720_000, exchangeDiff: n(stage1.result.diff) }]
let previousExchange = stage1
for (let stage = 2; stage <= 4; stage++) {
  const source = childItems(previousExchange.result.exchangeInvoiceId)
  assert.equal(source.length, 2, `stage ${stage}: previous child has two replacement items`)
  const specs = replacementPair(stage, source, stage === 4)
  if (stage < 4) {
    const result = await exchange(previousExchange.result.exchangeInvoiceId, source, specs, `stage-${stage} child exchange`)
    assert.equal(n(result.result.diff), 0, `stage ${stage}: equal-price exchange has zero diff`)
    previousExchange = result
  } else {
    const lines = source.map((item) => ({ saleItemId: n(item.id), qty: 1 }))
    const replacements = specs.map((spec) => line(spec.variantId, spec.price))
    const preview = await salesService.previewExchangeFunding({
      invoiceId: previousExchange.result.exchangeInvoiceId, lines, replacements, discountTransferOption: 'NO'
    })
    assert.equal(preview.ok, true, preview.error)
    const snapshot = {
      invoices: seed.count('SaleInvoice'), returns: seed.count('SaleReturn'), payments: seed.count('Payment'),
      credits: seed.rows('SELECT id,usedAmount,status FROM "StoreCredit" ORDER BY id')
    }
    let restrictedProbeError = ''
    try {
      await at(7, () => salesService.createExchange({
        userId, shiftId, invoiceId: previousExchange.result.exchangeInvoiceId, lines, replacements,
        discountTransferOption: 'NO', expectedDiscountTransferAmount: n(preview.discountTransfer?.selectedAmount ?? 0),
        expectedSettlementDiff: n(preview.effectiveDiff), expectedRewardClawback: n(preview.rewardClawback),
        methodId: card, exchangeCreditCode: categoryCredit.code, idempotencyKey: 'FC4-stage4-restricted-probe'
      }))
    } catch (error) { restrictedProbeError = String(error?.message ?? error) }
    assert.match(restrictedProbeError, /محدودیت|محدوده|دسته|کالا|سهم‌های فعال برگشتی|سهم مشترک اعتبار|کامل مصرف شده/, 'stage 4 restricted credit must be rejected without mutating its lineage')
    assert.deepEqual({
      invoices: seed.count('SaleInvoice'), returns: seed.count('SaleReturn'), payments: seed.count('Payment'),
      credits: seed.rows('SELECT id,usedAmount,status FROM "StoreCredit" ORDER BY id')
    }, snapshot, 'rejected out-of-scope probe must not mutate ledger')
    const committed = await exchange(previousExchange.result.exchangeInvoiceId, source, specs, 'stage-4 child exchange after rejected CAT probe')
    assert.equal(n(committed.result.diff), n(preview.effectiveDiff))
    previousExchange = committed
  }

  const rootReturnPairs = {
    2: [rootItems[7], rootItems[8]], // B4 + B5
    3: [rootItems[9], rootItems[1]], // B6 + A2; restores scoped A share
    4: [rootItems[2], rootItems[3]]  // A3 + A4
  }
  const returned = await returnItems(root.id, rootReturnPairs[stage], `stage-${stage} two-item return from root`)
  stages.push({
    stage, exchangeInvoiceId: n(previousExchange.result.exchangeInvoiceId),
    exchangeDiff: n(previousExchange.result.diff),
    returnTotal: n(returned.result.total), returnBarcode: n(returned.result.sourceCreditRestoredAmount),
    returnMoney: n(returned.result.refundAmount)
  })
}

const allSuccessors = seed.rows('SELECT id,amount,source,restrictScope,lineageId FROM "StoreCredit" WHERE source=? ORDER BY id', 'EXCHANGE')
assert.ok(seed.count('SaleReturn') >= 8, 'four exchange returns plus four separate two-item returns exist')
assert.equal(seed.count('SaleInvoice'), 6, 'qualifying reward sale + root sale + four replacement invoices')
assert.equal(stages.length, 4)
const finalRewardCredit = seed.one('SELECT source,amount,usedAmount,status FROM StoreCredit WHERE id=?', rewardCredit.id)
const finalRewardGrant = seed.one('SELECT rewardAmount,status,clawbackAmount FROM SaleRewardGrant WHERE id=?', rewardGrant.id)
assert.equal(finalRewardCredit.source, 'REWARD')
assert.equal(n(finalRewardCredit.amount), 50_000)
assert.equal(n(finalRewardCredit.usedAmount), 50_000, 'reward stays consumed once; it is not issued again as an ALL successor')
assert.equal(finalRewardCredit.status, 'USED')
assert.equal(finalRewardGrant.status, 'ISSUED', 'unreturned qualifying sale does not claw back its reward')
assert.equal(n(finalRewardGrant.clawbackAmount), 0)
console.log(JSON.stringify({
  verdict: 'PASS', isolatedDatabase: true, rewardCredit: finalRewardCredit, rewardGrant: finalRewardGrant,
  rootInvoiceId: n(root.id), qualifyingInvoiceId: n(qualifying.id), rootTotal: n(root.grandTotal), rootBarcodeApplied: n(root.storeCreditApplied),
  beforeExchangeReturn: { total: n(beforeExchange.returnTotal), barcode: n(beforeExchange.fourLines?.barcode), money: n(beforeExchange.fourLines?.money) },
  afterExchangeReturn: { total: n(afterExchange.returnTotal), barcode: n(afterExchange.fourLines?.barcode), money: n(afterExchange.fourLines?.money) },
  stages, categoryCreditAfterChain: seed.one('SELECT amount,usedAmount,status FROM StoreCredit WHERE id=?', categoryCredit.id),
  exchangeSuccessorCount: allSuccessors.length
}, null, 2))
await db.$disconnect?.()
