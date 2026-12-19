/**
 * سیاست فعلی (بدون تغییر): فروشنده بدون قفل پنل «بستن صندوق» عدد مرجع کنترل کشو را نمی‌بیند.
 * این آزمون قفل را روی سه محل نگه می‌دارد:
 *  الف) کانال cashbox:expected پیش از خواندن مبلغ، قفل پنل cashClose را می‌گیرد.
 *  ب) بنر بالای صفحه (Shell) بدون قفل، عدد را نشان نمی‌دهد.
 *  ج) بنر داخل صفحهٔ بستن صندوق همین رفتار را دارد.
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-154-expected-cash-visibility-gate.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const ipc = readFileSync(new URL('../../src/main/ipc/index.ts', import.meta.url), 'utf8')
const shell = readFileSync(new URL('../../src/renderer/src/components/Shell.tsx', import.meta.url), 'utf8')
const close = readFileSync(new URL('../../src/renderer/src/pages/CashClose.tsx', import.meta.url), 'utf8')

test('الف) cashbox:expected پیش از خواندن، قفل پنل بستن صندوق را می‌گیرد', () => {
  const start = ipc.indexOf('handle(IPC.cashboxExpected')
  assert.ok(start > 0, 'کانال cashboxExpected پیدا شد')
  const end = ipc.indexOf('\n  handle(', start + 10)
  const body = ipc.slice(start, end > 0 ? end : start + 600)
  const gate = body.indexOf('assertPanelUnlocked(PANEL_KEYS.cashClose')
  const read = body.indexOf('cashboxService.expected')
  assert.ok(gate > 0, 'قفل پنل cashClose وجود دارد')
  assert.ok(gate < read, 'قفل قبل از خواندن مبلغ اجرا می‌شود')
})

test('ب) بنر Shell بدون قفل، عدد مورد انتظار را نشان نمی‌دهد', () => {
  assert.match(shell, /visible: boolean/)
  assert.match(shell, /catch \{\s*\/\/ قفل پنل بستن صندوق بسته است[\s\S]*?visible = false/)
  assert.match(shell, /info\.visible \?/)
  assert.match(shell, /فقط برای مدیر نمایش داده می‌شود/)
})

test('ج) بنر صفحهٔ بستن صندوق همین رفتار را دارد', () => {
  assert.match(close, /visible: boolean/)
  assert.match(close, /uncounted\.visible \?/)
  assert.match(close, /مبلغ مورد انتظار قفل است/)
})
