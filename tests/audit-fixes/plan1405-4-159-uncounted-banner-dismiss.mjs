/**
 * ۴-۱۵۹ — بنر «نشست دیروز شمرده نشد» با ✕ بسته می‌شود و مزاحم نیست.
 *  الف) هر دو بنر (Shell و صفحه بستن صندوق) دکمهٔ ✕ دارند.
 *  ب) بستن فقط نمایش است: کلید ذخیره‌شده با شناسه نشست، و بدون تماس با کانال مالی.
 *  ج) بنر فروش را متوقف نمی‌کند و هیچ گیت مالی به آن وابسته نیست.
 *  د) بنر فقط برای همان نشست بسته می‌ماند (شناسه در کلید است).
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-159-uncounted-banner-dismiss.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'

const read = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8')
const shell = read('src/renderer/src/components/Shell.tsx')
const cashClose = read('src/renderer/src/pages/CashClose.tsx')
const helperPath = 'src/renderer/src/lib/uncountedBanner.ts'

test('الف) هر دو بنر دکمهٔ ✕ دارند', () => {
  assert.ok(shell.includes('data-testid="stale-uncounted-bar-close"'), 'Shell: ✕')
  assert.ok(cashClose.includes('aria-label="بستن یادآوری"'), 'CashClose: ✕')
  assert.ok(shell.includes('dismissUncountedBanner(info.id)'))
  assert.ok(cashClose.includes('dismissUncountedBanner(uncounted.id)'))
})

test('ب) بستن فقط کلید محلی را می‌نویسد؛ کانال مالی صدا زده نمی‌شود', () => {
  assert.ok(existsSync(new URL('../../' + helperPath, import.meta.url)), 'helper هست')
  const helper = read(helperPath)
  assert.ok(helper.includes('localStorage'), 'ذخیرهٔ محلی')
  assert.ok(!/call\(|CH\.|ipcRenderer|window\.api/.test(helper), 'helper هیچ کانال/IPC ندارد')
  const shellBar = shell.slice(shell.indexOf('function StaleUncountedBar'), shell.indexOf('type AutoConsolidateStateShape'))
  assert.ok(!/CH\.cash|CH\.shift|call</.test(shellBar.slice(shellBar.indexOf('onClick'), shellBar.indexOf('✕'))), 'onClick فقط محلی است')
})

test('ج) بنر هیچ گیت مالی ندارد (فروش را متوقف نمی‌کند)', () => {
  const sale = read('src/main/ipc/index.ts')
  const saleCreate = sale.slice(sale.indexOf('handle(IPC.saleCreate'), sale.indexOf('handle(IPC.saleCreate') + 600)
  assert.ok(!/uncounted/i.test(saleCreate), 'ثبت فروش به بنر یا وضعیت شمارش وابسته نیست')
  assert.ok(shell.includes('فروش عادی ادامه دارد'))
})

test('د) کلید بستن به شناسه نشست وابسته است', () => {
  const helper = read(helperPath)
  assert.ok(/PREFIX \+ String\(shiftId\)/.test(helper), 'کلید = پیشوند + شناسه نشست')
  assert.ok(/isUncountedBannerDismissed\(info\.id\) \|\| dismissedId === info\.id/.test(shell))
})
