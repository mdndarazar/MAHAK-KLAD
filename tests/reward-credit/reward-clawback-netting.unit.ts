import assert from 'node:assert/strict'
import { netRewardClawback } from '../../src/shared/rewardCredit.ts'

assert.deepEqual(netRewardClawback(150_000, 200_000), {
  gross: 150_000, clawback: 200_000, offsetFromReturn: 150_000, netRefund: 0, customerOwes: 50_000
})
assert.deepEqual(netRewardClawback(200_000, 200_000), {
  gross: 200_000, clawback: 200_000, offsetFromReturn: 200_000, netRefund: 0, customerOwes: 0
})
assert.deepEqual(netRewardClawback(250_000, 200_000), {
  gross: 250_000, clawback: 200_000, offsetFromReturn: 200_000, netRefund: 50_000, customerOwes: 0
})
assert.deepEqual(netRewardClawback(0, 200_000), {
  gross: 0, clawback: 200_000, offsetFromReturn: 0, netRefund: 0, customerOwes: 200_000
})
assert.deepEqual(netRewardClawback(200_000, 0), {
  gross: 200_000, clawback: 0, offsetFromReturn: 0, netRefund: 200_000, customerOwes: 0
})
assert.deepEqual(netRewardClawback(-1, 100), {
  gross: 0, clawback: 100, offsetFromReturn: 0, netRefund: 0, customerOwes: 100
})
console.log('reward-clawback-netting.unit: PASS')
