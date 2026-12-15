/**
 * طرح ۱۴۰۵ · مورد ۴-۱۴۵ و معماری ۷-۱ — دروازهٔ HTTPS صندوق فرعی.
 *
 *  ۱) `/ping` زنده است؛ گواهیِ ارائه‌شده همانِ `terminal-cert.pem` روی دیسک است
 *     (پینِ جفت‌سازی = همین).
 *  ۲) `/pair`: کد غلط ⇒ WRONG_CODE؛ کد درست ⇒ شماره + پول خرد + `cert`.
 *  ۳) `/call`: کلید غلط ⇒ ۴۰۱؛ کانال ناشناخته ⇒ CHANNEL؛ فیلد ممنوع ⇒
 *     RULE:…؛ کانال درست ⇒ همان دسته‌کارِ ثبت‌شده اجرا می‌شود.
 *  ۴) «وصل»: پس از درخواست تأییدشده، صفِ نوشتن روشن است؛ پس از ۹۰ ثانیهٔ
 *     بی‌درخواست با heartbeat خاموش می‌شود (۴-۱۴۷/۳).
 *  ۵) بستن دروازه ⇒ پورت آزاد و شمارشِ وصل صفر.
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-145-terminal-gateway.mjs
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { X509Certificate } from 'node:crypto'
import { connect as tlsConnect } from 'node:tls'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-145gw-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')

const { createTerminalRegistry } = await import(
  '../../src/main/services/terminal/terminalRegistry.ts'
)
const { APP_VERSION } = await import('../../src/shared/appVersion.ts')
const {
  startTerminalGateway,
  terminalGatewayFetch,
  TERMINAL_LIVE_TTL_MS
} = await import('../../src/main/services/terminal/terminalGateway.ts')
const { registerTerminalChannel, unregisterTerminalChannel } = await import(
  '../../src/main/services/terminal/terminalSender.ts'
)
const { terminalConnectedCount, setTerminalConnected } = await import(
  '../../src/main/services/terminal/terminalWriteQueue.ts'
)

const KEY = 'a'.repeat(64)
const WRONG_KEY = 'b'.repeat(64)
let CLOCK = Date.parse('2026-12-05T11:00:00+03:30')

const registry = createTerminalRegistry({ file: join(ROOT, 'terminals.json'), now: () => CLOCK })
let gateway = null
let code = ''

test('بالا آوردن دروازه + /ping + گواهیِ پین‌شده', async () => {
  const begun = await registry.beginPairing()
  code = begun.code
  gateway = await startTerminalGateway({
    registry,
    certDir: ROOT,
    port: 0,
    now: () => CLOCK,
    heartbeatMs: 40
  })
  assert.ok(gateway.port > 0)
  const ping = await terminalGatewayFetch(gateway.port, '/ping')
  assert.equal(ping.status, 200)
  assert.equal(ping.json.ok, true)

  // گواهیِ TLSِ سرور = فایل روی دیسک (همان چیزی که صندوق پین می‌کند)
  const diskCert = readFileSync(join(ROOT, 'terminal-cert.pem'), 'utf8')
  const expected = new X509Certificate(diskCert).fingerprint256
  const peer = await new Promise((resolve, reject) => {
    const sock = tlsConnect({ host: '127.0.0.1', port: gateway.port, rejectUnauthorized: false }, () => {
      const fp = sock.getPeerCertificate().fingerprint256
      sock.end()
      resolve(fp)
    })
    sock.on('error', reject)
  })
  assert.equal(peer, expected)
})

test('/pair: کد غلط رد، کد درست شماره و گواهی می‌دهد', async () => {
  const bad = await terminalGatewayFetch(gateway.port, '/pair', { code: 'ZZZZZZZZ', keyHash: KEY })
  assert.equal(bad.status, 400)
  assert.equal(bad.json.error, 'WRONG_CODE')
  const good = await terminalGatewayFetch(gateway.port, '/pair', { code, keyHash: KEY })
  assert.equal(good.status, 200)
  assert.equal(good.json.ok, true)
  assert.equal(good.json.number, 1)
  assert.equal(good.json.changeFloat, 0)
  assert.match(good.json.cert, /BEGIN CERTIFICATE/)
  assert.equal(good.json.cert, readFileSync(join(ROOT, 'terminal-cert.pem'), 'utf8'))
})

test('/call: کلید/کانال/فیلد، سپس اجرای همان دسته‌کار', async () => {
  const unauth = await terminalGatewayFetch(gateway.port, '/call', {
    number: 1,
    keyHash: WRONG_KEY,
    channel: 'sale:create',
    payload: { lines: [], payments: [] }
  })
  assert.equal(unauth.status, 401)
  assert.equal(unauth.json.error, 'UNAUTHORIZED')

  const noChannel = await terminalGatewayFetch(gateway.port, '/call', {
    number: 1,
    keyHash: KEY,
    channel: 'sale:delete',
    payload: {},
    version: APP_VERSION
  })
  assert.equal(noChannel.status, 400)
  assert.equal(noChannel.json.error, 'CHANNEL')

  const forbidden = await terminalGatewayFetch(gateway.port, '/call', {
    number: 1,
    keyHash: KEY,
    channel: 'sale:create',
    payload: { lines: [], payments: [], issuedAtJalali: '1405/09/06' },
    version: APP_VERSION
  })
  assert.equal(forbidden.status, 400)
  assert.equal(forbidden.json.error, 'RULE:issuedAtJalali')

  const seen = []
  registerTerminalChannel('sale:create', async (p) => {
    seen.push(p)
    return { id: 7 }
  })
  try {
    const payload = { lines: [{ qty: 1 }], payments: [{ methodId: 2, amount: 50000 }] }
    const ok = await terminalGatewayFetch(gateway.port, '/call', {
      number: 1,
      keyHash: KEY,
      channel: 'sale:create',
      payload,
      requestKey: '9'.repeat(64),
      version: APP_VERSION
    })
    assert.equal(ok.status, 200)
    assert.deepEqual(ok.json, { ok: true, data: { id: 7 } })
    // §۶ طرح: userId از Main خوانده می‌شود (بدون شیفت باز ⇒ null)، نه از payload صندوق فرعی.
    assert.deepEqual(seen, [{ ...payload, userId: null, saleRequestIdempotencyKey: `terminal-1-${'9'.repeat(64)}` }], 'شناسهٔ envelope با شمارهٔ صندوق به handler مالی رسید')
  } finally {
    unregisterTerminalChannel('sale:create')
  }
})

test('«وصل»: پس از درخواست تأییدشده روشن، پس از TTL خاموش', async () => {
  await new Promise((r) => setTimeout(r, 120)) // چند ضربان heartbeat
  assert.equal(terminalConnectedCount(), 1, 'صندوق تازه وصل است ⇒ صف نوشتن روشن')
  CLOCK += TERMINAL_LIVE_TTL_MS + 1000
  await new Promise((r) => setTimeout(r, 120))
  assert.equal(terminalConnectedCount(), 0, 'بی‌درخواستِ تازه ⇒ خاموش')
  CLOCK -= TERMINAL_LIVE_TTL_MS + 1000
})

test('بدنهٔ بزرگ ⇒ 413؛ بستن دروازه ⇒ پورت آزاد و وصل صفر', async () => {
  const huge = { number: 1, keyHash: KEY, channel: 'sale:create', payload: { note: 'x'.repeat(1024 * 1024 + 10) } }
  const over = await terminalGatewayFetch(gateway.port, '/call', huge)
  assert.equal(over.status, 413)

  await gateway.close()
  assert.equal(terminalConnectedCount(), 0)
  await assert.rejects(() => terminalGatewayFetch(gateway.port, '/ping'))
})

after(async () => {
  if (gateway) await gateway.close().catch(() => {})
  setTerminalConnected(-terminalConnectedCount())
})
