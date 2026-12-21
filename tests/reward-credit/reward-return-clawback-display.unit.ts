// Guard the already-existing simple-return gross - reward-x = net disclosure.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const source=readFileSync('src/renderer/src/pages/SalesReturn.tsx','utf8')
assert.match(source,/دلیل کسر بازپرداخت: x پاداش/)
assert.match(source,/بازپرداخت ناخالص .*− x = خالص/)
assert.match(source,/retResult\.rewardClawback\.netRefund/)
console.log('simple-return reward clawback explanation: PASS')
