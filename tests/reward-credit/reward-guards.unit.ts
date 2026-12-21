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

// §10-2 + تصمیم مالک: بارکد پاداش قبل از claim و قبل از تغییر مصرف محاسبه می‌شود؛ فقط بخش غیرتسویه برمی‌گردد
{
  const body = bodyOf(store, /export async function reverseInvoiceRedemptions\(/, 9000)
  const restoreAt = body.indexOf('const restoreAmt = rewardRestore ?? toNumberRial(r.amount)')
  const claimAt = body.indexOf('storeCreditRedemption.updateMany')
  const adjustAt = body.indexOf('adjustStoreCreditLineageUsage(client')
  assert.ok(restoreAt > 0, 'مبلغ برگشتی REWARD در reverseInvoiceRedemptions تعریف نشده')
  assert.ok(restoreAt < claimAt && claimAt < adjustAt, 'ترتیب: محاسبه پیش از claim و تغییر مصرف باشد')
  assert.ok(body.includes('amountDelta: -restoreAmt'), 'کم کردن مصرف باید با مبلغ برگشتی باشد، نه کل مصرف')
  assert.ok(body.includes('amount: restoreAmt'), 'جانشین باید با مبلغ برگشتی ساخته شود')
  assert.ok(/StoreCreditStatus\.USED \|\| \(isReward && String\(credit\.status\) === StoreCreditStatus\.CANCELED\)/.test(body), 'بارکد پاداش باطل‌شده باید جانشین بگیرد')
  assert.equal(body.includes('هنوز برگشت خودکار ندارد'), false, 'توقف کلی برگشت REWARD نباید باقی بماند')
}
// تابع سهم برگشتی باید سهم x را از مصرف کم کند (نه کل مصرف را)
{
  const helper = bodyOf(store, /async function rewardRestoreAmount\(/, 2600)
  assert.ok(helper.includes('settledSlices(') && helper.includes('clawbackAmount') && helper.includes('lineageId') && helper.includes('creditReturnAllocation'), 'سهم x در کل lineage و پس از سهم‌های برگشتی تخصیص داده نشد')
}

console.log('reward-guards.unit: PASS')
