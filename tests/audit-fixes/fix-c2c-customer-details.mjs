/**
 * مشخصات مشتریِ «کارت‌به‌کارت مدیر» — دستور مالک ۲۰۲۶-۱۲-۰۹:
 *   • سه فیلد در برگشت و تعویض (نام/تلفن اجباری در پاپاپ فروشنده، حساب اختیاری) + مهاجرت و ستونها؛
 *   • قالب تلفن با ماژول مشترک سرور/رندرر (فارسی/لاتین، +98/0098/98 ⇐ 09xxxxxxxxx)؛
 *   • سرور **نرم**: نبود فیلد (فراخوان قدیمی) رد نیست؛ فقط تلفنِ آمده و خراب رد میشود؛
 *   • قلاب اعلان بعد از commit: برای درخواست کارت‌به‌کارت با سینک، برای برگشت نقدی بیسینک صدا نمیخورد؛
 *   • `payFromBot` بدون رمز + پل راه دور (OFF/ALREADY/OK)؛ shapeRow و لیست فیلدها را میبینند؛
 *   • سیمکشی UI: پاپاپ خودکار، گاردها، payload و ستونهای پنل (فقط منبع).
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/fix-c2c-customer-details.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const DIR = mkdtempSync(join(tmpdir(), 'mahak-c2c-details-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { cardTransferService } = await import('../../src/main/services/CardTransferService.ts')
const { normalizeCustomerPhone, normalizeCustomerFullName, normalizeCustomerAccountNo } = await import('../../src/shared/customerContact.ts')
const { setCardTransferNoticeSink, flushCardTransferOutbox } = await import('../../src/main/services/cloud/messenger/cardTransferNotify.ts')
const { createBotRemoteBridge } = await import('../../src/main/services/cloud/botRemoteBridge.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const seller = seed.user('فروشندهٔ C2C-DETAILS')
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'CARD', label: 'کارتخوان', kind: 'CARD', isActive: 1, sortOrder: 2 })
const cat = seed.category('پوشاک C2C-DETAILS')
const mk = (name, price) => {
  const id = seed.variant(seed.product(name, cat), name)
  sql.prepare('UPDATE "ProductVariant" SET stock = 1000, salePrice = ? WHERE id = ?').run(price, id)
  return id
}
const vPants = mk('شلوار C2C', 1_500_000)
const vCoat = mk('کت C2C', 4_000_000)
const vShirt = mk('پیراهن C2C', 700_000)
const today = toJalaliDate(new Date())
const shiftId = seed.insert('Shift', { name: 'صبح C2C', number: 1, dayJalali: today, openedAt: Date.now() - 3_600_000, userId: seller, staffConfirmed: 1 })
const L = (v, unitPrice, qty = 1) => ({ variantId: v, qty, unitPrice, discount: 0, tax: 0 })
const sale = (lines, payments) => salesService.create({ userId: seller, shiftId, lines, payments })
const itemOf = (invoiceId, variantId) => seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId = ? AND variantId = ? ORDER BY id LIMIT 1', invoiceId, variantId).id
const ctCount = () => db.cardTransferRequest.count()

test('C2C-DETAILS — قالب مشترک: تلفن/نام/حساب', () => {
  assert.equal(normalizeCustomerPhone('۰۹۱۲۳۴۵۶۷۸۹'), '09123456789', 'ارقام فارسی')
  assert.equal(normalizeCustomerPhone('+989123456789'), '09123456789', '+98')
  assert.equal(normalizeCustomerPhone('00989123456789'), '09123456789', '0098')
  assert.equal(normalizeCustomerPhone('989123456789'), '09123456789', '98')
  assert.equal(normalizeCustomerPhone('0912'), null, 'کوتاه نامعتبر')
  assert.equal(normalizeCustomerPhone('02188776655'), null, 'ثابت نیست')
  assert.equal(normalizeCustomerPhone(''), null, 'خالی')
  assert.equal(normalizeCustomerFullName('  علی   رضایی '), 'علی رضایی', 'فشرده و تمیز')
  assert.equal(normalizeCustomerFullName('   '), null, 'خالی ⇒ null')
  assert.equal(normalizeCustomerAccountNo('۱۲۳۴-۵۶'), '123456', 'حساب فقط رقم')
  assert.equal(normalizeCustomerAccountNo('abc'), null, 'بدون رقم')
})

test('C2C-DETAILS — مهاجرت/اسکیما/انواع/سیمکشی UI (فقط منبع)', () => {
  const src = (rel) => readFileSync(join(ROOT, rel), 'utf8')
  const mig = src('prisma/migrations/20271209000001_card_transfer_customer_details/migration.sql')
  for (const col of ['customerFullName', 'customerPhone', 'customerAccountNo']) {
    assert.ok(mig.includes(`ADD COLUMN "${col}"`), `مهاجرت ستون ${col}`)
    assert.ok(new RegExp(`${col}\\s+String\\?`).test(src('prisma/schema.prisma')), `اسکیما ستون ${col}`)
  }
  const types = src('src/shared/types.ts')
  for (const input of ['interface ReturnSaleInput', 'interface ExchangeSaleInput']) {
    const at = types.indexOf(input)
    assert.ok(at > 0, input)
    const block = types.slice(at, at + 2600)
    for (const f of ['customerFullName', 'customerPhone', 'customerAccountNo']) assert.ok(block.includes(`${f}?: string | null`), `${input} → ${f}`)
  }
  const sales = src('src/main/services/SalesService.ts')
  assert.equal((sales.match(/customerFullName,\n\s+customerPhone,\n\s+customerAccountNo,/g) ?? []).length, 2, 'عبور سه فیلد در هر دو مسیر')
  assert.equal((sales.match(/normalizeCustomerPhone\(customerPhoneRaw\)/g) ?? []).length, 2, 'اعتبارسنجی تلفن در هر دو مسیر')
  assert.equal((sales.match(/notifyCardTransferCreated\(/g) ?? []).length, 2, 'قلاب اعلان بعد از commit در هر دو مسیر')

  const page = src('src/renderer/src/pages/SalesReturn.tsx')
  assert.equal((page.match(/setC2cDialog\(true\)/g) ?? []).length >= 3, true, 'باز شدن خودکار پاپاپ در هر دو مسیر + دکمه')
  assert.ok(page.includes("refundMethod === 'CARD_TO_CARD' && !customerPhoneDigits"), 'گارد تلفن برگشت')
  assert.ok(page.includes("exRefundMode === 'CARD_TO_CARD' && !customerPhoneDigits"), 'گارد تلفن تعویض')
  assert.ok(page.includes('customerPhone: refundMethod === \'CARD_TO_CARD\' && customerPhoneDigits'), 'payload تلفن برگشت')
  assert.ok(page.includes('customerPhone: exRefundMode === \'CARD_TO_CARD\' && customerPhoneDigits'), 'payload تلفن تعویض')
  assert.ok(page.includes('customerCardNumber: exRefundMode === \'CARD_TO_CARD\' && customerCardDigits'), 'کارت حالا در خودِ فراخوانی تعویض هم هست')
  const dialog = src('src/renderer/src/components/returns/CustomerCardTransferDialog.tsx')
  assert.ok(dialog.includes('نام و نام خانوادگی مشتری لازم است'), 'پاپاپ: نام اجباری')
  assert.ok(dialog.includes('شماره تلفن درست نیست'), 'پاپاپ: تلفن اجباری')
  assert.ok(dialog.includes('isValidCustomerCardNumber'), 'پاپاپ: کارت اجباری با لوهن')
  assert.ok(dialog.includes('شماره حساب مشتری (اختیاری)'), 'پاپاپ: حساب اختیاری')
  const panel = src('src/renderer/src/components/CardTransferPanel.tsx')
  for (const h of ["'نام مشتری'", "'تلفن مشتری'", "'شماره حساب'"]) assert.ok(panel.includes(h), `ستون پنل ${h}`)
  assert.ok(panel.includes('مشخصات مشتری (کارت‌به‌کارت)'), 'نمایش در جزئیات پنل')
})

test('C2C-DETAILS — ذخیرهٔ سه فیلد در برگشت؛ تلفن خراب رد؛ نبود فیلد نرم', async () => {
  // ۱) با مشخصات کامل
  const inv1 = await sale([L(vPants, 1_500_000)], [{ methodId: card, amount: 1_500_000, destination: 'CARD' }])
  const ret = await salesService.createReturn({
    userId: seller, shiftId, invoiceId: inv1.id, full: true,
    lines: [{ saleItemId: itemOf(inv1.id, vPants), qty: 1 }],
    refundDecision: 'METHOD', refundMethod: 'CARD_TO_CARD',
    customerCardNumber: '6037991234567893',
    customerFullName: 'علی رضایی',
    customerPhone: '۰۹۱۲۳۴۵۶۷۸۹',
    customerAccountNo: '123456'
  })
  assert.ok(ret.cardTransfer, 'درخواست ساخته شد')
  const row = await db.cardTransferRequest.findUnique({ where: { id: Number(ret.cardTransfer.id) } })
  assert.equal(row.customerFullName, 'علی رضایی', 'نام ذخیره شد')
  assert.equal(row.customerPhone, '09123456789', 'تلفن فارسی ⇐ لاتین ذخیره شد')
  assert.equal(row.customerAccountNo, '123456', 'حساب ذخیره شد')

  // ۲) تلفن خراب ⇐ رد، بدون ثبت
  const inv2 = await sale([L(vShirt, 700_000)], [{ methodId: cash, amount: 700_000, destination: 'CASH' }])
  const before = await ctCount()
  await assert.rejects(
    () => salesService.createReturn({
      userId: seller, shiftId, invoiceId: inv2.id, full: true,
      lines: [{ saleItemId: itemOf(inv2.id, vShirt), qty: 1 }],
      refundDecision: 'METHOD', refundMethod: 'CARD_TO_CARD',
      customerPhone: '02188776655'
    }),
    /تلفن/, 'تلفن غیرموبایل رد میشود'
  )
  assert.equal(await ctCount(), before, 'چیزی ثبت نشد')

  // ۳) بدون فیلدها (فراخوان قدیمی) ⇐ نرم، مثل رفتار قبلی
  const inv3 = await sale([L(vShirt, 700_000)], [{ methodId: cash, amount: 700_000, destination: 'CASH' }])
  const ret3 = await salesService.createReturn({
    userId: seller, shiftId, invoiceId: inv3.id, full: true,
    lines: [{ saleItemId: itemOf(inv3.id, vShirt), qty: 1 }],
    refundDecision: 'METHOD', refundMethod: 'CARD_TO_CARD'
  })
  const row3 = await db.cardTransferRequest.findUnique({ where: { id: Number(ret3.cardTransfer.id) } })
  assert.equal(row3.customerFullName, null, 'بدون نام — نرم')
  assert.equal(row3.customerPhone, null, 'بدون تلفن — نرم')
})

test('C2C-DETAILS — ذخیرهٔ سه فیلد در تعویض', async () => {
  const inv = await sale([L(vCoat, 4_000_000)], [{ methodId: cash, amount: 4_000_000, destination: 'CASH' }])
  const ex = await salesService.createExchange({
    userId: seller, shiftId, invoiceId: inv.id,
    lines: [{ saleItemId: itemOf(inv.id, vCoat), qty: 1 }],
    replacements: [L(vShirt, 700_000)],
    refundMode: 'CARD_TO_CARD',
    customerCardNumber: '6037991234567893',
    customerFullName: 'مریم احمدی',
    customerPhone: '+989121112233',
    customerAccountNo: '987654321',
    idempotencyKey: 'c2c-details-exchange'
  })
  assert.ok(ex.cardTransfer, 'درخواست تعویض ساخته شد')
  const row = await db.cardTransferRequest.findUnique({ where: { id: Number(ex.cardTransfer.id) } })
  assert.equal(row.customerFullName, 'مریم احمدی')
  assert.equal(row.customerPhone, '09121112233', '+98 ⇐ 09')
  assert.equal(row.customerAccountNo, '987654321')
})

test('C2C-DETAILS — قلاب اعلان: فقط درخواست کارت‌به‌کارت، بعد از commit، با سینک', async () => {
  const seen = []
  setCardTransferNoticeSink(async (row) => { seen.push(row); return true })
  // بک‌لاگ تست‌های قبلی (بدون سینک ماندند) را تخلیه کن تا فقط رویدادهای همین تست شمرده شوند.
  await flushCardTransferOutbox()
  seen.length = 0
  try {
    const invCash = await sale([L(vShirt, 700_000)], [{ methodId: cash, amount: 700_000, destination: 'CASH' }])
    await salesService.createReturn({
      userId: seller, shiftId, invoiceId: invCash.id, full: true,
      lines: [{ saleItemId: itemOf(invCash.id, vShirt), qty: 1 }],
      refundDecision: 'METHOD', refundMethod: 'CASH'
    })
    await flushCardTransferOutbox()
    assert.equal(seen.length, 0, 'برگشت نقدی خبر نمیدهد')

    const invC2C = await sale([L(vPants, 1_500_000)], [{ methodId: card, amount: 1_500_000, destination: 'CARD' }])
    const ret = await salesService.createReturn({
      userId: seller, shiftId, invoiceId: invC2C.id, full: true,
      lines: [{ saleItemId: itemOf(invC2C.id, vPants), qty: 1 }],
      refundDecision: 'METHOD', refundMethod: 'CARD_TO_CARD',
      customerFullName: 'کامران',
      customerPhone: '09351112233',
      customerAccountNo: '11223344',
      customerCardNumber: '6037991234567893'
    })
    // اعلان از outbox و پس از commit ارسال می‌شود (ارسال بادوام، نه همزمان): منتظر تحویل می‌مانیم.
    await flushCardTransferOutbox()
    const mine = seen.filter((n) => Number(n.id) === Number(ret.cardTransfer.id))
    assert.equal(mine.length, 1, 'درخواست کارت‌به‌کارت خبر میدهد (یک بار)')
    const notice = mine[0]
    assert.equal(Number(notice.id), Number(ret.cardTransfer.id))
    assert.equal(notice.customerPhone, '09351112233', 'تلفن در خبر هست')
    assert.equal(notice.customerFullName, 'کامران')
    assert.ok(notice.amount != null, 'مبلغ برای پیام هست')
  } finally {
    setCardTransferNoticeSink(null)
  }
  const invAfter = await sale([L(vShirt, 700_000)], [{ methodId: cash, amount: 700_000, destination: 'CASH' }])
  const before = seen.length
  await salesService.createReturn({
    userId: seller, shiftId, invoiceId: invAfter.id, full: true,
    lines: [{ saleItemId: itemOf(invAfter.id, vShirt), qty: 1 }],
    refundDecision: 'METHOD', refundMethod: 'CARD_TO_CARD'
  })
  assert.equal(seen.length, before, 'بدون سینک: بیصدا، بدون خطا')
})

test('C2C-DETAILS — لیست/جزئیات فیلدها را میبیند؛ payFromBot بدون رمز؛ پل OFF/ALREADY', async () => {
  const list = await cardTransferService.list({ take: 500 })
  const withDetails = list.rows.find((r) => r.customerPhone)
  assert.ok(withDetails, 'ردیفی با تلفن در لیست هست')
  assert.equal(withDetails.customerFullName != null, true)
  assert.equal(withDetails.customerAccountNo != null, true)

  // پرداخت با ربات — بدون رمز
  const pending = list.rows.find((r) => r.status === 'PENDING' && r.customerPhone)
  assert.ok(pending, 'درخواست در انتظار هست')
  const paid = await cardTransferService.payFromBot({ id: pending.id, paidByUserName: 'مالک تست' })
  assert.equal(paid.status, 'PAID', 'پرداخت ثبت شد')
  const paidRow = await db.cardTransferRequest.findUnique({ where: { id: pending.id } })
  assert.equal(paidRow.status, 'PAID')
  assert.equal(paidRow.paidByUserName, 'مالک تست', 'پرداختکننده = کاربر ربات')
  assert.match(String(paidRow.note), /دکمهٔ «پرداخت شد» ربات پیام‌رسان/)
  const audit = seed.one('SELECT * FROM "AuditLog" WHERE action = ? ORDER BY id DESC LIMIT 1', 'CARD_TRANSFER_PAID')
  assert.ok(String(audit.afterJson ?? audit.after ?? '').includes('ربات پیام‌رسان'), 'scope ربات در AuditLog')
  await assert.rejects(() => cardTransferService.payFromBot({ id: pending.id, paidByUserName: 'دوباره' }), /انتظار نیست|پرداخت/, 'دوباره پرداخت نمیشود')

  // پل راه دور: خاموش ⇒ OFF؛ خطای «در انتظار نیست» ⇐ ALREADY؛ موفق ⇐ OK
  const off = createBotRemoteBridge({ available: async () => false, closeAll: () => {}, note: () => {}, payCardTransfer: async () => ({ status: 'OK' }) })
  assert.equal((await off.payCardTransfer({ id: pending.id })).status, 'OFF', 'غیرفعال ⇐ OFF')
  const on = createBotRemoteBridge({
    available: async () => true, closeAll: () => {}, note: () => {},
    payCardTransfer: async () => { throw new Error('این درخواست دیگر در انتظار نیست.') }
  })
  assert.equal((await on.payCardTransfer({ id: pending.id })).status, 'ALREADY', 'پیام «در انتظار نیست» ⇐ ALREADY')
  const ok = createBotRemoteBridge({ available: async () => true, closeAll: () => {}, note: () => {}, payCardTransfer: async () => ({ status: 'OK' }) })
  assert.equal((await ok.payCardTransfer({ id: pending.id, paidByUserName: 'مالک' })).status, 'OK')
  const noDeps = createBotRemoteBridge({ available: async () => true, closeAll: () => {}, note: () => {} })
  assert.equal((await noDeps.payCardTransfer({ id: pending.id })).status, 'OFF', 'بدون پل پرداخت ⇐ OFF')
})

test('C2C-DETAILS — شماره پیگیری: ذخیره، برگشت از list، و جستجوی q (دستور مالک ۲۰۲۶-۱۲-۰۹)', async () => {
  const rows = await cardTransferService.list({ status: 'PENDING', take: 1 })
  assert.ok(rows.rows.length, 'PENDING هست')
  const id = rows.rows[0].id
  const paid = await cardTransferService.payFromBot({ id, paidByUserName: 'مالک تست', trackingNo: '55551234' })
  assert.equal(paid.status, 'PAID', 'پرداخت با شماره ثبت شد')
  const stored = await db.cardTransferRequest.findUnique({ where: { id } })
  assert.equal(stored.trackingNo, '55551234', 'trackingNo در دیتابیس ذخیره شد')

  const hit = (await cardTransferService.list({ take: 500 })).rows.find((r) => r.id === id)
  assert.ok(hit, 'رکورد در list هست')
  assert.equal(hit.trackingNo, '55551234', 'trackingNo از list برمیگردد')

  const found = await cardTransferService.list({ q: '55551234' })
  assert.equal(found.rows.length, 1, 'q پیدا کرد')
  assert.equal(found.rows[0].id, id, 'همان رکورد')
  const miss = await cardTransferService.list({ q: '0000-not-there' })
  assert.equal(miss.rows.length, 0, 'q ناموجود خالی است')
  const noQ = await cardTransferService.list({})
  assert.ok(noQ.rows.length > found.rows.length, 'بدون q همه میآیند (رفتار قبلی)')

  // پل راه دور: trackingNo از payload عبور میکند
  let seen = null
  const br = createBotRemoteBridge({
    available: async () => true, closeAll: () => {}, note: () => {},
    payCardTransfer: async (p) => { seen = p; return { status: 'OK' } }
  })
  await br.payCardTransfer({ id, paidByUserName: 'مالک', trackingNo: '77778888' })
  assert.equal(seen.trackingNo, '77778888', 'پل trackingNo را رد میکند')
  await br.payCardTransfer({ id, paidByUserName: 'مالک' })
  assert.equal(seen.trackingNo, null, 'بدون شماره ⇐ null')
})
