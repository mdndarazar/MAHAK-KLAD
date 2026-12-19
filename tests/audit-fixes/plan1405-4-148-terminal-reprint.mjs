/**
 * طرح ۱۴۰۵ · مورد ۴-۱۴۸ (بخش ۷-۵) — «چاپ دوباره … فقط برای سندهای همان صندوق».
 *
 * مالکیت از خط ثابت `صندوق: N` روی ردیفهای AuditLogِ همان سند خوانده می‌شود
 * (برچسبِ گام ۱۰-۵ج)؛ دروازه پیش از اجرا می‌سنجد:
 *  ۱) سندِ برچسب‌خوردهٔ همین صندوق ⇐ عبور (دسته‌کار اجرا می‌شود)؛
 *  ۲) سندِ بدون برچسب (سندِ اصلی) ⇐ 403 OWNERSHIP؛
 *  ۳) سندِ صندوقِ دیگر ⇐ 403 OWNERSHIP؛
 *  ۴) کلاینت: OWNERSHIP پیام فارسیِ خودش را دارد.
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-148-terminal-reprint.mjs
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-148r-'))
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
const { runWithTerminalNumber } = await import('../../src/main/services/locks/callContext.ts')
const { audit } = await import('../../src/main/services/AuditService.ts')
const { prisma } = await import('../../src/main/db/client.ts')
const { REASON_TEXT } = await import('../../src/main/terminalClient/terminalClient.ts')

const KEY = '9'.repeat(64)
let gateway = null
let requestNumber = 0
const call = (body) =>
  terminalGatewayFetch(gateway.port, '/call', {
    number: 1,
    keyHash: KEY,
    version: APP_VERSION,
    requestKey: (++requestNumber).toString(16).padStart(64, '0'),
    ...body
  })

test('آماده‌سازی: جفت‌سازی + دسته‌کارهای چاپ', async () => {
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
  const printed = []
  registerTerminalChannel('print:invoice', async (p) => {
    printed.push(p.invoiceId)
    return { printed: true }
  })
  registerTerminalChannel('credit:seller-reprint', async (p) => {
    printed.push(`credit:${p.id}`)
    return { queued: true }
  })
  gateway.__printed = printed
})

test('مالکیت: سندِ برچسب‌خوردهٔ همین صندوق ⇐ عبور؛ سندِ اصلی ⇐ OWNERSHIP', async () => {
  // سندِ صندوق ۲ (دستگاهِ دیگر): ساختِ سند با بافتِ شمارهٔ ۲.
  const mine = await runWithTerminalNumber(2, async () => {
    await audit(prisma, { action: 'SALE_CREATE', entity: 'SaleInvoice', entityId: 501, userId: null, note: 'فاکتور' })
    return 501
  })
  // سندِ بدون برچسب (ثبتِ محلیِ صندوق اصلی).
  await audit(prisma, { action: 'SALE_CREATE', entity: 'SaleInvoice', entityId: 502, userId: null, note: 'فاکتورِ اصلی' })

  // دروازهٔ همین تست شمارهٔ ۱ است ⇒ سندِ ۵۰۱ (صندوق ۲) مالِ دیگری است.
  const other = await call({ channel: 'print:invoice', payload: { invoiceId: mine } })
  assert.equal(other.status, 403)
  assert.equal(other.json.error, 'OWNERSHIP')

  const mainDoc = await call({ channel: 'print:invoice', payload: { invoiceId: 502 } })
  assert.equal(mainDoc.status, 403)
  assert.equal(mainDoc.json.error, 'OWNERSHIP')
  assert.deepEqual(gateway.__printed, [], 'هیچ چاپی اجرا نشد')

  // سندِ همین صندوق (شمارهٔ ۱): ردیف با بافتِ ۱.
  await runWithTerminalNumber(1, () =>
    audit(prisma, { action: 'SALE_CREATE', entity: 'SaleInvoice', entityId: 503, userId: null, note: 'سندِ صندوق ۱' })
  )
  const own = await call({ channel: 'print:invoice', payload: { invoiceId: 503, reprint: true } })
  assert.equal(own.status, 200)
  assert.deepEqual(own.json, { ok: true, data: { printed: true } })
  assert.deepEqual(gateway.__printed, [503], 'دسته‌کارِ چاپ فقط برای سندِ خودی اجرا شد')
})

test('مالکیت گواهی اعتبار (چاپ دوبارهٔ فروشنده)', async () => {
  await runWithTerminalNumber(1, () =>
    audit(prisma, { action: 'STORE_CREDIT_ISSUE', entity: 'StoreCredit', entityId: 77, userId: null, note: 'گواهی' })
  )
  await audit(prisma, { action: 'STORE_CREDIT_ISSUE', entity: 'StoreCredit', entityId: 78, userId: null, note: 'گواهیِ اصلی' })

  const foreign = await call({ channel: 'credit:seller-reprint', payload: { id: 78, reasonCode: 'OTHER', explanation: 'کاغذ' } })
  assert.equal(foreign.status, 403)
  assert.equal(foreign.json.error, 'OWNERSHIP')

  const own = await call({ channel: 'credit:seller-reprint', payload: { id: 77, reasonCode: 'OTHER', explanation: 'کاغذ' } })
  assert.equal(own.status, 200)
  assert.deepEqual(own.json, { ok: true, data: { queued: true } })
  assert.deepEqual(gateway.__printed, [503, 'credit:77'])
})

test('کلاینت: OWNERSHIP پیام فارسیِ خودش را دارد', () => {
  assert.equal(REASON_TEXT.OWNERSHIP, 'چاپ دوباره فقط برای سندهای همین صندوق است.')
  assert.equal(REASON_TEXT.VERSION_MISMATCH.includes('نسخهٔ این صندوق'), true)
})

after(async () => {
  unregisterTerminalChannel('print:invoice')
  unregisterTerminalChannel('credit:seller-reprint')
  if (gateway) await gateway.close().catch(() => {})
})
