/**
 * طرح صندوق فرعی · (الف) مرز دامنه (چک/نسیه/عمده ممنوع، جست‌وجوی فاکتور مجاز)
 *                 · (ب) رقابت چند صندوق روی موجودی آخر — کنترل اتمی، بدون منفی‌شدن
 *                 · (ج) همان کلید چندبار هم‌زمان ⇒ یک فاکتور
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-150-terminal-scope-contention.mjs
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-150-scope-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
process.env.HARNESS_SAFE_STORAGE = '1'
process.env.TZ = 'Asia/Tehran'

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { toJalaliDate } = await import('@shared/jalali')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { TERMINAL_CHANNELS, validateTerminalRequest, terminalChannelKind } = await import(
  '../../src/main/services/terminal/terminalAllowlist.ts'
)
const { registerTerminalChannel, unregisterTerminalChannel, dispatchTerminal } = await import(
  '../../src/main/services/terminal/terminalSender.ts'
)
const { terminalWriteQueueMetrics } = await import('../../src/main/services/terminal/terminalWriteQueue.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('مدیر تست رقابت')
const cat = seed.category('پوشاک')
const product = seed.product('کفش', cat)
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const shiftId = seed.insert('Shift', { name: 'صبح', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now() - 3600_000, userId })
const PRICE = 1_000_000
const variantWithStock = (label, stock) => {
  const id = seed.variant(product, label)
  sql.prepare('UPDATE "ProductVariant" SET stock = ?, salePrice = ? WHERE id = ?').run(stock, PRICE, id)
  return id
}
const payloadFor = (variantId) => ({
  userId,
  shiftId,
  lines: [{ variantId, qty: 1, unitPrice: PRICE, discount: 0, tax: 0 }],
  payments: [{ methodId: cash, amount: PRICE }]
})
const stockOf = (id) => Number(seed.one('SELECT stock FROM "ProductVariant" WHERE id = ?', id).stock)
const invoicesWithKey = (scoped) => seed.rows('SELECT id FROM "SaleInvoice" WHERE "saleRequestKey" = ?', scoped)

registerTerminalChannel('sale:create', (p) => salesService.create(p))
after(() => {
  unregisterTerminalChannel('sale:create')
  try { db.$disconnect?.() } catch {}
})

test('الف) مرز دامنهٔ صندوق فرعی: چک/نسیه/عمده کانال یا فیلد مجاز ندارند؛ جست‌وجوی فاکتور مجاز است', async () => {
  const forbiddenPattern = /cheque|debt|wholesale|nasiye|credit:issue|approve|settings|password|user:create|user:update|staff:create|staff:update/i
  const names = Object.keys(TERMINAL_CHANNELS)
  assert.deepEqual(names.filter((n) => forbiddenPattern.test(n)), [], 'هیچ کانال ممنوعی نباید ثبت شود')
  // طرح §۵: اصلاح/تغییر یا ابطال سند برگشت/تعویض از صندوق فرعی ممنوع است.
  const editOrVoid = /(^|:)(update|edit|void|delete|correct|cancel)/i
  assert.deepEqual(names.filter((n) => /return|exchange|sale/i.test(n) && editOrVoid.test(n)), [], 'اصلاح/ابطال برگشت و تعویض در صندوق فرعی نباشد')
  for (const bad of ['sale:update', 'sale:return:update', 'sale:exchange:update', 'sale:void', 'sale:delete']) {
    assert.equal(TERMINAL_CHANNELS[bad], undefined, `${bad} نباید در فهرست باشد`)
  }

  const ctx = {}
  const reject = async (channel, payload) => (await validateTerminalRequest(channel, payload, ctx)).ok === false
  assert.equal(await reject('sale:create', { ...payloadFor(1), allowPartial: true }), true, 'نسیه ممنوع')
  assert.equal(await reject('sale:create', { ...payloadFor(1), debtor: { id: 1 } }), true, 'بدهکار ممنوع')
  assert.equal(await reject('sale:create', { ...payloadFor(1), orderType: 'WHOLESALE' }), true, 'عمده ممنوع')
  assert.equal(await reject('sale:create', { ...payloadFor(1), issuedAtJalali: '1405/01/01' }), true, 'تاریخ سند ممنوع')
  assert.equal(await reject('sale:create', { ...payloadFor(1), warehousePlan: [] }), true, 'کسر انبار مرکزی ممنوع')

  assert.equal((await validateTerminalRequest('sale:byReturnCode', { code: 'ABC123' }, ctx)).ok, true)
  assert.equal(terminalChannelKind('sale:byReturnCode'), 'read', 'جست‌وجو فقط خواندنی است')
  assert.equal((await validateTerminalRequest('sale:byReturnCode', { code: 'X', extra: 1 }, ctx)).ok, false)
})

test('ب) رقابت سه صندوق روی دو واحد: همه سریال و هر کدام یک‌بار؛ موجودی = اولیه − تعداد فروش موفق', async () => {
  // سیاست فعلیِ Main: فروش از انبار فروشگاه با کمبودِ موجودی هشدار است، نه مانع (SalesService).
  // این آزمون ترتیب و یکتایی اثر را می‌سنجد، نه سقف موجودی را.
  const variantId = variantWithStock('رقابت-۲', 2)
  const requests = [1, 2, 3].map((t) => ({ t, key: `${t}d`.repeat(32).slice(0, 64) }))
  const results = await Promise.allSettled(
    requests.map(({ t, key }) => dispatchTerminal('sale:create', payloadFor(variantId), t, key))
  )
  const ok = results.filter((r) => r.status === 'fulfilled')
  assert.equal(ok.length, 3, 'هر سه فروش باید با هشدار کمبود، یک‌بار ثبت شوند')
  assert.equal(results.filter((r) => r.status === 'rejected').length, 0, 'هیچ خطای ناشی از رقابت نباشد')
  assert.equal(stockOf(variantId), 2 - ok.length, 'هیچ کسر موجودی گم یا تکراری نشود')
  const invoiceIds = new Set(ok.map((r) => Number(r.value.invoiceId ?? r.value.id)))
  assert.equal(invoiceIds.size, 3, 'سه فاکتور متفاوت')
  for (const { t, key } of requests) assert.equal(invoicesWithKey(`terminal-${t}-${key}`).length, 1)
})

test('ج) همان کلید چندبار هم‌زمان از یک صندوق ⇒ یک فاکتور و پاسخ یکسان برای همه', async () => {
  const variantId = variantWithStock('هم‌زمان', 10)
  const key = 'e5'.repeat(32)
  const results = await Promise.all([1, 2, 3, 4].map(() => dispatchTerminal('sale:create', payloadFor(variantId), 4, key)))
  const ids = new Set(results.map((r) => Number(r.invoiceId ?? r.id)))
  assert.equal(ids.size, 1, 'همه باید همان فاکتور را ببینند')
  assert.equal(invoicesWithKey(`terminal-4-${key}`).length, 1)
  assert.equal(stockOf(variantId), 9, 'کسر موجودی فقط یک بار')
})

test('د) بار چند صندوق: ۶ صندوق × ۸ فروش هم‌زمان؛ یکتایی، موجودی و زمان صف/اجرا گزارش می‌شود', async () => {
  const TERMINALS = 6
  const PER = 8
  const variants = Array.from({ length: TERMINALS }, (_, i) => variantWithStock(`بار-${i}`, PER))
  const jobs = []
  for (let t = 1; t <= TERMINALS; t++) {
    for (let n = 0; n < PER; n++) {
      const key = `${t}${n}`.padStart(2, '0').repeat(32).slice(0, 64)
      // هر صندوق کالای خودش را می‌فروشد؛ کالاها بین صندوق‌ها مشترک نیستند تا موجودی دقیق باشد.
      jobs.push({ t, key, variantId: variants[t - 1] })
    }
  }
  const started = Date.now()
  const results = await Promise.allSettled(
    jobs.map((j) => dispatchTerminal('sale:create', payloadFor(j.variantId), j.t, j.key))
  )
  const elapsed = Date.now() - started
  const failed = results.filter((r) => r.status === 'rejected')
  assert.equal(failed.length, 0, `هیچ فروشی نباید رد شود: ${failed.map((f) => String(f.reason?.message ?? f.reason)).slice(0, 3).join(' | ')}`)
  for (const j of jobs) assert.equal(invoicesWithKey(`terminal-${j.t}-${j.key}`).length, 1, 'هر کلید دقیقاً یک فاکتور')
  for (const v of variants) assert.equal(stockOf(v), 0, 'موجودی هر کالا دقیقاً به صفر رسیده')
  const metrics = terminalWriteQueueMetrics()
  console.log(`  ℹ بار ${jobs.length} فروش از ${TERMINALS} صندوق: کل ${elapsed}ms · صف p95=${metrics.queueWaitMs.p95}ms · اجرا p95=${metrics.executionMs.p95}ms (گزارش؛ SLA نیست)`)
})

