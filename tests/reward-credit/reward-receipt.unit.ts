// بارکد پاداش خرید: روی رسید فروش چاپ نمی‌شود (تصمیم مالک: جدا از فاکتور چاپ شود).
// این تست تضمین می‌کند بلوک پاداش در قالب رسید فروش نیست و رسید بدون تغییر می‌ماند.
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

const plain = receiptHtml(base)
assert.equal(plain.includes('بارکد پاداش خرید'), false, 'رسید فروش نباید بلوک پاداش داشته باشد')

// حتی اگر داده‌ی پاداش به قالب برسد، رسید فروش آن را چاپ نمی‌کند
const withExtra = receiptHtml({ ...base, rewardCredit: { code: 'RW-TEST-123', amount: 500_000 } } as any)
assert.equal(withExtra.includes('RW-TEST-123'), false, 'کد پاداش نباید روی رسید فروش باشد')
assert.equal(withExtra.includes('بارکد پاداش خرید'), false, 'عنوان پاداش نباید روی رسید فروش باشد')

console.log('reward-receipt.unit: PASS')
