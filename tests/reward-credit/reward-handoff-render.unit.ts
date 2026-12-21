// S46: render واقعیِ SSR برای کنترل‌های چاپ/تحویل بارکد پاداش در POS.
// محدودیت: این تست تعامل مرورگر و چاپگر فیزیکی را شبیه‌سازی نمی‌کند.
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { build } from 'esbuild'
import { existsSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const bundlePath = resolve('tests/reward-credit/.reward-handoff-render-tmp.mjs')
try {
  await build({
    entryPoints: [resolve('src/renderer/src/components/returns/ReturnCreditHandoffActions.tsx')],
    outfile: bundlePath,
    bundle: true,
    platform: 'node',
    format: 'esm',
    tsconfig: resolve('tsconfig.json'),
    external: ['react', 'react-dom', 'react-dom/*'],
    logLevel: 'silent'
  })
  ;(globalThis as any).window = { api: { channels: {} } }
  const { default: ReturnCreditHandoffActions } = await import(`${pathToFileURL(bundlePath).href}?test=${Date.now()}`)
  const html = renderToStaticMarkup(React.createElement(ReturnCreditHandoffActions, {
    credits: [{
      id: 987654,
      amount: 500_000,
      status: 'ACTIVE',
      publicReference: 'RW-PREVIEW',
      printCount: 0,
      source: 'REWARD'
    }]
  }))
  assert.match(html, /RW-PREVIEW/, 'گواهی/پنل باید شناسهٔ نمایشی اعتبار پاداش را نشان دهد')
  assert.match(html, /چاپ گواهی بارکد/, 'چاپ نخست گواهی در حالت بدون چاپ قبلی در دسترس باشد')
  assert.match(html, /ثبت سابقه‌ی تحویل واقعی/, 'ثبت اختیاری تحویل در POS در دسترس باشد')
  assert.match(html, /اعتبار از لحظه‌ی صدور فعال است/, 'فعال بودن نباید به ثبت تحویل وابسته شود')
  assert.doesNotMatch(html, /987654/, 'شناسهٔ داخلی دیتابیس نباید در رابط افشا شود')
  console.log('reward-handoff-render: PASS')
} finally {
  if (existsSync(bundlePath)) unlinkSync(bundlePath)
}
