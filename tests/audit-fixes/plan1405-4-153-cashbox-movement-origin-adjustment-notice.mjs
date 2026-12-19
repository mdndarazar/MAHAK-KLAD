/**
 * طرح صندوق فرعی — (الف) برچسب صندوق روی گردش نقدی و تقسیم عدد مرجع بین صندوق‌ها،
 *                  (ب) اعلان تنظیم دستی کارت‌به‌کارت (ADJUSTMENT) بدون تکرار و بدون دکمهٔ «پرداخت شد».
 *
 *  الف1) واریز ۱۰۰ در صندوق اصلی بی‌برچسب؛ واریز ۲۰۰ در صندوق ۲ برچسب ۲ می‌گیرد.
 *  الف2) فروش نقد ۹۰۰ در صندوق اصلی + واریز ۱۰۰: مرجع اصلی = ۱٬۰۰۰٬۰۰۰؛ فروش ۳۰۰ در صندوق ۲ + واریز ۲۰۰: مرجع ۲ = ۵۰۰٬۰۰۰؛
 *        جمع = مرجع رسمی کل، balanced.
 *  ب1) پرداخت ۴۰۰٬۰۰۰ و تنظیم دستی +۱۰۰٬۰۰۰ یک ردیف ADJUSTMENT با PAID و رخداد اعلان با کلید card-transfer:<id> می‌سازد.
 *  ب2) دو بار flush ⇒ اعلان تنظیم دستی دقیقاً یک بار می‌رسد (بدون تکرار).
 *  ب3) متن پیام تنظیم دستی: «تنظیم دستی» دارد، «در انتظار» و «پرداخت شد —» ندارد.
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-153-cashbox-movement-origin-adjustment-notice.mjs
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-153-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
process.env.HARNESS_SAFE_STORAGE = '1'
process.env.TZ = 'Asia/Tehran'

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { cashboxService } = await import('../../src/main/services/CashboxService.ts')
const { recordCashMovement } = await import('../../src/main/services/CashMovementService.ts')
const { cardTransferService, createCardTransferRequest } = await import('../../src/main/services/CardTransferService.ts')
const { runWithTerminalNumber } = await import('../../src/main/services/locks/callContext.ts')
const { setCardTransferNoticeSink, flushCardTransferOutbox, cardTransferEventKey } =
  await import('../../src/main/services/cloud/messenger/cardTransferNotify.ts')
const { buildCardTransferPayText } = await import('../../src/main/services/cloud/messenger/messengerBot.ts')
const { DEFAULT_MANAGER_PASSWORD: PW } = await import('@shared/receipt')
const { toJalaliDate } = await import('@shared/jalali')

const db = harnessClient()
const sql = db.$harness.db
const seed = makeSeeder(db)
const userId = seed.user('cashbox origin')
const today = toJalaliDate(new Date())
const shiftId = seed.insert('Shift', { name: 'origin', number: 1, dayJalali: today, openedAt: Date.now() - 3_600_000, userId })
const cash = seed.insert('PaymentMethod', { key: 'MO-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const categoryId = seed.category('movement origin')
let seq = 0
const prices = new Map()
function variant(price) {
  const name = `کالای گردش ${++seq}`
  const productId = seed.product(name, categoryId)
  const id = seed.variant(productId, name)
  sql.prepare('UPDATE "ProductVariant" SET stock=30,salePrice=? WHERE id=?').run(price, id)
  prices.set(id, price)
  return id
}
const a = variant(900_000)
const b = variant(300_000)
const cashSale = (terminal, id) => {
  const run = () => salesService.create({
    userId, shiftId,
    lines: [{ variantId: id, qty: 1, unitPrice: prices.get(id), discount: 0, tax: 0 }],
    payments: [{ methodId: cash, amount: prices.get(id), destination: 'CASH' }]
  })
  return terminal ? runWithTerminalNumber(terminal, run) : run()
}
const captured = []
after(() => setCardTransferNoticeSink(null))

let adjustment
let shiftRange = null

test('الف1) گردش نقدی برچسب صندوق می‌گیرد؛ صندوق اصلی بی‌برچسب می‌ماند', async () => {
  await recordCashMovement(db, { amount: 100_000, type: 'DEPOSIT', shiftId, userId, description: 'واریز اصلی' })
  await runWithTerminalNumber(2, () => recordCashMovement(db, { amount: 200_000, type: 'DEPOSIT', shiftId, userId, description: 'واریز صندوق ۲' }))
  const rows = sql.prepare('SELECT amount, "originTerminalNumber" AS o FROM "CashMovement" WHERE "shiftId"=? ORDER BY id').all(shiftId)
  assert.equal(rows.length, 2)
  assert.equal(rows[0].o, null, 'واریز صندوق اصلی بی‌برچسب')
  assert.equal(Number(rows[1].o), 2, 'واریز صندوق ۲ برچسب ۲')
})

test('الف2) مرجع هر صندوق = گردش‌های خودش؛ جمع = مرجع رسمی کل', async () => {
  await cashSale(null, a) // اصلی ۹۰۰٬۰۰۰
  await cashSale(2, b)    // صندوق ۲ ۳۰۰٬۰۰۰
  const r = await cashboxService.boxReferences({ shiftId })
  const main = r.rows.find((x) => x.box === 'MAIN')
  const box2 = r.rows.find((x) => x.box === 2)
  assert.equal(main.total, 900_000 + 100_000, 'اصلی = فروش ۹۰۰٬۰۰۰ + واریز ۱۰۰٬۰۰۰')
  assert.equal(box2.total, 300_000 + 200_000, 'صندوق ۲ = فروش ۳۰۰٬۰۰۰ + واریز ۲۰۰٬۰۰۰')
  assert.equal(r.total, main.total + box2.total, 'جمع صندوق‌ها = کل')
  assert.equal(r.unattributed, 0)
  assert.equal(r.balanced, true)
  assert.deepEqual(r.warnings, [])
})

test('ب1) تنظیم دستی +۱۰۰٬۰۰۰ ردیف ADJUSTMENT پرداخت‌شده و رخداد اعلان با کلید یکتا می‌سازد', async () => {
  const ret = seed.insert('SaleReturn', { invoiceId: seed.invoice({ grandTotal: 1_000_000 }).id ?? 1, total: 500_000, returnedAt: Date.now(), returnedAtJalali: today, kind: 'RETURN' })
  const req = await createCardTransferRequest(db, { returnId: ret, amount: 500_000, userId })
  // ۴۰۰٬۰۰۰ پرداخت؛ اصلاح +۱۰۰٬۰۰۰ ⇒ خالص ۵۰۰٬۰۰۰ = مبلغ درخواست (مجاز؛ بیشتر از آن رد می‌شود).
  await cardTransferService.pay({ id: req.id, paidAmount: 400_000, userId, managerPassword: PW })
  adjustment = await cardTransferService.adjust({ id: req.id, amount: 100_000, reason: 'تست تنظیم دستی', userId, managerPassword: PW })
  const adjId = adjustment.id
  const row = sql.prepare('SELECT kind, status FROM "CardTransferRequest" WHERE id=?').get(adjId)
  assert.equal(row.kind, 'ADJUSTMENT')
  assert.equal(row.status, 'PAID')
  const events = sql.prepare('SELECT COUNT(*) AS n FROM "TerminalNotifyOutbox" WHERE "eventKey"=?').get(cardTransferEventKey(adjId))
  assert.equal(Number(events.n), 1, 'یک رخداد اعلان برای تنظیم دستی')
})

test('ب2) اعلان تنظیم دستی دقیقاً یک بار می‌رسد، حتی با flush تکراری', async () => {
  setCardTransferNoticeSink(async (notice) => { captured.push(notice); return true })
  await flushCardTransferOutbox()
  await flushCardTransferOutbox()
  const forAdj = captured.filter((n) => n.id === adjustment.id)
  assert.equal(forAdj.length, 1, 'اعلان تنظیم دستی تکرار نشد')
  assert.equal(forAdj[0].kind, 'ADJUSTMENT')
  const status = sql.prepare('SELECT status FROM "TerminalNotifyOutbox" WHERE "eventKey"=?').get(cardTransferEventKey(adjustment.id))
  assert.equal(status.status, 'SENT')
})

test('ب3) متن پیام تنظیم دستی برچسب تنظیم دستی دارد و «در انتظار پرداخت» ندارد', () => {
  const notice = captured.find((n) => n.id === adjustment.id)
  const text = buildCardTransferPayText({
    id: notice.id, operationKind: notice.operationKind, returnId: notice.returnId,
    amount: notice.amount, userName: notice.userName, originTerminalNumber: notice.originTerminalNumber ?? null,
    customerFullName: null, customerPhone: null, customerAccountNo: null, customerCard: null,
    createdAtJalali: notice.createdAtJalali, createdAtTime: notice.createdAtTime
  }, { adjustment: true, paid: true })
  assert.match(text, /تنظیم دستی/)
  assert.doesNotMatch(text, /در انتظار پرداخت/)
})
