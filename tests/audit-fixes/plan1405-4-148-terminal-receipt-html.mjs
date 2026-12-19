/**
 * طرح ۱۴۰۵ · گام UI چاپ (مورد ۸/۹، ۴-۱۴۸) — `print:invoiceHtml` از راه دروازه.
 *
 * قرارداد: صندوق فرعی رسید را از اصلی می‌گیرد (ساخت HTML با همان
 * `invoiceHtml`ِ چاپ) و روی چاپگر خودش با `print:htmlLocal` (محلی — عمداً در
 * فهرست مجاز نیست) چاپ می‌کند. این تست سوی دروازه را می‌سنجد:
 *  ۱) سندِ همان صندوق ⇐ 200 با HTML رسید؛
 *  ۲) سندِ صندوقِ دیگر ⇐ 403 OWNERSHIP (همان قاعدهٔ print:invoice)؛
 *  ۳) بدون invoiceId ⇐ 400 FIELD؛
 *  ۴) `print:htmlLocal` در دروازه ⇐ CHANNEL (چاپ فقط محلی).
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-148-terminal-receipt-html.mjs
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-148h-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { APP_VERSION } = await import('../../src/shared/appVersion.ts')
const { createTerminalRegistry } = await import(
  '../../src/main/services/terminal/terminalRegistry.ts'
)
const { startTerminalGateway, terminalGatewayFetch } = await import(
  '../../src/main/services/terminal/terminalGateway.ts'
)
const { prisma } = await import('../../src/main/db/client.ts')
const { printService } = await import('../../src/main/services/PrintService.ts')
const { registerTerminalChannel, unregisterTerminalChannel } = await import(
  '../../src/main/services/terminal/terminalSender.ts'
)

const db = harnessClient()
const seed = makeSeeder(db)
const KEY = '7'.repeat(64)
let gateway = null

test('آماده‌سازی: جفت‌سازی + دو فاکتور با برچسب صندوق ۱ و ۲', async () => {
  const registry = createTerminalRegistry({ file: join(ROOT, 'terminals.json') })
  await registry.beginPairing()
  const code = JSON.parse(
    (await import('node:fs')).readFileSync(join(ROOT, 'terminals.json'), 'utf8')
  ).pairing.code
  assert.equal((await registry.claimPairing(code, KEY)).ok, true)
  gateway = await startTerminalGateway({
    registry,
    certDir: ROOT,
    port: 0,
    heartbeatMs: 0,
    discoveryPort: 0
  })

  const now = Date.now()
  const today = '۱۴۰۵/۰۹/۰۸'
  const U = seed.user('فروشنده')
  const S = seed.insert('Shift', {
    name: 'صبح',
    number: 1,
    dayJalali: today,
    openedAt: now - 3_600_000,
    userId: U
  })
  const inv = (receiptNo, label) => {
    const id = seed.insert('SaleInvoice', {
      grandTotal: 100_000,
      goodsTotal: 100_000,
      paidTotal: 100_000,
      status: 'SETTLED',
      receiptNo,
      shiftId: S,
      userId: U,
      issuedAt: now - 1_800_000,
      issuedAtJalali: today
    })
    seed.insert('Payment', {
      invoiceId: id,
      amount: 100_000,
      kind: 'CASH',
      destination: 'DRAWER',
      paidAt: now - 1_700_000,
      paidAtJalali: today,
      createdByUserId: U,
      createdShiftId: S
    })
    seed.insert('AuditLog', {
      at: now,
      userId: U,
      action: 'SALE_CREATE',
      entity: 'SaleInvoice',
      entityId: id,
      note: `ثبت فاکتور\nصندوق: ${label}`
    })
    return id
  }
  globalThis.__ownInvoice = inv(9101, 1)
  globalThis.__otherInvoice = inv(9102, 2)

  // گردانندهٔ واقعیِ ipc (همان بدنهٔ هندلر print:invoiceHtml) — در آزمون ipc بوت نمی‌شود.
  registerTerminalChannel('print:invoiceHtml', async (payload) => ({
    html: await printService.invoiceHtml(
      Number(payload?.invoiceId),
      undefined,
      payload?.paidTotal ?? null,
      payload?.profile === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL'
    )
  }))
})

const call = (payload) =>
  terminalGatewayFetch(gateway.port, '/call', {
    number: 1,
    keyHash: KEY,
    version: APP_VERSION,
    ...payload
  })

test('سند همان صندوق ⇐ 200 با HTML رسید', async () => {
  const res = await call({
    channel: 'print:invoiceHtml',
    payload: { invoiceId: globalThis.__ownInvoice, profile: 'RETAIL' }
  })
  assert.equal(res.status, 200, JSON.stringify(res.json))
  const html = typeof res.json === 'string' ? res.json : res.json?.html ?? res.json?.data?.html
  assert.equal(typeof html, 'string')
  assert.ok(html.includes('<'), 'HTML رسید برمی‌گردد')
  assert.ok(html.length > 50, 'رسید خالی نیست')
})

test('سند صندوق دیگر ⇐ 403 OWNERSHIP (همان قاعدهٔ چاپ دوباره)', async () => {
  const res = await call({
    channel: 'print:invoiceHtml',
    payload: { invoiceId: globalThis.__otherInvoice }
  })
  assert.equal(res.status, 403)
  assert.equal(res.json.error, 'OWNERSHIP')
})

test('بدون invoiceId ⇐ 403 (مالکیت)؛ فیلد ناشناخته ⇐ 400 FIELD؛ print:htmlLocal ⇐ CHANNEL', async () => {
  // validateFields فقط فیلدهای «حاضر» را می‌سنجد؛ نبودِ invoiceId از همان
  // چکِ مالکیت رد می‌شود (403) — همان رفتار print:invoice.
  const missing = await call({ channel: 'print:invoiceHtml', payload: {} })
  assert.equal(missing.status, 403)
  assert.equal(missing.json.error, 'OWNERSHIP')

  const unknown = await call({ channel: 'print:invoiceHtml', payload: { invoiceId: 1, bogus: 1 } })
  assert.equal(unknown.status, 400)
  assert.ok(String(unknown.json.error).startsWith('FIELD:'), JSON.stringify(unknown.json))

  const local = await call({ channel: 'print:htmlLocal', payload: { html: '<b>x</b>' } })
  assert.equal(local.status, 400)
  assert.equal(local.json.error, 'CHANNEL')
})

after(async () => {
  unregisterTerminalChannel('print:invoiceHtml')
  if (gateway) await gateway.close().catch(() => {})
})
