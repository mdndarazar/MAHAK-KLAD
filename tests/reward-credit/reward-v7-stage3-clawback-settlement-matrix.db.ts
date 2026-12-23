// Hell-chain Stage 3 matrix: no money exchanged; store pays net cash; mixed
// VARIANTS + ALL source-credit restoration with a selected CARD refund.
// Run: node --import ./test/harness/register.mjs tests/reward-credit/reward-v7-stage3-clawback-settlement-matrix.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-v7-stage3-netting-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const db = harnessClient(), seed = makeSeeder(db), sql = db.$harness.db
const userId = seed.user('v7-stage3-netting')
const shiftId = seed.insert('Shift', { name: 'v7-stage3-netting', number: 9301, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'V7S3-CASH', label: 'Cash', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'V7S3-CARD', label: 'Card', kind: 'CARD', isActive: 1, sortOrder: 2 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 200_000 }))
const cat = seed.category('v7-stage3'), product = seed.product('v7-stage3', cat)
let serial = 0
const item = (price: number) => { const id = seed.variant(product, `v7s3-${++serial}`); sql.prepare('UPDATE "ProductVariant" SET stock=100, salePrice=? WHERE id=?').run(price,id); return id }
const issue = async (amount: number, scope: 'ALL'|'VARIANTS', variants: number[] = []) => {
  const c: any = await storeCreditService.issueManual({ amount, multiUse: false, maxUses: 1, carryRemainder: true, days: null, userId, managerPassword: DEFAULT_MANAGER_PASSWORD, restrictScope: scope, ...(scope === 'VARIANTS' ? { restrictVariantIds: variants } : {}), note: 'V7 stage3 mixed tender test' } as any)
  const row: any = sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(Number(c.id))
  return String(row.code)
}
const lineId = (invoiceId: number, variantId: number) => Number((sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(invoiceId,variantId) as any).id)

async function runCase(label: string, grossReturn: number, expectedCustomerOwes: number, refundMode: 'CASH'|'CARD', expectMixedCreditAndPayout: boolean) {
  const sourceItem = item(100_000_000)
  const replacement = item(100_000_000 - grossReturn)
  const scopedCode = await issue(50_000, 'VARIANTS', [sourceItem, replacement])
  const allCode = await issue(50_000, 'ALL')
  const sourceScopedId = Number((sql.prepare('SELECT id FROM "StoreCredit" WHERE code=?').get(scopedCode) as any).id)
  const sourceAllId = Number((sql.prepare('SELECT id FROM "StoreCredit" WHERE code=?').get(allCode) as any).id)
  const root: any = await salesService.create({
    userId, shiftId,
    lines: [{ variantId: sourceItem, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 }],
    storeCredits: [{ code: scopedCode, requestedAmount: 50_000 }, { code: allCode, requestedAmount: 50_000 }],
    payments: [{ methodId: cash, amount: 99_900_000, destination: 'CASH' }]
  } as any)
  const grant: any = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(Number(root.id))
  assert.ok(grant, `${label}: reward should issue on the 100m qualifying invoice`)
  const reward: any = sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId))
  const spendItem = item(500_000)
  await salesService.create({ userId, shiftId, lines: [{ variantId: spendItem, qty: 1, unitPrice: 500_000, discount: 0, tax: 0 }], storeCredits: [{ code: String(reward.code), requestedAmount: 200_000 }], payments: [{ methodId: cash, amount: 300_000, destination: 'CASH' }] } as any)
  const saleItemId = lineId(Number(root.id), sourceItem)
  const replacements = [{ variantId: replacement, qty: 1, unitPrice: 100_000_000 - grossReturn, discount: 0, tax: 0 }]
  const lines = [{ saleItemId, qty: 1 }]
  const preview: any = await salesService.previewExchangeFunding({ invoiceId: Number(root.id), lines, replacements, discountTransferOption: 'NO' } as any)
  assert.equal(preview.ok, true, `${label}: ${preview.error}`)
  assert.equal(Number(preview.rewardClawback), 200_000)
  assert.equal(Number(preview.rewardSettlement.gross), grossReturn)
  assert.equal(Number(preview.rewardSettlement.customerOwes), expectedCustomerOwes)
  const result: any = await salesService.createExchange({
    userId, shiftId, invoiceId: Number(root.id), lines, replacements,
    discountTransferOption: 'NO', refundMode, expectedSettlementDiff: preview.effectiveDiff,
    expectedRewardClawback: preview.rewardClawback,
    rewardClawbackCash: expectedCustomerOwes, rewardClawbackCard: 0
  } as any)
  assert.equal(Number(result.finalRefundValue), Math.max(0, grossReturn - 200_000), `${label}: final net`)
  assert.equal(Number(result.rewardClawbackCustomerPaidCash), expectedCustomerOwes)
  const settlement: any = sql.prepare('SELECT clawbackAmount,offsetFromRefund,customerPaidCash,customerPaidCard FROM "RewardClawbackPayment" WHERE grantId=?').get(Number(grant.id))
  assert.equal(Number(settlement.clawbackAmount), 200_000)
  assert.equal(Number(settlement.offsetFromRefund), Math.min(grossReturn, 200_000))
  assert.equal(Number(settlement.customerPaidCash), expectedCustomerOwes)
  if (expectMixedCreditAndPayout) {
    assert.equal(Number(preview.sourceCreditRestoration), 100_000, `${label}: both source credits contribute to restored value`)
    assert.equal(Number(preview.realMoneySurplus), grossReturn - 100_000, `${label}: cash/card component is independent from credit restoration`)
    assert.equal(Number(result.sourceCreditRestoredAmount), 100_000, `${label}: source credits restore without cash conversion`)
    assert.equal(Number(result.finalRefundValue) - Number(result.sourceCreditRestoredAmount), 50_000, `${label}: selected refund method pays only the remaining 50k`)
    const successors: any[] = sql.prepare('SELECT amount,source,restrictScope,restrictVariantIdsJson FROM "StoreCredit" WHERE returnId=?').all(Number(result.returnId))
    assert.equal(successors.length, 2, `${label}: restricted and ALL source-credit successor barcodes both exist`)
    const bySourceId: any = sql.prepare('SELECT sourceCreditId,amount FROM "CreditReturnAllocation" WHERE returnId=? AND creditRestored=1').all(Number(result.returnId))
    assert.deepEqual(bySourceId.map((r: any) => Number(r.sourceCreditId)).sort((a: number,b: number)=>a-b), [sourceScopedId, sourceAllId].sort((a,b)=>a-b), `${label}: both source allocations restore`)
    const restrictedSuccessor = successors.find((r: any) => String(r.restrictScope) === 'VARIANTS')
    const allSuccessor = successors.find((r: any) => String(r.restrictScope) === 'ALL')
    assert.ok(restrictedSuccessor, `${label}: VARIANTS scope survives successor issuance`)
    assert.ok(allSuccessor, `${label}: ALL scope survives successor issuance`)
    assert.equal(Number(restrictedSuccessor.amount), 50_000)
    assert.equal(Number(allSuccessor.amount), 50_000)
  }
  console.log(`${label} PASS`, JSON.stringify({ grossReturn, clawback: 200_000, netRefund: Number(result.finalRefundValue), customerOwes: expectedCustomerOwes, sourceCreditRestoration: Number(result.sourceCreditRestoredAmount ?? 0), mode: refundMode }))
}

// Stage 3A: exactly equal return and clawback; neither party pays out.
await runCase('S3A zero-zero', 200_000, 0, 'CASH', false)
// Stage 3B: return exceeds clawback; store returns the net to customer.
await runCase('S3B store-refunds-customer', 250_000, 0, 'CASH', false)
// Stage 3C: both restricted + ALL credits are restored and the selected card
// settlement receives only the remaining cash portion.
await runCase('S3C VARIANTS+ALL+selected-cash-settlement', 350_000, 0, 'CASH', true)
console.log('reward-v7-stage3-clawback-settlement-matrix: PASS')
await db.$disconnect?.()
