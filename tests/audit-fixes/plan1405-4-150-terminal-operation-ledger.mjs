/**
 * طرح صندوق فرعی · دفتر پایدار عملیات Main (terminalOperation).
 *
 *  ۱) همان صندوق + همان کد + همان payload ⇒ handler یک بار اجرا و نتیجهٔ COMMITTED ذخیره می‌شود.
 *  ۲) replay پس از COMMITTED ⇒ handler دوباره اجرا نمی‌شود و همان نتیجه برمی‌گردد.
 *  ۳) همان کد با کانال/payload دیگر ⇒ IDEMPOTENCY_MISMATCH و هیچ اجرای تازه‌ای.
 *  ۴) ردیف PENDING (شبیه‌سازی Restart وسط کار) ⇒ ادامه با payload ذخیره‌شده، نه payload تازهٔ تماس‌گیرنده.
 *  ۵) شکست handler ⇒ ردیف PENDING می‌ماند و getTerminalOperation همان payload را می‌دهد.
 *  ۶) همان کد روی صندوق دیگر ⇒ مستقل از صندوق اول.
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-150-terminal-operation-ledger.mjs
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-150-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')
process.env.HARNESS_SAFE_STORAGE = '1'

const { prisma } = await import('../../src/main/db/client.ts')
const { TERMINAL_CHANNELS, terminalChannelKind } = await import(
  '../../src/main/services/terminal/terminalAllowlist.ts'
)
const { registerTerminalChannel, unregisterTerminalChannel, dispatchTerminal } = await import(
  '../../src/main/services/terminal/terminalSender.ts'
)
const {
  runTerminalOperation,
  getTerminalOperation,
  terminalOperationFingerprint
} = await import('../../src/main/services/terminal/terminalOperationLedger.ts')

const K1 = 'c'.repeat(64)
const K2 = 'd'.repeat(64)
const K3 = 'e'.repeat(64)
const PAYLOAD = { lines: [{ variantId: 1, qty: 1 }], payments: [] }

after(async () => {
  await prisma.$disconnect?.()
})

test('۱-۲) یک بار اجرا و replay بدون اجرای دوباره', async () => {
  let calls = 0
  const execute = async (p) => {
    calls += 1
    return { receiptNo: 1001, lines: p.lines.length }
  }
  const first = await runTerminalOperation({
    terminalNumber: 1, requestKey: K1, channel: 'sale:create', payload: PAYLOAD, execute
  })
  assert.deepEqual(first, { receiptNo: 1001, lines: 1 })
  const replay = await runTerminalOperation({
    terminalNumber: 1, requestKey: K1, channel: 'sale:create', payload: PAYLOAD, execute
  })
  assert.deepEqual(replay, first)
  assert.equal(calls, 1, 'replay نباید handler را دوباره اجرا کند')

  const row = await getTerminalOperation(1, K1)
  assert.equal(row.status, 'COMMITTED')
  assert.deepEqual(row.result, first)
})

test('۳) همان کد با payload یا کانال دیگر رد می‌شود', async () => {
  const execute = async () => {
    throw new Error('نباید اجرا شود')
  }
  await assert.rejects(
    () => runTerminalOperation({
      terminalNumber: 1, requestKey: K1, channel: 'sale:create',
      payload: { lines: [{ variantId: 2, qty: 9 }], payments: [] }, execute
    }),
    (err) => err.code === 'IDEMPOTENCY_MISMATCH'
  )
  await assert.rejects(
    () => runTerminalOperation({
      terminalNumber: 1, requestKey: K1, channel: 'sale:return', payload: PAYLOAD, execute
    }),
    (err) => err.code === 'IDEMPOTENCY_MISMATCH'
  )
})

test('۴) Restart وسط کار: PENDING با payload ذخیره‌شده ادامه می‌یابد', async () => {
  // شبیه‌سازی: درخواست پذیرفته و در جدول ثبت شده، اما پیش از COMMIT پاسخ Main قطع شده است.
  const fingerprint = terminalOperationFingerprint('sale:create', PAYLOAD)
  // همان قالب رمزگذاری harness (safeStorage stub) تا ردیف دست‌ساز با ردیف واقعی یکسان باشد.
  const encryptString = (s) => Buffer.from(s, 'utf8').toString('base64')
  await prisma.terminalOperation.create({
    data: {
      terminalNumber: 2,
      requestKey: K2,
      channel: 'sale:create',
      fingerprint,
      payloadEncrypted: encryptString(JSON.stringify(PAYLOAD)),
      status: 'PENDING',
      updatedAt: new Date()
    }
  })
  const pending = await getTerminalOperation(2, K2)
  assert.equal(pending.status, 'PENDING')
  assert.deepEqual(pending.payload, PAYLOAD)

  // تماس‌گیرندهٔ بعدی payload دیگری می‌فرستد؛ ولی اجرا باید با payload ذخیره‌شده باشد.
  const seen = []
  const result = await runTerminalOperation({
    terminalNumber: 2, requestKey: K2, channel: 'sale:create', payload: PAYLOAD,
    execute: async (p) => {
      seen.push(p)
      return { receiptNo: 2002 }
    }
  })
  assert.deepEqual(result, { receiptNo: 2002 })
  assert.deepEqual(seen, [PAYLOAD])
  assert.equal((await getTerminalOperation(2, K2)).status, 'COMMITTED')
})

test('۵) شکست handler ردیف را PENDING نگه می‌دارد و retry همان را ادامه می‌دهد', async () => {
  await assert.rejects(() => runTerminalOperation({
    terminalNumber: 3, requestKey: K3, channel: 'sale:create', payload: PAYLOAD,
    execute: async () => {
      throw new Error('قطع پیش از commit')
    }
  }), /قطع پیش از commit/)
  const pending = await getTerminalOperation(3, K3)
  assert.equal(pending.status, 'PENDING')

  const result = await runTerminalOperation({
    terminalNumber: 3, requestKey: K3, channel: 'sale:create', payload: PAYLOAD,
    execute: async (p) => ({ ok: true, lines: p.lines.length })
  })
  assert.deepEqual(result, { ok: true, lines: 1 })
  assert.equal((await getTerminalOperation(3, K3)).status, 'COMMITTED')
})

test('۶) همان کد روی صندوق دیگر مستقل است', async () => {
  const result = await runTerminalOperation({
    terminalNumber: 9, requestKey: K1, channel: 'sale:create', payload: PAYLOAD,
    execute: async () => ({ receiptNo: 9009 })
  })
  assert.deepEqual(result, { receiptNo: 9009 })
  assert.deepEqual((await getTerminalOperation(1, K1)).result, { receiptNo: 1001, lines: 1 })
})

test('۷) هر کانال نوشتن از دفتر عبور می‌کند: یک اجرا، replay همان نتیجه، و تعارض کلید', async () => {
  const writeChannels = Object.keys(TERMINAL_CHANNELS).filter((c) => terminalChannelKind(c) === 'write')
  assert.ok(writeChannels.length >= 5, 'فهرست کانال‌های نوشتن باید شناخته شود')
  for (const [i, channel] of writeChannels.entries()) {
    let calls = 0
    registerTerminalChannel(channel, () => {
      calls += 1
      return { channel, n: calls }
    })
    try {
      const key = (i + 10).toString(16).padStart(64, 'a')
      const payload = { probe: channel }
      const first = await dispatchTerminal(channel, payload, 5, key)
      const again = await dispatchTerminal(channel, payload, 5, key)
      assert.deepEqual(again, first, `${channel}: replay باید همان نتیجه را بدهد`)
      assert.equal(calls, 1, `${channel}: handler باید یک بار اجرا شود`)
      await assert.rejects(
        () => dispatchTerminal(channel, { probe: `${channel}-other` }, 5, key),
        (err) => err.code === 'IDEMPOTENCY_MISMATCH',
        `${channel}: همان کلید با محتوای دیگر باید رد شود`
      )
      assert.equal(calls, 1, `${channel}: تعارض نباید اجرای دوم بسازد`)
    } finally {
      unregisterTerminalChannel(channel)
    }
  }
})

