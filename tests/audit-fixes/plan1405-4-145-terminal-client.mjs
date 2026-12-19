/**
 * طرح ۱۴۰۵ · مورد ۴-۱۴۳ و معماری ۷-۷ — «حالت صندوق فرعی»: کلاینتِ وصل‌شونده.
 *
 *  ۱) جفت‌سازی با صندوق اصلی: TOFU با سنجشِ گواهیِ TLS با `cert`ِ پاسخ؛ ذخیرهٔ
 *     پین و `isTerminalMode`.
 *  ۲) کانال‌های مجاز (نوشتن و خواندنی‌های پنل فروش) روی دروازه اجرا می‌شوند؛
 *     کانال ناشناخته و فیلدِ ناشناخته با پیامِ روشن رد می‌شوند.
 *  ۳) قطعِ دروازه ⇒ پیام فارسیِ ارتباط؛ پاک‌کردنِ جفت‌سازی ⇒ برگشت به حالت
 *     «صندوق اصلی» و امکانِ جفت‌سازی دوباره.
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-145-terminal-client.mjs
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-145client-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')
process.env.HARNESS_SAFE_STORAGE = '1'

const { createTerminalRegistry } = await import(
  '../../src/main/services/terminal/terminalRegistry.ts'
)
const { startTerminalGateway } = await import(
  '../../src/main/services/terminal/terminalGateway.ts'
)
const { registerTerminalChannel, unregisterTerminalChannel } = await import(
  '../../src/main/services/terminal/terminalSender.ts'
)
const {
  pairWithMain,
  callTerminal,
  isTerminalMode,
  terminalClientStatus,
  forgetTerminalClient,
  __resetTerminalClientForTest
} = await import('../../src/main/terminalClient/terminalClient.ts')

let gateway = null
const registry = createTerminalRegistry({ file: join(ROOT, 'terminals.json') })

test('جفت‌سازی: پینِ گواهی، فایل پیکربندی و حالت صندوق فرعی', async () => {
  __resetTerminalClientForTest()
  assert.equal(isTerminalMode(), false, 'پیش‌فرض = صندوق اصلی')
  const begun = await registry.beginPairing()
  const code = begun.code
  gateway = await startTerminalGateway({ registry, certDir: ROOT, port: 0, heartbeatMs: 0 })

  const paired = await pairWithMain({ host: '127.0.0.1', port: gateway.port, code })
  assert.equal(paired.number, 1)
  assert.equal(paired.changeFloat, 0)
  assert.equal(isTerminalMode(), true)
  const status = terminalClientStatus()
  assert.equal(status.mode, 'terminal')
  assert.equal(status.config.port, gateway.port)

  const cfg = JSON.parse(readFileSync(join(ROOT, 'terminal-config.json'), 'utf8'))
  assert.equal(cfg.cert, readFileSync(join(ROOT, 'terminal-cert.pem'), 'utf8'), 'پین = گواهیِ خودِ دروازه')
  assert.match(cfg.keyHash, /^[0-9a-f]{64}$/)

  // کد غلط روی نشستِ تازه (نشستِ موفقِ بالا پاک شده؛ دوباره کد می‌سازیم)
  await registry.beginPairing()
  const bad = await pairWithMain({ host: '127.0.0.1', port: gateway.port, code: 'ZZZZZZZZ' }).then(
    () => null,
    (e) => e
  )
  assert.ok(bad && /کد جفت‌سازی درست نیست/.test(bad.message), String(bad?.message))
  // نشست هنوز سر جایش است؛ جفت‌سازیِ درست بعداً (تست ۴) دوباره کد می‌گیرد
})

test('کانال‌های مجاز اجرا می‌شوند؛ ناشناخته/فیلدِ اضافه رد می‌شود', async () => {
  registerTerminalChannel('sale:create', async (p) => ({ invoiceId: 99, echo: p }))
  registerTerminalChannel('variant:byBarcode', async (p) => ({ id: 5, barcode: p.barcode }))
  registerTerminalChannel('payment:methods', async (p) => ({ methods: [1], got: p }))
  try {
    const sale = await callTerminal('sale:create', { lines: [{ qty: 1 }], payments: [] })
    assert.equal(sale.invoiceId, 99)

    const v = await callTerminal('variant:byBarcode', { barcode: '6260001' })
    assert.equal(v.id, 5)

    // payload خالی ⇒ {} (کانال‌های بدون ورودی)
    const m = await callTerminal('payment:methods', undefined)
    assert.deepEqual(m.got, {}, 'بدون ورودی ⇒ آبجکت خالی می‌رود')

    await assert.rejects(
      () => callTerminal('variant:byBarcode', { barcode: 'x', hack: 1 }),
      /FIELD:hack/,
      'فیلد ناشناخته با همان کدِ رد نمایان می‌شود'
    )
    await assert.rejects(() => callTerminal('sale:delete', {}), /مجاز نیست/)
  } finally {
    unregisterTerminalChannel('sale:create')
    unregisterTerminalChannel('variant:byBarcode')
    unregisterTerminalChannel('payment:methods')
  }
})

test('جدول allowlist: خواندنی‌ها فقط فیلدهای خودشان را می‌پذیرند', async () => {
  const { validateTerminalRequest, TERMINAL_CHANNELS } = await import(
    '../../src/main/services/terminal/terminalAllowlist.ts'
  )
  assert.equal(TERMINAL_CHANNELS['sale:create'].kind, 'write')
  for (const ch of ['variant:byBarcode', 'payment:methods', 'shift:current', 'custody:status', 'custody:staff:list', 'customer:byPhone', 'priceAdjust:activeDiscounts', 'sale:periodLock:status']) {
    assert.equal(TERMINAL_CHANNELS[ch]?.kind, 'read', ch)
  }
  // validateTerminalRequest از گام ۱۰-۵(ب) ناهمگام است (ctx دیتابیسی).
  assert.equal((await validateTerminalRequest('customer:byPhone', { phone: '0912' })).ok, true)
  assert.equal((await validateTerminalRequest('customer:byPhone', { phone: '0912', x: 1 })).ok, false)
  assert.equal((await validateTerminalRequest('shift:current', {})).ok, true)
  assert.equal(
    (await validateTerminalRequest('sale:create', { lines: [], payments: [], debtor: {} })).ok,
    false
  )
})

test('قطع دروازه ⇒ وضعیت نامعلوم پایدار؛ حذف جفت‌سازی تا تعیین تکلیف مسدود است', async () => {
  // جفت‌سازی دوباره پس از فراموشی (دروازه هنوز روشن است)
  forgetTerminalClient()
  __resetTerminalClientForTest()
  assert.equal(isTerminalMode(), false)
  await assert.rejects(() => callTerminal('sale:create', {}), /هنوز.*جفت.*نشده|جفت‌سازی نشده/)

  const begun2 = await registry.beginPairing()
  await pairWithMain({ host: '127.0.0.1', port: gateway.port, code: begun2.code })
  assert.equal(isTerminalMode(), true)

  // حالا دروازه را می‌بندیم
  await gateway.close()
  gateway = null
  await assert.rejects(
    () => callTerminal('sale:create', {}),
    /(ارتباط با صندوق اصلی (برقرار نشد|وسط کار قطع شد)|درخواست به صندوق اصلی ارسال نشد|وضعیت ثبت نامعلوم)/,
    'هر دو حالتِ قطعِ شبکه پیام فارسیِ روشن دارند'
  )

  assert.throws(() => forgetTerminalClient(), /درخواست ثبت‌نشده یا بلاتکلیف/)
  assert.equal(terminalClientStatus().mode, 'terminal', 'جفت‌سازی تا تعیین تکلیف حفظ می‌شود')
  assert.ok(existsSync(join(ROOT, 'terminal-pending-request.json')), 'Outbox پس از قطع باقی می‌ماند')
})

after(async () => {
  if (gateway) await gateway.close().catch(() => {})
  __resetTerminalClientForTest()
})
