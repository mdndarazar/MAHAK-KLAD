import assert from 'node:assert/strict'
import { receiptHtml } from '../../src/main/print/templates.ts'
import { money } from '../../src/shared/jalali.ts'

const data: any = {
  receiptNo: 711,
  date: new Date('2026-12-19T10:00:00Z'),
  items: [{ name: 'کالای آزمایشی', qty: 1, unitPrice: 5_000_000, lineTotal: 5_000_000 }],
  goodsTotal: 102_000_000,
  serviceCharge: 0,
  discountTotal: 90_400_000,
  taxTotal: 0,
  deliveryFee: 0,
  // A legacy/incorrect total field must not override the POS components below.
  grandTotal: 102_000_000,
  storeCreditApplied: 2_000_000,
  paidTotal: 11_600_000,
  remaining: 0,
  payments: [
    { label: 'بارکد اعتبار', amount: 2_000_000 },
    { label: 'نقدی', amount: 4_800_000 },
    { label: 'کارت‌خوان', amount: 4_800_000 }
  ]
}
const before = structuredClone(data)
const html = receiptHtml(data)
assert.ok(html.includes('جمع کل'), 'receipt retains the gross goods total line')
assert.ok(html.includes('قابل پرداخت'), 'receipt uses the same payable label as the POS')
assert.ok(html.includes(`<span>قابل پرداخت</span><span>${money(9_600_000)}</span>`), 'payable label is paired with the final 9.6m amount')
assert.ok(html.includes(money(102_000_000)), 'gross goods amount is still shown in its breakdown')
assert.ok(html.includes(money(90_400_000)), 'discount amount is disclosed')
assert.ok(html.includes(money(2_000_000)), '2m credit redemption is disclosed')
assert.ok(html.includes(money(9_600_000)), 'the payable line matches POS green amount after discount and credit')
assert.ok(!html.includes('قابل پرداخت پس از کسر اعتبار'), 'no separate misleading payable label')
const hiddenGenericPayable = receiptHtml(data, { showPayable: false })
assert.ok(hiddenGenericPayable.includes('قابل پرداخت'), 'credit receipts must show payable even if generic payable row is hidden')
assert.ok(hiddenGenericPayable.includes(money(9_600_000)))
assert.deepEqual(data, before, 'rendering does not mutate ledger/receipt values')

const noCredit = { ...data, storeCreditApplied: 0 }
const legacyHtml = receiptHtml(noCredit)
assert.ok(legacyHtml.includes('قابل پرداخت'), 'no-credit receipt keeps its payable line')
assert.ok(legacyHtml.includes(`<span>قابل پرداخت</span><span>${money(11_600_000)}</span>`), 'payable row still reflects discounts without store credit')

const creditOnly = receiptHtml({ ...data, storeCreditApplied: 11_600_000, paidTotal: 11_600_000, remaining: 0 })
assert.ok(creditOnly.includes(money(0)), 'fully credit-funded receipt renders zero cash/card payable')
console.log('receipt-credit-payable.unit: PASS')
