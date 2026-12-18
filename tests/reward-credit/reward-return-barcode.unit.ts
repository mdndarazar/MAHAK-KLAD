// بارکد پاداش روی سند برگشت/تعویض چاپ نمی‌شود (تصمیم مالک): هر بارکد پاداش فقط گواهی جدا دارد.
// دلیل: چاپ همان کد روی سند دوم، دو بارکد با یک کد می‌سازد که مشتری را گیج می‌کند.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { returnReceiptHtml, exchangeReceiptHtml } from '../../src/main/print/templates.ts'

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
// حتی اگر داده‌ی پاداش به قالب برسد، سند برگشت و تعویض آن را چاپ نمی‌کند
const retWithReward = returnReceiptHtml({ ...retBase, rewardBarcodes: [{ code: 'RW-LIVE-7', remaining: 300_000, barcodeDataUrl: null }] } as any)
assert.equal(retWithReward.includes('RW-LIVE-7'), false, 'برگشت: بارکد پاداش نباید روی سند باشد')
assert.equal(retWithReward.includes('بارکد پاداش خرید'), false, 'برگشت: بلوک پاداش نباید باشد')

const excWithReward = exchangeReceiptHtml({ ...excBase, rewardBarcodes: [{ code: 'RW-LIVE-7', remaining: 300_000, barcodeDataUrl: null }] } as any)
assert.equal(excWithReward.includes('RW-LIVE-7'), false, 'تعویض: بارکد پاداش نباید روی سند باشد')
assert.equal(excWithReward.includes('بارکد پاداش خرید'), false, 'تعویض: بلوک پاداش نباید باشد')

// زنجیره: PrintService دیگر برای سند برگشت/تعویض بارکد پاداش نمی‌خواند
const ps = readFileSync(new URL('../../src/main/services/PrintService.ts', import.meta.url), 'utf8')
assert.equal(/rewardBarcodesForDocument/.test(ps), false, 'PrintService نباید بارکد پاداش سند را بخواند')
assert.equal(/liveRewardBarcodes/.test(ps), false)

console.log('reward-return-barcode: PASS')
