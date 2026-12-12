/**
 * طرح ۱۴۰۵ · مورد ۴-۱۴۷ (و T3) — کلیدِ درخواستِ صندوق فرعی: مهم‌ترین بندِ دفتر.
 *
 * سمت دروازه:
 *  ۱) همان کلید + همان کانال/ payload ⇒ یک بار اجرا، همان پاسخ (فاکتور دوباره
 *     ساخته نمی‌شود).
 *  ۲) همان کلید + درخواستِ دیگر ⇒ IDEMPOTENCY_MISMATCH.
 *  ۳) کلیدِ تازه ⇒ اجرای تازه.
 *  ۴) دو تماسِ هم‌زمان با یک کلید ⇒ فقط یک اجرا (ورودیِ promise در جدول).
 *
 * سمت کلاینت (T3 — قطع شبکه وسط فروش):
 *  ۵) پاسخِ هرگز‌نرسیده ⇒ کلید نگه داشته می‌شود؛ همان درخواست با همان payload
 *     دوباره با **همان کلید** می‌رود؛ پاسخِ رسیده کلید را تمام می‌کند.
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-147-terminal-idempotency.mjs
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer as createHttpsServer } from 'node:https'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-147-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')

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
const {
  callTerminal,
  forgetTerminalClient,
  __resetTerminalClientForTest,
  __pendingTerminalRetryForTest
} = await import('../../src/main/terminalClient/terminalClient.ts')

const KEY = 'a'.repeat(64)
const K1 = '1'.repeat(64)
const K2 = '2'.repeat(64)
const K3 = '3'.repeat(64)
const SALE = { lines: [], payments: [] }
let gateway = null
let registry = null

const call = (body) => terminalGatewayFetch(gateway.port, '/call', body)
const withKey = (requestKey, payload = SALE) => ({
  number: 1,
  keyHash: KEY,
  channel: 'sale:create',
  payload,
  requestKey,
  version: APP_VERSION
})

test('آماده‌سازی: جفت‌سازی + دسته‌کارِ شمارش‌دار', async () => {
  registry = createTerminalRegistry({ file: join(ROOT, 'terminals.json') })
  await registry.beginPairing()
  const code = JSON.parse(readFileSync(join(ROOT, 'terminals.json'), 'utf8')).pairing.code
  const claimed = await registry.claimPairing(code, KEY)
  assert.equal(claimed.ok, true)
  gateway = await startTerminalGateway({ registry, certDir: ROOT, port: 0, heartbeatMs: 0 })

  let count = 0
  registerTerminalChannel('sale:create', async () => {
    count += 1
    await new Promise((r) => setTimeout(r, 40))
    return { n: count }
  })
  // شمارنده را برای بقیهٔ تست‌ها نگه می‌داریم
  globalThis.__saleCount = () => count
})

test('همان کلید ⇒ یک بار اجرا و همان پاسخ؛ کلیدِ دیگر ⇒ اجرای تازه', async () => {
  const first = await call(withKey(K1))
  assert.equal(first.status, 200)
  assert.deepEqual(first.json, { ok: true, data: { n: 1 } })

  const replay = await call(withKey(K1))
  assert.equal(replay.status, 200)
  assert.deepEqual(replay.json, { ok: true, data: { n: 1 } }, 'فاکتور دوباره ساخته نشد')
  assert.equal(globalThis.__saleCount(), 1)

  const mismatch = await call(withKey(K1, { lines: [{ qty: 2 }], payments: [] }))
  assert.equal(mismatch.status, 400)
  assert.equal(mismatch.json.error, 'IDEMPOTENCY_MISMATCH')

  const second = await call(withKey(K2))
  assert.equal(second.status, 200)
  assert.equal(second.json.data.n, 2, 'کلیدِ تازه یعنی درخواستِ تازه')
  assert.equal(globalThis.__saleCount(), 2)
})

test('دو تماسِ هم‌زمان با یک کلید ⇒ فقط یک اجرا', async () => {
  const before = globalThis.__saleCount()
  const [a, b] = await Promise.all([call(withKey(K3)), call(withKey(K3))])
  assert.equal(a.status, 200)
  assert.equal(b.status, 200)
  assert.deepEqual(a.json, b.json, 'هر دو همان پاسخ را دیدند')
  assert.equal(globalThis.__saleCount(), before + 1, 'دسته‌کار فقط یک بار دوید')
})

test('کلاینت: پاسخِ نرسیده ⇒ کلید نگه داشته می‌شود و با همان کلید دوباره می‌رود', async () => {
  // سرورِ آزمایشی با گواهیِ همان ریشه
  const { ensureTerminalCert } = await import('../../src/main/services/terminal/terminalCert.ts')
  const pems = await ensureTerminalCert(ROOT)
  const cfgPath = join(ROOT, 'terminal-config.json')

  const bodies = []
  const serverA = createHttpsServer({ key: pems.key, cert: pems.cert }, (req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      bodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      // پاسخ هرگز نمی‌رسد: سوکت را می‌بریم (قطعی شبکه وسط فروش)
      req.socket.destroy()
    })
  })
  await new Promise((r) => serverA.listen(0, '127.0.0.1', r))
  const port = serverA.address().port

  writeFileSync(
    cfgPath,
    JSON.stringify({
      host: '127.0.0.1',
      port,
      cert: pems.cert,
      number: 7,
      keyHash: 'b'.repeat(64),
      pairedAt: new Date().toISOString()
    }),
    'utf8'
  )
  __resetTerminalClientForTest()

  await assert.rejects(
    () => callTerminal('sale:create', SALE),
    /ارتباط با صندوق اصلی/,
    'قطعی شبکه پیام فارسی دارد'
  )
  const pending = __pendingTerminalRetryForTest()
  assert.ok(pending, 'کلیدِ تلاشِ ناتمام نگه داشته شد')
  assert.equal(pending.channel, 'sale:create')
  assert.equal(bodies.length, 1)
  const firstKey = bodies[0].requestKey
  assert.match(firstKey, /^[0-9a-f]{64}$/)

  await new Promise((r) => serverA.close(r))
  // همان پورت، سرورِ سالم: درخواستِ دوم باید همان کلید را بفرستد
  const served = []
  const serverB = createHttpsServer({ key: pems.key, cert: pems.cert }, (req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      served.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, data: { v: 1 } }))
    })
  })
  await new Promise((r) => serverB.listen(port, '127.0.0.1', r))

  const ok = await callTerminal('sale:create', SALE)
  assert.deepEqual(ok, { v: 1 })
  assert.equal(served.length, 1)
  assert.equal(served[0].requestKey, firstKey, 'همان کلیدِ ناتمام دوباره رفت (T3)')
  assert.equal(__pendingTerminalRetryForTest(), null, 'پاسخِ رسیده کلید را تمام کرد')

  // تغییرِ سبد ⇒ کلیدِ تازه (همان کلید برای درخواستِ دیگر نمی‌ماند):
  // سرور را می‌بندیم تا باز هم پاسخ نرسد و کلیدِ درخواستِ جدید را ببینیم.
  await new Promise((r) => serverB.close(r))
  await assert.rejects(
    () => callTerminal('sale:create', { lines: [{ qty: 9 }], payments: [] }),
    /ارتباط با صندوق اصلی/
  )
  const pendingNext = __pendingTerminalRetryForTest()
  assert.notEqual(pendingNext.key, firstKey, 'سبدِ دیگر = کلیدِ دیگر')

  forgetTerminalClient()
  __resetTerminalClientForTest()
})

after(async () => {
  if (gateway) await gateway.close().catch(() => {})
  unregisterTerminalChannel('sale:create')
  forgetTerminalClient()
  __resetTerminalClientForTest()
})
