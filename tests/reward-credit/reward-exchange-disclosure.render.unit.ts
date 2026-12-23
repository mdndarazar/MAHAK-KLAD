// Plain-language SSR contract for the reward-clawback exchange explanation.
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { build } from 'esbuild'
import { existsSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const bundlePath = resolve('tests/reward-credit/.reward-exchange-disclosure-render-tmp.mjs')
try {
  await build({
    entryPoints: [resolve('src/renderer/src/components/returns/RewardExchangeDisclosure.tsx')],
    outfile: bundlePath, bundle: true, platform: 'node', format: 'esm',
    tsconfig: resolve('tsconfig.json'), external: ['react', 'react-dom', 'react-dom/*'], logLevel: 'silent'
  })
  const { default: Disclosure } = await import(`${pathToFileURL(bundlePath).href}?test=${Date.now()}`)
  const html = renderToStaticMarkup(React.createElement(Disclosure, {
    basisN: 57_619,
    grants: [{ grantId: 1, basisAtIssue: 100_000, threshold: 100_000, rewardAmount: 50_000, clawback: 20_000, unusedAmount: 30_000, reasonCode: 'BASIS_BELOW_THRESHOLD' }],
    returnTotal: 52_381, exchangeTotal: 10_000, grossEligibleReturn: 42_381, moneyRefund: 12_381, sourceCreditRefund: 10_000, clawback: 20_000, netRefund: 22_381, customerOwes: 0
  }))
  assert.match(html, /چرا مبلغ بازپرداخت تغییر کرده؟/)
  assert.match(html, /از حد لازمِ ۱۰۰٬۰۰۰ ریال کمتر می‌شود؛ بنابراین بارکد پاداش ۵۰٬۰۰۰ ریالی باطل خواهد شد/)
  assert.match(html, /مشتری قبلاً ۲۰٬۰۰۰ ریال از پاداش را خرج کرده است/)
  assert.match(html, /۳۰٬۰۰۰ ریال خرج‌نشده مانده است؛ این مانده باطل می‌شود و دیگر قابل استفاده نیست/)
  assert.match(html, /ارزشِ قابل بازگشت پیش از حساب‌کردن پاداش ۴۲٬۳۸۱ ریال است/)
  assert.match(html, /بازگشت خالص ۲۲٬۳۸۱ ریال می‌شود/)
  assert.match(html, /۱۲٬۳۸۱ ریال به‌صورت وجه واقعی و ۱۰٬۰۰۰ ریال به‌صورت اعتبارِ همان نوع برمی‌گردد/)
  assert.match(html, /اگر مشتری بعداً کالایی را که با بخشِ تسویه‌شدهٔ این پاداش خریده برگرداند/)
  assert.match(html, /اعتبار خرید عادی به او برمی‌گردد/)
  assert.match(html, /این فقط پیش‌نمایش است/)
  assert.doesNotMatch(html, /\bgrant\b|lineage|clawback|settledSlices/i)
  assert.doesNotMatch(html, /<button|<input|<select/, 'disclosure has no controls and cannot select or submit a settlement')

  const owesHtml = renderToStaticMarkup(React.createElement(Disclosure, {
    basisN: 50_000,
    grants: [{ grantId: 2, basisAtIssue: 100_000, threshold: 100_000, rewardAmount: 50_000, clawback: 10_000, unusedAmount: 40_000, reasonCode: 'BASIS_BELOW_THRESHOLD' }],
    returnTotal: 20_000, exchangeTotal: 15_000, grossEligibleReturn: 5_000, moneyRefund: 0, sourceCreditRefund: 0, clawback: 10_000, netRefund: 0, customerOwes: 5_000
  }))
  assert.match(owesHtml, /مشتری فقط تفاوتِ ۵٬۰۰۰ ریال را نقد یا با کارت می‌پردازد/)
  assert.match(owesHtml, /فقط همین پولی که واقعاً دریافت شود در دریافتی صندوق\/کارت ثبت می‌شود/)
  assert.doesNotMatch(owesHtml, /<button|<input|<select/)
  console.log('reward-exchange-disclosure SSR: PASS; plain refund and customer-payment explanations render read-only')
} finally {
  if (existsSync(bundlePath)) unlinkSync(bundlePath)
}
