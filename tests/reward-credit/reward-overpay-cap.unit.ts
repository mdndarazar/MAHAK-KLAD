// P8 (بخش ۹-۱، بند ۳-۱ بازبینی ۶): سقف تخصیص اضافه‌دریافت با x و پرداخت بیرونی مشتری.
// cap = max(0, payableEff + refundFromReceived − customerPaidOutsidePayment)
import assert from 'node:assert/strict'
import { allocateOverpay } from '../../src/shared/settlement.ts'

const M = 1_000_000
const K = 1_000

const sum = (m: Map<number, number>) => [...m.values()].reduce((a, b) => a + b, 0)

// پیش‌فرض (بدون پاداش): فاکتور ۱۰۰ میلیون، پرداخت ۱۰۱ میلیون ⇒ اضافه‌دریافت ۱ میلیون
{
  const a = allocateOverpay([{ id: 1, amount: 101 * M, received: true }], { payable: 100 * M, refundFromReceived: 0 })
  assert.equal(a.get(1), 1 * M)
}

// پیش‌فرض: پرداخت دقیق ⇒ صفر
{
  const a = allocateOverpay([{ id: 1, amount: 100 * M, received: true }], { payable: 100 * M, refundFromReceived: 0 })
  assert.equal(a.get(1), 0)
}

// S40: F = ۱۰۰ میلیون، Payment = ۱۰۱ میلیون، برگشت ۳۰۰ هزار، x = ۵۰۰ هزار، کسری ۲۰۰ هزار که مشتری بیرون از Payment داده.
// payable عادی = ۹۹٫۷ میلیون؛ payableEff = ۹۹٫۷ + ۰٫۵ = ۱۰۰٫۲ میلیون.
// سقف = ۱۰۰٫۲ − ۰٫۲ = ۱۰۰ میلیون ⇒ اضافه‌دریافت روی Payment = ۱ میلیون (= overpaid).
{
  const payableEff = 99_700 * K + 500 * K
  const a = allocateOverpay([{ id: 1, amount: 101 * M, received: true }], {
    payable: payableEff,
    refundFromReceived: 0,
    customerPaidOutsidePayment: 200 * K
  })
  assert.equal(a.get(1), 1 * M, 'S40: اضافه‌دریافت ۱ میلیون')
  assert.equal(sum(a), 1 * M, 'Σ overpayAmount = overpaid')
}

// اگر کسری مشتری کم نشود، اضافه‌دریافت کاذب ۰٫۸ میلیون می‌شد (خطای قبل از اصلاح)
{
  const a = allocateOverpay([{ id: 1, amount: 101 * M, received: true }], { payable: 100_200 * K, refundFromReceived: 0 })
  assert.equal(a.get(1), 800 * K, 'بدون کم کردن پرداخت بیرونی، سقف بالاتر است')
}

// چند ردیف: سقف ۱۰۰ میلیون، ۶۰ + ۴۱؛ اضافه‌دریافت فقط در ردیف دوم
{
  const a = allocateOverpay(
    [
      { id: 1, amount: 60 * M, received: true },
      { id: 2, amount: 41 * M, received: true }
    ],
    { payable: 100 * M, refundFromReceived: 0 }
  )
  assert.equal(a.get(1), 0)
  assert.equal(a.get(2), 1 * M)
  assert.equal(sum(a), 1 * M)
}

// سقف منفی کف صفر دارد: پرداخت بیرونی بیشتر از کل فاکتور، Payment همه اضافه‌دریافت است
{
  const a = allocateOverpay([{ id: 1, amount: 3 * M, received: true }], {
    payable: 0,
    refundFromReceived: 0,
    customerPaidOutsidePayment: 5 * M
  })
  assert.equal(a.get(1), 3 * M)
}

// refundFromReceived در سقف می‌ماند (پیش‌فرض رفتار قبلی)
{
  const a = allocateOverpay([{ id: 1, amount: 100 * M, received: true }], { payable: 90 * M, refundFromReceived: 10 * M })
  assert.equal(a.get(1), 0, 'سقف = ۹۰ + ۱۰ = ۱۰۰')
}

console.log('reward-overpay-cap: PASS')
