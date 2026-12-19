// P4 — تنظیم credit.reward، اعتبارسنجی و گیت (docs/معماری-پیاده‌سازی-نهایی-پاداش.md بخش ۳).
import assert from 'node:assert/strict'
import {
  parseRewardSettings, validateRewardSettingsInput, rewardIssueActive, DEFAULT_REWARD_SETTINGS
} from '../../src/shared/rewardCredit.ts'
import { rawSettingGateIds } from '../../src/shared/gateCatalog.ts'
import { SETTING_KEYS } from '../../src/shared/receipt.ts'

// کلید جدا از credit.settings
assert.equal(SETTING_KEYS.creditReward, 'credit.reward')
assert.equal(SETTING_KEYS.creditSettings, 'credit.settings')

// گیت: ذخیره فقط با رمز تنظیمات اعتبار و گیت خام حساس
assert.deepEqual(rawSettingGateIds('credit.reward'), ['credit.settings-save', 'settings.raw-sensitive'])
assert.deepEqual(rawSettingGateIds('credit.settings'), ['credit.settings-save', 'settings.raw-sensitive'], 'رفتار قبلی دست‌نخورده')

// خواندن ایمن و پیش‌فرض خاموش
assert.deepEqual(parseRewardSettings(null), DEFAULT_REWARD_SETTINGS)
assert.deepEqual(parseRewardSettings('{broken'), DEFAULT_REWARD_SETTINGS)
assert.deepEqual(parseRewardSettings('[]'), DEFAULT_REWARD_SETTINGS)
assert.equal(parseRewardSettings('{"enabled":true,"thresholdX":100000000,"rewardY":500000}').enabled, true)
assert.equal(parseRewardSettings('{"enabled":"yes","thresholdX":-5,"rewardY":1.5}').enabled, false, 'فقط true واقعی روشن است')
assert.equal(parseRewardSettings('{"thresholdX":-5}').thresholdX, null, 'منفی در خواندن ⇒ خالی')

// اعتبارسنجی ذخیره
const ok = validateRewardSettingsInput({ enabled: true, thresholdX: 100000000, rewardY: 500000 })
assert.deepEqual(ok, { ok: true, value: { enabled: true, thresholdX: 100000000, rewardY: 500000 } })
assert.equal(validateRewardSettingsInput({ enabled: true, thresholdX: '' , rewardY: 5 }).ok, true, 'خالی مجاز است')
assert.equal(validateRewardSettingsInput({ enabled: true, thresholdX: 0, rewardY: 5 }).ok, true, 'صفر مجاز است (صدور صفر)')
assert.equal(validateRewardSettingsInput({ thresholdX: -1 }).ok, false, 'منفی رد می‌شود')
assert.equal(validateRewardSettingsInput({ rewardY: 1.5 }).ok, false, 'اعشاری رد می‌شود')
assert.equal(validateRewardSettingsInput({ rewardY: 'abc' }).ok, false, 'غیرعددی رد می‌شود')

// صدور فعال فقط وقتی روشن و X>0 و Y>0
assert.equal(rewardIssueActive({ enabled: true, thresholdX: 100, rewardY: 5 }), true)
assert.equal(rewardIssueActive({ enabled: true, thresholdX: 0, rewardY: 5 }), false)
assert.equal(rewardIssueActive({ enabled: true, thresholdX: 100, rewardY: null }), false)
assert.equal(rewardIssueActive({ enabled: false, thresholdX: 100, rewardY: 5 }), false)

console.log('reward-settings.unit: PASS')
