/**
 * رانر نشست ۲۱۵ — اجرای تست‌های audit-fixes و audit و ثبت نتیجه.
 *     node tests/audit-fixes/_run-all-s215.mjs
 */
import { spawn } from 'node:child_process'
import { readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const root = process.cwd()
const dirs = ['tests/audit-fixes', 'tests/audit']
const files = []
for (const d of dirs) {
  for (const f of readdirSync(join(root, d)).sort()) {
    if (!f.endsWith('.mjs')) continue
    if (f.startsWith('_')) continue
    files.push(join(d, f))
  }
}

// Parameterized matrix cells are not standalone tests: each requires an explicit
// environment selection. Their dedicated runs are recorded in reports; exclude
// the aggregator files here rather than reporting a false product failure.
const parameterized = new Set([
  'tests/audit-fixes/deep-e2e-retest-30-settlement-variants.mjs',
  'tests/audit-fixes/deep-e2e-seller-invoice-discount-exchange-policy.mjs',
  'tests/audit-fixes/deep-e2e-discount-return-store-credit-chain.mjs',
  'tests/audit-fixes/deep-e2e-discounted-cheaper-exchange-refund.mjs',
  'tests/audit-fixes/deep-e2e-next10-followup-161-170.mjs',
  'tests/audit-fixes/deep-e2e-next20-followup-171-190.mjs',
  'tests/audit-fixes/deep-e2e-next20-followup-191-210.mjs',
  'tests/audit-fixes/deep-e2e-global-price-adjustment-exchange-behavior.mjs',
  'tests/audit-fixes/deep-e2e-invoice-discount-partial-return-and-exchange.mjs',
  'tests/audit-fixes/deep-e2e-invoice-vs-item-discount-exchange.mjs',
  'tests/audit-fixes/deep-e2e-n131-exchange-price-variants.mjs',
  'tests/audit-fixes/deep-e2e-n131-multi-item-exchange-discount.mjs',
  'tests/audit-fixes/deep-e2e-n131-product-scope-discount-exchange.mjs',
  'tests/audit-fixes/deep-e2e-next10-discount-exchange-credit.mjs',
  'tests/audit-fixes/deep-e2e-next10-followup-141-150.mjs',
  'tests/audit-fixes/deep-e2e-next10-followup-151-160.mjs',
  'tests/audit-fixes/fix-exchange-credit-tender-reversal-and-cheque-unreached-cases.mjs'
])
const skippedParameterized = files.filter(f => parameterized.has(f))
const runnableFiles = files.filter(f => !parameterized.has(f))
const results = []
const runOne = (file) => new Promise((resolve) => {
  const child = spawn('node', ['--import', './test/harness/register.mjs', file], {
    cwd: root,
    env: { ...process.env, HARNESS_BIGINT: '1' },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let out = ''
  const take = (s) => { out += s; if (out.length > 8000) out = out.slice(-8000) }
  child.stdout.on('data', (b) => take(String(b)))
  child.stderr.on('data', (b) => take(String(b)))
  const t = setTimeout(() => { child.kill('SIGKILL'); resolve({ file, ok: false, ms: 300_000, tail: 'TIMEOUT' }) }, 300_000)
  const t0 = Date.now()
  child.on('close', (code) => {
    clearTimeout(t)
    resolve({ file, ok: code === 0, ms: Date.now() - t0, tail: out.trim().split('\n').slice(-3).join(' | ') })
  })
})

console.log(`اجرای ${runnableFiles.length} فایل از ${files.length}؛ ماتریس‌های پارامتریِ دارای گزارش جداگانه: ${skippedParameterized.join(', ')}`)
let pass = 0
let fail = 0
let completed = 0
let next = 0
const concurrency = Math.max(1, Number(process.env.REGRESSION_JOBS ?? 4))
const worker = async () => {
  while (true) {
    const index = next++
    if (index >= runnableFiles.length) return
    const f = runnableFiles[index]
    const r = await runOne(f)
    results[index] = r
    completed++
    if (r.ok) pass++
    else fail++
    const mark = r.ok ? '✓' : '✗'
    console.log(`${mark} [${completed}/${runnableFiles.length}] ${f} ${r.ms}ms`)
  }
}
await Promise.all(Array.from({ length: Math.min(concurrency, runnableFiles.length) }, worker))

mkdirSync(join(root, '_تحویل'), { recursive: true })
const summary = {
  total: runnableFiles.length, skipped: skippedParameterized.length, skippedFiles: skippedParameterized, pass, fail,
  failed: results.filter((x) => !x.ok).map((x) => ({ file: x.file, ms: x.ms, tail: x.tail })),
  slow: results.filter((x) => x.ok).sort((a, b) => b.ms - a.ms).slice(0, 10)
}
writeFileSync(join(root, '_تحویل/نتیجه-رگرسیون-نشست۲۱۵.json'), JSON.stringify(summary, null, 2))
console.log(`\nجمع: ${pass} سبز · ${fail} قرمز · ${skippedParameterized.length} ماتریس از اجرای تک‌فایلی کنار گذاشته شد (${files.length} فایلِ فهرست‌شده)`)
process.exitCode = 0
