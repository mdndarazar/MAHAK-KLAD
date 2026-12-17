// P5 — N خالص اقلام (docs/معماری-پیاده‌سازی-نهایی-پاداش.md بخش ۲-۱، ۵-۲، R3، R4، S8).
import assert from 'node:assert/strict'
import { merchandiseLineNets, netMerchandiseOf, planRewardIssue } from '../../src/shared/rewardCredit.ts'

const M = 1_000_000
const K = 1_000

// R3: مالیات و عوارض در N نیستند؛ فقط خالص اقلام (تابع فقط روی items می‌خواند)
{
  const lines = merchandiseLineNets({
    items: [{ id: 1, unitPrice: 100 * M, qty: 1, discount: 0 }],
    discountTotal: 0,
    taxTotal: 10 * M
  })
  assert.equal(netMerchandiseOf([...lines.values()]), 100 * M)
}

// R4: تخفیف سطح فاکتور بین اقلام سهم می‌شود؛ N بعد از تخفیف
{
  const lines = merchandiseLineNets({
    items: [
      { id: 1, unitPrice: 100, qty: 1, discount: 0 },
      { id: 2, unitPrice: 100, qty: 1, discount: 0 }
    ],
    discountTotal: 30
  })
  assert.equal(netMerchandiseOf([...lines.values()]), 170)
}

// S8 ریشه F: A (قیمت ۱۰۰، تخفیف ردیف ۲۰، خالص ۸۰) و C (خالص ۷۰) ⇒ N ریشه = ۱۵۰ میلیون
{
  const lines = merchandiseLineNets({
    items: [
      { id: 1, unitPrice: 100 * M, qty: 1, discount: 20 * M },
      { id: 2, unitPrice: 70 * M, qty: 1, discount: 0 }
    ],
    discountTotal: 20 * M
  })
  const n = netMerchandiseOf([...lines.values()])
  assert.equal(n, 150 * M)
  assert.equal(planRewardIssue({
    settings: { enabled: true, thresholdX: 100 * M, rewardY: 500 * K },
    orderType: 'RETAIL', isWholesale: false, hasDeferredPayment: false, paidInFull: true, basisN: n
  }).reward, 500 * K)
}

// خالص صفر و ورودی خالی: بدون خطا
assert.equal(merchandiseLineNets({}).size, 0)
assert.equal(netMerchandiseOf([]), 0)

console.log('reward-basis.unit: PASS')
