/**
 * دفتر آزمون ۴-۱۵۲ — عددِ دقیقِ هر گزینهٔ بازپرداخت + صورتِ شفافِ جعبهٔ چک:
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-152-settlement-option-amounts.mjs
 *
 *  - پنل `SmartSettlementPanel` با `react-dom/server` رندر میشود: زیر هر گزینه
 *    یک خطِ عدد (min(ارزش رسمیِ اقلام، پولِ پرداختشده))؛ بدون پراپ، خطی نمیآید.
 *  - جعبهٔ `ReturnChequeStage`: دو متنِ «صورت شفاف» (جعبهٔ اصلی و جعبهٔ بدهیِ صفر)
 *    با حفظِ همهٔ دکمهها و متنهای بند ۴-۷۸.
 *  - سیم‌کشی صفحهٔ برگشت: پراپهای `returnTotal`/`paidTotal` وصل شدهاند.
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
const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-152-ui-'))
const require = createRequire(import.meta.url)

const entry = `
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import SmartSettlementPanel from './src/renderer/src/components/returns/SmartSettlementPanel.tsx'
import ReturnChequeStage from './src/renderer/src/components/returns/ReturnChequeStage.tsx'
import { guideReturn } from './src/shared/returnGuidance.ts'
export { createElement, renderToStaticMarkup, SmartSettlementPanel, ReturnChequeStage, guideReturn }
`
const bundle = join(DIR, 'tl-4-152-ui.cjs')
await build({
  stdin: { contents: entry, resolveDir: ROOT, loader: 'tsx', sourcefile: 'tl-4-152-entry.tsx' },
  outfile: bundle,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  jsx: 'automatic',
  logLevel: 'silent',
  alias: { '@shared': join(ROOT, 'src/shared') },
  // `lib/api` را میخواند؛ در رندر ایستا فراخوانی نمیشود.
  banner: { js: 'globalThis.window = globalThis.window || { api: { channels: {}, invoke: async () => ({ ok: false, error: ' + JSON.stringify('بدون پل در آزمون') + ' }) } };' }
})
const ui = require(bundle)
const h = ui.createElement
const render = (el) => ui.renderToStaticMarkup(el)

const paidProfile = {
  kind: 'PAID_CASHLIKE',
  cashLikeReceived: 2_000_000,
  cashLikeRefundableNow: 2_000_000,
  remainingDebt: 0,
  creditRedemptions: [],
  isExchangeDoc: false,
  sourceReceiptNo: null
}

test('پنل بازپرداخت: زیر هر گزینه عددِ دقیقِ همان گزینه است (۴-۱۵۲)', () => {
  const guidance = ui.guideReturn({ profile: paidProfile, isFullReturn: true })
  const html = render(h(ui.SmartSettlementPanel, {
    guidance,
    selectedMethod: null,
    onSelectMethod: () => {},
    onCardPosLocked: () => {},
    returnTotal: 1_000_000,
    paidTotal: 2_000_000
  }))
  assert.ok(html.includes('data-testid="option-amount-CASH"'), 'تستیدِ عدد نقدی')
  assert.ok(html.includes('خروج نقد تا ۱٬۰۰۰٬۰۰۰ ریال'), 'عدد نقدی = min(ارزش برگشت، پرداختی)')
  assert.ok(html.includes('بازپرداخت کارت تا ۱٬۰۰۰٬۰۰۰ ریال'), 'عدد کارتی')
  assert.ok(html.includes('درخواست انتقال تا ۱٬۰۰۰٬۰۰۰ ریال (با تأیید مدیر)'), 'عدد کارت‌به‌کارتِ مدیر')
  assert.ok(html.includes('بارکد اعتبار تا ۱٬۰۰۰٬۰۰۰ ریال'), 'عدد بارکد')
  assert.ok(html.includes('خروج پول: ۰ ریال'), 'عدد بدون بازپرداخت صفر است')
  // ارزش برگشت بزرگتر از پرداختی: سقف همان پرداختی است
  const html2 = render(h(ui.SmartSettlementPanel, {
    guidance,
    selectedMethod: null,
    onSelectMethod: () => {},
    onCardPosLocked: () => {},
    returnTotal: 5_000_000,
    paidTotal: 2_000_000
  }))
  assert.ok(html2.includes('خروج نقد تا ۲٬۰۰۰٬۰۰۰ ریال'), 'سقف = پولِ پرداختشده')
  // بدون پراپ: هیچ عددی نمیآید (رفتارِ قبلی، بدون خطای رندر)
  const bare = render(h(ui.SmartSettlementPanel, {
    guidance,
    selectedMethod: null,
    onSelectMethod: () => {},
    onCardPosLocked: () => {}
  }))
  assert.ok(!bare.includes('option-amount-'), 'بدون پراپ، خطِ عدد نمیآید')
  assert.ok(bare.includes('پیشنهاد سیستم'), 'نشانِ پیشنهادِ سیستم سر جایش است')
})

test('جعبهٔ چک: صورتِ شفافِ سه گزینه با دکمههای بند ۴-۷۸ (۴-۱۵۲)', () => {
  const main = render(h(ui.ReturnChequeStage, {
    invoiceId: 5,
    result: { invoiceRemaining: 100_000, chequesAutoVoided: [], chequesNeedReview: [10] },
    preview: {
      ok: true,
      returnTotal: 400_000,
      debtBefore: 400_000,
      fourLines: { creditDebt: 100_000, barcode: 150_000, cheque: 300_000, money: 0 },
      payments: [],
      creditGap: 0,
      cheques: [{ id: 10, chequeNo: '77', dueDateJalali: '1405/06/10', status: 'PENDING', amount: 300_000, exceedsAfter: true }],
      projection: { remainingAfter: 150_000, autoVoidIds: [], needReviewIds: [10], clearedChequeTotal: 0 }
    },
    onClose: () => {}
  }))
  assert.ok(main.includes('data-testid="stage-transparent"'), 'صورتِ شفافِ جعبهٔ اصلی')
  assert.ok(main.includes('صورت شفاف: در هر سه گزینه، چک(های) فعلی کامل باطل'), 'متنِ شفافیت')
  assert.ok(main.includes('«نقد یا کارت»: همین حالا جمع میشود و بدهی صفر میشود'), 'توضیحِ گزینهٔ نقد')
  assert.ok(main.includes('«نسیه»: ۱۰۰٬۰۰۰ ریال بدهی میماند'), 'عددِ بدهی در متنِ شفاف')
  // دکمهها و متنهای قبلی دستنخوردهاند
  for (const tid of ['stage-replace', 'stage-cash', 'stage-credit', 'stage-later'])
    assert.ok(main.includes(`data-testid="${tid}"`), `دکمهٔ ${tid}`)
  assert.ok(main.includes('بدهی مشتری حالا ۱۰۰٬۰۰۰ ریال است'), 'متنِ قبلیِ بدهی')
})

test('جعبهٔ بدهیِ صفر: صورتِ شفافِ «هیچ پولی جابهجا نمیشود» (۴-۱۵۲)', () => {
  const zero = render(h(ui.ReturnChequeStage, {
    invoiceId: 5,
    result: { invoiceRemaining: 0, chequesAutoVoided: [], chequesNeedReview: [12] },
    preview: {
      ok: true,
      returnTotal: 400_000,
      debtBefore: 400_000,
      fourLines: { creditDebt: 0, barcode: 100_000, cheque: 300_000, money: 0 },
      payments: [],
      creditGap: 0,
      cheques: [{ id: 12, chequeNo: '88', dueDateJalali: '1405/06/11', status: 'BOUNCED', amount: 300_000 }],
      projection: { remainingAfter: 0, autoVoidIds: [], needReviewIds: [12], clearedChequeTotal: 0 }
    },
    onClose: () => {}
  }))
  assert.ok(zero.includes('data-testid="stage-zero-transparent"'), 'صورتِ شفافِ جعبهٔ صفر')
  assert.ok(zero.includes('هیچ پولی جابهجا نمیکند و بازپرداختی در کار نیست'), 'متنِ صفر بودن')
  assert.ok(zero.includes('data-testid="stage-bounced-void"'), 'دکمهٔ عودت سر جایش است')
})

test('سیم‌کشی صفحهٔ برگشت: پراپها از totals.amount و lookup.paidTotal میآیند', () => {
  const page = readFileSync(join(ROOT, 'src/renderer/src/pages/SalesReturn.tsx'), 'utf8')
  assert.ok(page.includes('returnTotal={totals.amount}'), 'returnTotal وصل شد')
  assert.ok(page.includes('paidTotal={lookup.paidTotal}'), 'paidTotal وصل شد')
  const panel = readFileSync(join(ROOT, 'src/renderer/src/components/returns/SmartSettlementPanel.tsx'), 'utf8')
  assert.ok(panel.includes('optionAmountLine'), 'تابعِ خطِ عدد در پنل')
  const stage = readFileSync(join(ROOT, 'src/renderer/src/components/returns/ReturnChequeStage.tsx'), 'utf8')
  assert.ok(stage.includes('stage-transparent'), 'صورتِ شفاف در جعبهٔ چک')
  assert.ok(stage.includes('stage-zero-transparent'), 'صورتِ شفاف در جعبهٔ صفر')
})
