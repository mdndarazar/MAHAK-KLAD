import assert from 'node:assert/strict'
import { receiptHtml } from '../../src/main/print/templates.ts'
import { money } from '../../src/shared/jalali.ts'

const data: any = {
  receiptNo: 711,
  date: new Date('2026-12-19T10:00:00Z'),
  items: [{ name: 'کالای آزمایشی', qty: 1, unitPrice: 5_000_000, lineTotal: 5_000_000 }],
  goodsTotal: 5_000_000,
  serviceCharge: 0,
  discountTotal: 0,
  taxTotal: 0,
  deliveryFee: 0,
  grandTotal: 5_000_000,
  storeCreditApplied: 2_000_000,
  paidTotal: 5_000_000,
  remaining: 0,
  payments: [
    { label: 'بارکد اعتبار', amount: 2_000_000 },
    { label: 'نقدی', amount: 1_000_000 },
    { label: 'کارت‌خوان', amount: 2_000_000 }
  ]
}
const before = structuredClone(data)
const html = receiptHtml(data)
assert.ok(html.includes('جمع کل فاکتور'), 'credit-funded receipt retains the full invoice total row')
assert.ok(html.includes('قابل پرداخت پس از کسر اعتبار'), 'receipt labels the post-credit payable amount clearly')
assert.ok(html.includes(money(5_000_000)), 'full invoice total remains 5m')
assert.ok(html.includes(money(2_000_000)), '2m credit redemption is disclosed')
assert.ok(html.includes(money(3_000_000)), 'remaining amount due after credit is 3m')
const hiddenGenericPayable = receiptHtml(data, { showPayable: false })
assert.ok(hiddenGenericPayable.includes('قابل پرداخت پس از کسر اعتبار'), 'credit-funded receipt always shows the correct due amount')
assert.ok(hiddenGenericPayable.includes(money(3_000_000)))
assert.deepEqual(data, before, 'rendering does not mutate ledger/receipt values')

const noCredit = { ...data, storeCreditApplied: 0 }
const legacyHtml = receiptHtml(noCredit)
assert.ok(legacyHtml.includes('قابل پرداخت'), 'no-credit receipt keeps its legacy payable line')
assert.ok(!legacyHtml.includes('قابل پرداخت پس از کسر اعتبار'), 'no-credit receipt has no credit-specific label')

const creditOnly = receiptHtml({ ...data, grandTotal: 5_000_000, storeCreditApplied: 5_000_000, paidTotal: 5_000_000, remaining: 0 })
assert.ok(creditOnly.includes(money(0)), 'fully credit-funded receipt renders zero cash/card payable')
console.log('receipt-credit-payable.unit: PASS')
