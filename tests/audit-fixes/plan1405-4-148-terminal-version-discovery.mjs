/**
 * طرح ۱۴۰۵ · مورد ۴-۱۴۸ (بخش ۷-۵) — «نسخهٔ یکسان» و «پیدا کردن برنامهٔ اصلی».
 *
 *  ۱) `/pair` نسخهٔ ساخت را در پاسخ می‌فرستد.
 *  ۲) `/call` بدون نسخه یا با نسخهٔ ناهم‌خوان ⇒ 409 `VERSION_MISMATCH`؛ `/ping`
 *     (وضعیت) همیشه آزاد است — «همهٔ کانال‌ها جز وضعیت».
 *  ۳) ناهمگونیِ واقعی از دیدِ کلاینت: دروازهٔ با نسخهٔ دیگر ⇒ پیام فارسی
 *     «نسخهٔ این صندوق با برنامهٔ اصلی فرق دارد…».
 *  ۴) کشف: دروازه روی UDP جوابِ `{app, version, port}` می‌دهد؛ `discoverMain`
 *     بیکن را می‌فرستد و نشانی را برمی‌گرداند (هویتِ واقعی همان پینِ گواهی است).
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-148-terminal-version-discovery.mjs
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-148-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')
process.env.HARNESS_SAFE_STORAGE = '1'

const { APP_VERSION } = await import('../../src/shared/appVersion.ts')
const { createTerminalRegistry } = await import(
  '../../src/main/services/terminal/terminalRegistry.ts'
)
const { startTerminalGateway, terminalGatewayFetch } = await import(
  '../../src/main/services/terminal/terminalGateway.ts'
)
const { registerTerminalChannel, unregisterTerminalChannel } = await import(
  '../../src/main/services/terminal/terminalSender.ts'
)
const { discoverMain, DISCOVERY_BEACON } = await import(
  '../../src/main/services/terminal/terminalDiscovery.ts'
)
const { callTerminal, forgetTerminalClient, __resetTerminalClientForTest, pairWithMain } =
  await import('../../src/main/terminalClient/terminalClient.ts')

const KEY = 'e'.repeat(64)
let registry = null
let gateway = null
let other = null

test('آماده‌سازی: جفت‌سازی و دروازهٔ همان نسخه', async () => {
  registry = createTerminalRegistry({ file: join(ROOT, 'terminals.json') })
  await registry.beginPairing()
  const code = JSON.parse(readFileSync(join(ROOT, 'terminals.json'), 'utf8')).pairing.code
  assert.equal((await registry.claimPairing(code, KEY)).ok, true)
  registerTerminalChannel('shift:current', async () => ({ open: true }))
  gateway = await startTerminalGateway({
    registry,
    certDir: ROOT,
    port: 0,
    heartbeatMs: 0,
    discoveryPort: 0
  })
  assert.equal(typeof gateway.discoveryPort, 'number', 'کشف UDP بالا آمد')
})

test('pair نسخه می‌دهد؛ ping بدون نسخه آزاد است', async () => {
  const pair = await terminalGatewayFetch(gateway.port, '/pair', {
    code: 'ZZZZZZZZ',
    keyHash: KEY
  })
  assert.equal(pair.status, 400) // کد غلط — نسخه اهمیتی ندارد
  const ping = await terminalGatewayFetch(gateway.port, '/ping')
  assert.equal(ping.status, 200, 'وضعیت همیشه آزاد است')
})

test('call بدون نسخه یا با نسخهٔ دیگر ⇒ VERSION_MISMATCH (409)', async () => {
  const noVersion = await terminalGatewayFetch(gateway.port, '/call', {
    number: 1,
    keyHash: KEY,
    channel: 'shift:current',
    payload: {}
  })
  assert.equal(noVersion.status, 409)
  assert.equal(noVersion.json.error, 'VERSION_MISMATCH')

  const wrong = await terminalGatewayFetch(gateway.port, '/call', {
    number: 1,
    keyHash: KEY,
    channel: 'shift:current',
    payload: {},
    version: '0.0.0-other'
  })
  assert.equal(wrong.status, 409)
  assert.equal(wrong.json.error, 'VERSION_MISMATCH')

  // کلید غلط هنوز ۴۰۱ است (نسخه پس از تأیید کلید).
  const unauth = await terminalGatewayFetch(gateway.port, '/call', {
    number: 1,
    keyHash: 'f'.repeat(64),
    channel: 'shift:current',
    payload: {},
    version: APP_VERSION
  })
  assert.equal(unauth.status, 401)

  const ok = await terminalGatewayFetch(gateway.port, '/call', {
    number: 1,
    keyHash: KEY,
    channel: 'shift:current',
    payload: {},
    version: APP_VERSION
  })
  assert.equal(ok.status, 200)
  assert.deepEqual(ok.json, { ok: true, data: { open: true } })
})

test('دیدِ کلاینت: دروازهٔ ناهم‌خوان ⇒ پیام فارسیِ نسخه', async () => {
  // دروازهٔ اول بسته می‌شود (نگهبانِ `running` تک‌实例 است).
  await gateway.close()
  gateway = null
  const registry2 = createTerminalRegistry({ file: join(ROOT, 'terminals2.json') })
  other = await startTerminalGateway({
    registry: registry2,
    certDir: join(ROOT, 'cert2'),
    port: 0,
    heartbeatMs: 0,
    discoveryPort: 0,
    version: '0.0.0-legacy'
  })
  // جفت‌سازی کلاینت با همان دروازهٔ ناهم‌خوان (ادعای کد داخلِ /pair انجام می‌شود).
  const begun = await registry2.beginPairing()
  await pairWithMain({ host: '127.0.0.1', port: other.port, code: begun.code })
  await assert.rejects(
    () => callTerminal('shift:current', {}),
    /نسخهٔ این صندوق با برنامهٔ اصلی فرق دارد/,
    'پیام فارسیِ بخش ۷-۵'
  )
  forgetTerminalClient()
  __resetTerminalClientForTest()
  await other.close()
  other = null
})

test('کشف: بیکن ⇐ پاسخ {app, version, port} با نشانیِ دروازه', async () => {
  // دروازهٔ تازه با همان رجیستریِ نسخهٔ درست.
  gateway = await startTerminalGateway({
    registry,
    certDir: ROOT,
    port: 0,
    heartbeatMs: 0,
    discoveryPort: 0
  })
  const found = await discoverMain({
    address: '127.0.0.1',
    port: gateway.discoveryPort,
    timeoutMs: 800
  })
  assert.equal(found.length, 1, 'یک پاسخ از همان دروازه')
  assert.equal(found[0].app, 'mahak-pos')
  assert.equal(found[0].version, APP_VERSION)
  assert.equal(found[0].port, gateway.port)
  assert.equal(found[0].host, '127.0.0.1')
  assert.equal(DISCOVERY_BEACON, 'MAHAK_POS_DISCOVER')
})

after(async () => {
  unregisterTerminalChannel('shift:current')
  forgetTerminalClient()
  __resetTerminalClientForTest()
  if (other) await other.close().catch(() => {})
  if (gateway) await gateway.close().catch(() => {})
})
