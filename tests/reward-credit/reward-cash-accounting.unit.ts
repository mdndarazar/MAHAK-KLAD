// S24: فرمول‌های خالص صندوق و پل. دادهٔ این تست ساختگی است؛ wiring دیتابیس نیست.
import assert from 'node:assert/strict'
import { calculateCashClose, calculateCashStatement, physicalMoneyInDrawerAndCard, calculateReconciliationBridge } from '../../src/shared/accounting.ts'
const K = 1_000, M = 1_000_000
const close = (cash: number, card: number) => calculateCashClose({ cashReceived: 10*M, rewardCustomerPaidCash: cash, rewardCustomerPaidCard: card })
const statement = (cash: number, card: number) => calculateCashStatement({ payments: { cash: 10*M, card: 5*M }, rewardCustomerPaidCash: cash, rewardCustomerPaidCard: card })
for (const [cash, card] of [[200*K, 0], [0, 200*K], [120*K, 80*K], [0, 0]]) {
  assert.equal(close(cash, card).expectedCash, 10*M + cash, 'فقط نقد مشتری داخل کشو است')
  const result = statement(cash, card)
  assert.equal(result.cashReceived, 10*M + cash)
  assert.equal(result.cardReceived, 5*M + card)
  assert.equal(result.netCashMovement, 15*M + cash + card)
  assert.equal(physicalMoneyInDrawerAndCard({ receivedTotal: 15*M, rewardCustomerPaidCash: cash, rewardCustomerPaidCard: card }), 15*M + cash + card)
}
// بازپرداخت واقعی تنها یک بار کسر می‌شود؛ خود x نه ورودی نقد است نه خروج نقد.
const refund = calculateCashStatement({ payments: { cash: 100*M }, returns: { cashRefunds: 100*K } })
assert.equal(refund.netCashMovement, 99.9*M)
assert.equal(calculateCashClose({ cashReceived: 100*M, cashReturnRefunds: 100*K }).expectedCash, 99.9*M)
assert.equal(physicalMoneyInDrawerAndCard({ receivedTotal: 100*M, refundCashTotal: 100*K }), 99.9*M)
// S2: جمع پول واقعی ۱۰۴٫۵، مصرف ۰٫۵، بازپرداخت ۲۹٫۵، تسویه x = ۰٫۵ ⇒ ۷۵.
const bridge = calculateReconciliationBridge({ realCash: 104.5*M, storeCreditUsed: 500*K, cashRefunds: 29.5*M, rewardClawbackSettled: 500*K, netAccrualSales: 75*M })
assert.equal(bridge.explainedTotal, 75*M)
assert.equal(bridge.balanced, true)
assert.equal(bridge.rows.find((row) => row.key === 'rewardClawbackSettled')?.sign, -1)
assert.equal(calculateReconciliationBridge({}).rows.some((row) => row.key === 'rewardClawbackSettled'), false, 'خروجی قدیمی بدون ورودی جدید تغییر نکند')
console.log('reward-cash-accounting.unit: PASS')
