/**
 * دفتر آزمون ۴-۸۸ — پر شدن خودکار نام با تلفن، خط زرد مانده، «سقف نسیه» فقط‌هشدار.
 *
 *  - تلفن کامل (۸ رقم) ⇐ «آخرین نام و ماندهٔ این شماره» از همان مسیر پولِ
 *    صورت‌حساب ۴-۸۷ می‌آید: جمع خط زرد ⇐ تب نسیه ⇐ صورت‌حساب، یک عدد.
 *  - نام = آخرین فاکتورِ همین شماره که نام دارد؛ شمارهٔ تازه/نیمه‌کاره ⇐ هیچ.
 *  - «سقف نسیه» پیش‌فرض خاموش (۰)؛ فقط‌هشدار: متن درست با هر دو عدد و
 *    بدون هیچ توقفی (هیچ‌جا در سرور اشاره‌ای به سقف نیست ⇒ فروش ثبت می‌شود).
 *  - خط زرد بدون قفل «نسیه» (تصویب مالک TL-D30)؛ «کلیک ⇐ صورت‌حساب» همچنان
 *    پشت `assertSalesCreditRead`.
 *  - کادرِ پر دست نمی‌خورد (guard در هر دو پنل)؛ پول پیش و پسِ پرسش یکی.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-88-debtor-autofill.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-88-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { debtorStatementService } = await import('../../src/main/services/DebtorStatementService.ts')
const {
  debtCapWarningText,
  debtSummaryLineText,
  parseSaleDefaults,
  DEFAULT_SALE_DEFAULTS
} = await import('../../src/shared/receipt.ts')
const { money, jalaliToday, toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('فروشنده ۴-۸۸')
const today = toJalaliDate(new Date())
const shiftId = seed.insert('Shift', { name: 'شیفت ۴-۸۸', number: 1, dayJalali: today, openedAt: Date.now() - 3_600_000, userId })
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const cat = seed.category('کالای ۴-۸۸')
let seq = 0

/** فاکتور با تلفنِ همان شماره (هر شکلی) و نامِ دلخواه */
const debt = async (price, phoneForm, firstName, lastName, paid = 0) => {
  const vid = seed.variant(seed.product(`کالای ۴-۸۸ ${++seq}`, cat), `کالای ۴-۸۸ ${seq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ? WHERE id = ?').run(price, vid)
  const inv = await salesService.create({
    userId,
    shiftId,
    debtor: { firstName, lastName, phone: phoneForm },
    lines: [{ variantId: vid, qty: 1, unitPrice: price, discount: 0, tax: 0 }],
    payments: paid ? [{ methodId: cash, amount: paid, destination: 'CASH' }] : [],
    allowPartial: true,
    saleRequestIdempotencyKey: `tl-4-88-${seq}`
  })
  return Number(inv.id)
}

test('summary: last name of this phone + open stats with the exact statement numbers (owner device test)', async () => {
  // قدیمی‌ترین: تسویه‌شده با نام اولیه
  await debt(500_000, '09123456789', 'نام', 'قدیمی', 500_000)
  // وسط: باز با چک در جریان
  const mid = await debt(800_000, '9123456789', 'نام', 'قدیمی')
  await salesService.addPayment({ userId, invoiceId: mid, kind: 'CHEQUE', amount: 300_000, chequeNo: 'CH-88-M', dueDateJalali: jalaliToday() })
  // تازه‌ترین: همان شماره، نام جدید (آخرین فاکتور برندهٔ نام است)
  const last = await debt(600_000, '+989123456789', 'آخرین', 'نام')

  const s = await debtorStatementService.summary({ phone: '09123456789' })
  assert.equal(s.found, true)
  assert.equal(s.firstName, 'آخرین', 'نام = آخرین فاکتورِ همین شماره')
  assert.equal(s.lastName, 'نام')
  assert.equal(s.name, 'آخرین نام')
  assert.equal(s.openCount, 2, 'تسویه‌شده باز نیست')
  assert.equal(s.pendingChequeTotal, 300_000, 'چک در جریان از مانده جداست')

  // جمع خط زرد ⇐ صورت‌حساب ⇐ تب نسیه — یک عدد، هر سه‌جا
  const st = await debtorStatementService.statement({ phone: '09123456789' })
  assert.equal(s.totalRemaining, st.totalRemaining, 'خط زرد ⇐ صورت‌حساب، مو‌به‌مو')
  assert.equal(s.openCount, st.openCount)
  assert.equal(s.pendingChequeTotal, st.pendingChequeTotal)
  assert.equal(s.totalRemaining, 800_000 + 600_000)
  const rows = await salesService.creditList({ fromJalali: '1350/01/01', toJalali: jalaliToday(), includeSettled: false })
  const mine = rows.rows.filter((r) => [mid, last].includes(Number(r.id)))
  assert.equal(
    s.totalRemaining,
    mine.reduce((a, r) => a + r.remaining, 0),
    'خط زرد ⇐ جمع همان ردیف‌ها در تب نسیه'
  )

  // شمارهٔ تازه و نیمه‌کاره ⇐ هیچ
  const fresh = await debtorStatementService.summary({ phone: '09120001122' })
  assert.equal(fresh.found, false)
  assert.equal(fresh.openCount, 0)
  assert.equal(fresh.totalRemaining, 0)
  const half = await debtorStatementService.summary({ phone: '0912' })
  assert.equal(half.found, false, 'شمارهٔ نیمه‌کاره هیچ نمی‌آورد')
})

test('money untouched: reading the summary changes no invoice number (owner: «عددهای فروش پیش و پس یکی»)', async () => {
  const rowsBefore = await salesService.creditList({ fromJalali: '1350/01/01', toJalali: jalaliToday(), includeSettled: true })
  await debtorStatementService.summary({ phone: '09123456789' })
  await debtorStatementService.summary({ phone: '9123456789' })
  const rowsAfter = await salesService.creditList({ fromJalali: '1350/01/01', toJalali: jalaliToday(), includeSettled: true })
  assert.deepEqual(
    rowsAfter.rows.map((r) => [r.id, r.remaining, r.pendingChequeTotal]),
    rowsBefore.rows.map((r) => [r.id, r.remaining, r.pendingChequeTotal]),
    'پرسشِ خط زرد هیچ پولی عوض نمی‌کند'
  )
})

test('yellow-line text: count + remaining, cheques separate; nothing when no open invoice', () => {
  const line = debtSummaryLineText({ openCount: 2, totalRemaining: 1_200_000, pendingChequeTotal: 300_000 })
  assert.ok(line.includes('۲ فاکتور باز'), 'شمار فاکتورهای باز با اعداد فارسی')
  assert.ok(line.includes(money(1_200_000)), 'ماندهٔ درست')
  assert.ok(line.includes('چک در جریان') && line.includes(money(300_000)), 'چک در جریان جدا نشان داده می‌شود')
  assert.equal(debtSummaryLineText({ openCount: 0, totalRemaining: 0, pendingChequeTotal: 0 }), null, 'شمارهٔ تازه ⇐ هیچ')
  assert.equal(debtSummaryLineText({ openCount: 0, totalRemaining: 900_000, pendingChequeTotal: 0 }), null, 'بدون فاکتور باز خطی نیست')
})

test('cap warning: empty cap off; 4M + 1.8M over 5M warns with both numbers; at/below cap silent', () => {
  assert.equal(DEFAULT_SALE_DEFAULTS.debtCapRial, 0, 'پیش‌فرض خالی = خاموش')
  assert.equal(parseSaleDefaults({}).debtCapRial, 0, 'بدون کلید ⇐ خاموش')
  assert.equal(parseSaleDefaults({ debtCapRial: 'خراب' }).debtCapRial, 0, 'مقدار خراب ⇐ خاموش')
  assert.equal(parseSaleDefaults({ debtCapRial: 5_000_000 }).debtCapRial, 5_000_000)

  assert.equal(debtCapWarningText({ capRial: 0, prevRemaining: 4_000_000, invoiceCredit: 1_800_000 }), null, 'سقف خاموش ⇐ بدون هشدار')
  const warn = debtCapWarningText({ capRial: 5_000_000, prevRemaining: 4_000_000, invoiceCredit: 1_800_000 })
  assert.ok(warn, 'سقف ۵٬۰۰۰٬۰۰۰، ماندهٔ قبلی ۴٬۰۰۰٬۰۰۰ و نسیهٔ ۱٬۸۰۰٬۰۰۰ ⇐ هشدار')
  assert.ok(warn.includes(money(5_800_000)), 'جمع درست: ۵٬۸۰۰٬۰۰۰')
  assert.ok(warn.includes(money(5_000_000)) && warn.includes('بیش از سقف'), 'خودِ سقف در متن هست')
  assert.equal(debtCapWarningText({ capRial: 5_000_000, prevRemaining: 4_000_000, invoiceCredit: 1_000_000 }), null, 'دقیقاً سقف ⇐ بی‌صدا')
  assert.equal(debtCapWarningText({ capRial: 5_000_000, prevRemaining: 0, invoiceCredit: 0 }), null, 'نسیه‌ای در کار نیست ⇐ بی‌صدا')
})

test('wiring: line ungated + click gated; both panels share the helpers; cap field exists; server never sees the cap', () => {
  const channels = readFileSync(join(ROOT, 'src/shared/ipc.ts'), 'utf8')
  assert.ok(channels.includes("debtorSummary: 'sale:debtor:summary'"), 'کانال تازه هست')

  const ipc = readFileSync(join(ROOT, 'src/main/ipc/index.ts'), 'utf8')
  const grab = (marker) => {
    const at = ipc.indexOf(marker)
    assert.ok(at > 0, `${marker} در ipc/index.ts هست`)
    const end = ipc.indexOf('handle(', at + 10)
    return ipc.slice(at, end > 0 ? end : at + 600)
  }
  const summary = grab('handle(IPC.debtorSummary')
  assert.ok(!/assertSalesCreditRead\(/.test(summary), 'خط زرد بدون قفل «نسیه» (تصویب مالک TL-D30)')
  const stmt = grab('handle(IPC.debtorStatement')
  assert.match(stmt, /assertSalesCreditRead\(/, '«کلیک ⇐ صورت‌حساب» همچنان پشت قفل «نسیه»')

  // پیاده‌سازی یک‌جا در کامپوننت مشترک هر دو پنل («فروش تکی و عمده یکسان»)
  const hint = readFileSync(join(ROOT, 'src/renderer/src/components/DebtorPhoneHint.tsx'), 'utf8')
  assert.ok(hint.includes('CH.debtorSummary'), 'پرسش خط زرد در کامپوننت مشترک')
  assert.ok(hint.includes('debtSummaryLineText') && hint.includes('debtCapWarningText'), 'متن‌های مشترک از @shared/receipt')
  assert.ok(hint.includes('<DebtorStatement') && hint.includes('setStmtPhone(phone.trim())'), 'کلیک ⇐ صورت‌حساب با همان شماره')
  assert.ok(hint.includes('if (first || last) return'), 'کادرِ پر دست نمی‌خورد (فقط وقتی هر دو خالی‌اند پر می‌شود)')
  assert.ok(hint.includes('DebtorStatementSummary') && hint.includes('350'), 'تأخیر کوتاه روی هر رقم تایپی')

  for (const page of ['src/renderer/src/pages/Pos.tsx', 'src/renderer/src/pages/SalesInvoice.tsx']) {
    const src = readFileSync(join(ROOT, page), 'utf8')
    assert.ok(src.includes('<DebtorPhoneHint'), `${page}: خط زرد با کامپوننت مشترک وصل است`)
    assert.ok(src.includes('capRial={settings.sale.debtCapRial ?? 0}'), `${page}: سقف نسیه از تنظیمات فروش`)
    assert.ok(src.includes('invoiceCredit={'), `${page}: نسیهٔ همین فاکتور به کامپوننت می‌رود`)
    assert.ok(src.includes('setDebtorFirst(f)'), `${page}: پر کردن کادرهای نام`)
  }

  const settings = readFileSync(join(ROOT, 'src/renderer/src/pages/Settings.tsx'), 'utf8')
  assert.ok(settings.includes('سقف نسیه'), 'فیلد «سقف نسیه» در تنظیمات فروش')
  assert.ok(settings.includes('debtCapRial'), 'کلید فرم وصل است')

  const receipt = readFileSync(join(ROOT, 'src/shared/receipt.ts'), 'utf8')
  assert.ok(receipt.includes('debtCapRial: 0'), 'پیش‌فرض خالی در SaleDefaults')
  assert.ok(receipt.includes('export function debtSummaryLineText') && receipt.includes('export function debtCapWarningText'))

  const comp = readFileSync(join(ROOT, 'src/renderer/src/components/DebtorStatement.tsx'), 'utf8')
  assert.ok(comp.includes('phone,'), 'کامپوننت صورت‌حساب بذرِ تلفن را می‌پذیرد')
  assert.ok(comp.includes('phone: phone ?? undefined'), 'بذرِ تلفن به سرور می‌رود')

  // «هشدار، نه دیوار»: هیچ‌کدام از فایل‌های سرور به سقف اشاره ندارند ⇒ فروش همیشه ثبت می‌شود
  const serverFiles = [
    'src/main/services/SalesService.ts',
    'src/main/ipc/index.ts',
    'src/main/services/DebtorStatementService.ts'
  ]
  for (const f of serverFiles) {
    const src = readFileSync(join(ROOT, f), 'utf8')
    assert.ok(!src.includes('debtCapRial'), `${f} از سقف خبر ندارد؛ سقف فقط‌هشدار است`)
  }
})
