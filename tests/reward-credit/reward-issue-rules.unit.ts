// P5 — قواعد صدور و خرج پاداش (docs/معماری-پیاده‌سازی-نهایی-پاداش.md بخش ۶، ۷، ۱۵-۲ و ۱۵-۴).
import assert from 'node:assert/strict'
import { planRewardIssue, rewardSpendDecision } from '../../src/shared/rewardCredit.ts'

const M = 1_000_000
const K = 1_000
const on = { enabled: true, thresholdX: 100 * M, rewardY: 500 * K }
const base = { settings: on, orderType: 'RETAIL', isWholesale: false, hasDeferredPayment: false, paidInFull: true, basisN: 100 * M }
const plan = (over: Partial<typeof base>) => planRewardIssue({ ...base, ...over })

// R1: نقدی ۱۰۰ میلیون، X=۱۰۰ میلیون، Y=۵۰۰ هزار ⇒ بارکد ۵۰۰ هزار
assert.deepEqual(plan({}), { issue: true, reward: 500 * K, reason: 'ISSUE' })
// R2: ۹۹٫۹ میلیون ⇒ بدون پاداش
assert.equal(plan({ basisN: 99.9 * M }).issue, false)
assert.equal(plan({ basisN: 99.9 * M }).reason, 'BELOW_THRESHOLD')
// R3: N خالص (بدون مالیات و عوارض) = ۱۰۰ میلیون ⇒ صادر
assert.equal(plan({ basisN: 100 * M }).reward, 500 * K)
// R5: فروش عمده ⇒ بدون پاداش
assert.equal(plan({ isWholesale: true }).reason, 'WHOLESALE')
// R6: نسیه یا چک بخشی ⇒ بدون پاداش
assert.equal(plan({ hasDeferredPayment: true }).reason, 'DEFERRED_PAYMENT')
assert.equal(plan({ paidInFull: false }).reason, 'NOT_PAID_IN_FULL')
// R7: N دقیقاً برابر X ⇒ صادر (مرز)
assert.equal(plan({ basisN: 100 * M }).issue, true)
// N5: N = X − ۱ ⇒ صادر نمی‌شود
assert.equal(plan({ basisN: 100 * M - 1 }).issue, false)
// N6: N = ۲٫۵ × X ⇒ ۲ × Y
assert.equal(plan({ basisN: 250 * M }).reward, 1 * M)
// N1: خاموش ⇒ هیچ صدوری
assert.equal(plan({ settings: { ...on, enabled: false } }).reason, 'DISABLED')
// N2: روشن ولی X یا Y صفر ⇒ صدور صفر
assert.equal(plan({ settings: { ...on, thresholdX: 0 } }).reason, 'INACTIVE_SETTING')
assert.equal(plan({ settings: { ...on, rewardY: 0 } }).reason, 'INACTIVE_SETTING')
assert.equal(plan({ settings: { ...on, rewardY: null } }).issue, false)
// سند تعویض بارکد پاداش ندارد (تصمیم ۳)
assert.equal(plan({ orderType: 'EXCHANGE' }).reason, 'EXCHANGE_ORDER')
assert.equal(plan({ orderType: 'exchange' }).reason, 'EXCHANGE_ORDER')

// R9 / R11 / N7: خرج بارکد
assert.deepEqual(rewardSpendDecision({ barcodeSourceInvoiceId: 5, currentInvoiceId: 5, barcodeStatus: 'ACTIVE' }),
  { allowed: false, reason: 'SAME_INVOICE' }, 'خرج در فاکتور منبع رد می‌شود')
assert.deepEqual(rewardSpendDecision({ barcodeSourceInvoiceId: 5, currentInvoiceId: 6, barcodeStatus: 'ACTIVE' }),
  { allowed: true, reason: 'OK' }, 'خرج در فاکتور دیگر مجاز است')
assert.deepEqual(rewardSpendDecision({ barcodeSourceInvoiceId: 5, currentInvoiceId: 6, barcodeStatus: 'CANCELED' }),
  { allowed: false, reason: 'VOIDED' }, 'بارکد باطل‌شده رد می‌شود (R9)')

console.log('reward-issue-rules.unit: PASS')
