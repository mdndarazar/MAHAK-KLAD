// دادهٔ دفتریِ ساختگی برای آزمون خواندن بدهی؛ مسیر تسویهٔ x را پیاده یا تأیید نمی‌کند.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-debt-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { debtAdjustmentsByInvoice, adjustmentsOrEmpty, invoiceRemaining, recalcPaymentOverpay } = await import('../../src/main/services/invoiceDebt.ts')
const db = harnessClient(), seed = makeSeeder(db)
const inv = seed.invoice({ grandTotal: 100_000_000 })
const regular = seed.invoice({ grandTotal: 10_000_000 })
const at = Date.now() - 60_000
const ret = seed.insert('SaleReturn', { invoiceId: inv.id, kind: 'RETURN', total: 300_000, refundMethod: 'NONE', refundAmount: 0, returnedAt: at })
seed.insert('RewardClawbackPayment', { grantId: 1, returnId: ret, clawbackAmount: 500_000, customerPaidCash: 100_000, customerPaidCard: 100_000, method: 'MIXED', idempotencyKey: 'test-debt-1', createdAt: at + 10_000 })
const adjustments = adjustmentsOrEmpty(await debtAdjustmentsByInvoice(db, [inv.id, regular.id]), inv.id)
assert.equal(adjustments.returnedValue, 300_000)
assert.equal(adjustments.refundFromReceived, 0)
assert.equal(adjustments.rewardClawback, 500_000)
assert.equal(adjustments.customerPaidOutsidePayment, 200_000)
assert.deepEqual(adjustmentsOrEmpty(await debtAdjustmentsByInvoice(db, [regular.id]), regular.id), { returnedValue: 0, refundFromReceived: 0 })
const before = adjustmentsOrEmpty(await debtAdjustmentsByInvoice(db, [inv.id], new Date(at + 5_000)), inv.id)
assert.equal(before.returnedValue, 300_000)
assert.equal(before.rewardClawback ?? 0, 0, 'دفتر هنوز در گزارش تاریخی ثبت نشده است')
const after = adjustmentsOrEmpty(await debtAdjustmentsByInvoice(db, [inv.id], new Date(at + 15_000)), inv.id)
assert.equal(after.rewardClawback, 500_000)
const debt = await invoiceRemaining(db, inv.id, 100_000_000, 100_000_000)
assert.equal(debt.payable, 100_200_000)
assert.equal(debt.received, 100_200_000)
assert.equal(debt.remaining, 0)
assert.equal(debt.overpaid, 0)
// S40 با ردیف Payment واقعی: مشتری یک میلیون بیش از پرداخت اولیه داده است.
const methodId = seed.insert('PaymentMethod', { key: 'REWARD-DEBT-CASH', label: 'نقد', kind: 'CASH', isActive: true })
const paymentId = seed.insert('Payment', { invoiceId: inv.id, methodId, amount: 101_000_000, kind: 'CASH', seq: 1, overpayAmount: 0 })
const debtWithOverpay = await invoiceRemaining(db, inv.id, 100_000_000, 101_000_000)
const allocation = await recalcPaymentOverpay(db, inv.id, {
  payable: debtWithOverpay.payable,
  refundFromReceived: debtWithOverpay.refundFromReceived,
  customerPaidOutsidePayment: adjustments.customerPaidOutsidePayment
})
assert.equal(debtWithOverpay.overpaid, 1_000_000)
assert.equal(allocation.total, 1_000_000)
assert.equal(Number(seed.one('SELECT overpayAmount FROM "Payment" WHERE id=?', paymentId).overpayAmount), 1_000_000)
// اگر ردیف برگشت باطل باشد دفتر آن نباید وارد محاسبه شود.
db.$harness.db.prepare('UPDATE "SaleReturn" SET voidedAt=? WHERE id=?').run(Date.now(), ret)
assert.deepEqual(adjustmentsOrEmpty(await debtAdjustmentsByInvoice(db, [inv.id]), inv.id), { returnedValue: 0, refundFromReceived: 0 })
console.log('reward-debt-ledger.db: PASS')
