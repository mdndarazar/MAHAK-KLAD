/**
 * طرح صندوق فرعی §۷ بند ۱۵ — اصلاح یا تغییر اسناد برگشت/تعویض از صندوق فرعی ممنوع است.
 *
 *  ۱) مجموعهٔ کانال‌های نوشتن دقیقاً همان فهرست بازبینی‌شده است؛ هر کانال نوشتن تازه
 *     باید دوباره با بند ۱۵ سنجیده و این فهرست به‌روز شود.
 *  ۲) هیچ نام کانالی فعل ویرایش/ابطال/حذف ندارد.
 *  ۳) کانال‌های ابطال/ویرایش ساختگی در allowlist رد می‌شوند (`CHANNEL`).
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-151-terminal-no-mutation-channels.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  TERMINAL_CHANNELS,
  terminalChannelKind,
  validateTerminalRequest
} from '../../src/main/services/terminal/terminalAllowlist.ts'

const REVIEWED_WRITE_CHANNELS = [
  'midnight-close:skip',
  'midnight-close:submit',
  'sale:create',
  'sale:exchange:create',
  'sale:return',
  'print:invoice',
  'print:job:ack',
  'credit:seller-reprint'
].sort()

const MUTATING_VERBS = new Set(['update', 'void', 'cancel', 'edit', 'delete', 'remove', 'reverse', 'modify', 'override'])
/** نشانه‌ها (بر اساس `:` و `-` و مرز camelCase) — تطابق کلمه‌ای، نه زیررشته (تا «reprint» و «priceAdjust» غلط نگیرند). */
const tokens = (name) => name.split(/[:-]|(?=[A-Z])/).map((t) => t.toLowerCase())

test('۱) مجموعهٔ کانال‌های نوشتن همان فهرست بازبینی‌شده است', () => {
  const writes = Object.keys(TERMINAL_CHANNELS)
    .filter((c) => terminalChannelKind(c) === 'write')
    .sort()
  assert.deepEqual(writes, REVIEWED_WRITE_CHANNELS)
})

test('۲) هیچ کانال ثبت‌شده‌ای فعل ویرایش/ابطال/حذف ندارد', () => {
  const offenders = Object.keys(TERMINAL_CHANNELS).filter((c) => tokens(c).some((t) => MUTATING_VERBS.has(t)))
  assert.deepEqual(offenders, [])
})

test('۳) کانال‌های ابطال/ویرایش ساختگی رد می‌شوند', async () => {
  for (const channel of ['sale:return:void', 'sale:exchange:update', 'sale:return:cancel', 'sale:return:edit']) {
    const r = await validateTerminalRequest(channel, { returnId: 1 })
    assert.equal(r.ok, false, channel)
    assert.equal(r.error, 'CHANNEL', channel)
  }
})
