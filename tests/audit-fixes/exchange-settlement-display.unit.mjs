import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { exchangeSettlementDisplay } from '../../src/renderer/src/components/returns/exchangeSettlementDisplay.ts'

// 500k return, 100k replacement: the actionable result is 200k cash + 200k
// source-credit restoration. The legacy effectiveDiff=300k is intentionally
// not an input to the cashier-facing presentation model.
const allSourceCash = exchangeSettlementDisplay({
  realMoneySurplus: 200_000,
  rewardClawback: 0,
  netMoneyAvailable: 200_000,
  method: 'CASH',
  requestedPayout: 200_000
})
assert.deepEqual(allSourceCash, {
  netMoneyAvailable: 200_000,
  payoutAmount: 200_000,
  cashRefund: 200_000,
  cardRefund: 0,
  managerTransferRequest: 0,
  newOrdinaryCredit: 0,
  requestInvalid: false
})

// Hell-case chain: pre-clawback real surplus 2.7m, spent reward clawback 200k,
// selected payout 1.5m. The cashier must see 1.5m payout + 1m ordinary credit.
const rewardSplit = exchangeSettlementDisplay({
  realMoneySurplus: 2_700_000,
  rewardClawback: 200_000,
  netMoneyAvailable: 2_500_000,
  method: 'CASH',
  requestedPayout: 1_500_000
})
assert.equal(rewardSplit.netMoneyAvailable, 2_500_000)
assert.equal(rewardSplit.cashRefund, 1_500_000)
assert.equal(rewardSplit.newOrdinaryCredit, 1_000_000)
assert.equal(rewardSplit.requestInvalid, false)

// Exact preview/commit values from the isolated spent-reward chain: the UI must
// display the committed 32,381 credit, never its gross 42,381 or exchange diff.
const spentRewardCredit = exchangeSettlementDisplay({
  realMoneySurplus: 42_381,
  rewardClawback: 10_000,
  netMoneyAvailable: 32_381,
  method: 'STORE_CREDIT'
})
assert.equal(spentRewardCredit.newOrdinaryCredit, 32_381)
assert.notEqual(spentRewardCredit.newOrdinaryCredit, 42_381)

// Full hell combination: 500k source-credit restoration is included in the
// server's aggregate netRefund (16.245m), but only moneyRefund (15.745m) is
// available for a CARD payout. Never turn that noncash 500k into payout funds.
const mixedSourceAndReward = exchangeSettlementDisplay({
  realMoneySurplus: 15_945_000,
  rewardClawback: 200_000,
  netMoneyAvailable: 15_745_000,
  method: 'CARD'
})
assert.equal(mixedSourceAndReward.cardRefund, 15_745_000)
assert.notEqual(mixedSourceAndReward.cardRefund, 16_245_000)

const fullCash = exchangeSettlementDisplay({ realMoneySurplus: 2_700_000, rewardClawback: 200_000, netMoneyAvailable: 2_500_000, method: 'CASH' })
assert.equal(fullCash.cashRefund, 2_500_000)
assert.equal(fullCash.newOrdinaryCredit, 0)
const creditOnly = exchangeSettlementDisplay({ realMoneySurplus: 2_700_000, rewardClawback: 200_000, netMoneyAvailable: 2_500_000, method: 'STORE_CREDIT' })
assert.equal(creditOnly.cashRefund, 0)
assert.equal(creditOnly.newOrdinaryCredit, 2_500_000)
const managerTransfer = exchangeSettlementDisplay({ realMoneySurplus: 2_700_000, rewardClawback: 200_000, netMoneyAvailable: 2_500_000, method: 'CARD_TO_CARD' })
assert.equal(managerTransfer.managerTransferRequest, 2_500_000)
assert.equal(managerTransfer.cashRefund, 0)
const overRequested = exchangeSettlementDisplay({ realMoneySurplus: 2_700_000, rewardClawback: 200_000, netMoneyAvailable: 2_500_000, method: 'CASH', requestedPayout: 2_600_000 })
assert.equal(overRequested.requestInvalid, true)
assert.equal(overRequested.payoutAmount, null)
const page = readFileSync('src/renderer/src/pages/SalesReturn.tsx', 'utf8')
assert.match(page, /تسویهٔ بازپرداخت و اعتبار ناشی از تعویض/, 'yellow settlement card uses an actionable heading')
assert.doesNotMatch(page, /تسویه‌ی مابه‌التفاوت منفی — \{money\(-exSettlementDiff\)\}/, 'the ambiguous total difference is not presented as a payout')
assert.match(page, /data-testid="exchange-actionable-settlement-preview"/, 'cashier-facing settlement preview exists')
assert.match(page, /money\(exSettlementDisplay\.netMoneyAvailable\)/, 'cashier-facing preview uses net available money projection')
assert.match(page, /rewardSettlement\?\.moneyRefund/, 'UI reads the money-only net, not aggregate netRefund that includes source credit')
assert.match(page, /exSettlementDisplay\.newOrdinaryCredit/, 'ordinary credit remainder is displayed from the same model')
console.log('exchange settlement display cases: PASS (hell-case amounts, payout methods, source credit, and misleading-total regression)')
