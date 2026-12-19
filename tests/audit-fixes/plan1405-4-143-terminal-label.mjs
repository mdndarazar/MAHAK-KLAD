/**
 * طرح ۱۴۰۵ · مورد ۴-۱۴۳ — «برچسب صندوق» روی اسناد و پیام ربات (T6/T8/T10).
 *
 *  ۱) بافتِ شمارهٔ صندوق: `runWithTerminalNumber` ⇐ `currentTerminalNumber`.
 *  ۲) `withTerminalLabel` خط ثابت `صندوق: N` را فقط داخل بافت و فقط برای
 *     غیرِ ACCESS_EVENT می‌افزاید.
 *  ۳) انتهابه‌ای: `dispatchTerminal(..., number)` ⇐ handler همان شماره را می‌بیند
 *     و ردیفِ واقعیِ AuditLog خط `صندوق: N` دارد (همان چیزی که T10 می‌شمارد:
 *     `/صندوق: ?[۰-۹0-9]/`).
 *  ۴) پیام ربات: `parseTerminalLine` و رویدادهای `auditPageToEvents` خط
 *     «صندوق: ۲» را زیرِ همان رویداد می‌گذارند (T8: هر پیام با نام صندوق).
 *  ۵) دروازه: `/call` شمارهٔ ثابتِ جفت‌سازی‌شده را به dispatch می‌رساند.
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-143-terminal-label.mjs
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-143-label-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')

const {
  runWithTerminalNumber,
  currentTerminalNumber,
  withTerminalLabel
} = await import('../../src/main/services/locks/callContext.ts')
const { dispatchTerminal, registerTerminalChannel, unregisterTerminalChannel } = await import(
  '../../src/main/services/terminal/terminalSender.ts'
)
const { audit } = await import('../../src/main/services/AuditService.ts')
const { prisma } = await import('../../src/main/db/client.ts')
const { parseTerminalLine, auditPageToEvents, emptyLookups } = await import(
  '../../src/main/services/cloud/messenger/messengerEvents.ts'
)
const { APP_VERSION } = await import('../../src/shared/appVersion.ts')
const { createTerminalRegistry } = await import(
  '../../src/main/services/terminal/terminalRegistry.ts'
)
const { startTerminalGateway, terminalGatewayFetch } = await import(
  '../../src/main/services/terminal/terminalGateway.ts'
)

test('بافت شمارهٔ صندوق و خط ثابت برچسب', () => {
  assert.equal(currentTerminalNumber(), null, 'بیرون از بافت ⇒ بدون شماره')
  runWithTerminalNumber(2, () => {
    assert.equal(currentTerminalNumber(), 2)
    assert.equal(withTerminalLabel('SALE_CREATE', 'متن قدیمی'), 'متن قدیمی\nصندوق: 2')
    assert.equal(withTerminalLabel('SALE_CREATE', null), 'صندوق: 2')
    assert.equal(withTerminalLabel('ACCESS_EVENT', 'x'), 'x', 'ACCESS_EVENT خودش داده دارد')
  })
  assert.equal(currentTerminalNumber(), null, 'بافت تمامشده پاک می‌شود')
  runWithTerminalNumber(null, () => assert.equal(currentTerminalNumber(), null))
  runWithTerminalNumber(0, () => assert.equal(currentTerminalNumber(), null))
  // صندوق اصلیِ IPC هیچ‌وقت وارد این بافت نمی‌شود.
  assert.equal(withTerminalLabel('SALE_CREATE', 'base'), 'base')
})

test('dispatch با شمارهٔ صندوق ⇐ ردیف AuditLog خط «صندوق: N» دارد (T10)', async () => {
  let seen = null
  registerTerminalChannel('sale:create', async () => {
    seen = currentTerminalNumber()
    await audit(prisma, {
      action: 'SALE_CREATE',
      entity: 'SaleInvoice',
      entityId: 1,
      userId: null,
      note: 'بدون برچسبِ دستی'
    })
    return { ok: 1 }
  })
  try {
    const r = await dispatchTerminal('sale:create', { lines: [], payments: [] }, 2)
    assert.deepEqual(r, { ok: 1 })
    assert.equal(seen, 2, 'handler داخل بافتِ شمارهٔ صندوق اجرا شد')
    const row = await prisma.auditLog.findFirst({ orderBy: { id: 'desc' } })
    assert.match(String(row.note), /صندوق: ?2/, 'خط ثابت برچسب روی ردیف نشست')
    // بدون شماره (مسیر IPC اصلی) ⇒ بدون خط.
    await dispatchTerminal('sale:create', {}, null)
    const row2 = await prisma.auditLog.findFirst({ orderBy: { id: 'desc' } })
    assert.ok(!/صندوق: ?/.test(String(row2.note)), 'صندوق اصلی برچسب ندارد')
  } finally {
    unregisterTerminalChannel('sale:create')
  }
})

test('پیام ربات: parseTerminalLine و رویدادِ audit با خط «صندوق: ۲» (T8)', () => {
  assert.equal(parseTerminalLine('متن آزاد\nصندوق: 2'), 2)
  assert.equal(parseTerminalLine('صندوق: ۲'), 2, 'ارقام فارسی هم خوانده می‌شود')
  assert.equal(parseTerminalLine('صندوق:12'), 12)
  assert.equal(parseTerminalLine('بدون برچسب'), null)
  assert.equal(parseTerminalLine(null), null)

  const row = {
    id: 1,
    at: Date.now(),
    userId: null,
    action: 'SALE_CREATE',
    entity: 'SaleInvoice',
    entityId: 7,
    after: JSON.stringify({ receiptNo: 7, grandTotal: 1000, paidTotal: 1000 }),
    note: 'متن آزاد که هرگز عیناً نمی‌آید\nصندوق: 2'
  }
  const ctx = { offsetHours: 0, threshold: 100_000, includeCustomerName: false, data: emptyLookups() }
  const events = auditPageToEvents([row], ctx, { closeShiftIds: [] })
  assert.ok(events.length > 0, 'رویداد ساخته شد')
  const lines = events[0].lines.join('\n')
  assert.match(lines, /صندوق: ۲/, 'خط برچسب زیرِ رویدادِ پیام است')
  assert.ok(!lines.includes('متن آزاد'), 'متن آزادِ note هرگز عیناً نمی‌آید')
})

test('دروازه: /call شمارهٔ جفت‌سازی‌شده را به dispatch می‌رساند', async () => {
  const registry = createTerminalRegistry({ file: join(ROOT, 'terminals.json') })
  await registry.beginPairing()
  const code = JSON.parse(readFileSync(join(ROOT, 'terminals.json'), 'utf8')).pairing.code
  const KEY = 'c'.repeat(64)
  const claimed = await registry.claimPairing(code, KEY)
  assert.equal(claimed.ok, true)
  const gateway = await startTerminalGateway({ registry, certDir: ROOT, port: 0, heartbeatMs: 0 })
  let seenNumber = null
  registerTerminalChannel('shift:current', async () => {
    seenNumber = currentTerminalNumber()
    return { open: true }
  })
  try {
    const res = await terminalGatewayFetch(gateway.port, '/call', {
      number: 1,
      keyHash: KEY,
      channel: 'shift:current',
      payload: {},
      version: APP_VERSION
    })
    assert.equal(res.status, 200)
    assert.equal(seenNumber, 1, 'شمارهٔ صندوقِ جفت‌سازی‌شده به بافت رسید')
  } finally {
    unregisterTerminalChannel('shift:current')
    await gateway.close().catch(() => {})
  }
})

after(() => {
  unregisterTerminalChannel('sale:create')
  unregisterTerminalChannel('shift:current')
})
