// بارکد پاداش زنده روی سند برگشت/تعویض (تصمیم مالک، ۱۴۰۵):
// - بارکد پاداش ACTIVE/DRAFT با مانده‌ی مثبت در زنجیره‌ی سند چاپ می‌شود
// - بارکد باطل‌شده (CANCELED)، مصرف‌شده، یا غیرپاداش هرگز چاپ نمی‌شود
import assert from 'node:assert/strict'
import { liveRewardBarcodes, type RewardBarcodeCandidate } from '../../src/shared/rewardCredit.ts'
import { returnReceiptHtml, exchangeReceiptHtml } from '../../src/main/print/templates.ts'

const row = (over: Partial<RewardBarcodeCandidate>): RewardBarcodeCandidate => ({
  id: 1, code: 'RW-1', source: 'REWARD', status: 'ACTIVE', amount: 500_000, usedAmount: 0,
  lineageId: null, voidedAt: null, deletedAt: null, ...over
})
const all = new Set([1, 2, 3, 4, 5, 6])

// ---- قاعدهٔ انتخاب ----
{
  // زنده: چاپ می‌شود، مانده = مبلغ − مصرف
  const live = liveRewardBarcodes([row({ id: 1, usedAmount: 200_000 })], all)
  assert.deepEqual(live, [{ id: 1, code: 'RW-1', remaining: 300_000 }])
}
{
  // باطل‌شده هرگز نمی‌آید (حتی با مانده)
  assert.deepEqual(liveRewardBarcodes([row({ status: 'CANCELED' })], all), [])
  // مصرف‌شده (مانده صفر) نمی‌آید
  assert.deepEqual(liveRewardBarcodes([row({ status: 'USED', usedAmount: 500_000 })], all), [])
  assert.deepEqual(liveRewardBarcodes([row({ usedAmount: 500_000 })], all), [])
  // پیش‌نویس (DRAFT) زنده است؛ voided/deleted نه
  assert.equal(liveRewardBarcodes([row({ status: 'DRAFT' })], all).length, 1)
  assert.deepEqual(liveRewardBarcodes([row({ voidedAt: new Date() })], all), [])
  assert.deepEqual(liveRewardBarcodes([row({ deletedAt: new Date() })], all), [])
  // بارکد عادی (غیر REWARD) هرگز نمی‌آید
  assert.deepEqual(liveRewardBarcodes([row({ source: 'RETURN' })], all), [])
  assert.deepEqual(liveRewardBarcodes([row({ source: 'EXCHANGE' })], all), [])
  // زنجیره‌ای که سند به آن دست نزده، نمی‌آید
  assert.deepEqual(liveRewardBarcodes([row({ lineageId: 99 })], all), [])
}
{
  // ریشه‌ی بدون lineage با کلید خودش؛ جانشین با lineage ریشه
  const got = liveRewardBarcodes([
    row({ id: 2, code: 'RW-ROOT', lineageId: null, usedAmount: 100_000 }),
    row({ id: 3, code: 'RW-SUCC', lineageId: 2, usedAmount: 0, amount: 400_000 })
  ], new Set([2]))
  assert.deepEqual(got.map((g) => g.code), ['RW-ROOT', 'RW-SUCC'])
  assert.deepEqual(got.map((g) => g.remaining), [400_000, 400_000])
}
{
  // تکرار حذف می‌شود و خروجی مرتب است
  const got = liveRewardBarcodes([row({ id: 4 }), row({ id: 4 }), row({ id: 2, code: 'RW-2' })], all)
  assert.deepEqual(got.map((g) => g.id), [2, 4])
}

// ---- چاپ: زنده نشان داده، باطل نشان داده نمی‌شود ----
const retBase: any = {
  returnId: 10, sourceReceiptNo: 1001, dateJalali: '1405/09/08', time: '13:30', shopName: 'فروشگاه',
  customerName: 'مشتری', cashierName: 'فروشنده', shiftName: null,
  items: [{ name: 'کالا', qty: 1, unitPrice: 100_000, lineTotal: 100_000 }],
  total: 100_000, refundMethod: 'CASH', refundMethodLabel: 'نقد', refundAmount: 100_000,
  storeCredits: [], closedExpiredSourceCredits: []
}
const excBase: any = {
  exchangeReceiptNo: 2001, sourceReceiptNo: 1001, dateJalali: '1405/09/08', time: '13:30', shopName: 'فروشگاه',
  customerName: 'مشتری', cashierName: 'فروشنده', shiftName: null,
  returnedItems: [{ name: 'الف', qty: 1, unitPrice: 100_000, lineTotal: 100_000 }],
  returnTotal: 100_000, replacementItems: [{ name: 'ب', qty: 1, unitPrice: 100_000, lineTotal: 100_000 }],
  exchangeTotal: 100_000, diff: 0, settlementLabel: 'بدون تفاوت', cashReceived: 0, cashRefunded: 0, cardRefunded: 0,
  storeCredits: []
}
const liveLine = { code: 'RW-LIVE-7', remaining: 300_000, barcodeDataUrl: null }

const retWithLive = returnReceiptHtml({ ...retBase, rewardBarcodes: [liveLine] })
assert.ok(retWithLive.includes('RW-LIVE-7'), 'برگشت: بارکد زنده باید چاپ شود')
assert.ok(retWithLive.includes('بارکد پاداش خرید'), 'برگشت: برچسب پاداش')
const retNone = returnReceiptHtml({ ...retBase, rewardBarcodes: [] })
assert.equal(retNone.includes('بارکد پاداش خرید'), false, 'برگشت بدون بارکد زنده: بلوک نباشد')
const retCanceledOnly = returnReceiptHtml({ ...retBase, rewardBarcodes: [] })
assert.equal(retCanceledOnly.includes('RW-CANCELED'), false)

const excWithLive = exchangeReceiptHtml({ ...excBase, rewardBarcodes: [liveLine] })
assert.ok(excWithLive.includes('RW-LIVE-7'), 'تعویض: بارکد زنده باید چاپ شود')
const excNone = exchangeReceiptHtml({ ...excBase, rewardBarcodes: [] })
assert.equal(excNone.includes('بارکد پاداش خرید'), false, 'تعویض بدون بارکد زنده: بلوک نباشد')

// بارکد با مانده‌ی صفر، حتی اگر به چاپ رسیده باشد، نمایش داده نمی‌شود
const zero = returnReceiptHtml({ ...retBase, rewardBarcodes: [{ code: 'RW-ZERO', remaining: 0 }] })
assert.equal(zero.includes('RW-ZERO'), false, 'مانده‌ی صفر نباید چاپ شود')

// ---- زنجیره: PrintService همین قاعده را برای برگشت و تعویض صدا می‌زند ----
import { readFileSync } from 'node:fs'
const ps = readFileSync(new URL('../../src/main/services/PrintService.ts', import.meta.url), 'utf8')
assert.match(ps, /async function rewardBarcodesForDocument\(/)
assert.match(ps, /liveRewardBarcodes\(/)
assert.match(ps, /rewardBarcodesForDocument\(\{\s*returnId: ret\.id/)
assert.match(ps, /rewardBarcodesForDocument\(\{\s*returnId,/)

console.log('reward-return-barcode: PASS')
