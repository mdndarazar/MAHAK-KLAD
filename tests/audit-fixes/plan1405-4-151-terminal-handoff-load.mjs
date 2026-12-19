/**
 * طرح صندوق فرعی §۵ و §۹ — تحویل امن به Main و آزمون بار چندصندوقی (سرویس واقعی).
 *
 *  H1) دفتر ندارد ولی فاکتور با همان کلید commit شده (دفتر گم‌شده) ⇒ تحویل همان فاکتور؛ موجودی یک بار کم.
 *      درخواست دیررس با همان محتوا ⇒ همان نتیجه؛ با محتوای متفاوت ⇒ IDEMPOTENCY_MISMATCH.
 *  H2) نه دفتر، نه فاکتور ⇒ تملک: یک فاکتور؛ درخواست دیررس همان محتوا ⇒ همان فاکتور.
 *  H3) دفتر PENDING (فرایند کشته‌شده) ⇒ تحویل با اقلام دوباره‌واردشده ⇒ ادامه با payload ذخیره‌شده (اقلام اصلی).
 *  H4) تحویل درخواست کلید نامعتبر یا کانال غیرقابل‌تحویل رد می‌شود.
 *  L1) ۴ صندوق × ۱۵ فروش هم‌زمان، هر کدام با یک retry هم‌زمان با همان کلید:
 *      ۶۰ فاکتور یکتا، ۶۰ کسر موجودی، شماره‌فیش‌های یکتا، و هر retry همان نتیجهٔ اصلی.
 *      صف انتظار و زمان commit جدا اندازه‌گیری و چاپ می‌شوند.
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-151-terminal-handoff-load.mjs
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-151-handoff-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
process.env.HARNESS_SAFE_STORAGE = '1'
process.env.TZ = 'Asia/Tehran'

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { toJalaliDate } = await import('@shared/jalali')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { registerTerminalChannel, unregisterTerminalChannel, dispatchTerminal } = await import(
  '../../src/main/services/terminal/terminalSender.ts'
)
const { getTerminalOperation } = await import('../../src/main/services/terminal/terminalOperationLedger.ts')
const { handoffTerminalWrite } = await import('../../src/main/services/terminal/terminalHandoff.ts')
const { originReport, originSlice } = await import('../../src/main/services/terminal/terminalOriginReport.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('تحویل و بار')
const cat = seed.category('تحویل')
const product = seed.product('کالای تحویل', cat)
const cash = seed.insert('PaymentMethod', { key: 'HO-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const shiftId = seed.insert('Shift', { name: 'تحویل', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now() - 3600_000, userId })
const PRICE = 1_000_000
const newVariant = (stock) => {
  const id = seed.variant(product, `v-${Math.random().toString(16).slice(2, 8)}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = ?, salePrice = ? WHERE id = ?').run(stock, PRICE, id)
  return id
}
const payloadFor = (variantId, qty = 1) => ({
  userId, shiftId,
  lines: [{ variantId, qty, unitPrice: PRICE, discount: 0, tax: 0 }],
  payments: [{ methodId: cash, amount: PRICE * qty }]
})
const invoicesFor = (scopedKey) => seed.rows('SELECT id, receiptNo FROM "SaleInvoice" WHERE "saleRequestKey" = ?', scopedKey)
const stockOf = (variantId) => Number(seed.one('SELECT stock FROM "ProductVariant" WHERE id = ?', variantId).stock)
const itemQtyOf = (invoiceId, variantId) => Number(seed.one('SELECT SUM(qty) AS q FROM "SaleInvoiceItem" WHERE "invoiceId" = ? AND "variantId" = ?', invoiceId, variantId).q)
const hex = (n) => n.toString(16).padStart(2, '0').repeat(32)
const run = (channel, payload, terminal, key) => dispatchTerminal(channel, payload, terminal, key)
const dispatchSale = (payload, terminal, key) => run('sale:create', payload, terminal, key)
// یک بار برای همه‌ی تست‌ها؛ زمان‌بندی: شروع اجرای هندلر و پایان commit به‌ازای کلید دامنه‌دار.
const startedAt = new Map()
const committedAt = new Map()
let crashBeforeWrite = false
registerTerminalChannel('sale:create', async (p) => {
  const k = p.saleRequestIdempotencyKey
  if (crashBeforeWrite) { crashBeforeWrite = false; throw Object.assign(new Error('crash پیش از نوشتن'), { crash: true }) }
  startedAt.set(k, performance.now())
  const r = await salesService.create(p)
  committedAt.set(k, performance.now())
  return r
})
const H = (terminal, key, channel, payload) =>
  handoffTerminalWrite({ terminalNumber: terminal, requestKey: key, channel, payload, dispatch: run })

after(() => {
  try { unregisterTerminalChannel('sale:create') } catch {}
  try { db.$disconnect?.() } catch {}
})

test('H1) دفتر گم‌شده، فاکتور commit‌شده: تحویل همان فاکتور؛ دیررس هم‌محتوا همان نتیجه؛ محتوای متفاوت رد', async () => {
  const v = newVariant(5)
  const key = hex(0x11)
  const scoped = `terminal-7-${key}`
  // فروش قبلی که commit شده ولی دفترش نیست (فرض: دفتر در crash از بین رفته)
  const committed = await salesService.create({ ...payloadFor(v), saleRequestIdempotencyKey: scoped })
  assert.equal(stockOf(v), 4)
  assert.equal(await getTerminalOperation(7, key), null, 'دفتر برای این کلید وجود ندارد')

  const out = await H(7, key, 'sale:create', payloadFor(v))
  assert.equal(out.status, 'TAKEN_OVER')
  assert.equal(invoicesFor(scoped).length, 1, 'تحویل فاکتور دوم نمی‌سازد')
  assert.equal(stockOf(v), 4, 'موجودی دوباره کم نشود')
  assert.equal(Number(out.result.invoiceId ?? out.result.id), Number(committed.id ?? committed.invoiceId ?? invoicesFor(scoped)[0].id), 'همان فاکتور')

  const late = await dispatchSale(payloadFor(v), 7, key)
  assert.equal(invoicesFor(scoped).length, 1, 'دیررسِ هم‌محتوا فاکتور دوم نمی‌سازد')
  assert.equal(stockOf(v), 4)
  assert.equal(Number(late.invoiceId ?? late.id), Number(invoicesFor(scoped)[0].id))

  await assert.rejects(() => dispatchSale(payloadFor(v, 2), 7, key), (e) => e.code === 'IDEMPOTENCY_MISMATCH')
  assert.equal(stockOf(v), 4, 'محتوای متفاوت هیچ اثری ندارد')
  assert.equal(invoicesFor(scoped).length, 1)
})

test('H2) نه دفتر نه فاکتور: تملک یک فاکتور می‌سازد؛ دیررس هم‌محتوا همان فاکتور؛ کلید دیگر مستقل', async () => {
  const v = newVariant(5)
  const key = hex(0x22)
  const scoped = `terminal-3-${key}`
  const out = await H(3, key, 'sale:create', payloadFor(v))
  assert.equal(out.status, 'TAKEN_OVER')
  assert.equal(invoicesFor(scoped).length, 1)
  assert.equal(stockOf(v), 4)
  const late = await dispatchSale(payloadFor(v), 3, key)
  assert.equal(invoicesFor(scoped).length, 1, 'دیررس فاکتور دوم نمی‌سازد')
  assert.equal(Number(late.invoiceId ?? late.id), Number(invoicesFor(scoped)[0].id))
  assert.equal(stockOf(v), 4)
  assert.equal((await getTerminalOperation(3, key)).status, 'COMMITTED', 'دفتر پس از تملک COMMITTED است')
  const other = await H(3, hex(0x23), 'sale:create', payloadFor(v))
  assert.equal(other.status, 'TAKEN_OVER', 'کلید جدید درخواست مستقل است')
  assert.equal(stockOf(v), 3)
})

test('H3) دفتر PENDING (crash پیش از نوشتن): تحویل با اقلام دوباره‌واردشده، ادامه با payload ذخیره‌شده', async () => {
  const v = newVariant(10)
  const key = hex(0x33)
  const scoped = `terminal-4-${key}`
  // شبیه‌سازی crash پیش از نوشتن: دفتر PENDING با payload اصلی (۲ عدد)
  // از مسیر واقعی dispatch: دفتر PENDING ساخته می‌شود، هندلر پیش از نوشتن می‌میرد.
  crashBeforeWrite = true
  await dispatchSale(payloadFor(v, 2), 4, key).catch(() => {})
  const pending = await getTerminalOperation(4, key)
  assert.equal(pending.status, 'PENDING', 'دفتر در انتظار مانده')
  assert.equal(invoicesFor(scoped).length, 0)

  // مسئول Main اقلام را اشتباهی/دوباره با ۱ عدد وارد می‌کند؛ نباید ملاک شود
  const out = await H(4, key, 'sale:create', payloadFor(v, 1))
  assert.equal(out.status, 'RESUMED')
  const inv = invoicesFor(scoped)
  assert.equal(inv.length, 1, 'یک فاکتور')
  assert.equal(itemQtyOf(inv[0].id, v), 2, 'اقلام اصلی ۲ عدد، نه ورودی دوباره')
  assert.equal(stockOf(v), 8, 'کسر موجودی به اندازهٔ درخواست اصلی')
})

test('H4) کلید نامعتبر، کانال غیرقابل‌تحویل و payload نبودن (بدون دفتر) رد می‌شود', async () => {
  const v = newVariant(5)
  await assert.rejects(() => H(1, 'xyz', 'sale:create', payloadFor(v)), /کد پیگیری معتبر نیست/)
  await assert.rejects(() => H(0, hex(0x44), 'sale:create', payloadFor(v)), /شمارهٔ صندوق معتبر نیست/)
  await assert.rejects(() => H(1, hex(0x45), 'print:invoice', payloadFor(v)), /قابل تحویل نیست/)
  await assert.rejects(() => H(1, hex(0x46), 'sale:create', undefined), /اقلام درخواست لازم است/)
  assert.equal(stockOf(v), 5, 'هیچ اثری نماند')
  assert.equal(invoicesFor(`terminal-1-${hex(0x46)}`).length, 0)
})

test('L1) بار: ۴ صندوق × ۱۵ فروش هم‌زمان با retry هم‌زمان؛ ۶۰ فاکتور یکتا و نتایج یکسان', async () => {
  const terminals = [11, 12, 13, 14]
  const perTerminal = 15
  const variants = terminals.map(() => newVariant(perTerminal))
  const waits = []
  const commits = []
  const calls = []
  terminals.forEach((t, ti) => {
    for (let i = 0; i < perTerminal; i++) {
      const key = hex(0x80 + ti * 16 + i)
      const queuedAt = performance.now()
      const job = () => dispatchTerminal('sale:create', payloadFor(variants[ti]), t, key)
      // دو تماس هم‌زمان با همان کلید (تلاش اصلی + retry)
      calls.push(Promise.all([job(), job()]).then(([a, b]) => {
        const scoped = `terminal-${t}-${key}`
        waits.push(startedAt.get(scoped) - queuedAt)
        commits.push(committedAt.get(scoped) - startedAt.get(scoped))
        return { t, key, a, b }
      }))
    }
  })
  const started = performance.now()
  const results = await Promise.all(calls)
  const totalMs = performance.now() - started

  let invoices = 0
  for (const [ti, t] of terminals.entries()) {
    for (let i = 0; i < perTerminal; i++) {
      const scoped = `terminal-${t}-${hex(0x80 + ti * 16 + i)}`
      const rows = invoicesFor(scoped)
      assert.equal(rows.length, 1, `کلید ${t}/${i} دقیقاً یک فاکتور`)
      invoices++
    }
    assert.equal(stockOf(variants[ti]), 0, `موجودی صندوق ${t}: ۱۵ کسر، صفر`)
  }
  assert.equal(invoices, terminals.length * perTerminal)
  for (const r of results) {
    assert.equal(Number(r.a.invoiceId ?? r.a.id), Number(r.b.invoiceId ?? r.b.id), 'دو تماس هم‌زمان نتیجهٔ یکسان')
  }
  const receipts = sql.prepare('SELECT receiptNo FROM "SaleInvoice" WHERE "saleRequestKey" LIKE \'terminal-%\'').all().map((r) => Number(r.receiptNo))
  assert.equal(new Set(receipts).size, receipts.length, 'شماره‌فیش‌ها یکتا')

  const report = await originReport(db, { fromJalali: '1400/01/01', toJalali: '1500/12/29' })
  for (const t of terminals) assert.equal(originSlice(report, t).invoiceCount, perTerminal, `گزارش تفکیکی صندوق ${t}`)
  void writeFileSync; void spawnSync
  const pct = (arr, q) => { const a = [...arr].sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(q * a.length))] }
  const fmt = (n) => `${n.toFixed(1)}ms`
  console.log(`[load] ${invoices} فاکتور · کل ${Math.round(totalMs)}ms · صف (queue wait) p50=${fmt(pct(waits, 0.5))} p95=${fmt(pct(waits, 0.95))} max=${fmt(Math.max(...waits))} · commit p50=${fmt(pct(commits, 0.5))} p95=${fmt(pct(commits, 0.95))} max=${fmt(Math.max(...commits))}`)
})
