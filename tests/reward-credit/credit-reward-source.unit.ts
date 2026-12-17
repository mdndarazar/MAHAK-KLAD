// P2 — نوع `REWARD` در credit.ts (docs/معماری-پیاده‌سازی-نهایی-پاداش.md بخش ۱۳ و ۳).
import assert from 'node:assert/strict'
import {
  CreditSource, CREDIT_SOURCE_LABELS, CREDIT_ISSUE_REASON_LABELS, REWARD_CREDIT_PREFIX,
  REWARD_CREDIT_RULES, creditIssueReasonOf, normalizeCreditSource, parseCreditSettings,
  rulesForSource, DEFAULT_CREDIT_SETTINGS
} from '../../src/shared/credit.ts'

// نوع و برچسب‌ها
assert.equal(CreditSource.REWARD, 'REWARD')
assert.equal(normalizeCreditSource('reward'), 'REWARD', 'REWARD باید نگه داشته شود')
assert.equal(normalizeCreditSource('UNKNOWN_X'), 'EXCHANGE', 'نوع ناشناخته همچنان EXCHANGE (سازگاری قدیم)')
assert.equal(normalizeCreditSource(undefined), 'EXCHANGE')
assert.equal(normalizeCreditSource('MANUAL'), 'MANUAL')
assert.equal(CREDIT_SOURCE_LABELS.REWARD, 'پاداش خرید')
assert.equal(CREDIT_ISSUE_REASON_LABELS.REWARD, 'پاداش خرید')

// خاستگاه صدور: REWARD هرگز OTHER نیست
assert.equal(creditIssueReasonOf({ source: 'REWARD' }), 'REWARD')
assert.equal(creditIssueReasonOf({ source: 'REWARD', returnId: null, exchangeInvoiceId: null }), 'REWARD')
assert.equal(creditIssueReasonOf({ source: 'REWARD', returnId: 7 }), 'RETURN', 'جانشین R2 دارای returnId است')
assert.equal(creditIssueReasonOf({ source: 'REWARD', exchangeInvoiceId: 9 }), 'EXCHANGE')
assert.equal(creditIssueReasonOf({ source: 'MANUAL' }), 'MANUAL', 'رفتار قبلی دست‌نخورده')
assert.equal(creditIssueReasonOf({ source: 'SOMETHING' }), 'OTHER', 'رفتار قبلی دست‌نخورده')

// قاعده‌ی ثابت: مستقل از تنظیمات مدیر
assert.equal(REWARD_CREDIT_PREFIX, 'RW')
assert.equal(Object.isFrozen(REWARD_CREDIT_RULES), true)
assert.deepEqual({ ...REWARD_CREDIT_RULES }, { days: 0, maxUses: 1, multiUse: false, carryRemainder: true })

const customized = parseCreditSettings({
  types: {
    MANUAL: { days: 365, maxUses: 9, multiUse: true, carryRemainder: false },
    EXCHANGE: { days: 1, maxUses: 3, multiUse: true, carryRemainder: false },
    REWARD: { days: 1, maxUses: 5, multiUse: true, carryRemainder: false }
  }
})
assert.equal(customized.types.REWARD, undefined, 'کلید REWARD از JSON تنظیمات ذخیره نمی‌شود')
assert.deepEqual(rulesForSource(customized, 'REWARD'), { days: 0, maxUses: 1, multiUse: false, carryRemainder: true },
  'بارکد پاداش هرگز به قواعد مدیریتی یا تعویض نمی‌افتد')
assert.deepEqual(rulesForSource(DEFAULT_CREDIT_SETTINGS, 'REWARD'), REWARD_CREDIT_RULES)

// رفتار موجود برای انواع قبلی دست‌نخورده است
assert.equal(rulesForSource(DEFAULT_CREDIT_SETTINGS, 'EXCHANGE').days, 7)
assert.equal(rulesForSource(DEFAULT_CREDIT_SETTINGS, 'MANUAL').days, 30)
assert.equal(rulesForSource(customized, 'EXCHANGE').days, 1, 'تنظیم مدیر برای تعویض همچنان اعمال می‌شود')

console.log('credit-reward-source.unit: PASS')
