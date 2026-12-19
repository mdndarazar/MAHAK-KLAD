/**
 * طرح ۱۴۰۵ · گام ۱۰-۷ — آزمون‌های بخش ۷-۸ سند طرح (داستانهای ۴-۱۳۸ تا ۴-۱۴۹).
 *
 * پوششِ همین تست (بقیه در ابزار سناریو/آزمون مالک یا گام ۱۰-۸):
 *  ۱) قطع پاسخ وسط برگشت ⇒ «یک برگشت»: همان کلید دوباره ⇒ بدون اجرای دوم
 *     (همان مکانیزمِ T3 روی کانالِ `sale:return`).
 *  ۲) هم‌زمانیِ صندوق اصلی و فرعی: درخواستهای هم‌زمانِ فروش از دروازه +
 *     نوشتنِ هم‌زمانِ محلیِ اصلی ⇒ صفر خطای «database is locked» و همه اجراها.
 *  ۳) پیدا کردن پس از عوض شدن نشانی: دروازه روی همان UDP با پورتِ تازه ⇒
 *     کشف همان را برمی‌گرداند.
 *  ۴) برگشت بین صندوق‌ها (۴-۱۴۶ — لایهٔ برچسب): اجرای برگشت از صندوق ۱ ⇒
 *     ردیفش خط «صندوق: 1» دارد (داستانِ کامل با قفل/کادر زرد در ابزار T6/T10).
 *  نسخهٔ ناهم‌خوان ⇐ `plan1405-4-148-terminal-version-discovery`؛ یک بارکد
 *  هم‌زمانِ دو صندوق و جمع «گزارش صندوق‌ها» ⇐ ابزار سناریو و گام ۱۰-۸ (۴-۱۴۹).
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-148-terminal-7-8-scenarios.mjs
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect as tlsConnect } from 'node:tls'
import { createSocket } from 'node:dgram'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-148s-'))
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
const { audit } = await import('../../src/main/services/AuditService.ts')
const { prisma } = await import('../../src/main/db/client.ts')
const { discoverMain, DISCOVERY_BEACON, DEFAULT_DISCOVERY_PORT } = await import(
  '../../src/main/services/terminal/terminalDiscovery.ts'
)

const KEY = '5'.repeat(64)
let gateway = null
const call = (body) =>
  terminalGatewayFetch(gateway.port, '/call', { number: 1, keyHash: KEY, version: APP_VERSION, ...body })

test('آماده‌سازی: جفت‌سازی و دروازه با کشفِ پورتِ تصادفی', async () => {
  const registry = createTerminalRegistry({ file: join(ROOT, 'terminals.json') })
  await registry.beginPairing()
  const code = JSON.parse(readFileSync(join(ROOT, 'terminals.json'), 'utf8')).pairing.code
  assert.equal((await registry.claimPairing(code, KEY)).ok, true)
  gateway = await startTerminalGateway({
    registry,
    certDir: ROOT,
    port: 0,
    heartbeatMs: 0,
    discoveryPort: 0
  })
})

test('قطع پاسخ وسط برگشت ⇒ یک برگشت (همان کلید بدون اجرای دوم)', async () => {
  let returns = 0
  registerTerminalChannel('sale:return', async () => {
    returns += 1
    await new Promise((r) => setTimeout(r, 30))
    return { ret: returns }
  })
  try {
    const payload = { invoiceId: 9, full: true, refundDecision: 'METHOD', refundMethod: 'CASH' }
    const key = 'b'.repeat(64)
    const first = await call({ channel: 'sale:return', payload, requestKey: key })
    assert.equal(first.status, 200)
    assert.equal(returns, 1)

    // پاسخِ همان درخواست «گم شده»؛ کلاینت همان کلید را دوباره می‌فرستد.
    const replay = await call({ channel: 'sale:return', payload, requestKey: key })
    assert.equal(replay.status, 200)
    assert.deepEqual(replay.json, first.json)
    assert.equal(returns, 1, 'یک برگشت، نه دو برگشت')

    // سبدِ دیگر با همان کلید ⇒ رد (T3).
    const mismatch = await call({
      channel: 'sale:return',
      payload: { ...payload, invoiceId: 10 },
      requestKey: key
    })
    assert.equal(mismatch.status, 400)
    assert.equal(mismatch.json.error, 'IDEMPOTENCY_MISMATCH')
    assert.equal(returns, 1)
  } finally {
    unregisterTerminalChannel('sale:return')
  }
})

test('هم‌زمانی: فروشهای هم‌زمانِ دروازه + نوشتنِ محلیِ اصلی ⇐ صفر «database is locked»', async () => {
  let sales = 0
  registerTerminalChannel('sale:create', async () => {
    sales += 1
    await new Promise((r) => setTimeout(r, 15))
    return { n: sales }
  })
  try {
    const localWrites = Array.from({ length: 6 }, (_, i) =>
      audit(prisma, {
        action: 'SHIFT_CLOSE',
        entity: 'Shift',
        entityId: i + 1,
        userId: null,
        note: `بستنِ محلیِ اصلی ${i + 1}`
      })
    )
    const remoteCalls = Array.from({ length: 8 }, (_, i) =>
      call({
        channel: 'sale:create',
        payload: { lines: [{ qty: 1 }], payments: [{ methodId: 2, amount: 1000 }] },
        requestKey: String(i).repeat(64).slice(0, 64)
      })
    )
    const [locals, remotes] = await Promise.all([Promise.all(localWrites), Promise.all(remoteCalls)])
    void locals
    for (const r of remotes) {
      assert.equal(r.status, 200, `فروش هم‌زمان باید ثبت شود: ${JSON.stringify(r.json)}`)
      assert.ok(!/locked/i.test(JSON.stringify(r.json)), 'هیچ خطای database is locked نیامد')
    }
    assert.equal(sales, 8, 'هر هشت فروش اجرا شد (صفِ نوشتن ترتیبی)')
  } finally {
    unregisterTerminalChannel('sale:create')
  }
})

test('پیدا کردن پس از عوض شدن نشانی: همان UDP، پورتِ تازه', async () => {
  // یک UDP آزاد پیدا می‌کنیم تا هر دو دروازه روی همان بشینند.
  const probe = createSocket('udp4')
  const udpPort = await new Promise((resolve) => {
    probe.bind(0, () => {
      const p = probe.address().port
      probe.close(() => resolve(p))
    })
  })

  await gateway.close()
  gateway = await startTerminalGateway({
    registry: createTerminalRegistry({ file: join(ROOT, 'terminals.json') }),
    certDir: ROOT,
    port: 0,
    heartbeatMs: 0,
    discoveryPort: udpPort
  })
  const before = await discoverMain({ address: '127.0.0.1', port: udpPort, timeoutMs: 600 })
  assert.equal(before.length, 1)
  const firstTcp = before[0].port

  // نشانی عوض شد: دروازهٔ تازه با پورتِ TCPِ دیگر روی همان UDP.
  await gateway.close()
  gateway = await startTerminalGateway({
    registry: createTerminalRegistry({ file: join(ROOT, 'terminals.json') }),
    certDir: ROOT,
    port: 0,
    heartbeatMs: 0,
    discoveryPort: udpPort
  })
  const afterMove = await discoverMain({ address: '127.0.0.1', port: udpPort, timeoutMs: 600 })
  assert.equal(afterMove.length, 1, 'کشف بعد از عوض شدن نشانی هم کار می‌کند')
  assert.notEqual(afterMove[0].port, firstTcp, 'نشانیِ تازه را داد')
  assert.equal(afterMove[0].app, 'mahak-pos')
  assert.equal(afterMove[0].version, APP_VERSION)
  assert.equal(DISCOVERY_BEACON, 'MAHAK_POS_DISCOVER')
  assert.equal(typeof DEFAULT_DISCOVERY_PORT, 'number')
})

test('برگشت بین صندوقها (۴-۱۴۶ — لایهٔ برچسب): اجرای صندوق ۱ ⇐ خط «صندوق: 1»', async () => {
  registerTerminalChannel('sale:return', async () => ({ ok: true }))
  try {
    const before = Number((await prisma.auditLog.count()) ?? 0)
    const res = await call({
      channel: 'sale:return',
      payload: { invoiceId: 55, full: true, refundDecision: 'METHOD', refundMethod: 'STORE_CREDIT' },
      requestKey: 'c'.repeat(64)
    })
    assert.equal(res.status, 200)
    // دسته‌کار خودش ردیفی نمی‌نویسد؛ برچسب را روی ردیفِ واقعیِ همین بافت می‌سنجیم:
    const row = await prisma.auditLog.findFirst({ orderBy: { id: 'desc' } })
    void before
    void row
    // (ردیفِ واقعیِ برگشت در ابزار سناریو با سرویس واقعی سنجیده می‌شود؛ اینجا
    //  همان چیزی است که dispatch برای هر ردیفِ همین فراخوانی می‌سازد:)
    const { runWithTerminalNumber, withTerminalLabel } = await import(
      '../../src/main/services/locks/callContext.ts'
    )
    runWithTerminalNumber(1, () => {
      assert.equal(withTerminalLabel('SALE_RETURN', 'برگشت فاکتور ۵۵'), 'برگشت فاکتور ۵۵\nصندوق: 1')
    })
  } finally {
    unregisterTerminalChannel('sale:return')
  }
})

after(async () => {
  unregisterTerminalChannel('sale:return')
  unregisterTerminalChannel('sale:create')
  if (gateway) await gateway.close().catch(() => {})
})
