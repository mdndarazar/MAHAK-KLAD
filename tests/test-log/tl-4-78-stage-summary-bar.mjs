/**
 * دفتر آزمون ۴-۷۸ — «خلاصهٔ برگشت» و «مرحلهٔ چک» در رابط کاربری:
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-78-stage-summary-bar.mjs
 *
 *  - نوار خلاصه (`ReturnFundingSummary`) با `react-dom/server` رندر می‌شود:
 *    چهار خط + جمعِ برابر با ارزش برگشت + سهم پولیِ «چک به حساب مدیر» + خطِ
 *    پرداختی‌های مشتری + نسیه؛ حالت خطا و حالت تعویض (مازاد).
 *  - جعبهٔ مرحله (`ReturnChequeStage`) با همان رندر: جعبه فقط وقتی «چکِ خانواده
 *    (در جریان/برگشتی) از بدهیِ باقی‌مانده بزرگ‌تر» باشد (بند ۴-۷۸)؛ چکِ ≤ بدهی
 *    جعبه باز نمی‌کند؛ چکِ پاس‌شده اصلاً خانواده نیست؛ چکِ خودکارِ باطل‌شده فقط
 *    پیام عودت دارد؛ بدهیِ صفر با چکِ برگشتی جعبهٔ جدا می‌گیرد.
 *  - سیم‌کشی پنجره: پیش‌نمایش `sale:return:preview`، رندر هر دو کامپوننت،
 *    درِ `stageClosed`، چاپِ با خلاصه (و بازچاپِ تاریخی بی‌خلاصه)، کانال IPC با
 *    قفلِ پنلِ برگشت، و دلیل عودتِ چک دقیقاً «عودت به مشتری».
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtempSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-78-ui-'))
const require = createRequire(import.meta.url)

const entry = `
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReturnFundingSummary, { chequeFate } from './src/renderer/src/components/returns/ReturnFundingSummary.tsx'
import ReturnChequeStage from './src/renderer/src/components/returns/ReturnChequeStage.tsx'
export { createElement, renderToStaticMarkup, ReturnFundingSummary, ReturnChequeStage, chequeFate }
`
const bundle = join(DIR, 'tl-4-78-ui.cjs')
await build({
  stdin: { contents: entry, resolveDir: ROOT, loader: 'tsx', sourcefile: 'tl-4-78-entry.tsx' },
  outfile: bundle,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  jsx: 'automatic',
  logLevel: 'silent',
  alias: { '@shared': join(ROOT, 'src/shared') },
  // `lib/api` می‌خواندشان؛ در رندر ایستا هیچ کدام فراخوانی نمی‌شود.
  banner: { js: 'globalThis.window = globalThis.window || { api: { channels: {}, invoke: async () => ({ ok: false, error: ' + JSON.stringify('بدون پل در آزمون') + ' }) } };' }
})
const ui = require(bundle)
const h = ui.createElement
const render = (el) => ui.renderToStaticMarkup(el)

// ---------- نوار خلاصه ----------

test('خلاصهٔ برگشت: چهار خط + جمع برابر ارزش + پرداختی‌های مشتری + نسیه', () => {
  const preview = {
    ok: true,
    returnTotal: 250000,
    debtBefore: 100000,
    fourLines: { creditDebt: 100000, barcode: 150000, cheque: 0, money: 0 },
    payments: [
      { kind: 'STORE_CREDIT', label: 'بارکد', amount: 150000, barcode: true },
      { kind: 'CARD', label: 'کارت', amount: 250000 }
    ],
    creditGap: 100000,
    cheques: [],
    projection: { remainingAfter: 0, autoVoidIds: [], needReviewIds: [], clearedChequeTotal: 0 }
  }
  const html = render(h(ui.ReturnFundingSummary, { mode: 'return', preview }))
  assert.ok(html.includes('خلاصهٔ برگشت (پیش از ثبت)'), 'عنوان نوار')
  assert.ok(html.includes('۱. کم شدن نسیه/بدهی: ۱۰۰٬۰۰۰ ریال'), 'خط ۱')
  assert.ok(html.includes('۲. برگشت به بارکد: ۱۵۰٬۰۰۰ ریال'), 'خط ۲')
  assert.ok(html.includes('۴. سهم پولی مشتری: ۰ ریال'), 'خط ۴')
  assert.ok(html.includes('جمع چهار خط: ۲۵۰٬۰۰۰ ریال = ارزش برگشت'), 'جمعِ برابر')
  assert.ok(html.includes('نسیه ۱۰۰٬۰۰۰'), 'نسیهٔ باقی‌مانده')
  assert.ok(html.includes('باقی‌ماندهٔ بدهی پیش از برگشت: ۱۰۰٬۰۰۰ ریال'), 'بدهی پیش از برگشت')
  assert.ok(html.includes('بارکد ۱۵۰٬۰۰۰'), 'خطِ پرداختیِ بارکد')
  assert.ok(html.includes('کارت ۲۵۰٬۰۰۰'), 'خطِ پرداختیِ کارت')
  assert.ok(!html.includes('۳. چک:'), 'بدون چک، خط چک نمی‌آید')
})

test('خلاصهٔ برگشت: چکِ خانواده با سرنوشت، چکِ پاس‌شده در خط نمی‌نشیند، و سهم پولیِ چکِ مدیر', () => {
  const preview = {
    ok: true,
    returnTotal: 1000000,
    debtBefore: 100000,
    fourLines: { creditDebt: 100000, barcode: 150000, cheque: 0, money: 750000 },
    payments: [
      { kind: 'CARD', label: 'کارت', amount: 250000 },
      { kind: 'CASH', label: 'کیف پول', amount: 50000 },
      { kind: 'STORE_CREDIT', label: 'بارکد', amount: 150000, barcode: true },
      { kind: 'CHEQUE', label: 'چک T478-1', amount: 300000 }
    ],
    creditGap: 0,
    cheques: [
      { id: 1, chequeNo: '77', dueDateJalali: '1405/06/10', status: 'PENDING', amount: 300000, exceedsAfter: false },
      { id: 2, chequeNo: '88', dueDateJalali: '1405/05/01', status: 'CLEARED', amount: 300000 }
    ],
    projection: { remainingAfter: 0, autoVoidIds: [], needReviewIds: [1], clearedChequeTotal: 300000 }
  }
  const html = render(h(ui.ReturnFundingSummary, { mode: 'return', preview }))
  assert.ok(html.includes('۳. چک: ۰ ریال'), 'خط ۳ با مبلغ صرف‌شده')
  assert.ok(html.includes('چک شماره ۷۷ به مبلغ ۳۰۰٬۰۰۰'), 'ردیف چک در جریان')
  assert.ok(html.includes('نیاز به بازبینی'), 'سرنوشت چک در جریان')
  assert.ok(!html.includes('چک شماره ۸۸'), 'چک پاس‌شده در خط چک نمی‌آید')
  assert.ok(html.includes('۴. سهم پولی مشتری: ۷۵۰٬۰۰۰ ریال'), 'خط ۴')
  assert.ok(html.includes('۳۰۰٬۰۰۰ ریال از این پول با چک به حساب مدیر رفته بود'), 'سهم چکِ مدیر')
  assert.ok(html.includes('جمع چهار خط: ۱٬۰۰۰٬۰۰۰ ریال = ارزش برگشت'), 'جمعِ برابر')
  assert.ok(html.includes('چک T478-1 ۳۰۰٬۰۰۰'), 'خطِ پرداختیِ چک')
})

test('خلاصهٔ برگشت: خطا، حالت تعویض (مازاد) و نبود پیش‌نمایش', () => {
  const bad = render(h(ui.ReturnFundingSummary, { mode: 'return', preview: { ok: false, error: 'فاکتور در وضعیت فعلی قابل برگشت نیست.' } }))
  assert.ok(bad.includes('خلاصهٔ برگشت: فاکتور در وضعیت فعلی قابل برگشت نیست.'), 'خطای پیش‌نمایش')
  const ex = render(h(ui.ReturnFundingSummary, {
    mode: 'exchange',
    preview: {
      ok: true,
      returnTotal: 100000,
      fourLines: { creditDebt: 100000, barcode: 0, cheque: 0, money: 0 },
      payments: [],
      creditGap: 0,
      cheques: [],
      projection: { remainingAfter: 0, autoVoidIds: [], needReviewIds: [], clearedChequeTotal: 0 }
    }
  }))
  assert.ok(ex.includes('مازاد کالای برگشتی بر کالای تازه: ۱۰۰٬۰۰۰ ریال'), 'برچسب تعویض')
  assert.equal(render(h(ui.ReturnFundingSummary, { mode: 'return', preview: null })), '', 'بدون پیش‌نمایش چیزی رندر نمی‌شود')
})

// ---------- جعبهٔ مرحله ----------

const previewWith = (cheques, projection) => ({
  ok: true,
  returnTotal: 400000,
  debtBefore: 400000,
  fourLines: { creditDebt: 100000, barcode: 150000, cheque: 300000, money: 0 },
  payments: [],
  creditGap: 0,
  cheques,
  projection
})

test('مرحلهٔ چک: جعبه فقط وقتی چکِ خانواده از بدهی بزرگ‌تر مانده (بند ۴-۷۸)', () => {
  const main = render(h(ui.ReturnChequeStage, {
    invoiceId: 5,
    result: { invoiceRemaining: 100000, chequesAutoVoided: [], chequesNeedReview: [10] },
    preview: previewWith([{ id: 10, chequeNo: '77', dueDateJalali: '1405/06/10', status: 'PENDING', amount: 300000, exceedsAfter: true }],
      { remainingAfter: 150000, autoVoidIds: [], needReviewIds: [10], clearedChequeTotal: 0 }),
    onClose: () => {}
  }))
  assert.ok(main.includes('return-cheque-stage'), 'مرحله رندر شد')
  assert.ok(main.includes('return-cheque-box'), 'جعبهٔ اصلی باز است')
  assert.ok(main.includes('بدهی مشتری حالا ۱۰۰٬۰۰۰ ریال است'), 'بدهی در متن')
  assert.ok(main.includes('چک ۷۷ ۳۰۰٬۰۰۰ است'), 'متنِ چکِ بزرگ‌تر')
  assert.ok(main.includes('نیاز به بازبینی'), 'سرنوشت در جعبه')
  for (const tid of ['stage-replace', 'stage-cash', 'stage-credit', 'stage-later'])
    assert.ok(main.includes(`data-testid="${tid}"`), `دکمهٔ ${tid}`)
  assert.ok(!main.includes('return-cheque-zero-box'), 'بدهی صفر نیست؛ جعبهٔ صفر نمی‌آید')

  // چکِ کوچک‌تر یا برابر بدهی: جعبه باز نمی‌شود (بند ۴ — فقط بازبینیِ ۴-۵۲).
  const small = render(h(ui.ReturnChequeStage, {
    invoiceId: 5,
    result: { invoiceRemaining: 100000, chequesAutoVoided: [], chequesNeedReview: [11] },
    preview: previewWith([{ id: 11, chequeNo: '99', dueDateJalali: '1405/06/10', status: 'PENDING', amount: 50000, exceedsAfter: false }],
      { remainingAfter: 50000, autoVoidIds: [], needReviewIds: [11], clearedChequeTotal: 0 }),
    onClose: () => {}
  }))
  assert.equal(small, '', 'چکِ ≤ بدهی جعبه‌ای باز نمی‌کند')
})

test('مرحلهٔ چک: بدهیِ صفر با چکِ برگشتی جعبهٔ جدا می‌گیرد؛ پاس‌شده دست نمی‌خورد', () => {
  const zero = render(h(ui.ReturnChequeStage, {
    invoiceId: 5,
    result: { invoiceRemaining: 0, chequesAutoVoided: [], chequesNeedReview: [12] },
    preview: previewWith([{ id: 12, chequeNo: '66', dueDateJalali: '1405/06/10', status: 'BOUNCED', amount: 300000, exceedsAfter: true }],
      { remainingAfter: 0, autoVoidIds: [], needReviewIds: [12], clearedChequeTotal: 0 }),
    onClose: () => {}
  }))
  assert.ok(zero.includes('return-cheque-zero-box'), 'جعبهٔ بدهیِ صفر')
  assert.ok(zero.includes('بدهی صفر شده'), 'متن جعبهٔ صفر')
  assert.ok(zero.includes('data-testid="stage-bounced-void"'), 'دکمهٔ عودت چک برگشتی')
  assert.ok(zero.includes('data-testid="stage-later-zero"'), 'دکمهٔ بعداً')
  assert.ok(!zero.includes('return-cheque-box'), 'جعبهٔ اصلی نمی‌آید')

  const cleared = render(h(ui.ReturnChequeStage, {
    invoiceId: 5,
    result: { invoiceRemaining: 100000, chequesAutoVoided: [], chequesNeedReview: [] },
    preview: previewWith([{ id: 13, chequeNo: '44', dueDateJalali: '1405/05/01', status: 'CLEARED', amount: 300000 }],
      { remainingAfter: 100000, autoVoidIds: [], needReviewIds: [], clearedChequeTotal: 300000 }),
    onClose: () => {}
  }))
  assert.equal(cleared, '', 'چکِ پاس‌شده خانواده نیست و مرحله‌ای نمی‌سازد')
})

test('مرحلهٔ چک: چکِ خودکارِ باطل‌شده فقط پیام عودت دارد، جعبه نه', () => {
  const html = render(h(ui.ReturnChequeStage, {
    invoiceId: 5,
    result: { invoiceRemaining: 0, chequesAutoVoided: [14], chequesNeedReview: [] },
    preview: previewWith([{ id: 14, chequeNo: '55', dueDateJalali: '1405/06/10', status: 'PENDING', amount: 300000, exceedsAfter: true }],
      { remainingAfter: 0, autoVoidIds: [14], needReviewIds: [], clearedChequeTotal: 0 }),
    onClose: () => {}
  }))
  assert.ok(html.includes('return-cheque-stage'), 'مرحله رندر شد')
  assert.ok(html.includes('عودت شد؛ کاغذش را به مشتری'), 'پیام عودتِ خودکار')
  assert.ok(!html.includes('return-cheque-box'), 'جعبهٔ اصلی نمی‌آید (چک باطل‌شده از overRows بیرون است)')
  assert.ok(!html.includes('return-cheque-zero-box'), 'جعبهٔ صفر هم نمی‌آید')
  assert.equal(ui.chequeFate({ projection: { autoVoidIds: [14], needReviewIds: [] } }, 14), 'عودت خودکار', 'chequeFate خودکار')
  assert.equal(ui.chequeFate({ projection: { autoVoidIds: [], needReviewIds: [14] } }, 14), 'نیاز به بازبینی', 'chequeFate بازبینی')
  assert.equal(ui.chequeFate({ projection: { autoVoidIds: [], needReviewIds: [] } }, 14), 'دست نمی‌خورد', 'chequeFate دست‌نخورده')
})

// ---------- سیم‌کشی پنجره و سرور ----------

test('سیم‌کشی: پیش‌نمایش، رندر، درِ مرحله، چاپ با خلاصه و قفلِ پنل', () => {
  const page = readFileSync(join(ROOT, 'src/renderer/src/pages/SalesReturn.tsx'), 'utf8')
  assert.ok(page.includes('call<any>(CH.saleReturnPreview,'), 'فراخوانی پیش‌نمایش')
  assert.ok(page.includes('<ReturnFundingSummary mode="return" preview={returnPreview} />'), 'نوار خلاصه در نتیجه')
  assert.ok(page.includes('<ReturnFundingSummary'), 'نوار خلاصه در دو حالت')
  assert.ok(page.includes('<ReturnChequeStage'), 'مرحلهٔ چک')
  assert.ok(page.includes('{!stageClosed && ('), 'درِ stageClosed')
  assert.ok(page.includes('onClose={() => setStageClosed(true)}'), 'بستنِ دستی مرحله')
  assert.ok(page.includes('setStageClosed(false)'), 'بازنشانی با ثبتِ تازه')
  assert.ok(page.includes('printReturn(retResult.id, returnPrintSummary)'), 'چاپِ نتیجه با خلاصه')
  assert.ok(page.includes('printReturn(r.id)'), 'بازچاپِ تاریخی بدون خلاصه')
  assert.ok(page.includes('const returnPrintSummary = useMemo'), 'ساختِ خلاصهٔ چاپ')

  const stage = readFileSync(join(ROOT, 'src/renderer/src/components/returns/ReturnChequeStage.tsx'), 'utf8')
  assert.equal((stage.match(/voidSelected\('عودت به مشتری'\)/g) || []).length, 4, 'هر چهار ابزار با دلیل «عودت به مشتری»')
  assert.ok(stage.includes("CH.salePaymentDelete"), 'عودت = حذفِ پرداختی با دلیل')
  assert.ok(stage.includes('CH.salePaymentAdd'), 'جایگزینی/نقد = افزودنِ پرداختی')
  assert.ok(stage.includes('amount: remaining'), 'مبلغِ افزودنی = بدهیِ باقی‌مانده')
  assert.equal((stage.match(/if \(!pw\.trim\(\)\) return setErr\(/g) || []).length, 4, 'هر چهار ابزارِ رمزی رمز مدیر می‌خواهند')

  const sharedIpc = readFileSync(join(ROOT, 'src/shared/ipc.ts'), 'utf8')
  const mainIpc = readFileSync(join(ROOT, 'src/main/ipc/index.ts'), 'utf8')
  assert.ok(sharedIpc.includes("saleReturnPreview: 'sale:return:preview'"), 'کانال در shared/ipc')
  assert.ok(mainIpc.includes('handle(IPC.saleReturnPreview,'), 'دست‌کارنده در main')
  assert.ok(mainIpc.includes("assertPanelUnlocked(PANEL_KEYS.salesReturn, 'پیش‌نمایش خلاصهٔ برگشت')"), 'قفلِ پنلِ برگشت روی پیش‌نمایش')

  const service = readFileSync(join(ROOT, 'src/main/services/SalesService.ts'), 'utf8')
  assert.ok(service.includes('async previewReturnFunding'), 'متد پیش‌نمایش در سرویس')
  assert.ok(service.includes('async previewExchangeFunding'), 'متد پیش‌نمایش تعویض')
  assert.ok(service.includes('چهارخطِ خلاصهٔ برگشت در حالت تعویض'), 'چهارخطِ تعویض در نوعِ بازگشت')
})

test('چاپ: خلاصهٔ برگشت در برگهٔ رسید (رشته‌های همان چهار خط)', () => {
  const templates = readFileSync(join(ROOT, 'src/main/print/templates.ts'), 'utf8')
  assert.ok(templates.includes('خلاصهٔ برگشت'), 'عنوان در الگو')
  assert.ok(templates.includes('۱. کم شدن نسیه/بدهی'), 'خط ۱ در الگو')
  assert.ok(templates.includes('۲. برگشت به بارکد'), 'خط ۲ در الگو')
  assert.ok(templates.includes('۳. چک'), 'خط ۳ در الگو')
  assert.ok(templates.includes('۴. سهم پولی مشتری'), 'خط ۴ در الگو')
  assert.ok(templates.includes('جمع چهار خط'), 'جمع در الگو')
  const print = readFileSync(join(ROOT, 'src/main/services/PrintService.ts'), 'utf8')
  assert.ok(print.includes('summary?: ReturnReceiptData[\'summary\']'), 'پارامتر خلاصه در returnDataFor')
  assert.ok(print.includes('input.summary'), 'عبور خلاصه به برگه')
})
