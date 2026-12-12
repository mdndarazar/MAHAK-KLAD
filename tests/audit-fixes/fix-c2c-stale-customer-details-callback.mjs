/**
 * Regression guard for the owner-reported false missing-name warning in
 * SalesReturn: doSubmit/doExchange must refresh after the C2C dialog saves.
 *
 * Run: node tests/audit-fixes/fix-c2c-stale-customer-details-callback.mjs
 * This is a renderer wiring test (not a financial calculation test).
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../../src/renderer/src/pages/SalesReturn.tsx', import.meta.url), 'utf8')

function callbackBlock(name, endMarker) {
  const start = source.indexOf(`const ${name} = useCallback(`)
  assert.notEqual(start, -1, `${name} exists`)
  const end = source.indexOf(endMarker, start)
  assert.notEqual(end, -1, `${name} boundary exists`)
  return source.slice(start, end)
}

function dependenciesOf(block, label) {
  const lintMarker = '// eslint-disable-next-line react-hooks/exhaustive-deps'
  const markerAt = block.indexOf(lintMarker)
  assert.notEqual(markerAt, -1, `${label}: dependency list marker exists`)
  const openAt = block.indexOf('[', markerAt + lintMarker.length)
  assert.notEqual(openAt, -1, `${label}: dependency array starts`)
  let depth = 0
  for (let i = openAt; i < block.length; i++) {
    if (block[i] === '[') depth++
    if (block[i] === ']') {
      depth--
      if (depth === 0) return block.slice(openAt + 1, i)
    }
  }
  assert.fail(`${label}: dependency array is unterminated`)
}

const ownerFormState = [
  'customerFullName',
  'customerPhoneDigits',
  'customerCardDigits',
  'customerCardInvalid',
  'customerAccountNo'
]

const returnBlock = callbackBlock('doSubmit', '/**\n   * ------------------------- ثبت تعویض کالا')
const exchangeBlock = callbackBlock('doExchange', '/**\n   * ---------------------- بند ۱۳ — رسید چاپیِ «برگشت از فروش»')

for (const [label, block] of [['return', returnBlock], ['exchange', exchangeBlock]]) {
  const deps = dependenciesOf(block, label)
  for (const state of ownerFormState) {
    assert.match(block, new RegExp(`\\b${state}\\b`), `${label}: callback reads ${state}`)
    assert.match(deps, new RegExp(`\\b${state}\\b`), `${label}: callback refreshes when ${state} changes`)
  }
  assert.match(block, /CARD_TO_CARD.*normalizeCustomerFullName\(customerFullName\)/s, `${label}: C2C still validates name`)
}

// The details dialog must still be the source of the parent form's state.
for (const setter of ['setCustomerFullName(next.fullName)', 'setCustomerPhone(next.phone)', 'setCustomerCard(next.card)', 'setCustomerAccountNo(next.accountNo)']) {
  assert.ok(source.includes(setter), `dialog saves ${setter}`)
}

console.log('PASS: return and exchange submission callbacks refresh on all saved C2C customer fields.')
