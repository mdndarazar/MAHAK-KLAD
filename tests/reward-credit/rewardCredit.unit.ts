// P1 — تست واحد توابع خالص بارکد اعتباری پاداش (docs/معماری-پیاده‌سازی-نهایی-پاداش.md بخش ۵-۱).
import assert from 'node:assert/strict'
import {
  rewardFor, verdictFor, clawbackFromLineage, settleReturn, netMerchandiseOf
} from '../../src/shared/rewardCredit.ts'

const M = 1_000_000
const K = 1_000

// rewardFor: floor(N / X) × Y، آستانه شامل، X گام پله است نه سقف
assert.equal(rewardFor({ basis: 250 * M, thresholdX: 100 * M, rewardY: 500 * K }), 1 * M, 'مثال بخش ۱: ۲ پله')
assert.equal(rewardFor({ basis: 100 * M, thresholdX: 100 * M, rewardY: 500 * K }), 500 * K, 'آستانه شامل است')
assert.equal(rewardFor({ basis: 100 * M - 1, thresholdX: 100 * M, rewardY: 500 * K }), 0, 'زیر آستانه صفر')
assert.equal(rewardFor({ basis: 350 * M, thresholdX: 100 * M, rewardY: 500 * K }), 1.5 * M, 'سه پله')
assert.equal(rewardFor({ basis: 900 * M, thresholdX: 100 * M, rewardY: 500 * K }), 4.5 * M, 'سقف جداگانه وجود ندارد')
assert.equal(rewardFor({ basis: Number.MAX_SAFE_INTEGER, thresholdX: 1, rewardY: 1 }), Number.MAX_SAFE_INTEGER)
assert.throws(() => rewardFor({ basis: Number.MAX_SAFE_INTEGER, thresholdX: 1, rewardY: 2 }), RangeError, 'ضرب پله‌ای خارج از محدودهٔ امن نباید گرد شود')
assert.equal(rewardFor({ basis: 500 * M, thresholdX: 0, rewardY: 500 * K }), 0, 'X صفر ⇒ صدور صفر')
assert.equal(rewardFor({ basis: 500 * M, thresholdX: 100 * M, rewardY: 0 }), 0, 'Y صفر ⇒ صدور صفر')
assert.equal(rewardFor({ basis: 500 * M, thresholdX: -1, rewardY: 500 * K }), 0, 'X منفی ⇒ صفر')
assert.equal(rewardFor({ basis: -5, thresholdX: 100 * M, rewardY: 500 * K }), 0, 'N منفی ⇒ صفر')
assert.equal(rewardFor({ basis: Number.NaN, thresholdX: 100 * M, rewardY: 500 * K }), 0, 'NaN ⇒ صفر')

// verdictFor: پاداش کم نمی‌شود؛ یک‌بار باطل، همیشه باطل
const issued = { status: 'ISSUED' as const, thresholdSnapshot: 100 * M }
assert.equal(verdictFor({ basisNow: 100 * M, grant: issued }), 'KEEP', 'N = آستانه ⇒ نگه داشتن')
assert.equal(verdictFor({ basisNow: 250 * M, grant: issued }), 'KEEP', 'N بالاتر ⇒ نگه داشتن (بدون کاهش پله‌ای)')
assert.equal(verdictFor({ basisNow: 99 * M, grant: issued }), 'VOID', 'زیر آستانه ⇒ باطل')
assert.equal(verdictFor({ basisNow: 500 * M, grant: { status: 'VOIDED', thresholdSnapshot: 100 * M } }), 'NONE', 'باطل‌شده ⇒ بدون تغییر')

// clawbackFromLineage: کف صفر
assert.equal(clawbackFromLineage(500 * K), 500 * K)
assert.equal(clawbackFromLineage(0), 0)
assert.equal(clawbackFromLineage(-10), 0)

// settleReturn: مثال‌های S2، S3، S4 بخش ۹-۲
assert.deepEqual(settleReturn({ refundDue: 30 * M, x: 500 * K }), { netRefund: 29.5 * M, customerPays: 0 }, 'S2')
assert.deepEqual(settleReturn({ refundDue: 300 * K, x: 500 * K }), { netRefund: 0, customerPays: 200 * K }, 'S3: مشتری ۲۰۰ هزار می‌دهد')
assert.deepEqual(settleReturn({ refundDue: 600 * K, x: 500 * K }), { netRefund: 100 * K, customerPays: 0 }, 'S4: بازپرداخت ۱۰۰ هزار')
assert.deepEqual(settleReturn({ refundDue: 7 * M, x: 500 * K }), { netRefund: 6.5 * M, customerPays: 0 }, 'S5: ۶٫۵ میلیون نقد')
assert.deepEqual(settleReturn({ refundDue: 0, x: 0 }), { netRefund: 0, customerPays: 0 }, 'صفر و صفر')
for (const invalid of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
  assert.throws(() => settleReturn({ refundDue: invalid, x: 500 * K }), RangeError, 'بازپرداخت نامعتبر نباید صفر فرض شود')
  assert.throws(() => settleReturn({ refundDue: 30 * M, x: invalid }), RangeError, 'پاداش نامعتبر نباید صفر فرض شود')
}
assert.deepEqual(settleReturn({ refundDue: Number.MAX_SAFE_INTEGER, x: 1 }), { netRefund: Number.MAX_SAFE_INTEGER - 1, customerPays: 0 })
assert.deepEqual(settleReturn({ refundDue: 0, x: Number.MAX_SAFE_INTEGER }), { netRefund: 0, customerPays: Number.MAX_SAFE_INTEGER })


// netMerchandiseOf
assert.equal(netMerchandiseOf([80 * M, 70 * M]), 150 * M)
assert.equal(netMerchandiseOf([]), 0)

console.log('rewardCredit.unit: PASS')
