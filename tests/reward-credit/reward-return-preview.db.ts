// پیش‌بینی فقط‌خواندنی بر مبنای فروش و خرج واقعی در SQLite ایزوله؛ تسویهٔ x نیست.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-preview-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const db = harnessClient(), seed = makeSeeder(db), sql = db.$harness.db
const userId = seed.user('reward-preview')
const shiftId = seed.insert('Shift', { name: 'preview', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'PREVIEW-REWARD-CASH', label: 'نقد', kind: 'CASH', isActive: 1 })
seed.setting('credit.reward', { enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
const product = seed.product('preview', seed.category('preview'))
const item = (price: number) => { const id = seed.variant(product, String(price)); sql.prepare('UPDATE "ProductVariant" SET stock=20, salePrice=? WHERE id=?').run(price, id); return id }
const a = item(100_000_000), b = item(30_000_000), g = item(5_000_000)
const f: any = await salesService.create({ userId, shiftId, lines: [a,b].map((variantId, i) => ({ variantId, qty: 1, unitPrice: i ? 30_000_000 : 100_000_000, discount: 0, tax: 0 })), payments: [{ methodId: cash, amount: 130_000_000, destination: 'CASH' }] } as any)
const line = (id: number) => Number(seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?', f.id, id).id)
const before = { grants: seed.count('SaleRewardGrant'), returns: seed.count('SaleReturn'), credits: seed.count('StoreCredit'), payments: seed.count('Payment') }
const keep: any = await salesService.previewReturnFunding({ invoiceId: f.id, lines: [{ saleItemId: line(b), qty: 1 }] })
assert.equal(keep.ok, true, keep.error)
assert.deepEqual(keep.reward, { basisBefore: 130_000_000, basisAfter: 100_000_000, voidCount: 0, clawback: 0 })
const expired: any = await salesService.previewReturnFunding({ invoiceId: f.id, lines: [{ saleItemId: line(a), qty: 1 }] })
assert.equal(expired.ok, true, expired.error)
assert.deepEqual(expired.reward, { basisBefore: 130_000_000, basisAfter: 30_000_000, voidCount: 1, clawback: 0 })
assert.deepEqual({ grants: seed.count('SaleRewardGrant'), returns: seed.count('SaleReturn'), credits: seed.count('StoreCredit'), payments: seed.count('Payment') }, before, 'پیش‌نمایش نباید بنویسد')
const exchangePreview = async (unitPrice: number, discount = 0, invoiceDiscount = 0) => salesService.previewExchangeFunding({
  invoiceId: f.id, lines: [{ saleItemId: line(a), qty: 1 }],
  replacements: [{ variantId: g, qty: 1, unitPrice, discount, tax: 0 }], invoiceDiscount
} as any) as Promise<any>
const exchangeKeep = await exchangePreview(75_000_000, 3_000_000, 2_000_000)
assert.equal(exchangeKeep.ok, true, exchangeKeep.error)
assert.deepEqual(exchangeKeep.reward, { basisBefore: 130_000_000, basisAfter: 100_000_000, voidCount: 0, clawback: 0 })
assert.equal(exchangeKeep.rewardExchangeSettlement, null)
const exchangeVoid = await exchangePreview(5_000_000)
assert.equal(exchangeVoid.ok, true, exchangeVoid.error)
assert.deepEqual(exchangeVoid.reward, { basisBefore: 130_000_000, basisAfter: 35_000_000, voidCount: 1, clawback: 0 })
assert.equal(exchangeVoid.rewardExchangeSettlement, null)
assert.deepEqual({ grants: seed.count('SaleRewardGrant'), returns: seed.count('SaleReturn'), credits: seed.count('StoreCredit'), payments: seed.count('Payment') }, before, 'پیش‌نمایش تعویض نباید بنویسد')
// Snapshot آسیب‌دیده نباید به آستانهٔ صفر و KEEP تبدیل شود؛ پیش‌نمایش و ثبت هر دو رد شوند.
for (const invalid of [0, -1, 9_007_199_254_740_992n]) {
  sql.prepare('UPDATE "SaleRewardGrant" SET thresholdSnapshot=? WHERE invoiceId=?').run(invalid, f.id)
  // harness دیتابیس عدد بزرگ را پیش از رسیدن به تابع تبدیل رد می‌کند.
  const errorPattern = typeof invalid === 'bigint' ? /too large|محدوده/ : /آستانهٔ ثبت‌شدهٔ پاداش نامعتبر/
  const brokenPreview: any = await salesService.previewReturnFunding({ invoiceId: f.id, lines: [{ saleItemId: line(a), qty: 1 }] })
  assert.equal(brokenPreview.ok, false)
  assert.match(brokenPreview.error, errorPattern)
  const brokenExchange: any = await exchangePreview(5_000_000)
  assert.equal(brokenExchange.ok, false)
  assert.match(brokenExchange.error, errorPattern)
  const state = { returns: seed.count('SaleReturn'), credits: seed.count('StoreCredit'), movements: seed.count('StockMovement'), payments: seed.count('Payment') }
  await assert.rejects(salesService.createReturn({ invoiceId: f.id, userId, shiftId, lines: [{ saleItemId: line(a), qty: 1 }], refundDecision: 'METHOD', refundMethod: 'CASH', refundAmount: 100_000_000 } as any), errorPattern)
  assert.deepEqual({ returns: seed.count('SaleReturn'), credits: seed.count('StoreCredit'), movements: seed.count('StockMovement'), payments: seed.count('Payment') }, state, 'آستانهٔ نامعتبر باید کل تراکنش را rollback کند')
  const invoices = seed.count('SaleInvoice')
  await assert.rejects(salesService.createExchange({
    invoiceId: f.id, userId, shiftId, lines: [{ saleItemId: line(a), qty: 1 }],
    replacements: [{ variantId: g, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
    methodId: cash, discountTransferOption: 'NO', refundMode: 'STORE_CREDIT'
  } as any), errorPattern)
  assert.deepEqual({ returns: seed.count('SaleReturn'), credits: seed.count('StoreCredit'), movements: seed.count('StockMovement'), payments: seed.count('Payment') }, state, 'تعویض نیز باید کاملاً rollback شود')
  assert.equal(seed.count('SaleInvoice'), invoices)

}
sql.prepare('UPDATE "SaleRewardGrant" SET thresholdSnapshot=? WHERE invoiceId=?').run(100_000_000, f.id)
// Mismatch of the issuance snapshot and lineage must block x=0 voids too.
const grantLineage = Number(seed.one('SELECT lineageId FROM "SaleRewardGrant" WHERE invoiceId=?', f.id).lineageId)
sql.prepare('UPDATE "StoreCreditLineage" SET issuedAmount=? WHERE id=?').run(500_001, grantLineage)
const mismatchError = /مبلغ صدور پاداش با دفتر زنجیره تطبیق ندارد/
const mismatchPreview: any = await salesService.previewReturnFunding({ invoiceId: f.id, lines: [{ saleItemId: line(a), qty: 1 }] })
assert.equal(mismatchPreview.ok, false)
assert.match(mismatchPreview.error, mismatchError)
const mismatchExchange: any = await exchangePreview(5_000_000)
assert.equal(mismatchExchange.ok, false)
assert.match(mismatchExchange.error, mismatchError)
const mismatchState = { returns: seed.count('SaleReturn'), credits: seed.count('StoreCredit'), movements: seed.count('StockMovement'), payments: seed.count('Payment'), invoices: seed.count('SaleInvoice') }
await assert.rejects(salesService.createReturn({ invoiceId: f.id, userId, shiftId, lines: [{ saleItemId: line(a), qty: 1 }], refundDecision: 'METHOD', refundMethod: 'CASH', refundAmount: 100_000_000 } as any), mismatchError)
await assert.rejects(salesService.createExchange({ invoiceId: f.id, userId, shiftId, lines: [{ saleItemId: line(a), qty: 1 }], replacements: [{ variantId: g, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }], methodId: cash, discountTransferOption: 'NO', refundMode: 'STORE_CREDIT' } as any), mismatchError)
assert.deepEqual({ returns: seed.count('SaleReturn'), credits: seed.count('StoreCredit'), movements: seed.count('StockMovement'), payments: seed.count('Payment'), invoices: seed.count('SaleInvoice') }, mismatchState)
assert.equal(seed.one('SELECT status FROM "SaleRewardGrant" WHERE invoiceId=?', f.id).status, 'ISSUED')
sql.prepare('UPDATE "StoreCreditLineage" SET issuedAmount=? WHERE id=?').run(500_000, grantLineage)
await salesService.create({ userId, shiftId, lines: [{ variantId: g, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }], payments: [{ methodId: cash, amount: 4_500_000, destination: 'CASH' }], storeCreditCode: f.rewardCredit.code, storeCreditIdempotencyKey: 'reward-preview-spend-1' } as any)
const spent: any = await salesService.previewReturnFunding({ invoiceId: f.id, lines: [{ saleItemId: line(a), qty: 1 }] })
assert.equal(spent.ok, true, spent.error)
assert.equal(spent.reward.clawback, 500_000)
assert.equal(spent.reward.voidCount, 1)
const exchangeSpent = await exchangePreview(5_000_000)
assert.equal(exchangeSpent.ok, true, exchangeSpent.error)
assert.deepEqual(exchangeSpent.reward, { basisBefore: 130_000_000, basisAfter: 35_000_000, voidCount: 1, clawback: 500_000 })
const exchangeState = {
  returns: seed.count('SaleReturn'), credits: seed.count('StoreCredit'),
  invoices: seed.count('SaleInvoice'), payments: seed.count('Payment'),
  movements: seed.count('StockMovement'),
  grant: seed.one('SELECT status FROM "SaleRewardGrant" WHERE invoiceId=?', f.id).status
}
await assert.rejects(salesService.createExchange({
  invoiceId: f.id, userId, shiftId, lines: [{ saleItemId: line(a), qty: 1 }],
  replacements: [{ variantId: g, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
  methodId: cash, discountTransferOption: 'NO', refundMode: 'STORE_CREDIT'
} as any), /تسویه.*فعال نیست/)
assert.deepEqual({
  returns: seed.count('SaleReturn'), credits: seed.count('StoreCredit'),
  invoices: seed.count('SaleInvoice'), payments: seed.count('Payment'),
  movements: seed.count('StockMovement'),
  grant: seed.one('SELECT status FROM "SaleRewardGrant" WHERE invoiceId=?', f.id).status
}, exchangeState, 'تعویضِ نیازمند تسویه باید کاملاً rollback شود')


assert.equal(seed.count('SaleReturn'), before.returns)
console.log('reward-return-preview.db: PASS')
// برگشت جزئی قبلی و لبهٔ شامل آستانه؛ مبنای جدید باید از دفتر فعلی خوانده شود.
const repeatedVariant = item(100_000_000)
const two: any = await salesService.create({ userId, shiftId, lines: [{ variantId: repeatedVariant, qty: 2, unitPrice: 100_000_000, discount: 0, tax: 0 }], payments: [{ methodId: cash, amount: 200_000_000, destination: 'CASH' }] } as any)
const twoLine = Number(seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?', two.id).id)
const onePreview: any = await salesService.previewReturnFunding({ invoiceId: two.id, lines: [{ saleItemId: twoLine, qty: 1 }] })
assert.deepEqual(onePreview.reward, { basisBefore: 200_000_000, basisAfter: 100_000_000, voidCount: 0, clawback: 0 })
await salesService.createReturn({ invoiceId: two.id, userId, shiftId, lines: [{ saleItemId: twoLine, qty: 1 }], refundDecision: 'METHOD', refundMethod: 'CASH', refundAmount: 100_000_000 } as any)
const secondPreview: any = await salesService.previewReturnFunding({ invoiceId: two.id, lines: [{ saleItemId: twoLine, qty: 1 }] })
assert.equal(secondPreview.ok, true, secondPreview.error)
assert.deepEqual(secondPreview.reward, { basisBefore: 100_000_000, basisAfter: 0, voidCount: 1, clawback: 0 })
console.log('reward-return-preview-partial.db: PASS')

// S2–S4: only a read-only estimate; the operational x guard still rejects all.
const values = [30_000_000, 300_000, 600_000, 69_100_000]
const variants = values.map((amount) => item(amount))
const paidF: any = await salesService.create({ userId, shiftId,
  lines: values.map((unitPrice, i) => ({ variantId: variants[i], qty: 1, unitPrice, discount: 0, tax: 0 })),
  payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }] } as any)
await salesService.create({ userId, shiftId, lines: [{ variantId: g, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
  payments: [{ methodId: cash, amount: 4_500_000, destination: 'CASH' }], storeCreditCode: paidF.rewardCredit.code,
  storeCreditIdempotencyKey: 'reward-preview-net-settlement' } as any)
const initialCounts = { returns: seed.count('SaleReturn'), ledger: seed.count('RewardClawbackPayment'), credits: seed.count('StoreCredit'), payments: seed.count('Payment') }
for (const [index, refundDue, netRefund, customerPays] of [[0, 30_000_000, 29_500_000, 0], [1, 300_000, 0, 200_000], [2, 600_000, 100_000, 0]]) {
  const saleItemId = Number(seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?', paidF.id, variants[index]).id)
  const result: any = await salesService.previewReturnFunding({ invoiceId: paidF.id, lines: [{ saleItemId, qty: 1 }] })
  assert.equal(result.ok, true, result.error)
  assert.deepEqual(result.rewardSettlement, { refundDue, netRefund, customerPays })
}
assert.deepEqual({ returns: seed.count('SaleReturn'), ledger: seed.count('RewardClawbackPayment'), credits: seed.count('StoreCredit'), payments: seed.count('Payment') }, initialCounts)
const firstPartial = line(b)
await salesService.createReturn({ invoiceId: f.id, userId, shiftId, lines: [{ saleItemId: firstPartial, qty: 1 }], refundDecision: 'METHOD', refundMethod: 'CASH', refundAmount: 30_000_000 } as any)
const afterPrior: any = await salesService.previewReturnFunding({ invoiceId: f.id, lines: [{ saleItemId: line(a), qty: 1 }] })
assert.equal(afterPrior.ok, true, afterPrior.error)
assert.equal(afterPrior.reward.clawback, 500_000)
assert.equal(afterPrior.rewardSettlement, null, 'no guessed amount when a prior return needs the full policy')
console.log('reward-return-settlement-preview-s2-s4.db: PASS (read only)')

// S5: verify source-credit restoration is not mistaken for refundable cash.
const { issueStoreCredit } = await import('../../src/main/services/StoreCreditService.ts')
seed.setting('credit.reward', { enabled: true, thresholdX: 10_000_000, rewardY: 500_000 })
const priorCredit = await db.$transaction((tx: any) => issueStoreCredit(tx, { amount: 2_000_000, source: 'MANUAL', userId, maxUses: 1, multiUse: false, carryRemainder: false }))
const nine = item(9_000_000), one = item(1_000_000)
const mixedF: any = await salesService.create({ userId, shiftId, lines: [{ variantId: nine, qty: 1, unitPrice: 9_000_000, discount: 0, tax: 0 }, { variantId: one, qty: 1, unitPrice: 1_000_000, discount: 0, tax: 0 }],
  payments: [{ methodId: cash, amount: 8_000_000, destination: 'CASH' }], storeCreditCode: priorCredit.code,
  storeCreditIdempotencyKey: 's5-preview-prior-credit' } as any)
await salesService.create({ userId, shiftId, lines: [{ variantId: g, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
  payments: [{ methodId: cash, amount: 4_500_000, destination: 'CASH' }], storeCreditCode: mixedF.rewardCredit.code,
  storeCreditIdempotencyKey: 's5-preview-reward-spend' } as any)
const nineLine = Number(seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?', mixedF.id, nine).id)
const s5before = { returns: seed.count('SaleReturn'), ledger: seed.count('RewardClawbackPayment'), credits: seed.count('StoreCredit') }
const s5: any = await salesService.previewReturnFunding({ invoiceId: mixedF.id, lines: [{ saleItemId: nineLine, qty: 1 }] })
assert.equal(s5.ok, true, s5.error)
assert.equal(s5.fourLines.barcode, 2_000_000)
assert.deepEqual(s5.rewardSettlement, { refundDue: 7_000_000, netRefund: 6_500_000, customerPays: 0 })
assert.deepEqual({ returns: seed.count('SaleReturn'), ledger: seed.count('RewardClawbackPayment'), credits: seed.count('StoreCredit') }, s5before)
console.log('reward-return-settlement-preview-s5.db: PASS (read only)')

// Exchange estimates: the same 30m returned source, varying the replacement.
// x=500k turns 300k surplus into 200k due, 500k into zero, and 1m into 500k refund.
const exchangeLine = Number(seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?', paidF.id, variants[0]).id)
const exchangeCounts = { returns: seed.count('SaleReturn'), ledger: seed.count('RewardClawbackPayment'), credits: seed.count('StoreCredit'), payments: seed.count('Payment'), invoices: seed.count('SaleInvoice') }
for (const [replacement, effectiveDiff, netRefund, customerPays] of [
  [29_700_000, 200_000, 0, 200_000], [29_500_000, 0, 0, 0], [29_000_000, -500_000, 500_000, 0]
]) {
  const result: any = await salesService.previewExchangeFunding({ invoiceId: paidF.id,
    lines: [{ saleItemId: exchangeLine, qty: 1 }], replacements: [{ variantId: g, qty: 1, unitPrice: replacement, discount: 0, tax: 0 }],
    discountTransferOption: 'NO' } as any)
  assert.equal(result.ok, true, result.error)
  assert.equal(result.reward?.clawback, 500_000)
  assert.deepEqual(result.rewardExchangeSettlement, { effectiveDiff, netRefund, customerPays })
}
assert.deepEqual({ returns: seed.count('SaleReturn'), ledger: seed.count('RewardClawbackPayment'), credits: seed.count('StoreCredit'), payments: seed.count('Payment'), invoices: seed.count('SaleInvoice') }, exchangeCounts)
// S5 includes a prior credit tender; do not claim the simple-cash projection applies.
const mixedEx: any = await salesService.previewExchangeFunding({ invoiceId: mixedF.id, lines: [{ saleItemId: nineLine, qty: 1 }],
  replacements: [{ variantId: g, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }], discountTransferOption: 'NO' } as any)
assert.equal(mixedEx.ok, true, mixedEx.error)
assert.equal(mixedEx.reward?.clawback, 500_000)
assert.equal(mixedEx.rewardExchangeSettlement, null)
console.log('reward-exchange-settlement-preview.db: PASS (read only)')
