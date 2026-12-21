// Read-only SSR contract for the reward-clawback exchange explanation.
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { build } from 'esbuild'
import { existsSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const bundlePath=resolve('tests/reward-credit/.reward-exchange-disclosure-render-tmp.mjs')
try{
  await build({entryPoints:[resolve('src/renderer/src/components/returns/RewardExchangeDisclosure.tsx')],outfile:bundlePath,bundle:true,platform:'node',format:'esm',tsconfig:resolve('tsconfig.json'),external:['react','react-dom','react-dom/*'],logLevel:'silent'})
  const{default:Disclosure}=await import(`${pathToFileURL(bundlePath).href}?test=${Date.now()}`)
  const html=renderToStaticMarkup(React.createElement(Disclosure,{basisN:57619,grants:[{grantId:1,basisAtIssue:100000,threshold:100000,rewardAmount:10000,clawback:10000,unusedAmount:0,reasonCode:'BASIS_BELOW_THRESHOLD'}],returnTotal:52381,exchangeTotal:10000,grossRealMoney:42381,clawback:10000,netRefund:32381,customerOwes:0}))
  assert.match(html,/زیر آستانه است/)
  assert.match(html,/بازپرداخت خالصِ قابل‌تسویه/)
  assert.match(html,/۳۲٬۳۸۱/)
  assert.match(html,/۴۲٬۳۸۱/)
  assert.match(html,/۱۰٬۰۰۰/)
  assert.match(html,/با انتخاب نقد، حداکثر این مبلغ نقدی پرداخت می‌شود/)
  assert.match(html,/با انتخاب اعتبار خرید، این مبلغ به‌صورت بارکد صادر می‌شود/)
  assert.match(html,/فقط برای توضیح است/)
  assert.doesNotMatch(html,/<button|<input|<select/,'disclosure has no controls and cannot select or submit a settlement')
  const owesHtml=renderToStaticMarkup(React.createElement(Disclosure,{basisN:50000,grants:[{grantId:2,basisAtIssue:100000,threshold:100000,rewardAmount:10000,clawback:10000,unusedAmount:0,reasonCode:'BASIS_BELOW_THRESHOLD'}],returnTotal:20000,exchangeTotal:15000,grossRealMoney:5000,clawback:10000,netRefund:0,customerOwes:5000}))
  assert.match(owesHtml,/بازپرداخت وجه واقعی برای مشتری صفر است/)
  assert.match(owesHtml,/۵٬۰۰۰/)
  assert.doesNotMatch(owesHtml,/<button|<input|<select/)
  console.log('reward-exchange-disclosure SSR: PASS; refund and customer-owes branches render read-only')
}finally{if(existsSync(bundlePath))unlinkSync(bundlePath)}
