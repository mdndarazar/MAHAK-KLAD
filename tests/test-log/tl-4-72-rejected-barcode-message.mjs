/**
 * دفتر آزمون ۴-۷۲ — پیام وقتی بارکد هنگام «ثبت» پذیرفته نشود (هستهٔ `create` در `SalesService.ts`؛ فقط متن).
 *
 *  - بارکدی که در همان درخواست پذیرفته نشد و کسری‌ای که ساخت بی بدهکار ماند ⇐ پیام دربارهٔ همان بارکد، با دلیل خود بارکد
 *    (همان نتیجهٔ امروز)، مبلغی که باید نقد یا کارت گرفت و «هیچ … ثبت نشد»، نه پیام بدهکار. فروش مثل امروز رد می‌شود و
 *    هیچ نوشتنی نمی‌ماند؛ پنل فروش، فاکتور عمده و پرداخت ترکیبی (۴-۶۸) همین.
 *  - فروش بی بارکد با کسری ⇐ همان پیام بدهکار امروز؛ نسیهٔ آگاهانه با بدهکار ⇐ همان ثبت امروز؛ دریافتی کامل ⇐ همان ثبت.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-72-rejected-barcode-message.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-72-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const { toJalaliDate, money } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (v) => Number(v ?? 0)
const userId = seed.user('فروشنده ۴-۷۲')
const categoryId = seed.category('دستهٔ ۴-۷۲')
const V = seed.variant(seed.product('کالای ۴-۷۲', categoryId), 'TL472-V')
sql.prepare('UPDATE "ProductVariant" SET stock=100, salePrice=100000 WHERE id=?').run(V)
const shiftId = seed.insert('Shift', { name: 'شیفت ۴-۷۲', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cashMethod = seed.insert('PaymentMethod', { key: 'TL472-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const cardMethod = seed.insert('PaymentMethod', { key: 'TL472-CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
const buyer = seed.insert('Customer', { code: 'W472', name: 'خریدار عمدهٔ ۴-۷۲', phone: '09121234567', isWholesale: 1 })
const DEBTOR = { firstName: 'مشتری', lastName: 'تستی', phone: '09120000000' }

const resetCodeGate = () => sql.prepare('DELETE FROM "AuthLockout" WHERE gate = ?').run('__credit_code__')
const issue = async (amount, extra = {}) => {
  const safe = await storeCreditService.issueManual({
    amount, multiUse: false, carryRemainder: true, userId, managerPassword: DEFAULT_MANAGER_PASSWORD, ...extra
  })
  return { id: safe.id, code: seed.one('SELECT code FROM "StoreCredit" WHERE id=?', safe.id).code }
}
const line = { variantId: V, qty: 1, unitPrice: 100000, discount: 0, tax: 0 }
/** محمولهٔ پنل فروش: سهم هر بارکد از پیش‌نمایش (requestedAmount) و باقی نقد */
const pos = (credits, cash, extra = {}) => ({
  userId, shiftId, lines: [line],
  payments: cash > 0 ? [{ methodId: cashMethod, amount: cash }] : [],
  storeCredits: credits.map(([code, requestedAmount]) => ({ code, requestedAmount })),
  ...extra
})
const split = (cash, card, codes, extra = {}) => ({
  userId, shiftId, lines: [line],
  payments: [{ methodId: cashMethod, amount: cash, destination: 'CASH' }, { methodId: cardMethod, amount: card, destination: 'CARD' }],
  storeCredits: codes.map((code) => ({ code, requestedAmount: null })),
  splitPayment: true, ...extra
})
/** محمولهٔ صفحهٔ عمده: یک کادر بارکد و یک ردیف پرداخت */
const wholesale = (code, paid, extra = {}) => ({
  userId, shiftId, customerId: buyer, orderType: 'WHOLESALE', issuedAtJalali: toJalaliDate(new Date()), deductInventory: true,
  wholesaleDiscountPercent: null, invoiceDiscount: 0, invoiceTax: 0, serviceCharge: 0, lines: [line],
  remoteCustomer: false, autoCentralWithdraw: false, storeCreditCode: code,
  payments: paid > 0 ? [{ methodId: cashMethod, amount: paid }] : [], ...extra
})
/** هر نوشتنی که یک فروش می‌کند؛ ردِ کامل یعنی همهٔ این‌ها بی‌تغییر */
const snapshot = () => ({
  invoices: seed.count('SaleInvoice'), items: seed.count('SaleInvoiceItem'), payments: seed.count('Payment'),
  redemptions: seed.count('StoreCreditRedemption'), stockMovements: seed.count('StockMovement'), cashMovements: seed.count('CashMovement'),
  stock: n(seed.one('SELECT stock FROM "ProductVariant" WHERE id=?', V).stock),
  credits: seed.rows('SELECT id, usedAmount, status FROM "StoreCredit" ORDER BY id').map((r) => `${r.id}:${n(r.usedAmount)}:${r.status}`).join(',')
})
const failure = async (input) => {
  const before = snapshot()
  let message = null
  await assert.rejects(() => salesService.create(input), (e) => { message = String(e?.message); return true })
  assert.deepEqual(snapshot(), before, 'nothing is written')
  return message
}
const ONE = /^بارکد اعتبار همین الان قابل استفاده نیست: /
const DEBTOR_TEXT = /بدهکار الزامی/

test('owner device test: two POS windows checked the same 40,000 barcode; the first saves, the second gets the barcode\'s own reason, not the debtor message, and nothing is written', async () => {
  const c = await issue(40000)
  await storeCreditService.lookup({ code: c.code, userId })
  await storeCreditService.lookup({ code: c.code, userId })
  const first = await salesService.create(pos([[c.code, 40000]], 60000))
  assert.equal(n(first.storeCreditApplied), 40000)

  const msg = await failure(pos([[c.code, 40000]], 60000))
  assert.match(msg, ONE)
  assert.match(msg, new RegExp(`این اعتبار \\(${c.code}\\) کامل مصرف شده است — آخرین مصرف روی فاکتور شماره`), 'the same reason as the check today')
  assert.match(msg, new RegExp(`\\nآن را بردارید و ${money(40000)} ریال را نقد یا کارت بگیرید\\. هیچ فاکتور، بدهی یا حرکتی ثبت نشد\\.$`))
  assert.doesNotMatch(msg, DEBTOR_TEXT)

  // همان راهی که پیام می‌گوید: بی بارکد و ۱۰۰٬۰۰۰ نقد ⇐ ثبت
  const second = await salesService.create(pos([], 100000))
  assert.equal(n(second.paidTotal), 100000)
})

test('the debtor message for a sale without a barcode stays exactly as today; a deliberate credit sale with a debtor and a rejected barcode is saved as today', async () => {
  const msg = await failure(pos([], 60000))
  assert.equal(msg, `این فروش ${money(40000)} ریال بدهی می‌سازد؛ نام، نام خانوادگی و شماره تلفن بدهکار الزامی است. هیچ فاکتور، بدهی یا حرکتی ثبت نشد.`)

  const spent = await issue(40000)
  await salesService.create(pos([[spent.code, 40000]], 60000))
  const debt = await salesService.create(pos([[spent.code, 40000]], 60000, { debtor: DEBTOR }))
  const inv = seed.one('SELECT paidTotal, grandTotal, debtorFirstName FROM "SaleInvoice" WHERE id=?', debt.id)
  assert.deepEqual([n(inv.grandTotal), n(inv.paidTotal), inv.debtorFirstName], [100000, 60000, 'مشتری'], 'the barcode share became debt, with the debtor, as today')
  assert.deepEqual(debt.storeCreditOutcomes.map((o) => o.status), ['REJECTED'])
})

test('the wholesale page: the same barcode saved in another window ⇒ the barcode message', async () => {
  const c = await issue(30000)
  const first = await salesService.create(wholesale(c.code, 70000))
  assert.equal(n(first.storeCreditApplied), 30000)
  const msg = await failure(wholesale(c.code, 70000))
  assert.match(msg, ONE)
  assert.match(msg, /کامل مصرف شده/)
  assert.match(msg, new RegExp(`آن را بردارید و ${money(30000)} ریال را نقد یا کارت بگیرید\\. هیچ فاکتور، بدهی یا حرکتی ثبت نشد\\.$`))
  assert.doesNotMatch(msg, DEBTOR_TEXT)
})

test('cash + card + barcode (4-68): a rejected barcode ⇒ the barcode message; short without a rejection ⇒ the 4-68 total message, without a barcode part', async () => {
  const spent = await issue(40000)
  await salesService.create(pos([[spent.code, 40000]], 60000))
  const msg = await failure(split(30000, 30000, [spent.code]))
  assert.match(msg, ONE)
  assert.match(msg, /کامل مصرف شده/)
  assert.match(msg, new RegExp(`آن را بردارید و ${money(40000)} ریال را نقد یا کارت بگیرید\\. هیچ فاکتور، پرداخت یا مصرف بارکدی ثبت نشد\\.$`))

  const small = await issue(20000)
  const short = await failure(split(30000, 30000, [small.code]))
  assert.equal(short, `جمع نقد، کارت و بارکد اعتبار ${money(20000)} ریال از مبلغ فاکتور کمتر است. برای ثبت نسیه/پرداخت جزئی باید آن گزینه را صریح انتخاب کنید. هیچ فاکتور، پرداخت یا مصرف بارکدی ثبت نشد.`)
  assert.equal(n(seed.one('SELECT usedAmount FROM "StoreCredit" WHERE id=?', small.id).usedAmount), 0, 'the barcode spend was rolled back too')
})

test('two rejected barcodes ⇒ both reasons and «آن‌ها»; a rejected barcode while the cash covers everything ⇒ saved as today', async () => {
  const a = await issue(30000)
  const b = await issue(30000)
  await salesService.create(pos([[a.code, 30000]], 70000))
  await salesService.create(pos([[b.code, 30000]], 70000))
  const msg = await failure(pos([[a.code, 30000], [b.code, 30000]], 40000))
  assert.match(msg, /^این بارکدهای اعتبار همین الان قابل استفاده نیست: /)
  assert.equal((msg.match(/کامل مصرف شده/g) ?? []).length, 2)
  assert.match(msg, new RegExp(`\\nآن‌ها را بردارید و ${money(60000)} ریال را نقد یا کارت بگیرید\\.`))

  const saved = await salesService.create(pos([[a.code, 30000]], 100000))
  assert.equal(n(saved.paidTotal), 100000)
  assert.deepEqual(saved.storeCreditOutcomes.map((o) => o.status), ['REJECTED'])
})

test('while the credit-code entry is closed (4-69), a sale counting on a good barcode gets that reason with the amount to take', async () => {
  resetCodeGate()
  for (const fake of ['ZQ7X2K9M', 'ZQ7X2K9N', 'ZQ7X2K9P']) await assert.rejects(storeCreditService.lookup({ code: fake, userId }))
  const good = await issue(40000)
  const msg = await failure(pos([[good.code, 40000]], 60000))
  assert.match(msg, ONE)
  assert.match(msg, /ورود کد اعتبار بسته است/)
  assert.match(msg, new RegExp(`آن را بردارید و ${money(40000)} ریال را نقد یا کارت بگیرید\\.`))
  resetCodeGate()
  const ok = await salesService.create(pos([[good.code, 40000]], 60000))
  assert.equal(n(ok.storeCreditApplied), 40000, 'after the lock the same barcode works')
})
