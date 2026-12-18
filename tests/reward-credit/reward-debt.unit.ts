// فرمول بدهی مؤثر پاداش؛ این آزمون ثبت واقعی تسویهٔ برگشت را ثابت نمی‌کند.
import assert from 'node:assert/strict'
import { remainingOf, allocateOverpay } from '../../src/shared/settlement.ts'
const M = 1_000_000, K = 1_000
const original = remainingOf({ grandTotal: 100*M, received: 100*M, returnedValue: 30*M, refundFromReceived: 30*M })
assert.equal(original.payable, 70*M)
assert.equal(original.remaining, 0)
assert.equal(original.overpaid, 0)
// S2: از حق بازپرداخت ۳۰ میلیون، ۵۰۰ هزار بابت پاداش تسویه می‌شود.
const s2 = remainingOf({ grandTotal: 100*M, received: 100*M, returnedValue: 30*M, refundFromReceived: 29.5*M, rewardClawback: 500*K })
assert.equal(s2.payable, 70.5*M)
assert.equal(s2.remaining, 0)
assert.equal(s2.overpaid, 0)
// S3: برگشت ۳۰۰ هزار، x پانصد هزار، مشتری ۲۰۰ هزار جداگانه می‌دهد.
const s3 = remainingOf({ grandTotal: 100*M, received: 100*M, returnedValue: 300*K, refundFromReceived: 0, rewardClawback: 500*K, customerPaidOutsidePayment: 200*K })
assert.equal(s3.payable, 100.2*M)
assert.equal(s3.received, 100.2*M)
assert.equal(s3.remaining, 0)
assert.equal(s3.overpaid, 0)
const s40 = remainingOf({ grandTotal: 100*M, received: 101*M, returnedValue: 300*K, rewardClawback: 500*K, customerPaidOutsidePayment: 200*K })
assert.equal(s40.overpaid, M)
const allocation = allocateOverpay([{ id: 1, amount: 101*M, received: true }], { payable: s40.payable, refundFromReceived: 0, customerPaidOutsidePayment: 200*K })
assert.equal(allocation.get(1), s40.overpaid)
assert.throws(() => remainingOf({ grandTotal: Number.MAX_SAFE_INTEGER, received: 0, rewardClawback: 1 }), /محدوده/)
assert.throws(() => remainingOf({ grandTotal: 1, received: Number.MAX_SAFE_INTEGER, customerPaidOutsidePayment: 1 }), /محدوده/)
console.log('reward-debt.unit: PASS')
