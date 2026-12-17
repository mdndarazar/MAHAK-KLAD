// نمایش بارکد پاداش روی رسید چاپی (docs/معماری-پیاده‌سازی-نهایی-پاداش.md بخش ۱۲، تصمیم مالک: فقط رسید).
import assert from 'node:assert/strict'
import { receiptHtml } from '../../src/main/print/templates.ts'

const base: any = {
  receiptNo: 1001,
  date: new Date('2026-11-29T10:00:00Z'),
  dateJalali: '1405/09/08',
  time: '13:30',
  orderTypeLabel: 'خرده‌فروشی',
  tableNo: null,
  customerName: 'مشتری عمومی',
  customerCode: null,
  cashierName: 'فروشنده',
  shiftName: null,
  items: [{ name: 'کالا', qty: 1, unitPrice: 100_000_000, lineTotal: 100_000_000 }],
  goodsTotal: 100_000_000,
  serviceCharge: 0,
  discountTotal: 0,
  taxTotal: 0,
  deliveryFee: 0,
  grandTotal: 100_000_000,
  paidTotal: 100_000_000,
  remaining: 0,
  payments: [{ label: 'نقد', amount: 100_000_000 }]
}

// بدون پاداش: هیچ بلوکی نیست
const plain = receiptHtml(base)
assert.equal(plain.includes('بارکد پاداش خرید'), false, 'بدون پاداش نباید بلوک پاداش چاپ شود')

// null صریح هم هیچ بلوکی نمی‌سازد
assert.equal(receiptHtml({ ...base, rewardCredit: null }).includes('بارکد پاداش خرید'), false)

// با پاداش: کد، ارزش و «بی‌انقضا» روی رسید
const withReward = receiptHtml({ ...base, rewardCredit: { code: 'RW-TEST-123', amount: 500_000 } })
assert.ok(withReward.includes('بارکد پاداش خرید'), 'عنوان بلوک پاداش نیست')
assert.ok(withReward.includes('RW-TEST-123'), 'کد بارکد پاداش نیست')
assert.ok(withReward.includes('بی‌انقضا'), 'متن بی‌انقضا نیست')
assert.equal(withReward.includes('<img'), false, 'بدون تصویر بارکد نباید img باشد')

// با تصویر بارکد
const withImage = receiptHtml({ ...base, rewardCredit: { code: 'RW-1', amount: 1, barcodeDataUrl: 'data:image/png;base64,AAA' } })
assert.ok(withImage.includes('data:image/png;base64,AAA'), 'تصویر بارکد پاداش در رسید نیست')

console.log('reward-receipt.unit: PASS')
