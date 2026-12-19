// S8 / S8-ب / S9 (docs/معماری-پیاده‌سازی-نهایی-پاداش.md): گزینه‌های انتقال تخفیف.
// تست خالص روی discountTransferAmounts و recommendDiscountTransferChoices.
import assert from 'node:assert/strict'
import { discountTransferAmounts, recommendDiscountTransferChoices } from '../../src/shared/discountTransfer.ts'

const pick = (rows: any[], option: string) => rows.find((r) => r.option === option)

// S8: تخفیف تاریخی d = ۲۰، ظرفیت ۹۵، Δ = +۱۵
{
  const rows = discountTransferAmounts({
    historicalDiscount: 20, capacity: 95, policyDelta: 15, protectExtraRefund: true,
    refundValueWithoutTransfer: 100, refundValueWithFullTransfer: 100
  })
  assert.equal(pick(rows, 'NO').transferAmount, 0)
  assert.equal(pick(rows, 'YES').transferAmount, 20)
  assert.equal(pick(rows, 'YES_ZERO').transferAmount, 15, 'YES_ZERO = min(d, ظرفیت, Δ) = 15')
  // بازپرداخت با انتقال کامل بیشتر نشد ⇒ YES فعال
  assert.equal(pick(rows, 'YES').enabled, true)
}
// S8 با بازپرداخت بیشتر: YES خاموش با توضیح
{
  const rows = discountTransferAmounts({
    historicalDiscount: 20, capacity: 95, policyDelta: 15, protectExtraRefund: true,
    refundValueWithoutTransfer: 100, refundValueWithFullTransfer: 120
  })
  const yes = pick(rows, 'YES')
  assert.equal(yes.enabled, false)
  assert.match(yes.disabledReason, /ارزش نهایی برگشتی/)
  // بدون محافظت، YES مجاز است
  const free = discountTransferAmounts({
    historicalDiscount: 20, capacity: 95, policyDelta: 15, protectExtraRefund: false,
    refundValueWithoutTransfer: 100, refundValueWithFullTransfer: 120
  })
  assert.equal(pick(free, 'YES').enabled, true)
}
// S8-ب: C = ۳۰، B = ۴۵ ⇒ Δ = −۳۵، ظرفیت ۴۵
{
  const rows = discountTransferAmounts({
    historicalDiscount: 20, capacity: 45, policyDelta: -35, protectExtraRefund: true,
    refundValueWithoutTransfer: 100, refundValueWithFullTransfer: 100
  })
  assert.equal(pick(rows, 'NO').transferAmount, 0)
  assert.equal(pick(rows, 'YES').transferAmount, 20)
  assert.equal(pick(rows, 'YES_ZERO').transferAmount, 0, 'Δ منفی ⇒ YES_ZERO = ۰')
}
// پیشنهاد: YES خاموش (بازپرداخت بیشتر) ⇒ YES_ZERO توصیه می‌شود، نه YES
{
  const rows = discountTransferAmounts({
    historicalDiscount: 20, capacity: 95, policyDelta: 15, protectExtraRefund: true,
    refundValueWithoutTransfer: 100, refundValueWithFullTransfer: 120
  })
  const withValues = rows.map((r) => ({
    ...r,
    refundValue: r.option === 'YES' ? 120 : 100
  }))
  const rec = recommendDiscountTransferChoices(withValues as any)
  assert.equal(pick(rec, 'YES').recommended, false)
  assert.equal(pick(rec, 'YES_ZERO').recommended, true)
}
console.log('reward-discount-transfer-s8: PASS')
