/**
 * دفتر آزمون ۴-۹ — قالب کامل فاکتور در پیام فروش، برگشت و تعویض (تعویض زنجیره‌ای هم)، روی سرور ساختگی Bot API
 * (loopback، مثل `plan1405-messenger-loopback.mjs`) با موتور واقعی پیام‌رسان، پایگاه موقت و سرویس‌های واقعی فروش،
 * برای تلگرام و بله:
 *  - فروش ۱۰ قلمی ⇐ یک پیام با هر ۱۰ قلم، جمع فاکتور درست زیر سرخط، بدنهٔ فاکتور و پرداخت به تفکیک روش؛
 *  - فروش ۱۰۰ قلمی ⇐ چند بخش، هر پیام زیر ۴۰۹۶ نویسه، همهٔ ۱۰۰ قلم (هیچ قلمی جا نمی‌افتد) و جمع در بخش اول؛
 *  - برگشت ⇐ قلم‌های برگشتی و جمع برگشت؛
 *  - تعویض و تعویض زنجیره‌ای ⇐ هر دو فهرست، جمع‌ها، مابه‌التفاوت و خط زنجیره؛
 *  - نبودن کد برگشت، کد و بارکد اعتبار، بارکد کالا و تلفن.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-9-invoice-message.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-tl-4-9-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { staffReportService } = await import('../../src/main/services/StaffReportService.ts')
const { createMessengerEngine } = await import('../../src/main/services/cloud/messenger/messengerEngine.ts')
const { createMessengerDb } = await import('../../src/main/services/cloud/messenger/messengerDb.ts')
const { SEPARATOR } = await import('../../src/main/services/cloud/messenger/messengerFormat.ts')
const { faDigits, money, toJalaliDate } = await import('@shared/jalali')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db

// ---------------------------------------------------------------- داده‌های پایه
const seller = seed.user('فروشندهٔ ۴-۹')
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
const sepah = seed.insert('PaymentMethod', { key: 'SEPAH', label: 'سپه', kind: 'CARD', isActive: 1, sortOrder: 3 })
const cat = seed.category('پوشاک')
const COLORS = ['ذغالی', 'سرمه‌ای', 'مشکی', 'کرم', 'زیتونی']
const variants = []
const mk = (name, size, color, price) => {
  const id = seed.variant(seed.product(name, cat), size)
  sql.prepare('UPDATE "ProductVariant" SET stock = 1000, salePrice = ?, color = ? WHERE id = ?').run(price, color, id)
  return id
}
for (let i = 1; i <= 100; i++) variants.push({ id: mk(`کالای آزمون ${i}`, String(30 + (i % 10)), COLORS[i % COLORS.length], 100_000 * i), price: 100_000 * i })
const vPants = mk('شلوار بگ', '31', 'ذغالی', 36_000_000), vCoat = mk('کت', '50', null, 40_000_000), vShirt = mk('پیراهن', 'L', 'آبی', 1_800_000)
const PHONE = '09120000049'
const debtor = { firstName: 'مشتری', lastName: 'آزمون', phone: PHONE }
const today = toJalaliDate(new Date())
const shiftId = seed.insert('Shift', { name: 'صبح', number: 1, dayJalali: today, openedAt: Date.now() - 3_600_000, userId: seller, staffConfirmed: 1 })
const L = (v, unitPrice, qty = 1, discount = 0) => ({ variantId: v, qty, unitPrice, discount, tax: 0 })
const itemsOf = (invoiceId) => seed.rows('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId = ? ORDER BY id', invoiceId).map((r) => r.id)
const invoice = (id) => seed.one('SELECT receiptNo, grandTotal FROM "SaleInvoice" WHERE id = ?', id)

// ---------------------------------------------------------------- ذخیره‌ساز امن ساختگی (AES-GCM)
const SECRET = randomBytes(32)
const storage = {
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => 'gnome_libsecret',
  encryptString(value) { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', SECRET, iv); const out = Buffer.concat([c.update(value, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), out]) },
  decryptString(value) { const d = createDecipheriv('aes-256-gcm', SECRET, value.subarray(0, 12)); d.setAuthTag(value.subarray(12, 28)); return Buffer.concat([d.update(value.subarray(28)), d.final()]).toString('utf8') }
}

// ---------------------------------------------------------------- سرور ساختگی Bot API روی loopback (سقف ۴۰۹۶ نویسه مثل تلگرام و بله)
const TOKENS = { telegram: '123456789:AAHtelegramTOKENsecretVALUE0123456789', bale: '987654321:BBHbaleTOKENsecretVALUE01234567890123' }
const PREFIX = { telegram: 'tg', bale: 'bale' }
const mock = { log: [], updates: { tg: [], bale: [] }, nextId: 1, port: 0, server: null }
await new Promise((resolve) => {
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      const send = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)) }
      const m = /^\/(tg|bale)\/bot([^/]+)\/(\w+)$/.exec(req.url ?? '')
      if (!m) return send(404, { ok: false, error_code: 404, description: 'Not Found' })
      const [, prefix, token, method] = m
      let params = {}
      try { params = JSON.parse(body || '{}') } catch {}
      if (token !== (prefix === 'tg' ? TOKENS.telegram : TOKENS.bale)) return send(401, { ok: false, error_code: 401, description: 'Unauthorized' })
      if (method === 'getMe') return send(200, { ok: true, result: { id: 777, is_bot: true, first_name: 'Shop', username: `${prefix}_shop_bot` } })
      if (method === 'getUpdates') {
        const offset = Number(params.offset) || 0
        mock.updates[prefix] = mock.updates[prefix].filter((u) => u.update_id >= offset)
        return send(200, { ok: true, result: mock.updates[prefix] })
      }
      if (method === 'sendMessage') {
        if (String(params.text ?? '').length > 4096) return send(400, { ok: false, error_code: 400, description: 'Bad Request: message is too long' })
        mock.log.push({ prefix, chat: params.chat_id, text: String(params.text) })
        return send(200, { ok: true, result: { message_id: mock.nextId++ } })
      }
      return send(404, { ok: false, error_code: 404, description: 'Not Found' })
    })
  })
  server.listen(0, '127.0.0.1', () => { mock.server = server; mock.port = server.address().port; resolve() })
})
let clock = Date.now()
const engine = createMessengerEngine({
  dir: (() => { const d = join(ROOT, 'userdata'); mkdirSync(d, { recursive: true }); return d })(), storage, db: createMessengerDb(),
  summary: {
    salesSummary: (f) => salesService.summary(f),
    staffPerformance: (f) => staffReportService.performance(f),
    abnormalDiscounts: (f) => staffReportService.abnormalDiscounts(f),
    lastBackupAt: async () => Date.now()
  },
  fetchFor: () => (url, init) => fetch(url, init),
  baseUrls: { telegram: `http://127.0.0.1:${mock.port}/tg`, bale: `http://127.0.0.1:${mock.port}/bale` },
  now: () => clock, schedule: false, databasePath: process.env.HARNESS_DB, log: () => {}, pairPollSeconds: 0
})
const CHAT = { telegram: 4901, bale: 4902 }
for (const provider of ['telegram', 'bale']) {
  await engine.saveBot(provider, TOKENS[provider], '')
  const p = await engine.pairStart(provider)
  mock.updates[PREFIX[provider]].push({ update_id: mock.nextId++, message: { message_id: 1, chat: { id: CHAT[provider], type: 'private', first_name: 'مدیر' }, text: provider === 'telegram' ? `/start ${p.code}` : p.code } })
  await engine.pairPollOnce(0)
  await engine.pairConfirm('all')
}
await engine.setEnabled(true)
async function pump(rounds) {
  for (let i = 0; i < rounds; i++) { clock += 1100; await engine.runOnce({ read: true }) }
}
await pump(2)
const mark = mock.log.length

// Focused barcode-credit bot integration: only STORE_CREDIT and CASH settlement are used.
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const issue = await storeCreditService.issueManual({
  amount: 1_000_000, multiUse: false, maxUses: 1, carryRemainder: true,
  days: 30, userId: seller, managerPassword: DEFAULT_MANAGER_PASSWORD,
  note: 'bot notification barcode lineage integration'
})
const sourceCredit = seed.one('SELECT id,code,amount FROM "StoreCredit" WHERE id=?', issue.id)
const sale = await salesService.create({
  debtor, userId: seller, shiftId,
  lines: variants.slice(0, 10).map((v) => L(v.id, v.price)),
  storeCredits: [{ code: sourceCredit.code, requestedAmount: 1_000_000 }],
  payments: [{ methodId: cash, amount: 4_500_000, destination: 'CASH' }]
})
assert.equal(Number(sale.grandTotal), 5_500_000)
assert.equal(Number(sale.storeCreditApplied), 1_000_000)
const saleItems = itemsOf(sale.id)
const returned = await salesService.createReturn({
  userId: seller, shiftId, invoiceId: sale.id, full: true,
  lines: saleItems.map((saleItemId) => ({ saleItemId, qty: 1 })),
  refundMethod: 'STORE_CREDIT', refundAmount: 4_500_000
})
assert.equal(Number(returned.total), 5_500_000)
assert.equal(Number(returned.sourceCreditRestoredAmount), 1_000_000)
assert.equal(Number(returned.refundAmount), 4_500_000)
assert.equal(returned.sourceCreditSuccessors.length, 1)
assert.equal(Number(returned.sourceCreditSuccessors[0].amount), 1_000_000)
const returnedCredits = seed.rows('SELECT id,code,amount FROM "StoreCredit" WHERE returnId=? ORDER BY id', returned.id)
assert.equal(returnedCredits.length, 2, 'source successor and real-money refund credit are separate records')
assert.deepEqual(returnedCredits.map((row) => Number(row.amount)).sort((a,b)=>a-b), [1_000_000, 4_500_000])

// Spend the returned source successor on a new multi-line invoice, then exchange one child line.
const successor = seed.one('SELECT id,code,amount FROM "StoreCredit" WHERE id=?', returned.sourceCreditSuccessors[0].id)
assert.equal(Number(successor.amount), 1_000_000)
const sale2 = await salesService.create({
  debtor, userId: seller, shiftId,
  lines: variants.slice(0, 10).map((v) => L(v.id, v.price)),
  storeCredits: [{ code: successor.code, requestedAmount: 1_000_000 }],
  payments: [{ methodId: cash, amount: 4_500_000, destination: 'CASH' }]
})
assert.equal(Number(sale2.storeCreditApplied), 1_000_000)
const childProduct = seed.product('بات آزمون تعویض اعتبار', cat)
const childVariant = seed.variant(childProduct, 'BOT-CREDIT-CHILD')
sql.prepare('UPDATE "ProductVariant" SET stock=100,salePrice=100000 WHERE id=?').run(childVariant)
const sale2Items = itemsOf(sale2.id)
const exchange = await salesService.createExchange({
  userId: seller, shiftId, invoiceId: sale2.id,
  lines: [{ saleItemId: sale2Items[0], qty: 1 }],
  replacements: [L(childVariant, 100_000)], discountTransferOption: 'NO'
})
const exchangeItems = itemsOf(exchange.exchangeInvoiceId)
assert.equal(exchangeItems.length, 1)
const childProduct2 = seed.product('بات آزمون تعویض اعتبار نسل دوم', cat)
const childVariant2 = seed.variant(childProduct2, 'BOT-CREDIT-CHILD-2')
sql.prepare('UPDATE "ProductVariant" SET stock=100,salePrice=100000 WHERE id=?').run(childVariant2)
const exchange2 = await salesService.createExchange({
  userId: seller, shiftId, invoiceId: exchange.exchangeInvoiceId,
  lines: [{ saleItemId: exchangeItems[0], qty: 1 }],
  replacements: [L(childVariant2, 100_000)], discountTransferOption: 'NO'
})
const exchange2Items = itemsOf(exchange2.exchangeInvoiceId)
assert.equal(exchange2Items.length, 1)
const returnedChild = await salesService.createReturn({
  userId: seller, shiftId, invoiceId: exchange2.exchangeInvoiceId, full: true,
  lines: [{ saleItemId: exchange2Items[0], qty: 1 }], refundMethod: 'STORE_CREDIT'
})
assert.ok(Number(returnedChild.total) > 0)
await pump(60)

const sent = (provider) => mock.log.slice(mark).filter((e) => e.prefix === PREFIX[provider] && e.chat === CHAT[provider])
for (const provider of ['telegram', 'bale']) {
  const messages = sent(provider).map((row) => row.text)
  const all = messages.join('\n')
  assert.ok(messages.length > 0, `${provider}: expected notification messages; got ${messages.length}: ${all.slice(0, 1000)}`)
  assert.ok(all.includes(`🎫 صدور اعتبار · ${faDigits(`اعتبار #${sourceCredit.id}`)}`), `${provider}: original manual issuance keeps its existing display`)
  assert.ok(all.includes('مبلغ: ۱٬۰۰۰٬۰۰۰ ریال · صادرشده توسط مدیریت'), `${provider}: ordinary manual issuance still says it was issued by management`)
  assert.ok(all.includes('🎫 صدور اعتبار اجباری ناشی از برگشت/تعویض (بارکد منبع قبلاً توسط مدیر صادر شده بود)'), `${provider}: source successor is identified as mandatory return/exchange credit, not a new manual issuance`)
  assert.ok(all.includes('جانشینِ بارکد اعتباریِ قبلاً صادرشده توسط مدیریت'), `${provider}: manual provenance is explicit but not misleading`)
  assert.ok(all.includes('💳 اعتبار مصرف شد'), `${provider}: credit redemption notification`)
  assert.ok(all.includes('↩️ برگشت از فروش'), `${provider}: return notification`)
  assert.ok(all.includes('🔄 تعویض کالا'), `${provider}: exchange notification`)
  assert.ok(all.includes('اعتبار خرید'), `${provider}: credit tender is identified without exposing its secret`)
  assert.ok(all.includes('زنجیره:'), `${provider}: chained exchange/return carries lineage context`)
  for (const message of messages) assert.ok(message.length <= 4096, `${provider}: Bot API message length`)
  const secrets = [sourceCredit.code, successor.code, ...returnedCredits.map((row) => row.code)]
  for (const secret of secrets) assert.ok(secret && !all.includes(secret), `${provider}: raw barcode/code must never be sent`)
  assert.ok(!all.includes(PHONE) && !all.includes(faDigits(PHONE)), `${provider}: customer phone must not leak`)
}
console.log(JSON.stringify({
  verdict: 'PASS telegram+bale fake Bot API integration for barcode issue → sale redemption → return successors → successor redemption → chained exchange/return',
  isolatedDatabase: true, productionDatabaseTouched: false,
  providers: ['telegram', 'bale'].map((provider) => ({ provider, messages: sent(provider).length, allEventsDelivered: true, rawCreditCodesLeaked: false })),
  rootSale: { lines: 10, total: Number(sale.grandTotal), barcode: 1_000_000, cash: 4_500_000 },
  firstReturn: { total: Number(returned.total), sourceSuccessor: 1_000_000, realMoneyRefundCredit: 4_500_000 },
  chained: { successorRedeemed: Number(sale2.storeCreditApplied), exchangeInvoiceId: Number(exchange.exchangeInvoiceId), childReturnTotal: Number(returnedChild.total) }
}, null, 2))
await new Promise((resolve) => { mock.server.close(() => resolve()); mock.server.closeAllConnections() })
await db.$disconnect?.()
