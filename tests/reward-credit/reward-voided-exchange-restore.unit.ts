// P6 باقی‌مانده: بارکد پاداش باطل‌شده در زنجیره‌ی تعویض (restoreExchangeChildCreditShares) زنده نمی‌شود
// و شمارنده‌ی «منقضی» را آلوده نمی‌کند (بخش ۲-۱۲، S26، S42).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isVoidedRewardBarcode } from '../../src/shared/rewardCredit.ts'

// ---- قاعده‌ی خالص ----
assert.equal(isVoidedRewardBarcode({ source: 'REWARD', status: 'CANCELED' }), true)
assert.equal(isVoidedRewardBarcode({ source: 'REWARD', status: 'ACTIVE', voidedAt: new Date() }), true)
assert.equal(isVoidedRewardBarcode({ source: 'REWARD', status: 'ACTIVE' }), false, 'پاداش زنده باطل نیست')
assert.equal(isVoidedRewardBarcode({ source: 'REWARD', status: 'USED' }), false, 'پاداش مصرف‌شده باطل نیست (مسیر عادی)')
assert.equal(isVoidedRewardBarcode({ source: 'EXCHANGE', status: 'CANCELED' }), false, 'بارکد عادی باطل‌شده تغییری نمی‌کند')
assert.equal(isVoidedRewardBarcode({ source: 'MANUAL', status: 'CANCELED' }), false)
assert.equal(isVoidedRewardBarcode(null), false)

// ---- ساختار: گارد در تابع و در صدازننده ----
const sales = readFileSync(new URL('../../src/main/services/SalesService.ts', import.meta.url), 'utf8')
const fnAt = sales.indexOf('async function restoreExchangeChildCreditShares(')
assert.ok(fnAt > 0)
const guardAt = sales.indexOf('if (isVoidedRewardBarcode(credit))', fnAt)
const expiredAt = sales.indexOf('const expired = String(credit.status) === CreditStatus.EXPIRED', fnAt)
const updateAt = sales.indexOf('tx.storeCredit.updateMany', fnAt)
assert.ok(guardAt > fnAt && guardAt < expiredAt && expiredAt < updateAt, 'گارد باطل باید پیش از بازگردانی باشد')
assert.match(sales, /else if \(!isVoidedRewardBarcode\(bucket\.credit\)\)[\s\S]{0,300}exchangeSourceCreditClosedExpiredAmount \+= bucket\.amount/)

console.log('reward-voided-exchange-restore: PASS')
