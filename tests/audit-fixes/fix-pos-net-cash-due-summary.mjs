import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const pos = readFileSync(new URL('../../src/renderer/src/pages/Pos.tsx', import.meta.url), 'utf8')

test('POS top green summary displays final due after credit; lower payment breakdown remains intact', () => {
  const topStart = pos.indexOf('data-testid="pos-payable-summary"')
  assert.ok(topStart >= 0, 'the green summary exists above the discount and payment controls')
  const topEnd = pos.indexOf('</div>', topStart)
  const topBlock = pos.slice(topStart, topEnd)
  assert.match(topBlock, /<span>قابل پرداخت<\/span>/)
  assert.match(topBlock, /<b>\{money\(cashDue\)\}<\/b>/, 'top summary shows amount left to receive')
  assert.doesNotMatch(topBlock, /money\(totals\.payable\)/, 'top summary must not repeat gross payable before barcode credit')

  assert.match(pos, /const cashDue = useMemo\(\(\) => Math\.max\(0, totals\.payable - creditApplied\)/,
    'cashDue remains based on discounted/payable total minus accepted credit')
  assert.match(pos, /<span>قابل پرداخت<\/span>[\s\S]{0,100}<b>\{money\(totals\.payable\)\}<\/b>/,
    'the lower invoice payable breakdown remains unchanged')
  assert.match(pos, /<span>بارکد اعتبار خرید بعدی<\/span>[\s\S]{0,100}<b>− \{money\(creditApplied\)\}<\/b>/,
    'the applied barcode amount remains visible below')
  assert.match(pos, /<span>نقد قابل دریافت<\/span>[\s\S]{0,100}<b>\{money\(cashDue\)\}<\/b>/,
    'the original final amount remains visible in the lower breakdown too')

  const payable = 56_000_000
  const barcodeCredit = 36_000_000
  assert.equal(Math.max(0, payable - barcodeCredit), 20_000_000,
    'example: 56M payable minus 36M barcode credit leaves 20M to receive')
})
