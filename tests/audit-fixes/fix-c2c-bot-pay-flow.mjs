/**
 * دکمههای «پرداختهای باز» ربات — دستور مالک ۲۰۲۶-۱۲-۰۹ (روی سرور ساختگی loopback):
 *   • زیر پیام گزارش k دکمهٔ «پرداختهای باز» میآید (بدون دست زدن به متن گزارش)؛
 *   • فهرستِ هر PENDING بی‌ربط به تاریخ، صفحهبندی ۱۰تایی با شمارنده، جزئیات با دکمه و بازگشت — همه با editMessageText روی یک پیام؛
 *   • جزئیات: نام/تلفن/حساب کپیپذیر در بلوک کد + دکمهٔ «پرداخت شد» (فقط تأییدکننده)؛
 *   • پرداخت: پل راه دور صدا زده میشود (spy)، همان پیام ویرایش و به تیم خبر داده میشود؛
 *   • گیرندهٔ بیاجازه و دکمهٔ گیرندهٔ دیگر رد میشوند؛ push فوریِ مشخصات فقط به تأییدکنندگان.
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/fix-c2c-bot-pay-flow.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-c2c-bot-pay-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')

await import('../../test/harness/stubs/prismaClient.mjs')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { createMessengerEngine } = await import('../../src/main/services/cloud/messenger/messengerEngine.ts')
const { createMessengerDb } = await import('../../src/main/services/cloud/messenger/messengerDb.ts')
const { createMessengerStore } = await import('../../src/main/services/cloud/messenger/messengerVault.ts')
const { createBotRemoteBridge } = await import('../../src/main/services/cloud/botRemoteBridge.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

// ---------------------------------------------------------------- ذخیره‌ساز امن ساختگی
const SECRET = randomBytes(32)
const storage = {
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => 'gnome_libsecret',
  encryptString(value) { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', SECRET, iv); const out = Buffer.concat([c.update(value, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), out]) },
  decryptString(value) { const d = createDecipheriv('aes-256-gcm', SECRET, value.subarray(0, 12)); d.setAuthTag(value.subarray(12, 28)); return Buffer.concat([d.update(value.subarray(28)), d.final()]).toString('utf8') }
}

// ---------------------------------------------------------------- سرور ساختگی Bot API
const TOKEN = '123456789:AAHtelegramTOKENsecretVALUE0123456789'
const mock = { log: [], updates: [], nextId: 1, port: 0 }
await new Promise((resolve) => {
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      const m = /^\/tg\/bot([^/]+)\/(\w+)$/.exec(req.url ?? '')
      const send = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)) }
      if (!m) return send(404, { ok: false, description: 'Not Found' })
      const [, token, method] = m
      let params = {}
      try { params = JSON.parse(body || '{}') } catch {}
      mock.log.push({ method, params })
      if (token !== TOKEN) return send(401, { ok: false, description: 'Unauthorized' })
      if (method === 'getMe') return send(200, { ok: true, result: { id: 777, is_bot: true, username: 'tg_shop_bot' } })
      if (method === 'getUpdates') {
        const offset = Number(params.offset) || 0
        mock.updates = mock.updates.filter((u) => u.update_id >= offset)
        return send(200, { ok: true, result: mock.updates })
      }
      if (method === 'sendMessage') return send(200, { ok: true, result: { message_id: mock.nextId++ } })
      if (method === 'answerCallbackQuery' || method === 'editMessageText' || method === 'setMyCommands') return send(200, { ok: true, result: true })
      return send(404, { ok: false, description: 'Not Found' })
    })
  })
  server.listen(0, '127.0.0.1', () => { mock.port = server.address().port; server.unref(); resolve() })
})
const calls = (method) => mock.log.filter((e) => e.method === method)
const lastOf = (method, chat) => calls(method).filter((e) => chat === undefined || e.params.chat_id === chat).at(-1)
const edits = (chat) => calls('editMessageText').filter((e) => e.params.chat_id === chat)

// ---------------------------------------------------------------- داده: ۱۲ درخواست باز + ۱ پرداختشده
const db = harnessClient()
const seed = makeSeeder(db)
const today = toJalaliDate(new Date())
const mkRow = (i, extra = {}) => db.cardTransferRequest.create({
  data: {
    kind: 'REQUEST', status: 'PENDING', operationKind: i % 3 === 0 ? 'EXCHANGE' : 'RETURN',
    returnId: 9000 + i, sourceInvoiceId: 5000 + i, sourceReceiptNo: 7000 + i,
    exchangeInvoiceId: i % 3 === 0 ? 6000 + i : null, exchangeReceiptNo: i % 3 === 0 ? 7700 + i : null,
    invoiceTotal: 2_000_000, returnTotal: 1_000_000, amount: 500_000 * (i + 1),
    itemsJson: JSON.stringify([{ name: `کالا ${i}`, qty: 1, unitPrice: 500_000 }]),
    stockNote: 'برگشت به انبار', userId: 7, userName: `فروشنده ${i}`, shiftId: 1, shiftName: 'صبح',
    createdAtJalali: today, createdAtTime: '10:15:00',
    customerFullName: `مشتری ${i}`, customerPhone: '09123456789', customerAccountNo: '123456',
    note: 'ثبت‌شده از پنل برگشت از فروش · شمارهٔ کارت مشتری: 6037991234567893',
    ...extra
  }
})
for (let i = 1; i <= 12; i++) await mkRow(i)
const paidRow = await mkRow(99, { status: 'PAID', paidAmount: 100_000, paidAt: new Date(), paidAtJalali: today, paidAtTime: '11:00:00', paidByUserName: 'مالک' })
const firstPending = await db.cardTransferRequest.findFirst({ where: { status: 'PENDING', kind: 'REQUEST' }, orderBy: { id: 'asc' } })

// ---------------------------------------------------------------- گیرندهها، موتور و پل
const R1 = { id: 'aaaaaaaaaaa1', provider: 'telegram', chatId: 5101, name: 'مالک تلگرام', mode: 'important', active: true, inactiveReason: null, addedAt: 1, canApprove: false, canViewReports: false, receiveCodes: false, canSeeFullCard: false }
const R2 = { id: 'bbbbbbbbbbb2', provider: 'telegram', chatId: 5202, name: 'گزارش‌خوان', mode: 'all', active: true, inactiveReason: null, addedAt: 1, canApprove: false, canViewReports: true, receiveCodes: false, canSeeFullCard: false }
const R3 = { id: 'ccccccccccc3', provider: 'telegram', chatId: 5303, name: 'تأییدکنندهٔ بی‌گزارش', mode: 'important', active: true, inactiveReason: null, addedAt: 1, canApprove: true, canViewReports: false, receiveCodes: false, canSeeFullCard: false }
const dir = join(ROOT, 'userdata'); mkdirSync(dir, { recursive: true })
createMessengerStore(dir, storage).writeSettings({
  version: 1, enabled: true, includeCustomerName: false, preventSleep: false, botButtons: false,
  bots: { telegram: { token: TOKEN, username: 'tg_shop_bot', proxy: '' } },
  recipients: [R1, R2, R3]
})
let clock = Date.now()
let uid = 1000
const paidCalls = []
const remote = createBotRemoteBridge({
  available: async () => true,
  closeAll: () => {},
  note: () => {},
  payCardTransfer: async (payload) => {
    paidCalls.push(payload)
    // مثل سرویس واقعی: ذخیرهٔ پرداخت + شماره پیگیری (دستور مالک ۲۰۲۶-۱۲-۰۹)
    await db.cardTransferRequest.update({
      where: { id: payload.id },
      data: {
        status: 'PAID', paidAmount: 500_000, paidAt: new Date(), paidAtJalali: today, paidAtTime: '12:00:00',
        paidByUserName: payload.paidByUserName ?? null, trackingNo: payload.trackingNo ?? null
      }
    })
    return { status: 'OK' }
  }
})
const engine = createMessengerEngine({
  dir, storage, db: createMessengerDb(),
  summary: {
    salesSummary: async () => ({ count: 1, grandTotal: 1_000_000, cashTotal: 1_000_000, cardTotal: 0, otherTotal: 0, managerAccountTotal: 0, creditTotal: 0, returnedTotal: 0 }),
    staffPerformance: async () => ({ rows: [] }), abnormalDiscounts: async () => ({ rows: [], disabled: true }), lastBackupAt: async () => null
  },
  fetchFor: () => (url, init) => fetch(url, init),
  baseUrls: { telegram: `http://127.0.0.1:${mock.port}/tg` },
  now: () => clock, schedule: false, databasePath: process.env.HARNESS_DB, log: () => {}, pairPollSeconds: 0, botPollSeconds: 0, remote
})
const advance = (ms) => { clock += ms }
const press = async (chatId, data, messageId = 1) => {
  advance(6000)
  mock.updates.push({ update_id: uid++, callback_query: { id: `cb${uid}`, from: { id: chatId }, message: { message_id: messageId, chat: { id: chatId, type: 'private' }, text: 'پیام' }, data } })
  await engine.botPollOnce('telegram', 0)
}
const say = async (chatId, text) => {
  advance(6000)
  mock.updates.push({ update_id: uid++, message: { message_id: uid, chat: { id: chatId, type: 'private' }, text, date: Math.floor(clock / 1000) } })
  await engine.botPollOnce('telegram', 0)
}
const answers = () => calls('answerCallbackQuery').map((e) => e.params.text ?? '')
/** دکمهٔ «پرداختهای باز» روی پیام k */
const kButton = (chatId) => {
  const entry = calls('sendMessage').filter((e) => e.params.chat_id === chatId && e.params.reply_markup?.inline_keyboard?.some((row) => row.some((b) => String(b.callback_data).startsWith('ct:list:')))).at(-1)
  return entry ? entry.params.reply_markup.inline_keyboard.flat().find((b) => String(b.callback_data).startsWith('ct:list:')).callback_data : null
}

await engine.start()
await engine.setRecipientApprove(R1.id, true)
await engine.setRecipientReports(R1.id, true)
await engine.setRecipientApprove(R3.id, true)
await engine.setBotButtons(true)

test('C2C-BOT — زیر گزارش k دکمهٔ «پرداختهای باز» میآید؛ متن گزارش دستنخورده', async () => {
  await say(R1.chatId, '/cardtransfer')
  const day = lastOf('sendMessage', R1.chatId)
  const dayBtn = day.params.reply_markup.inline_keyboard.flat().find((b) => b.callback_data === 'q:k:t')
  assert.ok(dayBtn, 'انتخاب روز گزارش k')
  await press(R1.chatId, 'q:k:t')
  const k = lastOf('sendMessage', R1.chatId)
  assert.match(k.params.text, /💳 کارت به کارت مدیر/, 'متن گزارش k سر جایش')
  assert.match(k.params.text, /شمار ردیف‌ها در این بازه/, 'جملهٔ معروف گزارش (tl-4-33) ماند')
  const data = kButton(R1.chatId)
  assert.ok(data, 'دکمهٔ ct:list روی پیام k')
  assert.equal(data, `ct:list:${R1.id}:0`)
  // گیرندهٔ تأییدکنندهٔ بی‌تیک گزارش: گزارش نمیبیند
  await say(R3.chatId, '/cardtransfer')
  assert.match(lastOf('sendMessage', R3.chatId).params.text, /گزارش‌ها/, 'بدون تیک: گزارش نیست')
})

test('C2C-BOT — فهرست PENDING: صفحهبندی ۱۰تایی با شمارنده، editMessageText روی یک پیام', async () => {
  await press(R1.chatId, `ct:list:${R1.id}:0`, 50)
  let edit = edits(R1.chatId).at(-1)
  assert.match(edit.params.text, /پرداختهای باز کارت‌به‌کارت مدیر/)
  assert.match(edit.params.text, /شمار: ۱۲ درخواست در انتظار/, 'شمارندهٔ کل')
  assert.equal((edit.params.text.match(/💳 درخواست /g) ?? []).length, 10, '۱۰ ردیف در صفحهٔ اول')
  assert.ok(!edit.params.text.includes(String(paidRow.id)), 'پرداختشده در فهرست نیست')
  assert.ok(!edit.params.text.includes('09123456789'), 'تلفن در فهرست نمیآید (فقط جزئیات)')
  const buttons = edit.params.reply_markup.inline_keyboard
  assert.ok(buttons.some((row) => row.some((b) => b.callback_data === `ct:open:${R1.id}:${firstPending.id}:0`)), 'دکمهٔ جزئیات هر ردیف')
  assert.ok(buttons.at(-1).some((b) => b.callback_data === `ct:list:${R1.id}:1`), 'دکمهٔ بعدی')
  assert.ok(buttons.at(-1).some((b) => String(b.text).includes('صفحه ۱ از ۲')), 'شمارنده روی دکمه')

  await press(R1.chatId, `ct:list:${R1.id}:1`, 50)
  edit = edits(R1.chatId).at(-1)
  assert.equal((edit.params.text.match(/💳 درخواست /g) ?? []).length, 2, '۲ ردیف باقی‌مانده')
  const nav = edit.params.reply_markup.inline_keyboard.at(-1)
  assert.ok(nav.some((b) => b.callback_data === `ct:list:${R1.id}:0`), 'دکمهٔ قبلی')
  assert.ok(!nav.some((b) => b.callback_data === `ct:list:${R1.id}:2`), 'بعد از آخر: بدون بعدی')

  // بازگشت از جزئیات به همان صفحه
  await press(R1.chatId, `ct:open:${R1.id}:${firstPending.id}:1`, 51)
  edit = edits(R1.chatId).at(-1)
  assert.match(edit.params.text, /نام مشتری: مشتری 1/, 'جزئیات نام مشتری')
  assert.match(edit.params.text, /```/, 'بلوک کد کپیپذیر')
  assert.ok(edit.params.text.includes('09123456789'), 'تلفن کامل در جزئیات (دستور مالک)')
  assert.ok(edit.params.text.includes('6037991234567893'), 'کارت کامل در جزئیات')
  assert.ok(edit.params.text.includes('123456'), 'حساب در جزئیات')
  const detailNav = edit.params.reply_markup.inline_keyboard.flat()
  assert.ok(detailNav.some((b) => b.callback_data === `ct:pay:${R1.id}:${firstPending.id}`), 'دکمهٔ پرداخت شد')
  assert.ok(detailNav.some((b) => b.callback_data === `ct:list:${R1.id}:1`), 'بازگشت به همان صفحه')
})

test('C2C-BOT — پرداخت با دکمه: اول پرسشِ شماره پیگیری اختیاری، بعد ثبت با همان شماره', async () => {
  // گام ۱: پرسش؛ هنوز پرداختی ثبت نمیشود
  await press(R1.chatId, `ct:pay:${R1.id}:${firstPending.id}`, 52)
  assert.equal(paidCalls.length, 0, 'پرسش نباید پرداخت کند')
  let edit = edits(R1.chatId).at(-1)
  assert.match(edit.params.text, /شماره پیگیری تراکنش \(اختیاری\)/, 'پرسش اختیاری روی همان پیام')
  const askKb = edit.params.reply_markup.inline_keyboard.flat()
  assert.ok(askKb.some((b) => b.callback_data === `ct:paynow:${R1.id}:${firstPending.id}`), 'دکمهٔ «پرداخت بدون شماره»')
  assert.ok(askKb.some((b) => b.callback_data === `ct:list:${R1.id}:0`), 'دکمهٔ بازگشت به فهرست')

  // گام ۲: شماره رسید به عنوان متنِ همان گفتگو
  await say(R1.chatId, '987654321')
  assert.equal(paidCalls.length, 1, 'پل پرداخت یک بار صدا زده شد')
  assert.equal(paidCalls[0].id, firstPending.id)
  assert.equal(paidCalls[0].paidByUserName, R1.name)
  assert.equal(paidCalls[0].trackingNo, '987654321', 'شماره پیگیری به پل رسید')
  edit = edits(R1.chatId).at(-1)
  assert.match(edit.params.text, /✅ پرداخت شد/, 'همان پیام به حالت پرداختشده رفت')
  assert.match(edit.params.text, /شماره رسید شما ثبت شد/, 'دریافت شماره رسید اعلام شد')
  assert.ok(!edit.params.text.includes('987654321'), 'شماره هرگز در پیام ربات نمایش داده نمیشود (حریم خصوصی)')
  assert.match(edit.params.text, /مشتری 1/, 'مشخصات در پیام پرداخت هست')
  const notify = calls('sendMessage').find((e) => String(e.params.text).includes('پرداخت کارت‌به‌کارت با ربات ثبت شد'))
  assert.ok(notify, 'خبر به تیم رفت')
})

test('C2C-BOT — گیرندهٔ بیاجازه و دکمهٔ گیرندهٔ دیگر رد میشوند', async () => {
  // R2 تأیید ندارد: پرداخت نمیشود
  await press(R2.chatId, `ct:pay:${R2.id}:${firstPending.id}`, 60)
  assert.equal(answers().at(-1), 'این گفت‌وگو اجازهٔ تأیید ندارد.')
  assert.equal(paidCalls.length, 1, 'پل پرداخت فراخوانی نشد')
  // R2 دکمهٔ R1 را میزند
  await press(R2.chatId, `ct:list:${R1.id}:0`, 61)
  assert.equal(answers().at(-1), 'این دکمه برای گیرندهٔ دیگری است.')
  // دکمهٔ با شناسهٔ گیرندهٔ دیگر
  await press(R1.chatId, 'ct:pay:xx', 62)
  assert.equal(answers().at(-1), 'این دکمه برای گیرندهٔ دیگری است.')
  // شناسهٔ نامعتبر
  await press(R1.chatId, `ct:open:${R1.id}:abc:0`, 63)
  assert.equal(answers().at(-1), 'منقضی شد')
})

test('C2C-BOT — «پرداخت بدون شماره» (یک لمس) و متنِ آزادِ بدونِ انتظار دست نمیخورد', async () => {
  const second = await db.cardTransferRequest.findFirst({ where: { status: 'PENDING', kind: 'REQUEST' }, orderBy: { id: 'asc' } })
  await press(R1.chatId, `ct:pay:${R1.id}:${second.id}`, 70)
  assert.equal(paidCalls.length, 1, 'پرسش پرداخت نمیکند')
  await press(R1.chatId, `ct:paynow:${R1.id}:${second.id}`, 71)
  assert.equal(paidCalls.length, 2, 'پرداخت بدون شماره ثبت شد')
  assert.equal(paidCalls[1].trackingNo, null, 'بدون شماره ⇒ پیگیری خالی')
  const edit = edits(R1.chatId).at(-1)
  assert.match(edit.params.text, /✅ پرداخت شد/)
  assert.ok(!edit.params.text.includes('شماره رسید شما ثبت شد'), 'بدون شماره ⇒ بدون اعلام ثبت شماره')
  // متنِ شبیهِ شماره وقتی در انتظار نیستیم ⇒ هیچ اتفاقی نمیافتد
  await say(R1.chatId, '123456789')
  assert.equal(paidCalls.length, 2, 'بدونِ انتظار، متنِ شبیه شماره پرداخت نمیکند')
})

test('C2C-BOT — push فوری مشخصات فقط به تأییدکنندگان، با دکمهٔ پرداخت', async () => {
  const before = calls('sendMessage').length
  await engine.sendCardTransferNotice({
    id: firstPending.id, kind: 'REQUEST', operationKind: 'RETURN', returnId: 9001,
    sourceInvoiceId: 5001, sourceReceiptNo: 7001, amount: 500_000,
    userName: 'فروشنده 1', customerFullName: 'مشتری 1', customerPhone: '09123456789',
    customerAccountNo: '123456', customerCard: '6037991234567893',
    createdAtJalali: today, createdAtTime: '10:15:00'
  })
  const sent = calls('sendMessage').slice(before)
  const toR1 = sent.find((e) => e.params.chat_id === R1.chatId)
  assert.ok(toR1, 'تأییدکننده پیام گرفت')
  assert.match(toR1.params.text, /در انتظار پرداخت/)
  assert.ok(toR1.params.text.includes('09123456789'), 'تلفن در پیام push (دستور مالک)')
  assert.ok(toR1.params.text.includes('6037991234567893'), 'کارت کپیپذیر در پیام push')
  assert.ok(toR1.params.text.includes('123456'), 'حساب کپیپذیر در پیام push')
  const kb = toR1.params.reply_markup.inline_keyboard.flat()
  assert.ok(kb.some((b) => b.callback_data === `ct:pay:${R1.id}:${firstPending.id}`), 'دکمهٔ پرداخت شد')
  assert.ok(kb.some((b) => b.callback_data === `ct:list:${R1.id}:0`), 'دکمهٔ پرداختهای باز')
  assert.ok(!sent.some((e) => e.params.chat_id === R2.chatId), 'بدون تأیید: push ندارد')
})
