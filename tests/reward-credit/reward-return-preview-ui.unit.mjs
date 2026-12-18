import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
const out = resolve('node_modules/.cache/reward-return-preview-ui.cjs')
await build({ entryPoints: ['src/renderer/src/components/returns/ReturnFundingSummary.tsx'], outfile: out, bundle: true, platform: 'node', format: 'cjs', packages: 'external', logLevel: 'silent' })
const Card = createRequire(import.meta.url)(out).default
const render = (reward, mode = 'return') => renderToStaticMarkup(React.createElement(Card, { mode, preview: { ok: true, returnTotal: 30000000, fourLines: { creditDebt: 0, barcode: 0, cheque: 0, money: 30000000 }, reward } }))
const blocked = render({ basisBefore: 130000000, basisAfter: 30000000, voidCount: 1, clawback: 500000 })
assert.match(blocked, /پیش‌بینی پاداش/)
assert.match(blocked, /پاداش باطل می‌شود/)
assert.match(blocked, /این برگشت فعلاً ثبت نمی‌شود/)
assert.match(blocked, /چهار خط زیر پیش از کسر پاداش مصرف‌شده‌اند/)
const kept = render({ basisBefore: 130000000, basisAfter: 100000000, voidCount: 0, clawback: 0 })
assert.match(kept, /پاداش با این برگشت معتبر می‌ماند/)
assert.doesNotMatch(kept, /این برگشت فعلاً ثبت نمی‌شود/)
assert.doesNotMatch(kept, /چهار خط زیر پیش از کسر پاداش مصرف‌شده‌اند/)
assert.doesNotMatch(render(null), /پیش‌بینی پاداش/)
const renderedEstimate = renderToStaticMarkup(React.createElement(Card, { mode: 'return', preview: {
  ok: true, returnTotal: 300000, fourLines: {creditDebt:0, barcode:0, cheque:0, money:300000},
  reward: {basisBefore:100000000,basisAfter:99700000,voidCount:1,clawback:500000},
  rewardSettlement: {refundDue:300000,netRefund:0,customerPays:200000}
} }))
assert.match(renderedEstimate, /سهم وجه واقعی پیش از تسویه/)
assert.match(renderedEstimate, /کسری پیش‌بینی‌شده برای پرداخت مشتری/)
assert.match(renderedEstimate, /انتخاب روش و تأیید پرداخت هنوز فعال نیست/)
assert.match(renderedEstimate, /این برگشت فعلاً ثبت نمی‌شود/)
const exchange = render({ basisBefore: 130000000, basisAfter: 35000000, voidCount: 1, clawback: 500000 }, 'exchange')
assert.match(exchange, /با این تعویض/ )
assert.match(exchange, /این تعویض فعلاً ثبت نمی‌شود/)
const renderedExchangeEstimate = renderToStaticMarkup(React.createElement(Card, { mode: 'exchange', preview: {
  ok: true, returnTotal: 300000, fourLines: {creditDebt:0, barcode:0, cheque:0, money:300000},
  reward: {basisBefore:100000000,basisAfter:99700000,voidCount:1,clawback:500000},
  rewardExchangeSettlement: {effectiveDiff:200000,netRefund:0,customerPays:200000}
} }))
assert.match(renderedExchangeEstimate, /بازپرداخت خالص پیش‌بینی‌شدهٔ تعویض/)
assert.match(renderedExchangeEstimate, /مبلغ پیش‌بینی‌شده برای پرداخت مشتری/)
assert.match(renderedExchangeEstimate, /این تعویض فعلاً ثبت نمی‌شود/)
console.log('reward-return-preview-ui: PASS')
