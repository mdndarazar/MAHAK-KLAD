/**
 * دفتر آزمون ۴-۹۳ — کاغذ «مثل فاکتور» برای سند اعتبار (همان کاغذ، قلم، چاپگر، روش چاپ و برش فاکتور).
 *
 *  - «مثل فاکتور»: عرض، حاشیه و قلم برگه از قالب فاکتور فروش تکی (`receiptPageSpec(tpl, 'RETAIL')`)؛ ارتفاع مثل فاکتور
 *    (خودکار ⇐ اندازه‌گیری و اندازهٔ دقیق برگه به چاپگر)؛ چاپگر فاکتور (در پنجرهٔ چاپ هم از پیش انتخاب‌شده)؛ روش خام
 *    فقط روی خودِ چاپگر فاکتور و بی پنجره.
 *  - چاپ گروهی: هر کارت یک برگه و یک job (برش بین کارت‌ها)، بی پنجره؛ شمارنده مثل چاپ تکی؛ پس از خطا بقیه چاپ نمی‌شوند.
 *  - چاپ آزمایشی روی چاپگر همان کاغذ و پیش‌نمایش با عرض و قلم فاکتور؛ هیچ شمارنده‌ای جلو نمی‌رود.
 *  - پیش‌فرض نصب تازه و دستگاهی که تنظیمات اعتبار را ذخیره نکرده (`seed`)؛ کاغذ ذخیره‌شده (A6) همان امروز.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-93-credit-paper-like-invoice.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-93-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
register('../audit-fixes/support/s129-hooks.mjs', import.meta.url)

const mock = await import('../audit-fixes/support/s129-electron-mock.mjs')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { storeCreditService, readCreditSettings } = await import('../../src/main/services/StoreCreditService.ts')
const { printService, creditLikeInvoiceTarget } = await import('../../src/main/services/PrintService.ts')
const { creditSampleHtml, runCreditSamplePrint } = await import('../../src/main/print/sampleCredit.ts')
const { creditLikeInvoiceSpec, creditRenderSpec } = await import('../../src/main/print/creditSpec.ts')
const { seed: appSeed } = await import('../../src/main/db/seed.ts')
const sendRawMod = await import('../../src/main/print/raw/sendRaw.ts')
const { DEFAULT_MANAGER_PASSWORD, SETTING_KEYS, DEFAULT_RECEIPT_TEMPLATE } = await import('../../src/shared/receipt.ts')
const { DEFAULT_CREDIT_SETTINGS, CreditPaper, parseCreditSettings } = await import('../../src/shared/credit.ts')
const { CREDIT_PAPER_OPTIONS, creditPrintSummaryLabel, creditPrintWarnings } = await import('../../src/shared/creditUi.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const LIKE = { ...DEFAULT_CREDIT_SETTINGS, paper: CreditPaper.LIKE_INVOICE }
const pc = (id) => Number(seed.one('SELECT printCount FROM "StoreCredit" WHERE id = ?', id).printCount)
const printedTotal = () => Number(seed.one('SELECT COALESCE(SUM(printCount), 0) AS s FROM "StoreCredit"').s)
const opt = (i = 0) => mock.state.printCalls[i]?.options ?? {}
const useTemplate = (extra = {}) =>
  seed.setting(SETTING_KEYS.receiptTemplate, { ...DEFAULT_RECEIPT_TEMPLATE, printerName: 'Axiom', printMethod: 'CHROMIUM', ...extra })
/** چاپگر فاکتور «Axiom» عمداً پیش‌فرض ویندوز نیست تا مسیر امروز (چاپگر پیش‌فرض) از مسیر تازه جدا دیده شود. */
const resetMock = () => {
  mock.reset()
  mock.state.printers = [
    { name: 'Axiom', displayName: 'Axiom', isDefault: false, status: 0 },
    { name: 'Office', displayName: 'Office', isDefault: true, status: 0 }
  ]
  mock.state.executeJavaScriptOutcome = 500
}
const issue = async () =>
  (await storeCreditService.issueManual({ amount: 500_000, multiUse: false, carryRemainder: true, restrictScope: 'ALL', managerPassword: DEFAULT_MANAGER_PASSWORD })).id
/** PowerShell ساختگی مسیر خام (همان الگوی fix-s222-print-phase5-raw): بایت‌های job را نگه می‌دارد. */
function fakePowershell() {
  const calls = []
  const impl = (file, args) => {
    const recorder = { file, args, bytes: null }
    calls.push(recorder)
    const child = new EventEmitter()
    child.stderr = new EventEmitter()
    try {
      recorder.bytes = readFileSync(args[args.lastIndexOf('-File') + 1])
    } catch (err) {
      recorder.readError = String(err?.message ?? err)
    }
    setImmediate(() => child.emit('close', 0))
    return child
  }
  impl.calls = calls
  return impl
}

test('پیش‌فرض نصب تازه: seed کاغذ «مثل فاکتور» می‌گذارد؛ کاغذ ذخیره‌شده دست نمی‌خورد', async () => {
  sql.prepare('DELETE FROM "Setting" WHERE key = ?').run(SETTING_KEYS.creditSettings)
  assert.equal((await readCreditSettings()).paper, 'A6', 'بی رکورد و بی seed ⇐ همان پیش‌فرض کد (آزمون‌ها و ابزارها)')
  await appSeed()
  const row = seed.one('SELECT value FROM "Setting" WHERE key = ?', SETTING_KEYS.creditSettings)
  assert.deepEqual(JSON.parse(row.value), { paper: 'LIKE_INVOICE' })
  const s = await readCreditSettings()
  assert.equal(s.paper, 'LIKE_INVOICE')
  assert.equal(s.printFontPx, DEFAULT_CREDIT_SETTINGS.printFontPx, 'بقیهٔ فیلدها همان پیش‌فرض کد')
  seed.creditSettings({ ...DEFAULT_CREDIT_SETTINGS, paper: 'A6' })
  await appSeed()
  assert.equal((await readCreditSettings()).paper, 'A6', 'کاغذ ذخیره‌شده (A6) پس از seed همان می‌ماند')
  assert.equal(DEFAULT_CREDIT_SETTINGS.paper, 'A6')
})

test('مشخصات «مثل فاکتور»: عرض، حاشیه و قلم از قالب فاکتور؛ ارتفاع مثل فاکتور؛ A6 همان امروز', () => {
  assert.equal(CREDIT_PAPER_OPTIONS[0].value, 'LIKE_INVOICE')
  assert.match(CREDIT_PAPER_OPTIONS[0].label, /مثل فاکتور/)
  assert.equal(parseCreditSettings(JSON.stringify({ paper: 'like_invoice' })).paper, 'LIKE_INVOICE')
  assert.equal(creditLikeInvoiceSpec({ ...DEFAULT_CREDIT_SETTINGS }, DEFAULT_RECEIPT_TEMPLATE), null, 'A6 ⇐ همان مسیر امروز')
  const s = creditLikeInvoiceSpec(LIKE, DEFAULT_RECEIPT_TEMPLATE)
  assert.deepEqual(
    [s.widthMm, s.heightMm, s.likeInvoice, s.layout.fontPx, s.layout.marginXMm, s.layout.marginYMm, s.layout.isLegacy],
    [80, null, true, 12, 4, 6, false]
  )
  const s58 = creditLikeInvoiceSpec(LIKE, { ...DEFAULT_RECEIPT_TEMPLATE, sheetWidthMm: 58, paperWidthMm: 48 })
  assert.deepEqual([s58.widthMm, s58.layout.fontPx], [58, 10], 'رول ۵۸: عرض و قلم همان فاکتور ۵۸')
  assert.equal(creditLikeInvoiceSpec(LIKE, { ...DEFAULT_RECEIPT_TEMPLATE, sheetHeightMm: 140 }).heightMm, 140, 'فاکتور با ارتفاع ثابت ⇐ همان ارتفاع')
  const legacyLike = creditLikeInvoiceSpec(LIKE, { ...DEFAULT_RECEIPT_TEMPLATE, fontSizePx: 11, marginYMm: 5 })
  assert.deepEqual([legacyLike.layout.fontPx, legacyLike.layout.marginYMm, legacyLike.layout.isLegacy], [11, 5, false], 'حتی با عددهای سند قدیمی ⇐ CSS حساب‌شده (حاشیه درون عرض کاغذ)')
  const a6 = creditRenderSpec(DEFAULT_CREDIT_SETTINGS)
  assert.deepEqual([a6.widthMm, a6.heightMm, a6.layout.isLegacy, a6.likeInvoice], [105, 148, true, undefined])
  assert.match(creditPrintSummaryLabel(LIKE), /قالب فاکتور چاپی/)
  assert.deepEqual(creditPrintWarnings({ ...LIKE, printFontPx: 16, printMarginXMm: 10 }), [], 'قلم و حاشیهٔ کارت برای «مثل فاکتور» به کار نمی‌رود')
  assert.ok(creditPrintWarnings({ ...DEFAULT_CREDIT_SETTINGS, paper: 'T58', printFontPx: 14 }).length > 0)
})

test('برگهٔ «مثل فاکتور»: عرض ۸۰، حاشیه ۶×۴، قلم ۱۲ و @page بی اندازه؛ A6 ذخیره‌شده بایت‌به‌بایت همان امروز', async () => {
  useTemplate()
  const id = await issue()
  seed.creditSettings(LIKE)
  const html = await printService.creditHtml(id)
  assert.match(html, /@page \{ margin: 0; \}/)
  assert.match(html, /body \{[^}]*width:80mm;[^}]*padding:6mm 4mm;[^}]*font-size:12px;[^}]*box-sizing:border-box;/)
  useTemplate({ sheetWidthMm: 58, paperWidthMm: 48 })
  resetMock()
  const pdf = await printService.creditPdf({ id, ask: false, reveal: false, markPrinted: false })
  assert.equal(pdf.saved, true)
  assert.equal(Math.round(Number(mock.state.pdfCalls[0]?.options?.pageSize?.width) * 25.4), 58, 'PDF «مثل فاکتور» با عرض همان فاکتور ۵۸')
  useTemplate()
  seed.creditSettings(DEFAULT_CREDIT_SETTINGS)
  const a6 = await printService.creditHtml(id)
  assert.ok(a6.includes('@page { size: 105mm 148mm; margin: 0; }'))
  assert.ok(a6.includes('padding:5mm 4mm; font-size:11px;'))
})

test('چاپ تکی «مثل فاکتور»: چاپگر فاکتور (در پنجره از پیش انتخاب‌شده)، اندازهٔ دقیق برگه و شمارنده؛ A6 همان چاپگر پیش‌فرض', async () => {
  useTemplate()
  const id = await issue()
  seed.creditSettings(LIKE)
  resetMock()
  await printService.printCredit({ id, silent: false, markPrinted: true })
  assert.equal(mock.state.printCalls.length, 1)
  assert.deepEqual([opt().deviceName, opt().silent, opt().pageSize?.width], ['Axiom', false, 80000])
  assert.ok(Number(opt().pageSize?.height) > 0, 'ارتفاع اندازه‌گیری‌شده به چاپگر داده شد')
  assert.equal(pc(id), 1)

  const id2 = await issue()
  seed.creditSettings(DEFAULT_CREDIT_SETTINGS)
  resetMock()
  await printService.printCredit({ id: id2, silent: false, markPrinted: true })
  assert.deepEqual([opt().deviceName, opt().pageSize ?? null], ['Office', null], 'A6: چاپگر پیش‌فرض ویندوز و بی اندازهٔ برگه، مثل امروز')
  assert.equal(pc(id2), 1)
})

test('چاپ گروهی «مثل فاکتور»: هر کارت یک برگهٔ جدا، بی پنجره، روی چاپگر فاکتور؛ نتیجهٔ نامعلوم ⇐ همان کارت شمرده و بقیه چاپ نشد', async () => {
  useTemplate()
  seed.creditSettings(LIKE)
  const ids = [await issue(), await issue(), await issue()]
  resetMock()
  const r = await printService.printCreditBatch({ ids, markPrinted: true })
  assert.deepEqual(
    mock.state.printCalls.map((c) => [c.options.deviceName, c.options.silent, c.options.pageSize?.width]),
    [['Axiom', true, 80000], ['Axiom', true, 80000], ['Axiom', true, 80000]]
  )
  assert.deepEqual([r.count, ids.map(pc)], [3, [1, 1, 1]])

  const br = await printService.creditBatchRender({ ids })
  assert.deepEqual([br.perPage, /body \{[^}]*font-size:12px;/.test(br.html)], [1, true], 'رندر گروهی مشترک (PDF) هم با قلم فاکتور')

  const more = [await issue(), await issue(), await issue()]
  resetMock()
  // کارت اول چاپ می‌شود، کارت دوم نتیجهٔ نامعلوم (پنجره بسته شد)
  Object.defineProperty(mock.state, 'printOutcome', { configurable: true, enumerable: true, get: () => (mock.state.printCalls.length >= 2 ? 'close' : 'success'), set: () => {} })
  try {
    await assert.rejects(() => printService.printCreditBatch({ ids: more, markPrinted: true }))
  } finally {
    delete mock.state.printOutcome
    mock.state.printOutcome = 'success'
  }
  assert.equal(mock.state.printCalls.length, 2, 'پس از نتیجهٔ نامعلوم کارت بعدی چاپ نشد')
  assert.deepEqual(more.map(pc), [1, 1, 0], 'کارت چاپ‌شده شمرده شد و کارتِ با نتیجهٔ نامعلوم احتیاطاً؛ کارت سوم نه')

  seed.creditSettings(DEFAULT_CREDIT_SETTINGS)
  const a6 = [await issue(), await issue()]
  resetMock()
  await printService.printCreditBatch({ ids: a6, markPrinted: true })
  assert.deepEqual([mock.state.printCalls.length, opt().deviceName], [1, 'Office'], 'A6: یک سند چندصفحه‌ای روی چاپگر پیش‌فرض، مثل امروز')
})

test('روش خام فاکتور: سند «مثل فاکتور» خام و بی پنجره روی چاپگر فاکتور؛ چاپگر دیگر ⇐ هرگز بایت خام', async () => {
  useTemplate({ printMethod: 'RAW' })
  seed.creditSettings(LIKE)
  const id = await issue()
  resetMock()
  const spawn = fakePowershell()
  sendRawMod.setRawSpawnForTest(spawn)
  try {
    await printService.printCredit({ id, silent: false, markPrinted: true })
  } finally {
    sendRawMod.setRawSpawnForTest(null)
  }
  assert.equal(mock.state.printCalls.length, 0, 'هیچ چاپ Chromium و هیچ پنجره‌ای')
  assert.equal(spawn.calls.length, 1)
  assert.deepEqual([...(spawn.calls[0].bytes ?? Buffer.alloc(0)).subarray(0, 2)], [0x1b, 0x40])
  assert.ok(spawn.calls[0].args.includes('Axiom'))
  assert.equal(pc(id), 1)

  const tpl = { ...DEFAULT_RECEIPT_TEMPLATE, printerName: 'Axiom', printMethod: 'RAW' }
  resetMock()
  assert.deepEqual(await creditLikeInvoiceTarget(tpl, undefined, false), { deviceName: 'Axiom', method: 'RAW', silent: true })
  assert.deepEqual(await creditLikeInvoiceTarget(tpl, 'Axiom', false), { deviceName: 'Axiom', method: 'RAW', silent: true })
  assert.deepEqual(await creditLikeInvoiceTarget(tpl, 'Office', false), { deviceName: 'Office', method: 'CHROMIUM', silent: false }, 'چاپگر دیگر (مثلاً گواهی فروشنده) ⇐ چاپ معمولی')
  assert.deepEqual(await creditLikeInvoiceTarget({ ...tpl, printMethod: 'CHROMIUM' }, undefined, false), { deviceName: 'Axiom', method: 'CHROMIUM', silent: false })
})

test('چاپ آزمایشی و پیش‌نمایش «مثل فاکتور»: چاپگر فاکتور با اندازهٔ برگه؛ هیچ شمارنده‌ای جلو نمی‌رود؛ A6 همان چاپگر پیش‌فرض', async () => {
  useTemplate()
  seed.creditSettings(LIKE)
  resetMock()
  const before = printedTotal()
  const r = await runCreditSamplePrint({ silent: false })
  assert.equal(r.ok, true, r.msg)
  assert.match(r.msg, /«Axiom»/)
  assert.deepEqual([opt().deviceName, opt().pageSize?.width], ['Axiom', 80000])
  assert.equal(printedTotal(), before)
  const html = await creditSampleHtml({ draft: { paper: 'LIKE_INVOICE' } })
  assert.match(html, /width:80mm;[^}]*font-size:12px;/)

  seed.creditSettings(DEFAULT_CREDIT_SETTINGS)
  resetMock()
  const r2 = await runCreditSamplePrint({ silent: false })
  assert.equal(r2.ok, true, r2.msg)
  assert.deepEqual([opt().deviceName, opt().pageSize ?? null], ['Office', null])
})

test('کارت «چاپ سند اعتبار» و فرم «بارکد و سند چاپی» (ایستا)', () => {
  const card = readFileSync(new URL('../../src/renderer/src/components/CreditPrintCard.tsx', import.meta.url), 'utf8')
  assert.ok(card.includes("'چاپ آزمایشی (چاپگر فاکتور)'"))
  assert.ok(card.includes("'ابعاد: مثل فاکتور'"))
  assert.equal((card.match(/disabled=\{busy !== 'none' \|\| likeInvoice\}/g) ?? []).length, 3, 'سه کادر قلم و حاشیه برای «مثل فاکتور» خاموش')
  const forms = readFileSync(new URL('../../src/renderer/src/components/CreditForms.tsx', import.meta.url), 'utf8')
  assert.match(forms, /settings\.paper === CreditPaper\.LIKE_INVOICE && \(/)
})
