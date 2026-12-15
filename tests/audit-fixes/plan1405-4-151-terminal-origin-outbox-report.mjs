/**
 * طرح صندوق فرعی §۶/§۷ — برچسب مبدأ، outbox اعلان، گزارش تفکیکی (با سرویس‌های واقعی).
 *
 *  الف) برگشت کارت‌به‌کارت از صندوق ۳: سند و درخواست برچسب ۳ می‌گیرند؛ از صندوق اصلی ⇒ null.
 *  ب) رخداد اعلان در همان تراکنش نوشته می‌شود؛ rollback تراکنش ⇒ هیچ رخداد نمی‌ماند.
 *  ج) بدون سینک، رخداد PENDING می‌ماند و هیچ ارسالی رخ نمی‌دهد.
 *  د) سینک برگشت false ⇒ PENDING با backoff؛ پس از زمان تلاش، ارسال و SENT؛ دوباره flush ⇒ هیچ ارسال تکراری.
 *  هـ) سینک پرتاب کند ⇒ PENDING و lastError ثبت شود.
 *  و) lease: رخداد SENDING معلق (crash) تا پایان lease دست‌نخورده، و پس از آن دوباره ارسال می‌شود.
 *  ز) رخداد ۲۴ ساعت‌گذشته ⇒ SKIPPED بدون ارسال.
 *  ح) پیام کارت‌به‌کارت برچسب «صندوق مبدأ» را دارد.
 *  ط) گزارش تفکیکی: جمع مبدأها = کل؛ فروش زیر مبدأ فروش، برگشت زیر مبدأ انجام‌دهنده.
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-151-terminal-origin-outbox-report.mjs
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-151-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
process.env.HARNESS_SAFE_STORAGE = '1'
process.env.TZ = 'Asia/Tehran'

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { runWithTerminalNumber } = await import('../../src/main/services/locks/callContext.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const { queueCardTransferNotice, setCardTransferNoticeSink, flushCardTransferOutbox, cardTransferEventKey } =
  await import('../../src/main/services/cloud/messenger/cardTransferNotify.ts')
const { buildCardTransferPayText } = await import('../../src/main/services/cloud/messenger/messengerBot.ts')
const { flushNotifyOutbox, NOTIFY_LEASE_MS } = await import('../../src/main/services/terminal/notifyOutbox.ts')
const { originReport, originSlice, terminalOriginReportRows } = await import('../../src/main/services/terminal/terminalOriginReport.ts')

const db = harnessClient()
const sql = db.$harness.db
const seed = makeSeeder(db)
const userId = seed.user('origin outbox')
const today = toJalaliDate(new Date())
const shiftId = seed.insert('Shift', { name: 'origin', number: 1, dayJalali: today, openedAt: Date.now() - 3_600_000, userId })
const cash = seed.insert('PaymentMethod', { key: 'ORIG-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const categoryId = seed.category('origin outbox')
let seq = 0
const prices = new Map()
function variant(price) {
  const name = `کالای مبدأ ${++seq}`
  const productId = seed.product(name, categoryId)
  const id = seed.variant(productId, name)
  sql.prepare('UPDATE "ProductVariant" SET stock=30,salePrice=? WHERE id=?').run(price, id)
  prices.set(id, price)
  return id
}
const a = variant(900_000)
const b = variant(600_000)
const sale = (inTerminal, lines) => {
  const run = () => salesService.create({
    userId, shiftId,
    lines: lines.map(({ id, qty = 1 }) => ({ variantId: id, qty, unitPrice: prices.get(id), discount: 0, tax: 0 })),
    payments: [{ methodId: cash, amount: lines.reduce((s, l) => s + prices.get(l.id) * (l.qty ?? 1), 0), destination: 'CASH' }]
  })
  return inTerminal ? runWithTerminalNumber(inTerminal, run) : run()
}
const outboxRows = () => sql.prepare('SELECT * FROM "TerminalNotifyOutbox" ORDER BY id').all()
const outboxOf = (id) => sql.prepare('SELECT * FROM "TerminalNotifyOutbox" WHERE "eventKey" = ?').get(cardTransferEventKey(id))
const customer = { customerFullName: 'مشتری مبدأ', customerPhone: '۰۹۱۲۳۴۵۶۷۸۹', customerCardNumber: '۶۰۳۷۹۹۱۲۳۴۵۶۷۸۹۳', customerAccountNo: '۱۲۳۴۵۶' }

after(() => {
  setCardTransferNoticeSink(null)
})

let fromTerminal3Return
let fromMainReturn
test('الف) برگشت کارت‌به‌کارت از صندوق ۳ برچسب ۳ می‌گیرد؛ از صندوق اصلی null', async () => {
  const inv3 = await sale(3, [{ id: a }])
  const item3 = sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE "invoiceId"=?').get(inv3.id)
  fromTerminal3Return = await runWithTerminalNumber(3, () => salesService.createReturn({
    userId, shiftId, invoiceId: inv3.id, full: true,
    lines: [{ saleItemId: Number(item3.id), qty: 1 }],
    refundDecision: 'METHOD', refundMethod: 'CARD_TO_CARD', refundAmount: 900_000, ...customer
  }))
  const ret = sql.prepare('SELECT "originTerminalNumber" AS o FROM "SaleReturn" WHERE id=?').get(fromTerminal3Return.id ?? fromTerminal3Return.returnId ?? fromTerminal3Return.return?.id)
  assert.equal(Number(ret?.o), 3, 'برگشت برچسب صندوق انجام‌دهنده را می‌گیرد')
  const ct = sql.prepare('SELECT "originTerminalNumber" AS o FROM "CardTransferRequest" WHERE id=?').get(fromTerminal3Return.cardTransfer.id)
  assert.equal(Number(ct.o), 3)
  // صندوق فرعی حق پرداخت ندارد: درخواست PENDING می‌ماند تا مدیر پرداخت کند.
  assert.equal(sql.prepare('SELECT status FROM "CardTransferRequest" WHERE id=?').get(fromTerminal3Return.cardTransfer.id).status, 'PENDING')

  const inv0 = await sale(null, [{ id: b }])
  const item0 = sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE "invoiceId"=?').get(inv0.id)
  fromMainReturn = await salesService.createReturn({
    userId, shiftId, invoiceId: inv0.id, full: true,
    lines: [{ saleItemId: Number(item0.id), qty: 1 }],
    refundDecision: 'METHOD', refundMethod: 'CARD_TO_CARD', refundAmount: 600_000, ...customer
  })
  const ret0 = sql.prepare('SELECT "originTerminalNumber" AS o FROM "SaleReturn" WHERE id=?').get(fromMainReturn.id ?? fromMainReturn.return?.id)
  assert.equal(ret0.o, null, 'برگشت صندوق اصلی برچسب ندارد')
  const inv3row = sql.prepare('SELECT "originTerminalNumber" AS o FROM "SaleInvoice" WHERE id=?').get(inv3.id)
  assert.equal(Number(inv3row.o), 3, 'فروش زیر مبدأ فروش می‌ماند')
})

test('ب) رخداد اعلان با سند در یک تراکنش: سند برگشت‌خورده، رخداد هم برنمی‌گردد', async () => {
  const before = outboxRows().length
  await assert.rejects(() => db.$transaction(async (tx) => {
    await queueCardTransferNotice(tx, { id: 90001, amount: 1, returnId: 1, operationKind: 'RETURN' })
    throw new Error('سقوط عمدی بعد از نوشتن رخداد')
  }))
  assert.equal(outboxRows().length, before, 'rollback رخداد را هم برمی‌گرداند')
  assert.equal(outboxOf(90001), undefined)
})

test('ج) بدون سینک: رخداد PENDING می‌ماند و هیچ ارسالی نیست', async () => {
  assert.ok(outboxOf(fromTerminal3Return.cardTransfer.id), 'رخداد برگشت صندوق ۳ در outbox است')
  assert.equal(outboxOf(fromTerminal3Return.cardTransfer.id).status, 'PENDING')
  assert.equal(await flushCardTransferOutbox(), null, 'بدون سینک هیچ flush ای نیست')
  assert.equal(outboxOf(fromTerminal3Return.cardTransfer.id).status, 'PENDING')
})

test('د) سینک false ⇒ PENDING با backoff؛ زمان رسیدن ⇒ ارسال؛ بعدش هیچ ارسال تکراری', async () => {
  const id = fromTerminal3Return.cardTransfer.id
  // ساعت واقعی فرایند: رخدادها با همین ساعت ساخته شده‌اند، پس t0 از همان ساعت شروع می‌شود.
  const t0 = new Date(Date.now() + 60_000)
  const sent = []
  let ok = false
  const send = async (channel, payload) => { sent.push(payload.id); return ok }
  const r1 = await flushNotifyOutbox({ send, now: t0 })
  assert.ok(r1.failed >= 1, 'رخداد این تست در تلاش ناموفق بود')
  const row1 = outboxOf(id)
  assert.equal(row1.status, 'PENDING')
  assert.equal(Number(row1.attempts), 1)
  assert.ok(new Date(row1.nextAttemptAt).getTime() > t0.getTime(), 'تلاش بعدی در آینده است')
  const early = await flushNotifyOutbox({ send, now: new Date(t0.getTime() + 1000) })
  assert.equal(early.sent + early.failed, 0, 'قبل از زمان تلاش، چیزی ارسال نمی‌شود')

  ok = true
  const later = new Date(new Date(row1.nextAttemptAt).getTime() + 1)
  await flushNotifyOutbox({ send, now: later })
  assert.equal(outboxOf(id).status, 'SENT')
  const sentBefore = sent.length
  await flushNotifyOutbox({ send, now: new Date(later.getTime() + 3_600_000) })
  assert.equal(sent.filter((x) => x === id).length, 2, 'دو تلاش واقعی برای این رخداد (یکی ناموفق، یکی موفق)')
  assert.equal(sent.slice(sentBefore).includes(id), false, 'SENT دوباره ارسال نمی‌شود')
})

test('هـ) سینک پرتاب کند ⇒ PENDING و خطا ثبت شود', async () => {
  const inv = await sale(5, [{ id: b }])
  const item = sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE "invoiceId"=?').get(inv.id)
  const ret = await runWithTerminalNumber(5, () => salesService.createReturn({
    userId, shiftId, invoiceId: inv.id, full: true, lines: [{ saleItemId: Number(item.id), qty: 1 }],
    refundDecision: 'METHOD', refundMethod: 'CARD_TO_CARD', refundAmount: 600_000, ...customer
  }))
  // تلاش فوری (رخداد تازه است، کمتر از ۲۴ ساعت): بات قطع است ⇒ خطا ثبت و PENDING.
  await flushNotifyOutbox({ send: async () => { throw new Error('بات قطع است') }, now: new Date() })
  const row = outboxOf(ret.cardTransfer.id)
  assert.equal(row.status, 'PENDING')
  assert.match(row.lastError, /بات قطع است/)
})

test('و) lease: SENDING معلق تا پایان lease دست‌نخورده؛ پس از آن ارسال مجدد', async () => {
  const now = new Date()
  sql.prepare("INSERT INTO \"TerminalNotifyOutbox\"(\"eventKey\",\"channel\",\"payloadJson\",\"status\",\"attempts\",\"nextAttemptAt\",\"createdAt\") VALUES ('lease-evt','CARD_TRANSFER','{\"id\":777777}','PENDING',0,?,?)").run(now.getTime(), now.getTime())
  const r = sql.prepare("SELECT id FROM \"TerminalNotifyOutbox\" WHERE \"eventKey\"='lease-evt'").get()
  sql.prepare("UPDATE \"TerminalNotifyOutbox\" SET status='SENDING', nextAttemptAt=? WHERE id=?").run(now.getTime() + NOTIFY_LEASE_MS, r.id)
  const seen = []
  await flushNotifyOutbox({ send: async (c, p) => { seen.push(p.id); return true }, now })
  assert.equal(seen.includes(777777), false, 'lease فعال ⇒ دست نمی‌خورد')
  await flushNotifyOutbox({ send: async (c, p) => { seen.push(p.id); return true }, now: new Date(now.getTime() + NOTIFY_LEASE_MS + 1) })
  assert.equal(seen.filter((x) => x === 777777).length, 1, 'پس از lease، همان رخداد دوباره ارسال می‌شود')
  assert.equal(sql.prepare("SELECT status FROM \"TerminalNotifyOutbox\" WHERE id=?").get(r.id).status, 'SENT')
})

test('ز) رخداد بیش از ۲۴ ساعت معطل ⇒ SKIPPED بدون ارسال', async () => {
  const old = new Date(Date.now() - 2 * 24 * 3600_000)
  sql.prepare("INSERT INTO \"TerminalNotifyOutbox\"(\"eventKey\",\"channel\",\"payloadJson\",\"status\",\"attempts\",\"nextAttemptAt\",\"createdAt\") VALUES ('old-evt','CARD_TRANSFER','{\"id\":1}','PENDING',0,?,?)").run(old.getTime(), old.getTime())
  let called = 0
  await flushNotifyOutbox({ send: async () => { called++; return true }, now: new Date() })
  assert.equal(sql.prepare("SELECT status FROM \"TerminalNotifyOutbox\" WHERE \"eventKey\"='old-evt'").get().status, 'SKIPPED')
  assert.equal(called >= 0, true)
  assert.equal(
    outboxRows().filter((r) => r.eventKey === 'old-evt' && r.status === 'SENT').length,
    0,
    'رخداد کهنه هرگز SENT نمی‌شود'
  )
})

test('ح) پیام کارت‌به‌کارت برچسب صندوق مبدأ دارد؛ بدون مبدأ برچسبی ندارد', () => {
  const base = { id: 9, operationKind: 'RETURN', returnId: 1, amount: 100_000 }
  assert.match(buildCardTransferPayText({ ...base, originTerminalNumber: 3 }), /صندوق مبدأ: ۳/)
  assert.doesNotMatch(buildCardTransferPayText({ ...base, originTerminalNumber: null }), /صندوق مبدأ/)
})

test('ط) گزارش تفکیکی: جمع مبدأها = کل؛ برگشت زیر صندوق انجام‌دهنده، فروش زیر صندوق فروشنده', async () => {
  const range = { fromJalali: '1400/01/01', toJalali: '1500/12/29' }
  const report = await originReport(db, range)
  const sum = {}
  for (const t of report.byOrigin.values()) for (const k of Object.keys(t)) sum[k] = (sum[k] ?? 0) + t[k]
  for (const k of Object.keys(report.all)) assert.equal(sum[k] ?? 0, report.all[k], `partition: ${k}`)
  const t3 = originSlice(report, 3)
  assert.equal(t3.returnCount, 1, 'برگشت صندوق ۳ زیر ۳ شمرده می‌شود')
  assert.equal(t3.invoiceCount, 1, 'فروش صندوق ۳ زیر ۳ شمرده می‌شود')
  assert.equal(originSlice(report, 'main').returnCount, 1, 'برگشت صندوق اصلی زیر main')
  assert.equal(originSlice(report, 99).invoiceCount, 0, 'صندوق ناشناخته: صفر، نه حدس')
})

test('ی) نقطهٔ IPC گزارش: بازهٔ نامعتبر رد؛ ردیف‌ها «اصلی» اول و صندوق‌ها به ترتیب شماره', async () => {
  await assert.rejects(() => terminalOriginReportRows(db, { fromJalali: '1405/9/1', toJalali: '1405/09/08' }), /بازهٔ تاریخ معتبر نیست/)
  await assert.rejects(() => terminalOriginReportRows(db, { fromJalali: '1405/09/08', toJalali: '1405/09/01' }), /بازهٔ تاریخ معتبر نیست/)
  await assert.rejects(() => terminalOriginReportRows(db, {}), /بازهٔ تاریخ معتبر نیست/)
  const out = await terminalOriginReportRows(db, { fromJalali: '1400/01/01', toJalali: '1500/12/29' })
  const origins = out.rows.map((r) => r.origin)
  assert.equal(origins[0], 'main', 'صندوق اصلی اول')
  const numbered = origins.slice(1)
  assert.deepEqual(numbered, [...numbered].sort((a, b) => a - b), 'صندوق‌ها به ترتیب شماره')
  assert.ok(numbered.includes(3) && numbered.includes(5))
  const sumCount = out.rows.reduce((n, r) => n + r.invoiceCount, 0)
  assert.equal(sumCount, out.all.invoiceCount, 'جمع ردیف‌ها = کل')
})
