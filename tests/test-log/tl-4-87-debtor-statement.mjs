/**
 * دفتر آزمون ۴-۸۷ — صورت‌حساب بدهکار (فقط خواندنی).
 *
 *  - دکمهٔ «صورت‌حساب» کنار ردیف فهرست نسیه (و دکمهٔ پنجرهٔ «پرداختی‌ها / اقساط»)
 *    همهٔ فاکتورهای همان بدهکار را یک‌جا می‌آورد: سه شکل مختلف یک شماره
 *    (`0912…`، `912…`، `+98912…`) با `phoneTail` یکی‌اند؛ فاکتورِ بی‌تلفنِ
 *    دادهٔ قدیمی با نام کامل می‌آید؛ فاکتورِ همان‌نام با شمارهٔ دیگر نمی‌آید.
 *  - جمع صورت‌حساب ⇐ دقیقاً برابر تب «نسیه» (`salesService.creditList`)؛ ماندهٔ
 *    هر فاکتور و سنجش چک از همان `salesService.payments` پنجرهٔ پرداختی‌ها.
 *  - چک در جریان از مانده کم نمی‌شود؛ چک برگشتی جزو پرداختی نیست.
 *  - پرداخت تازه ⇐ صورت‌حساب تازه (همان عدد پنجرهٔ پرداختی‌ها).
 *  - تیک «تسویه‌شده‌ها هم بیایند»؛ سیم‌کشی قفل «نسیه» روی هر دو کانال IPC؛
 *    کاغذ حرارتی عنوان «صورت‌حساب بدهکار» با نام فروشگاه و تاریخ چاپ دارد.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-87-debtor-statement.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-87-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { debtorStatementService } = await import('../../src/main/services/DebtorStatementService.ts')
const { debtorStatementReceiptHtml } = await import('../../src/main/print/templates.ts')
const { toJalaliDate, jalaliToday, money, faDigits } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('فروشنده ۴-۸۷')
const today = toJalaliDate(new Date())
const shiftId = seed.insert('Shift', { name: 'شیفت ۴-۸۷', number: 1, dayJalali: today, openedAt: Date.now() - 3_600_000, userId })
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const cat = seed.category('کالای ۴-۸۷')
let seq = 0

/** فاکتور نسیه با تلفنِ همان بدهکار در یکی از سه شکلِ رایج */
const debt = async (price, phoneForm, paid = 0) => {
  const vid = seed.variant(seed.product(`کالای ۴-۸۷ ${++seq}`, cat), `کالای ۴-۸۷ ${seq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ? WHERE id = ?').run(price, vid)
  const inv = await salesService.create({
    userId,
    shiftId,
    debtor: { firstName: 'بدهکار', lastName: 'صورت', phone: phoneForm },
    lines: [{ variantId: vid, qty: 1, unitPrice: price, discount: 0, tax: 0 }],
    payments: paid ? [{ methodId: cash, amount: paid, destination: 'CASH' }] : [],
    allowPartial: true,
    saleRequestIdempotencyKey: `tl-4-87-${seq}`
  })
  return Number(inv.id)
}

const tabRows = async () => {
  const res = await salesService.creditList({ fromJalali: '1350/01/01', toJalali: jalaliToday(), includeSettled: false })
  return res.rows
}

let A = 0
let B = 0
let C = 0
let totalAfterABC = 0

test('three phone forms + one in-circulation cheque + one bounced ⇒ one statement, sums equal to the نسیه tab (owner device test)', async () => {
  A = await debt(1_000_000, '09123456789')
  B = await debt(800_000, '9123456789')
  await salesService.addPayment({ userId, invoiceId: B, kind: 'CHEQUE', amount: 300_000, chequeNo: 'CH-87-B', dueDateJalali: jalaliToday() })
  C = await debt(600_000, '+989123456789', 200_000)
  await salesService.addPayment({ userId, invoiceId: C, kind: 'CHEQUE', amount: 100_000, chequeNo: 'CH-87-C', dueDateJalali: jalaliToday() })
  sql.prepare('UPDATE "Payment" SET chequeStatus = ? WHERE invoiceId = ? AND kind = ?').run('BOUNCED', C, 'CHEQUE')

  const st = await debtorStatementService.statement({ invoiceId: A })
  assert.equal(st.invoiceCount, 3, 'سه شکل تلفن ⇒ یک بدهکار، سه فاکتور')
  assert.equal(st.openCount, 3)
  assert.deepEqual(st.invoices.map((i) => i.invoiceId).sort((a, b) => a - b), [A, B, C].sort((a, b) => a - b))
  assert.equal(st.totalRemaining, 1_000_000 + 800_000 + 400_000, 'مانده: چک در جریان کم نمی‌شود، برگشتی پول نیست')
  assert.equal(st.pendingChequeTotal, 300_000, 'فقط چکِ در جریان؛ برگشتی در جریان نیست')
  const b = st.invoices.find((i) => i.invoiceId === B)
  assert.equal(b.remaining, 800_000)
  assert.equal(b.pendingChequeTotal, 300_000)
  const c = st.invoices.find((i) => i.invoiceId === C)
  assert.equal(c.paidTotal, 200_000, 'چک برگشتی جزو پرداختی نیست')
  assert.equal(c.remaining, 400_000)
  const bounced = c.payments.find((p) => p.chequeStatus === 'BOUNCED')
  assert.ok(bounced, 'ردیف چک برگشتی با وضعیتش در صورت‌حساب هست')
  assert.equal(bounced.counted, false)

  // جمع صورت‌حساب ⇐ همان تب نسیه (پولِ دو جا هرگز دو عدد نیست)
  const rows = await tabRows()
  const mine = rows.filter((r) => [A, B, C].includes(Number(r.id)))
  assert.equal(mine.length, 3, 'سه فاکتور در تب نسیه هم هست')
  assert.equal(
    st.totalRemaining,
    mine.reduce((s, r) => s + r.remaining, 0),
    'جمع صورت‌حساب ⇐ جمع همان ردیف‌ها در تب نسیه'
  )
  for (const inv of st.invoices) {
    const row = mine.find((r) => Number(r.id) === inv.invoiceId)
    assert.equal(inv.remaining, row.remaining, `مانده فاکتور ${inv.receiptNo} در دو جا یکی است`)
    assert.equal(inv.pendingChequeTotal, row.pendingChequeTotal, `چک در جریان فاکتور ${inv.receiptNo} یکی است`)
  }
  totalAfterABC = st.totalRemaining
})

test('phone-less invoice joins by full name; same name with another phone stays out; settled one needs the tick', async () => {
  const D = await debt(500_000, '09123456789')
  sql.prepare('UPDATE "SaleInvoice" SET debtorPhone = NULL WHERE id = ?').run(D) // دادهٔ قدیمی: بی‌تلفن
  const F = await debt(700_000, '09129998877') // همان‌نام، شمارهٔ دیگر ⇒ صورت‌حساب دیگر
  const E = await debt(300_000, '09123456789')
  await salesService.addPayment({ userId, invoiceId: E, methodId: cash, amount: 300_000, destination: 'CASH' })

  const st = await debtorStatementService.statement({ invoiceId: A })
  assert.deepEqual(st.invoices.map((i) => i.invoiceId).sort((a, b) => a - b), [A, B, C, D].sort((a, b) => a - b),
    'بی‌تلفن با نام کامل آمد؛ شمارهٔ دیگر نیامد؛ تسویه‌شده با تیک نیامد')
  assert.equal(st.invoiceCount, 4)
  assert.equal(st.totalRemaining, totalAfterABC + 500_000)
  assert.equal(st.openCount, 4)
  assert.ok(!st.invoices.some((i) => i.invoiceId === F))
  assert.ok(!st.invoices.some((i) => i.invoiceId === E))

  const withSettled = await debtorStatementService.statement({ invoiceId: A, includeSettled: true })
  const e = withSettled.invoices.find((i) => i.invoiceId === E)
  assert.ok(e, 'تیک «تسویه‌شده‌ها هم بیایند» فاکتور تسویه‌شده را می‌آورد')
  assert.equal(e.settled, true)
  assert.equal(withSettled.invoiceCount, 5)
  assert.equal(withSettled.totalRemaining, st.totalRemaining, 'تسویه‌شده مانده‌ای ندارد؛ جمع کل عوض نمی‌شود')
})

test('a new payment refreshes the statement with the same numbers as the payments window', async () => {
  await salesService.addPayment({ userId, invoiceId: A, methodId: cash, amount: 400_000, destination: 'CASH' })
  const st = await debtorStatementService.statement({ invoiceId: A })
  const a = st.invoices.find((i) => i.invoiceId === A)
  assert.equal(a.remaining, 600_000, 'مانده فاکتور آن‌جا همان عدد پنجرهٔ پرداختی‌هاست')
  const win = await salesService.payments({ invoiceId: A })
  assert.equal(a.remaining, win.remaining, 'صورت‌حساب ⇐ پنجرهٔ پرداختی‌ها، مو‌به‌مو')
  assert.equal(st.totalRemaining, totalAfterABC + 500_000 - 400_000)
  const rows = await tabRows()
  const mine = rows.filter((r) => st.invoices.some((i) => i.invoiceId === Number(r.id)))
  assert.equal(
    st.totalRemaining,
    mine.reduce((s, r) => s + r.remaining, 0),
    'بعد از پرداخت تازه هم جمع ⇐ تب نسیه'
  )
})

test('paper: thermal statement carries the title, shop name, print date and the same totals', async () => {
  const st = await debtorStatementService.statement({ invoiceId: A })
  const html = debtorStatementReceiptHtml({ ...st, shopName: 'فروشگاه آزمون ۴-۸۷', printedJalali: today, printedTime: '12:30' })
  assert.ok(html.includes('صورت‌حساب بدهکار'), 'عنوان سند')
  assert.ok(html.includes('فروشگاه آزمون ۴-۸۷'), 'نام فروشگاه')
  assert.ok(html.includes(faDigits(today)) && html.includes(faDigits('12:30')), 'تاریخ و ساعت چاپ')
  assert.ok(html.includes(money(st.totalRemaining)), 'ماندهٔ کل همان عدد صفحه')
  assert.ok(html.includes('چک در جریان'), 'بند چک در جریان')
  assert.ok(html.includes('بدهکار') && html.includes('صورت'), 'نام بدهکار')
})

test('wiring: both IPC channels behind the «نسیه» lock, buttons in both windows, print path exists', () => {
  const ipc = readFileSync(join(ROOT, 'src/main/ipc/index.ts'), 'utf8')
  const grab = (marker) => {
    const at = ipc.indexOf(marker)
    assert.ok(at > 0, `${marker} در ipc/index.ts هست`)
    const end = ipc.indexOf('handle(', at + 10)
    return ipc.slice(at, end > 0 ? end : at + 600)
  }
  const stmt = grab('handle(IPC.debtorStatement')
  assert.match(stmt, /assertSalesCreditRead\(/, 'صورت‌حساب پشت قفل «نسیه» است')
  assert.ok(!/PANEL_KEYS\./.test(stmt), 'قفل تازه‌ای ساخته نشده')
  const print = grab('handle(IPC.printDebtorStatement')
  assert.match(print, /assertSalesCreditRead\(/, 'چاپ حرارتی هم پشت قفل «نسیه»')

  const channels = readFileSync(join(ROOT, 'src/shared/ipc.ts'), 'utf8')
  assert.ok(channels.includes("debtorStatement: 'sale:debtor:statement'"))
  assert.ok(channels.includes("printDebtorStatement: 'print:debtorStatement'"))

  const page = readFileSync(join(ROOT, 'src/renderer/src/pages/SalesReports.tsx'), 'utf8')
  assert.ok(page.includes('onStatement={setStatementFor}'), 'دکمهٔ ردیف فهرست نسیه وصل است')
  assert.match(page, /onClick=\{\(\) => onStatement\(r\.id\)\}/, 'دکمهٔ «صورت‌حساب» کنار «ثبت پرداختی»')
  assert.ok(page.includes('<DebtorStatement'), 'صفحه صورت‌حساب را رندر می‌کند')

  const modal = readFileSync(join(ROOT, 'src/renderer/src/components/InvoicePaymentsModal.tsx'), 'utf8')
  assert.ok(modal.includes('صورت‌حساب بدهکار'), 'دکمهٔ پنجرهٔ پرداختی‌ها')
  assert.ok(modal.includes('<DebtorStatement'), 'پنجرهٔ پرداختی‌ها صورت‌حساب را رندر می‌کند')

  const comp = join(ROOT, 'src/renderer/src/components/DebtorStatement.tsx')
  assert.ok(existsSync(comp), 'کامپوننت صورت‌حساب هست')
  const compSrc = readFileSync(comp, 'utf8')
  for (const t of ['صورت‌حساب جمع تسویه‌شده‌ها هم بیایند', 'چاپ حرارتی', 'چاپ A4', 'خروجی اکسل', 'ثبت پرداختی'])
    assert.ok(compSrc.includes(t), t)
  assert.ok(compSrc.includes('CH.debtorStatement') && compSrc.includes('CH.printDebtorStatement'))

  const printSvc = readFileSync(join(ROOT, 'src/main/services/PrintService.ts'), 'utf8')
  assert.ok(printSvc.includes('async printDebtorStatement') && printSvc.includes('debtorStatementHtml'))
  const tpl = readFileSync(join(ROOT, 'src/main/print/templates.ts'), 'utf8')
  assert.ok(tpl.includes('export function debtorStatementReceiptHtml'))
})
