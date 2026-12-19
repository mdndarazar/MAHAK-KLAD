/**
 * دفتر آزمون ۴-۳۴ — شمارهٔ کارت مشتری برای «کارت‌به‌کارت مدیر»:
 *   • خانهٔ ۱۶ رقمی (ارقام فارسی هم) با بررسی درستیِ لوهن؛ خالی مجاز با هشدار؛
 *   • ذخیره فقط در یادداشتِ همان درخواست کارت‌به‌کارت (بدون ستون تازه، بدون
 *     مهاجرت، بدون هیچ دست‌زدنی به حساب پول/مبلغ/گردش کار)؛
 *   • در ربات فقط در گزارش «💳 کارت به کارت مدیر»: کامل با تیک «شمارهٔ کامل
 *     کارت را ببیند» (پیش‌فرض خاموش)، وگرنه چهار رقم آخر؛
 *   • در هیچ پیام دیگر، خلاصهٔ ۲۴ ساعته یا صفحهٔ گوشی نمی‌آید.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-34-customer-card-number.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-34-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { faDigits, toJalaliDate } = await import('../../src/shared/jalali.ts')
const {
  normalizeCustomerCardNumber,
  isValidCustomerCardNumber,
  withCustomerCardNote,
  extractCustomerCardNumber,
  maskCustomerCardNumber
} = await import('../../src/shared/customerCard.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const seller = seed.user('فروشندهٔ ۴-۳۴')
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'CARD', label: 'کارتخوان', kind: 'CARD', isActive: 1, sortOrder: 2 })
const cat = seed.category('پوشاک ۴-۳۴')
const mk = (name, price) => {
  const id = seed.variant(seed.product(name, cat), name)
  sql.prepare('UPDATE "ProductVariant" SET stock = 1000, salePrice = ? WHERE id = ?').run(price, id)
  return id
}
const vPants = mk('شلوار ۴-۳۴', 1_500_000)
const vCoat = mk('کت ۴-۳۴', 4_000_000)
const vShirt = mk('پیراهن ۴-۳۴', 700_000)
const today = toJalaliDate(new Date())
const shiftId = seed.insert('Shift', { name: 'صبح ۴-۳۴', number: 1, dayJalali: today, openedAt: Date.now() - 3_600_000, userId: seller, staffConfirmed: 1 })
const L = (v, unitPrice, qty = 1) => ({ variantId: v, qty, unitPrice, discount: 0, tax: 0 })
const sale = (lines, payments, extra = {}) => salesService.create({ userId: seller, shiftId, lines, payments, ...extra })
const itemOf = (invoiceId, variantId) => seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId = ? AND variantId = ? ORDER BY id LIMIT 1', invoiceId, variantId).id
const returnCount = () => Number(sql.prepare('SELECT COUNT(*) AS n FROM "SaleReturn"').get().n)
const ctCount = () => db.cardTransferRequest.count()

/** ۱۶ رقم با لوهن درست (عدد کنترلیِ آزمون) و یکی با رقم کنترل غلط. */
const VALID = '6037991234567893'
const VALID_FA = '۶۰۳۷۹۹۱۲۳۴۵۶۷۸۹۳'
const BAD_CHECK = '6037991234567891'

test('۴-۳۴ — شمارهٔ کارت مشتری در درخواست کارت‌به‌کارت؛ پول دست‌نخورده؛ حریم خصوصی پیام‌ها', async () => {
  // ---------- کمکی‌ها ----------
  assert.equal(normalizeCustomerCardNumber(VALID_FA), VALID, 'ارقام فارسی → لاتین')
  assert.equal(isValidCustomerCardNumber(VALID), true, 'لوهن درست')
  assert.equal(isValidCustomerCardNumber(BAD_CHECK), false, 'رقم کنترل غلط رد می‌شود')
  assert.equal(isValidCustomerCardNumber(VALID.slice(0, 15)), false, 'کمتر از ۱۶ رد می‌شود')
  assert.equal(maskCustomerCardNumber(VALID), '6037 **** **** 7893', 'چهار رقم آخر برای بی‌تیک')
  assert.equal(extractCustomerCardNumber(withCustomerCardNote('ثبت‌شده', VALID)), VALID, 'یادداشت ⇐ شماره')
  assert.equal(extractCustomerCardNumber('متن‌های دیگر 6037991234567890'), null, 'بدون برچسب سند خوانده نمی‌شود')

  // ---------- ۱) برگشت: شمارهٔ فارسی، ذخیره در یادداشتِ همان درخواست ----------
  const invRet = await sale([L(vPants, 1_500_000)], [{ methodId: card, amount: 1_500_000, destination: 'CARD' }])
  const payBefore = JSON.stringify((await salesService.payments({ invoiceId: invRet.id })).payments.map((p) => [p.id, p.amount]))
  const ret = await salesService.createReturn({
    userId: seller,
    shiftId,
    invoiceId: invRet.id,
    full: true,
    lines: [{ saleItemId: itemOf(invRet.id, vPants), qty: 1 }],
    refundDecision: 'METHOD',
    refundMethod: 'CARD_TO_CARD',
    customerCardNumber: VALID_FA
  })
  assert.ok(ret.cardTransfer, 'درخواست کارت‌به‌کارت ساخته شد')
  const retRow = db.cardTransferRequest.findUnique({ where: { id: Number(ret.cardTransfer.id) } })
  const retNote = (await retRow).note
  assert.equal(retNote, `ثبت‌شده از پنل برگشت از فروش · شمارهٔ کارت مشتری: ${VALID}`, 'یادداشت با شمارهٔ لاتین')
  assert.equal(extractCustomerCardNumber(retNote), VALID)
  assert.equal(Number((await retRow).amount), 1_500_000, 'مبلغ درخواست عین مبلغ برگشت')
  const payAfter = JSON.stringify((await salesService.payments({ invoiceId: invRet.id })).payments.map((p) => [p.id, p.amount]))
  assert.equal(payAfter, payBefore, 'پرداخت‌های فاکتور با ثبتِ شمارهٔ کارت دست نمی‌خورد')

  // ---------- ۲) شمارهٔ نادرست ⇐ رد، بدون هیچ ثبتی ----------
  const invBad = await sale([L(vShirt, 700_000)], [{ methodId: cash, amount: 700_000, destination: 'CASH' }])
  const beforeBad = returnCount()
  const ctBeforeBad = await ctCount()
  await assert.rejects(
    () =>
      salesService.createReturn({
        userId: seller,
        shiftId,
        invoiceId: invBad.id,
        full: true,
        lines: [{ saleItemId: itemOf(invBad.id, vShirt), qty: 1 }],
        refundDecision: 'METHOD',
        refundMethod: 'CARD_TO_CARD',
        customerCardNumber: BAD_CHECK
      }),
    /درست نیست/,
    'شمارهٔ نادرست رد می‌شود'
  )
  assert.equal(returnCount(), beforeBad, 'برگشتی ثبت نشد')
  assert.equal(await ctCount(), ctBeforeBad, 'درخواستی ساخته نشد')

  // ---------- ۳) خالی ⇐ کار انجام می‌شود، یادداشت بدون شماره (رفتار قبلی) ----------
  const invEmpty = await sale([L(vShirt, 700_000)], [{ methodId: cash, amount: 700_000, destination: 'CASH' }])
  const retEmpty = await salesService.createReturn({
    userId: seller,
    shiftId,
    invoiceId: invEmpty.id,
    full: true,
    lines: [{ saleItemId: itemOf(invEmpty.id, vShirt), qty: 1 }],
    refundDecision: 'METHOD',
    refundMethod: 'CARD_TO_CARD'
  })
  const emptyNote = (await db.cardTransferRequest.findUnique({ where: { id: Number(retEmpty.cardTransfer.id) } })).note
  assert.equal(emptyNote, 'ثبت‌شده از پنل برگشت از فروش', 'بدون شماره: یادداشت عین رفتار قبلی')

  // ---------- ۴) تعویض: سهم کارت‌به‌کارت با شمارهٔ درست ----------
  const invEx = await sale([L(vCoat, 4_000_000)], [{ methodId: cash, amount: 4_000_000, destination: 'CASH' }])
  const payExBefore = JSON.stringify((await salesService.payments({ invoiceId: invEx.id })).payments.map((p) => [p.id, p.amount]))
  const ex = await salesService.createExchange({
    userId: seller,
    shiftId,
    invoiceId: invEx.id,
    lines: [{ saleItemId: itemOf(invEx.id, vCoat), qty: 1 }],
    replacements: [L(vShirt, 700_000)],
    refundMode: 'CARD_TO_CARD',
    customerCardNumber: VALID,
    idempotencyKey: 'tl-4-34-exchange'
  })
  assert.ok(ex.cardTransfer, 'درخواست کارت‌به‌کارت تعویض ساخته شد')
  const exNote = (await db.cardTransferRequest.findUnique({ where: { id: Number(ex.cardTransfer.id) } })).note
  assert.equal(exNote, `ثبت‌شده از پنل تعویض کالا · شمارهٔ کارت مشتری: ${VALID}`)
  assert.equal(Number((await db.cardTransferRequest.findUnique({ where: { id: Number(ex.cardTransfer.id) } })).amount), 3_300_000, 'مازاد واقعی ۴٬۰۰۰٬۰۰۰ − ۷۰۰٬۰۰۰')
  const payExAfter = JSON.stringify((await salesService.payments({ invoiceId: invEx.id })).payments.map((p) => [p.id, p.amount]))
  assert.equal(payExAfter, payExBefore, 'پرداخت‌های فاکتور اصلی تعویض دست نمی‌خورد')

  // ---------- ۵) سیم‌کشی و حریم خصوصی ----------
  const src = (rel) => readFileSync(join(ROOT, rel), 'utf8')
  // رابط کاربری: خانه در هر دو مسیر، گارد نادرست، ارسال پارامتر
  const page = src('src/renderer/src/pages/SalesReturn.tsx')
  assert.ok(page.includes('normalizeCustomerCardNumber'), 'کمکی‌ها وارد صفحه شد')
  assert.equal((page.match(/شمارهٔ کارت مشتری \(۱۶ رقم/g) ?? []).length, 2, 'خانهٔ برگشت و خانهٔ تعویض')
  assert.equal((page.match(/customerCardInvalid/g) ?? []).length >= 4, true, 'هشدار و گارد در هر دو مسیر')
  assert.ok(page.includes("refundMethod === 'CARD_TO_CARD' && customerCardInvalid"), 'گارد برگشت')
  assert.ok(page.includes("exRefundMode === 'CARD_TO_CARD' && customerCardInvalid"), 'گارد تعویض')
  assert.ok(page.includes('customerCardNumber: refundMethod === \'CARD_TO_CARD\''), 'ارسال در برگشت')
  assert.ok(page.includes('customerCardNumber: exRefundMode === \'CARD_TO_CARD\''), 'ارسال در تعویض')
  // سمت سرویس: اعتبارسنجی + یادداشت؛ بدون مهاجرت و بدون دست‌زدن به پروندهٔ ثابت
  const sales = src('src/main/services/SalesService.ts')
  assert.ok(sales.includes('withCustomerCardNote } from \'@shared/customerCard\''), 'import ماژول مشترک')
  assert.equal((sales.match(/withCustomerCardNote\(/g) ?? []).length, 2, 'دو جای یادداشت (برگشت و تعویض)')
  assert.equal((sales.match(/شمارهٔ کارت مشتری درست نیست/g) ?? []).length, 2, 'اعتبارسنجی در برگشت و تعویض')
  assert.ok(!/customerCard/i.test(src('src/main/services/CardTransferService.ts')), 'CardTransferService دست نخورده')
  assert.ok(!/customerCard|شمارهٔ کارت مشتری/.test(src('prisma/schema.prisma')), 'اسکیما بدون ستون تازه')
  // ربات: فقط گزارش کارت‌به‌کارت؛ کامل با تیک؛ چهار رقم آخر بی‌تیک
  const bot = src('src/main/services/cloud/messenger/messengerBot.ts')
  assert.ok(bot.includes('maskCustomerCardNumber'), 'ماسک در گزارش ربات')
  assert.ok(/r\.canSeeFullCard === true \? row\.customerCard : maskCustomerCardNumber\(row\.customerCard\)/.test(bot), 'کامل فقط با تیک')
  const kAt = bot.indexOf("key === 'k'")
  const bAt = bot.indexOf("key === 'b'", kAt)
  const kBlock = bot.slice(kAt, bAt > kAt ? bAt : undefined)
  assert.ok(kBlock.includes('شمارهٔ کارت مشتری:'), 'خط شماره فقط در شاخهٔ k')
  assert.ok(kBlock.includes('canSeeFullCard === true ?'), 'شرط تیک در همان شاخه')
  for (const rel of [
    'src/main/services/cloud/messenger/messengerSummary.ts',
    'src/main/services/cloud/messenger/messengerEvents.ts',
    'src/main/services/cloud/messenger/messengerFormat.ts',
    'src/main/services/cloud/phoneReports.ts',
    'src/main/services/cloud/phoneReportSource.ts'
  ]) {
    assert.ok(!/customerCard|شمارهٔ کارت مشتری/.test(src(rel)), `${rel} بی‌خبر از شمارهٔ کارت`)
  }
  // تیک گیرنده: نوع، پیش‌فرض خاموش، کانال و رابط تنظیمات
  const types = src('src/main/services/cloud/messenger/messengerTypes.ts')
  assert.ok(types.includes('canSeeFullCard: boolean'), 'فیلد نوع گیرنده')
  assert.ok(types.includes("canSeeFullCard === undefined || typeof r.canSeeFullCard === 'boolean'"), 'پارسر گاوصندوق قدیمی = خاموش')
  const engine = src('src/main/services/cloud/messenger/messengerEngine.ts')
  assert.ok(engine.includes('setRecipientFullCard'), 'تنظیم تیک')
  assert.ok(engine.includes('canSeeFullCard: false'), 'گیرندهٔ تازه: پیش‌فرض خاموش')
  const ipc = src('src/main/services/cloud/messenger/messengerIpc.ts')
  assert.ok(ipc.includes('setRecipientFullCard(input.id, input.canSeeFullCard)'), 'کانال با همان رمز مدیر')
  const settings = src('src/renderer/src/components/MessengerSettings.tsx')
  assert.ok(settings.includes('شمارهٔ کامل کارت مشتری را ببیند'), 'تیک در تنظیمات گیرنده')
  // یادداشت فقط در پنل/گزارش: خوانندهٔ ربات خام نمی‌بیند
  const dbReader = src('src/main/services/cloud/messenger/messengerDb.ts')
  assert.ok(dbReader.includes('customerCard: extractCustomerCardNumber(r.note)'), 'فقط شمارهٔ استخراج‌شده از یادداشت بیرون می‌رود')
  assert.ok(!/rows: rows\.map[\s\S]{0,600}note: r\.note/.test(dbReader), 'متن خام یادداشت به ردیف ربات نمی‌رسد')
  // گزارش گوشی و خلاصه بی‌خبر
  const phone = src('src/main/services/cloud/phoneReports.ts')
  assert.ok(!phone.includes('customerCard'), 'صفحهٔ گوشی بی‌خبر')
  // فهرست allowlist الگوی فایل تازه را دارد
  const allow = JSON.parse(src('tools/test-log-allowlist.json'))
  assert.ok(allow.newFiles.some((p) => p.includes('customerCard')), 'الگوی newFiles برای customerCard.ts')
  // پول: مبلغ درخواست‌ها عین انتظار است (شمارهٔ کارت هیچ عددی را عوض نمی‌کند)
  assert.equal(Number((await db.cardTransferRequest.findUnique({ where: { id: Number(ret.cardTransfer.id) } })).amount), 1_500_000)
  assert.ok(faDigits(VALID).includes('۶۰۳۷'), 'نمایش فارسی برای پنل/گزارش')
})
