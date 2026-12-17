// P6 — گاردهای بارکد پاداش (docs/معماری-پیاده‌سازی-نهایی-پاداش.md بخش ۱۰-۱).
// این تست ساختاری است: هر عملیات فهرست‌شده باید گارد خودش را صدا بزند.
// اجرای رفتاری روی دیتابیس واقعی جدا (S-سری) و در این محیط اجرا نشده است.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const sales = readFileSync(new URL('../../src/main/services/SalesService.ts', import.meta.url), 'utf8')
const store = readFileSync(new URL('../../src/main/services/StoreCreditService.ts', import.meta.url), 'utf8')

/** متن یک تابع/متد از امضایش تا تابع بعدیِ هم‌سطح (تقریبی ولی کافی برای گارد). */
function bodyOf(source: string, header: RegExp, span = 4000): string {
  const m = header.exec(source)
  assert.ok(m, `تابع پیدا نشد: ${header}`)
  return source.slice(m.index, m.index + span)
}

// ---- SalesService: فاکتور منبع و پرداخت‌ها و برگشت‌ها ----
const salesGuards: Array<[string, RegExp, string]> = [
  ['update', /  async update\(input: UpdateSaleInput\)/, 'assertRewardInvoiceUnlocked'],
  ['returnUpdate', /  async returnUpdate\(input: UpdateReturnInput\)/, 'assertRewardReturnUnlocked'],
  ['returnDelete', /  async returnDelete\(input: \{/, 'assertRewardReturnUnlocked'],
  ['returnReconcileVoid', /  async returnReconcileVoid\(input: \{/, 'assertRewardReturnUnlocked'],
  ['addPayment', /  async addPayment\(input: AddInvoicePaymentInput\)/, 'assertRewardInvoiceUnlocked'],
  ['updatePayment', /  async updatePayment\(input: UpdateInvoicePaymentInput\)/, 'assertRewardPaymentRowUnlocked'],
  ['deletePayment', /  async deletePayment\(/, 'assertRewardPaymentRowUnlocked'],
  ['replaceCheque', /  async replaceCheque\(/, 'assertRewardPaymentRowUnlocked'],
  ['purge', /  async purge\(input: \{/, 'BusinessError(\n          `فاکتور'],
]
for (const [name, header, guard] of salesGuards) {
  const body = bodyOf(sales, header, name === 'purge' ? 9000 : 2600)
  assert.ok(body.includes(guard), `گارد ${guard} در ${name} نیست`)
}

// ---- StoreCreditService: بارکد پاداش ----
for (const fn of ['suspendCredit', 'changeCreditExpiry', 'changeCreditAmount', 'changeCreditUses', 'changeCreditRestrictions']) {
  const body = bodyOf(store, new RegExp(`export async function ${fn}\\(input`), 1600)
  assert.ok(body.includes('rewardLocked: true'), `${fn} باید rewardLocked داشته باشد`)
}
assert.ok(/rewardLocked\?: boolean/.test(store), 'فیلد rewardLocked در managerChange تعریف نشده')
assert.ok(/if \(input\.rewardLocked\) assertRewardBarcodeUnlocked\(row, input\.actionTitle\)/.test(store), 'گارد managerChange صدا زده نمی‌شود')
assert.ok(/async function deleteCredit[\s\S]{0,1200}assertRewardBarcodeUnlocked\(row, 'حذف اعتبار خرید'\)/.test(store), 'گارد deleteCredit نیست')

// §10-2 + تصمیم مالک: بارکد پاداش قبل از claim و قبل از تغییر مصرف بررسی می‌شود
{
  const body = bodyOf(store, /export async function reverseInvoiceRedemptions\(/, 6000)
  const guardAt = body.indexOf('rewardRestoreAmount(client, credit, r)')
  const claimAt = body.indexOf('storeCreditRedemption.updateMany')
  const adjustAt = body.indexOf('adjustStoreCreditLineageUsage(client')
  assert.ok(guardAt > 0, 'بررسی سهم برگشتی REWARD در reverseInvoiceRedemptions نیست')
  assert.ok(guardAt < claimAt && claimAt < adjustAt, 'ترتیب: بررسی REWARD باید پیش از claim و تغییر مصرف باشد')
  assert.ok(/rewardRestore != null && rewardRestore > 0/.test(body), 'توقف برگشت جزئی REWARD نیست')
}
// تابع سهم برگشتی باید سهم x را از مصرف کم کند (نه کل مصرف را)
{
  const helper = bodyOf(store, /async function rewardRestoreAmount\(/, 1200)
  assert.ok(helper.includes('settledSlices(') && helper.includes('clawbackAmount'), 'سهم x در rewardRestoreAmount نیست')
}

console.log('reward-guards.unit: PASS')
