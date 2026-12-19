/**
 * دفتر آزمون ۴-۱۴۵/۴-۱۴۹ — گیتِ مسیر و دکمههای پنل فروش در حالت صندوق فرعی.
 *
 * سوراخِ قبلی: دکمههای «گزارشات فروش» و «تنظیمات» داخل خودِ پنل فروش در حالت
 * فرعی دیده میشدند و صفحهٔ محلیِ رایانهٔ کناری (بدون دادهٔ اصلی) را باز میکردند؛
 * گیتِ مسیرِ سراسری هم فقط `/` را به پنل فروش برمیگرداند. رفع:
 *   • `secondaryPathAllowed` — پنل فروش و صفحهٔ برگشت مجازند؛ هر مسیر دیگری در
 *     حالت فرعی به پنل فروش برمیگردد (Shell)؛
 *   • دو دکمه در حالت فرعی پنهانند (Pos)؛ «برگشت از فروش» میماند.
 *
 *     node --import ./test/harness/register.mjs tests/test-log/tl-4-145-secondary-pos-guard.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const { secondaryPathAllowed, routeAllowedForMode, navForMode } = await import(
  '../../src/renderer/src/lib/secondaryMode.ts'
)
const pos = readFileSync('src/renderer/src/pages/Pos.tsx', 'utf8')
const shell = readFileSync('src/renderer/src/components/Shell.tsx', 'utf8')

test('secondaryPathAllowed: پنل فروش و برگشت مجاز؛ بقیه بسته', () => {
  assert.equal(secondaryPathAllowed('/pos'), true)
  assert.equal(secondaryPathAllowed('/sales-return'), true)
  assert.equal(secondaryPathAllowed('/settings'), false)
  assert.equal(secondaryPathAllowed('/sales-reports'), false)
  assert.equal(secondaryPathAllowed('/'), false)
  assert.equal(secondaryPathAllowed('/secondary-stock'), false)
})

test('نوار/میانبر دستنخورده: فقط پنل فروش (قرارداد tl-4-145 پابرجاست)', () => {
  // گیتِ روتر با گیتِ نوار فرق دارد؛ نوار همچنان فقط /pos را نشان میدهد.
  assert.equal(routeAllowedForMode('terminal', '/sales-return'), false)
  const nav = navForMode('terminal', [
    { title: 'پنل فروش', to: '/pos' },
    { title: 'تنظیمات', to: '/settings' }
  ])
  assert.deepEqual(nav.map((i) => i.to), ['/pos'])
})

test('Shell: هر مسیرِ غیرمجازِ حالت فرعی به پنل فروش برمیگردد', () => {
  assert.ok(shell.includes('secondaryPathAllowed(location.pathname)'), 'گیتِ مسیر با secondaryPathAllowed')
  assert.ok(shell.includes("!secondaryPathAllowed(location.pathname)"), 'شرطِ منفیِ گیت')
})

test('Pos: حالت فرعی از terminalClientStatus خوانده میشود', () => {
  assert.ok(pos.includes('CH.terminalClientStatus'), 'خواندن حالت هنگام شروع')
  assert.ok(/setIsTerminal\(st\?\.mode === 'terminal'\)/.test(pos), 'تبدیل وضعیت به isTerminal')
})

test('Pos: دو دکمه در حالت فرعی پنهانند، برگشت میماند', () => {
  // گزارشات فروش و تنظیمات: داخل شرط !isTerminal
  assert.ok(
    /!isTerminal && \([\s\S]{0,160}nav\('\/sales-reports'\)/.test(pos),
    'دکمهٔ گزارشات فروش شرطی شد'
  )
  assert.ok(/!isTerminal && \([\s\S]{0,160}nav\('\/settings'\)/.test(pos), 'دکمهٔ تنظیمات شرطی شد')
  // برگشت از فروش: هر دو ورودیاش بدون شرط (مجازِ حالت فرعی)
  const retCount = (pos.match(/nav\('\/sales-return'\)/g) ?? []).length
  assert.equal(retCount, 2, 'دو دکمهٔ برگشت سر جایشان')
  assert.ok(
    !/!isTerminal[\s\S]{0,160}nav\('\/sales-return'\)/.test(pos),
    'هیچ دکمهٔ برگشتی پشت شرطِ حالت فرعی نیست'
  )
})
