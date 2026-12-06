/**
 * دفتر آزمون ۴-۱۴۸ — پنجرهٔ «اتصال و چاپگر» صندوق فرعی (مورد ۸، گام ۱۰-۶UI).
 *
 * توابع خالصِ پنجره:
 *  • فرم جفت‌سازی: نشانی خالی / پورت نامعتبر / کد غیر هشت‌نویسه ⇐ پیام فارسی؛
 *    درست ⇐ null (دروازه خودش دوباره می‌سنجد)؛
 *  • نشان وضعیت: حالت اصلی ⇐ خالی؛ فرعی ⇐ «🟢/🔴 صندوق N» با رقم فارسی.
 *
 *     node --import ./test/harness/register.mjs tests/test-log/tl-4-148-connection-printer.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { pairFormError, connectionChipText } = await import(
  '../../src/renderer/src/lib/secondaryMode.ts'
)

test('فرم جفت‌سازی: پیامهای فارسی برای هر نادرستی', () => {
  assert.equal(pairFormError('', '24731', 'ABCD2345'), 'نشانی رایانهٔ اصلی را بنویسید.')
  assert.equal(pairFormError('192.168.1.5', 'abc', 'ABCD2345'), 'پورت معتبر نیست.')
  assert.equal(pairFormError('192.168.1.5', '0', 'ABCD2345'), 'پورت معتبر نیست.')
  assert.equal(pairFormError('192.168.1.5', '24731', 'short'), 'کد جفت‌سازی هشت نویسه است.')
  assert.equal(pairFormError('192.168.1.5', '24731', 'ABCD-234'), 'کد جفت‌سازی هشت نویسه است.')
  assert.equal(pairFormError('192.168.1.5', '24731', 'ABCD2345'), null)
})

test('نشان وضعیت: حالت اصلی خالی؛ فرعی «صندوق N» با نقطهٔ اتصال', () => {
  assert.equal(connectionChipText({ mode: 'main', config: null }, null), '')
  assert.equal(connectionChipText({ mode: 'terminal', config: null }, null), '')
  const st = { mode: 'terminal', config: { host: '192.168.1.5', port: 24731, number: 2 } }
  assert.equal(connectionChipText(st, true), '🟢 صندوق ۲')
  assert.equal(connectionChipText(st, false), '🔴 صندوق ۲')
  assert.equal(connectionChipText(st, null), '… صندوق ۲')
})
