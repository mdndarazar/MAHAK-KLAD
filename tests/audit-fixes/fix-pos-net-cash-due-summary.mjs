import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const { posMultiCreditPlan } = await import('../../src/shared/posMultiCreditPlan.ts')
const pos = readFileSync(new URL('../../src/renderer/src/pages/Pos.tsx', import.meta.url), 'utf8')

test('POS top green summary shows net amount due after credit; lower breakdown remains intact', () => {
  const topStart = pos.indexOf('data-testid="pos-payable-summary"')
  assert.ok(topStart >= 0, 'the green summary exists above the discount and payment controls')
  const topEnd = pos.indexOf('</div>', topStart)
  const topBlock = pos.slice(topStart, topEnd)
  assert.match(topBlock, /<span>قابل پرداخت<\/span>/)
  assert.match(topBlock, /<b>\{money\(cashDue\)\}<\/b>/, 'top summary shows amount left to receive')
  assert.doesNotMatch(topBlock, /money\(totals\.payable\)/, 'top summary must not repeat gross payable before barcode credit')
  assert.ok(pos.indexOf('{!discountBoxVisible ?') > topStart, 'the green summary stays above discount controls')

  assert.match(pos, /const cashDue = useMemo\(\(\) => Math\.max\(0, totals\.payable - creditApplied\)/,
    'cashDue remains based on discounted/payable total minus accepted credit')
  assert.match(pos, /<span>قابل پرداخت<\/span>[\s\S]{0,100}<b>\{money\(totals\.payable\)\}<\/b>/,
    'the lower invoice payable breakdown remains unchanged')
  assert.match(pos, /<span>بارکد اعتبار خرید بعدی<\/span>[\s\S]{0,100}<b>− \{money\(creditApplied\)\}<\/b>/,
    'the applied barcode amount remains visible below')
  assert.match(pos, /<span>نقد قابل دریافت<\/span>[\s\S]{0,100}<b>\{money\(cashDue\)\}<\/b>/,
    'the original final amount remains visible in the lower breakdown too')
})

test('POS credit planner produces the exact amount displayed: 56M payable less 36M barcode = 20M', () => {
  const plan = posMultiCreditPlan({
    payable: 56_000_000,
    requestedInput: null,
    lines: [{ variantId: 91, lineTotal: 56_000_000 }],
    rows: [{
      id: 'source-voucher',
      code: 'SOURCE36000000',
      expiresAt: null,
      restrictScope: 'ALL',
      preview: { ok: true, applied: 36_000_000, notes: [], eligibleVariantIds: [], excludedVariantIds: [] }
    }]
  })
  assert.equal(plan.applied, 36_000_000)
  assert.equal(plan.cashDue, 20_000_000)
  assert.equal(Math.max(0, 56_000_000 - plan.applied), 20_000_000)

  const withoutCredit = posMultiCreditPlan({
    payable: 56_000_000, requestedInput: null,
    lines: [{ variantId: 91, lineTotal: 56_000_000 }], rows: []
  })
  assert.equal(withoutCredit.cashDue, 56_000_000, 'without a barcode, top summary remains the full payable')

  const fullyCovered = posMultiCreditPlan({
    payable: 56_000_000, requestedInput: null,
    lines: [{ variantId: 91, lineTotal: 56_000_000 }],
    rows: [{
      id: 'full-cover', code: 'FULL56000000', expiresAt: null, restrictScope: 'ALL',
      preview: { ok: true, applied: 70_000_000, notes: [], eligibleVariantIds: [], excludedVariantIds: [] }
    }]
  })
  assert.equal(fullyCovered.applied, 56_000_000, 'credit use is capped at discounted payable')
  assert.equal(fullyCovered.cashDue, 0, 'full voucher coverage displays zero due')
})
