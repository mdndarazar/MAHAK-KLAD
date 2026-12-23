import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { returnMoneyShareFromPreview } from '../../src/shared/returnValue.ts'

assert.equal(
  returnMoneyShareFromPreview({ ok: true, returnTotal: 500_000, fourLines: { money: 300_000, barcode: 200_000 } }),
  300_000,
  'cash/card option cap uses only the 300k money tender; 200k barcode restoration stays separate'
)
assert.equal(returnMoneyShareFromPreview(null), null, 'do not display a payout cap before preview arrives')
assert.equal(returnMoneyShareFromPreview({ ok: false, fourLines: { money: 300_000 } }), null, 'failed preview must not advertise a gross payout cap')
assert.equal(returnMoneyShareFromPreview({ ok: true, fourLines: { money: Number.NaN } }), null, 'invalid preview amount fails closed')
const page = readFileSync('src/renderer/src/pages/SalesReturn.tsx', 'utf8')
const panel = readFileSync('src/renderer/src/components/returns/SmartSettlementPanel.tsx', 'utf8')
assert.match(page, /returnMoneyShareFromPreview\(returnPreview\)/, 'page takes the cash share from server preview')
assert.match(page, /returnTotal=\{returnSettlementMoneyShare\}/, 'page passes that money-only share to the settlement choices')
assert.match(panel, /Math\.min\(Math\.round\(Number\(returnTotal\)\), Math\.round\(Number\(paidTotal\)\)\)/, 'cash/card option cap uses the money-only share and actual paid ceiling')
console.log('reward-return-settlement-money-share.unit: PASS')
