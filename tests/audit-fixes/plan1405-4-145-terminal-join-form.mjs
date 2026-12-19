/**
 * طرح ۱۴۰۵ · ۴-۱۴۵ — فرمِ نخستین جفت‌سازیِ رایانهٔ کناری داخل تب «صندوق‌های فرعی».
 *
 * سوراخی که مالک تأیید کرد (۲۰۲۶-۱۲-۰۹): پیش از این، فرمِ ورودِ کد فقط پس از
 * «صندوق فرعی شدن» دیده میشد (دکمهٔ «اتصال و چاپگر» فقط در حالت فرعی) و رایانهٔ
 * تازه راهی برای نخستین جفت‌سازی نداشت. رفع: فرمِ نشانی/پورت/کد با همان
 * `pairFormError`ِ پنجرهٔ اتصال، داخل همین تب (بدون هیچ تغییر در صفحاتِ صندوق اصلی).
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-145-terminal-join-form.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const section = readFileSync('src/renderer/src/components/TerminalsSection.tsx', 'utf8')
const shell = readFileSync('src/renderer/src/components/Shell.tsx', 'utf8')
const { pairFormError } = await import('../../src/renderer/src/lib/secondaryMode.ts')

test('فرم داخل تب است و همان IPC جفت‌سازیِ پنجرهٔ اتصال را صدا میزند', () => {
  assert.ok(section.includes('data-testid="terminal-join-form"'), 'جعبهٔ فرم هست')
  assert.ok(section.includes('CH.terminalPairWithMain'), 'صلِ terminal:pairWithMain')
  assert.ok(/host:\s*joinHost\.trim\(\)/.test(section), 'نشانی از فرم میرود')
  assert.ok(/port:\s*Number\(joinPort\)/.test(section), 'پورت از فرم میرود')
  assert.ok(/code:\s*joinCode\.trim\(\)/.test(section), 'کد از فرم میرود')
  assert.ok(section.includes("useState('24731')"), 'پورت پیش‌فرض همان دروازه (24731)')
})

test('اعتبارسنجی همان pairFormError پنجرهٔ اتصال است (پیامهای فارسی یکسان)', () => {
  assert.ok(section.includes("import { pairFormError } from '../lib/secondaryMode'"), 'ورود از secondaryMode')
  assert.ok(/const err = pairFormError\(joinHost, joinPort, joinCode\)/.test(section), 'پیش از ارسال سنجیده میشود')
  // همان رفتار شناختهشدهٔ tl-4-148
  assert.equal(pairFormError('', '24731', 'ABCD2345'), 'نشانی رایانهٔ اصلی را بنویسید.')
  assert.equal(pairFormError('192.168.1.5', '24731', 'ABCD2345'), null)
})

test('پس از موفقیت: شمارهٔ صندوق + الزامِ یک بار بستن و باز کردن (Shell حالت را هنگام شروع میخواند)', () => {
  assert.ok(section.includes('صندوق ${faDigits(r?.number ?? 0)}'), 'شمارهٔ صندوق در پیام')
  assert.ok(section.includes('برنامه را ببندید و دوباره باز کنید'), 'الزامِ راه‌اندازی تازه')
  // حالت از فایل پیکربندی خوانده میشود؛ Shell آن را فقط هنگام شروع میخواند
  assert.ok(shell.includes('CH.terminalClientStatus'), 'Shell حالت را میخواند')
})

test('صفحات صندوق اصلی دست نخورده‌اند: دکمهٔ «اتصال و چاپگر» همچنان فقط در حالت فرعی', () => {
  assert.ok(
    /\{clientMode === 'terminal' \? \([\s\S]*?اتصال و چاپگر[\s\S]*?\) : null\}/.test(shell),
    'دکمهٔ پنجرهٔ اتصال همچنان gated است (رفتار قبلی حفظ شد)'
  )
})
