/**
 * گزارش فروش: تفکیک صندوق‌ها کنار هم + عدد مرجع هر صندوق (پشت قفل پنل بستن صندوق).
 *  الف) کانال cashbox:boxReferences تعریف شده و پیش از خواندن، قفل پنل cashClose را می‌گیرد.
 *  ب) جدول تفکیکی فقط وقتی در گزارش فروش نشان داده می‌شود که صندوق فرعی جفت شده باشد.
 *  ج) ستون عدد مرجع فقط وقتی قفل باز است نشان داده می‌شود (بدون قفل، عدد نمی‌آید).
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-155-terminal-breakdown-report.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8')
const ipcShared = read('src/shared/ipc.ts')
const ipcMain = read('src/main/ipc/index.ts')
const table = read('src/renderer/src/components/TerminalBreakdownTable.tsx')
const sales = read('src/renderer/src/pages/SalesReports.tsx')

test('الف) کانال عدد مرجع صندوق‌ها تعریف و پشت قفل پنل بستن صندوق است', () => {
  assert.match(ipcShared, /cashboxBoxReferences: 'cashbox:boxReferences'/)
  const start = ipcMain.indexOf('handle(IPC.cashboxBoxReferences')
  assert.ok(start > 0, 'handler پیدا شد')
  const end = ipcMain.indexOf('\n  handle(', start + 10)
  const body = ipcMain.slice(start, end > 0 ? end : start + 400)
  const gate = body.indexOf('assertPanelUnlocked(PANEL_KEYS.cashClose')
  const read = body.indexOf('cashboxService.boxReferences')
  assert.ok(gate >= 0 && gate < read, 'قفل قبل از خواندن اجرا می‌شود')
})

test('ب) جدول تفکیکی فقط با صندوق فرعی جفت‌شده در گزارش فروش نشان داده می‌شود', () => {
  assert.match(sales, /hasPairedTerminal && appliedFilters\.fromJalali && appliedFilters\.toJalali && \(\s*<TerminalBreakdownTable/)
  assert.match(sales, /import TerminalBreakdownTable from '\.\.\/components\/TerminalBreakdownTable'/)
})

test('ج) جدول از گزارش مبدأ فروش و از عدد مرجع قفل‌دار استفاده می‌کند؛ بدون قفل ستون عدد نمی‌آید', () => {
  assert.match(table, /CH\.terminalOriginReport/)
  assert.match(table, /CH\.cashboxBoxReferences/)
  // عدد مرجع فقط داخل گیت قفل پنل بستن صندوق رندر می‌شود، و درخواست عدد قبل از باز شدن قفل فرستاده نمی‌شود.
  assert.match(table, /<ManagerGate\s+panel=\{PANEL_KEYS\.cashClose\}/)
  assert.match(table, /<RefsTable/)
  const gate = table.indexOf('<ManagerGate')
  const refsCall = table.indexOf('CH.cashboxBoxReferences')
  assert.ok(gate > 0 && refsCall > 0 && refsCall > table.indexOf('function RefsTable'), 'درخواست عدد داخل RefsTable است')
})

test('د) دکمهٔ «جمع کل» و ردیف جمع کل با عدد رسمی کل (refs.total)', () => {
  assert.match(sales, />\s*جمع کل\s*</)
  assert.doesNotMatch(sales, />\s*همه کنار هم\s*</)
  assert.match(table, /data-testid="terminal-breakdown-total"/)
  assert.match(table, /sales\.all\.invoiceGrandTotal/)
  assert.match(table, /data-testid="terminal-breakdown-refs-total"/)
  assert.match(table, /money\(refs\.total\)/)
})
