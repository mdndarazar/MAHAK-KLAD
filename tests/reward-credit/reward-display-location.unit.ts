// محل نمایش بارکد پاداش (تصمیم مالک): رسید فروش بارکد پاداش ندارد و بارکد جدا چاپ می‌شود.
// کادر «فیش ثبت شد» در پنل فروش کد و گواهی جدا (با دکمه‌های چاپ/چاپ دوباره با دلیل) را نشان می‌دهد.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { receiptHtml } from '../../src/main/print/templates.ts'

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
  payments: [{ label: 'کارت', amount: 100_000_000 }]
}

const html = receiptHtml({ ...base, rewardCredit: { code: 'RWD-123456', amount: 500_000 } })
assert.equal(html.includes('RWD-123456'), false, 'رسید فروش نباید کد پاداش داشته باشد')
assert.equal(html.includes('بارکد پاداش خرید'), false, 'رسید فروش نباید بلوک پاداش داشته باشد')

const pos = readFileSync('src/renderer/src/pages/Pos.tsx', 'utf8')
assert.ok(pos.includes('last.rewardCredit'), 'کادر فیش ثبت‌شده کد پاداش را نشان دهد')
assert.ok(pos.includes('ReturnCreditHandoffActions'), 'کادر پنل فروش دکمه‌های گواهی جدا را داشته باشد')
assert.ok(pos.includes('گواهی جداگانه چاپ می‌شود'), 'راهنمای پنل به گواهی جدا اشاره کند')
assert.equal(pos.includes('روی رسید هم چاپ شده است'), false, 'راهنمای پنل نباید چاپ روی رسید را ادعا کند')
assert.ok(pos.includes('data-testid="reward-basis-explanation"'), 'خط توضیح مبنای پاداش در پنل فروش باشد')
assert.ok(pos.includes('بدون مالیات، عوارض، حق سرویس و هزینهٔ ارسال'), 'موارد خارج از مبنای پاداش روشن باشند')
const management = readFileSync('src/renderer/src/pages/CreditManagement.tsx', 'utf8')
assert.match(management, /<Gate panel=\{PANEL_KEYS\.creditSettings\}[\s\S]*?<RewardSettingsCard \/>[\s\S]*?<\/Gate>/, 'کارت پاداش داخل پنل تنظیمات اعتبار باشد')

console.log('reward-display-location: PASS')
