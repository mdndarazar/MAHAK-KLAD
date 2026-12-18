// محل نمایش بارکد پاداش (docs/معماری-پیاده‌سازی-نهایی-پاداش.md بخش ۱۲-۰):
// روی رسید چاپی فروش، زیر مبلغ کل و بعد از پرداخت‌ها؛ بدون دکمه و بدون گواهی جدا.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { receiptHtml } from '../../src/main/print/templates.ts'

const CARD = 'کارتِ-تست-۴۲'
const base: any = {
  receiptNo: 2001,
  date: new Date('2026-11-29T10:00:00Z'),
  dateJalali: '1405/09/08',
  time: '13:30',
  orderTypeLabel: 'خرده‌فروشی',
  tableNo: null,
  customerName: 'مشتری عمومی',
  customerCode: null,
  cashierName: 'فروشنده',
  shiftName: null,
  items: [{ name: 'کالای-تست', qty: 1, unitPrice: 100_000_000, lineTotal: 100_000_000 }],
  goodsTotal: 100_000_000,
  serviceCharge: 0,
  discountTotal: 0,
  taxTotal: 0,
  deliveryFee: 0,
  grandTotal: 100_000_000,
  paidTotal: 100_000_000,
  remaining: 0,
  payments: [{ label: CARD, amount: 100_000_000 }],
  rewardCredit: { code: 'RWD-123456', amount: 500_000 }
}

const html = receiptHtml(base)
const at = html.indexOf('بارکد پاداش خرید')
assert.ok(at > 0, 'بارکد پاداش باید روی رسید باشد')
assert.ok(at > html.indexOf(CARD), 'بارکد پاداش بعد از پرداخت‌ها چاپ شود (زیر مبلغ کل)')
assert.equal(html.includes('RWD-123456'), true)

// بدون پاداش، رسید همان است: بلوک پاداش وجود ندارد
const plain = receiptHtml({ ...base, rewardCredit: null })
assert.equal(plain.includes('بارکد پاداش خرید'), false)

// کد نمایش در پنل فروش: قالب ثابت است و دکمه‌ای برای پاداش ساخته نمی‌شود
const pos = readFileSync('src/renderer/src/pages/Pos.tsx', 'utf8')
assert.ok(pos.includes('last.rewardCredit'), 'کادر فیش ثبت‌شده کد پاداش را نشان دهد')
assert.equal(/پاداش[^<]{0,40}<button|<button[^>]{0,200}پاداش/.test(pos), false, 'بدون دکمه‌ی پاداش در Pos')

console.log('reward-display-location: PASS')
