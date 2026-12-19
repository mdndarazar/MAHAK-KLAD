/**
 * دفتر آزمون ۴-۹۰ — «تیک تطبیق» حساب مدیر: فهرست واریزهای حساب مدیر در
 * «گزارشات فروش» + تیک «با پیامک بانک دیده شد» با سابقه؛ بدون هیچ قفل تازه
 * و بدون هیچ دست‌زدنی به پول/بدهی/گزارش.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-90-manager-deposit-tick.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-90-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate, jalaliToday, jalaliAddDays, faDigits } = await import('../../src/shared/jalali.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('فروشنده ۴-۹۰')
const shiftId = seed.insert('Shift', {
  name: 'شیفت ۴-۹۰',
  number: 1,
  dayJalali: toJalaliDate(new Date()),
  openedAt: Date.now() - 3_600_000,
  userId
})
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
const cat = seed.category('کالای ۴-۹۰')
const TODAY = jalaliToday()
const YESTERDAY = jalaliAddDays(TODAY, -1)
let seq = 0

const item = (price) => {
  const vid = seed.variant(seed.product(`کالای ۴-۹۰ ${++seq}`, cat), `کالای ۴-۹۰ ${seq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ? WHERE id = ?').run(price, vid)
  return vid
}

const money = (n) => db.payment.findMany({ where: { id: n } })

test('۴-۹۰ — فهرست واریزهای حساب مدیر + تیک تطبیق با سابقه؛ پول و گزارش بی‌تغییر', async () => {
  // ---------- فیکسچر: چهار واریز به حساب مدیر ----------
  // ۱) فروش: پرداخت کارتی با مقصد حساب مدیر در همان روز فاکتور
  const invSale = await salesService.create({
    userId,
    shiftId,
    lines: [{ variantId: item(700_000), qty: 1, unitPrice: 700_000, discount: 0, tax: 0 }],
    payments: [{ methodId: card, amount: 700_000, destination: 'MANAGER' }],
    saleRequestIdempotencyKey: 'tl-4-90-a'
  })

  // ۲) وصول نسیه: فاکتور دیروز، پول امروز
  const invCredit = await salesService.create({
    userId,
    shiftId,
    debtor: { firstName: 'بدهکار', lastName: 'دیروز', phone: '09129000001' },
    lines: [{ variantId: item(500_000), qty: 1, unitPrice: 500_000, discount: 0, tax: 0 }],
    payments: [],
    allowPartial: true,
    saleRequestIdempotencyKey: 'tl-4-90-b'
  })
  sql.prepare('UPDATE "SaleInvoice" SET issuedAtJalali = ? WHERE id = ?').run(YESTERDAY, invCredit.id)
  const payCredit = await salesService.addPayment({
    userId,
    invoiceId: Number(invCredit.id),
    methodId: card,
    amount: 500_000,
    destination: 'MANAGER'
  })

  // ۳) چک پاس‌شده با مقصد حساب مدیر (تاریخ فهرست = تاریخ پاس شدن)
  const invCheque = await salesService.create({
    userId,
    shiftId,
    debtor: { firstName: 'چک‌دهنده', lastName: 'آزمون', phone: '09129000002' },
    lines: [{ variantId: item(300_000), qty: 1, unitPrice: 300_000, discount: 0, tax: 0 }],
    payments: [],
    allowPartial: true,
    saleRequestIdempotencyKey: 'tl-4-90-c'
  })
  const payCheque = await salesService.addPayment({
    userId,
    invoiceId: Number(invCheque.id),
    kind: 'CHEQUE',
    amount: 300_000,
    chequeNo: 'CHQ-90-C',
    dueDateJalali: '1405/12/15'
  })
  await salesService.setChequeStatus({
    id: Number(payCheque.payment.id),
    status: 'CLEARED',
    destination: 'MANAGER',
    managerPassword: DEFAULT_MANAGER_PASSWORD,
    userId
  })

  // ۴) «تسویهٔ چک» (۴-۸۰ هنوز ساخته نشده — قرارداد TL-D32: پولِ تسویه یادداشت
  //    «تسویهٔ چک» دارد؛ اینجا با همان قرارداد ردیف ساخته می‌شود)
  const invSettle = await salesService.create({
    userId,
    shiftId,
    lines: [{ variantId: item(400_000), qty: 1, unitPrice: 400_000, discount: 0, tax: 0 }],
    payments: [{ methodId: card, amount: 400_000, destination: 'MANAGER' }],
    saleRequestIdempotencyKey: 'tl-4-90-d'
  })
  const settlePayId = Number(
    seed.one('SELECT id FROM "Payment" WHERE invoiceId = ? ORDER BY id DESC LIMIT 1', invSettle.id).id
  )
  sql.prepare('UPDATE "Payment" SET note = ? WHERE id = ?').run('تسویهٔ چک — کاغذ به مشتری پس داده شد', settlePayId)

  // ---------- پولِ پیش (برابری پیش/پس) ----------
  const snap = async () =>
    JSON.stringify(
      await Promise.all(
        [invSale, invCredit, invCheque, invSettle].map(async (inv) => {
          const v = await salesService.payments({ invoiceId: Number(inv.id) })
          return [v.invoiceId, v.grandTotal, v.paidTotal, v.remaining, v.payments.map((p) => [p.id, p.amount])]
        })
      )
    )
  const before = await snap()

  // ---------- فهرست ----------
  const list = (from = TODAY, to = TODAY) => salesService.managerDeposits({ fromJalali: from, toJalali: to })
  const l0 = await list()
  assert.equal(l0.count, 4, `چهار واریز در بازهٔ امروز: ${JSON.stringify(l0.rows)}`)
  assert.equal(l0.total, 700_000 + 500_000 + 300_000 + 400_000)
  const byType = Object.fromEntries(l0.rows.map((r) => [r.typeKey, r]))
  assert.equal(byType.SALE?.amount, 700_000, 'فروش')
  assert.equal(byType.CREDIT_COLLECTION?.amount, 500_000, 'وصول نسیه')
  assert.equal(byType.CHEQUE_CLEARED?.amount, 300_000, 'چک پاس‌شده')
  assert.equal(byType.CHEQUE_SETTLEMENT?.amount, 400_000, 'تسویهٔ چک (قرارداد ۴-۸۰)')
  assert.equal(byType.CHEQUE_CLEARED?.dateJalali, TODAY, 'چک با تاریخِ پاس شدن می‌آید')
  assert.equal(byType.CREDIT_COLLECTION?.dateJalali, TODAY, 'وصول امروز ثبت شد')
  assert.ok(l0.rows.every((r) => r.sellerName === 'فروشنده ۴-۹۰'), 'فروشنده از ثبت‌کننده')
  assert.ok(l0.rows.every((r) => r.receiptNo > 0), 'شماره فاکتور')
  assert.equal(l0.unseenCount, 4, 'هنوز هیچ‌کدام تطبیق نشده')
  assert.equal(l0.unseenTotal, l0.total)
  // بازهٔ خالی
  const empty = await list(jalaliAddDays(TODAY, 30), jalaliAddDays(TODAY, 31))
  assert.equal(empty.count, 0)
  // فاکتورِ دیروز در بازهٔ دیروز نمی‌آید (پول دیروز نیست)
  assert.equal((await list(YESTERDAY, YESTERDAY)).count, 0)

  // ---------- تیک سه تا ⇐ «۱ واریز تطبیق نشده» ----------
  const rA = byType.SALE
  const rB = byType.CREDIT_COLLECTION
  const rC = byType.CHEQUE_CLEARED
  const rD = byType.CHEQUE_SETTLEMENT
  await salesService.managerDepositSetSeen({ paymentId: rA.paymentId, seen: true, userId })
  await salesService.managerDepositSetSeen({ paymentId: rB.paymentId, seen: true, userId })
  await salesService.managerDepositSetSeen({ paymentId: rC.paymentId, seen: true, userId })
  const l1 = await list()
  assert.equal(l1.unseenCount, 1, 'سه تیک ⇐ یکی مانده')
  assert.equal(l1.unseenTotal, rD.amount, 'مانده دقیقاً همان واریز تسویهٔ چک')
  assert.equal(l1.count, 4, 'تیک تعداد فهرست را عوض نمی‌کند')
  assert.equal(l1.total, l0.total, 'تیک جمع فهرست را عوض نمی‌کند')
  assert.equal(l1.rows.find((r) => r.paymentId === rA.paymentId)?.seen, true)
  assert.equal(l1.rows.find((r) => r.paymentId === rD.paymentId)?.seen, false)

  // ---------- سابقه: زدن و برداشتن با نام کاربر ----------
  const audits = () =>
    db.auditLog.findMany({ where: { action: 'MANAGER_DEPOSIT_SEEN' }, orderBy: { id: 'asc' } })
  let a0 = await audits()
  assert.equal(a0.length, 3, 'هر تیک یک ردیف سابقه')
  assert.equal(a0[0].entityId, rA.paymentId)
  assert.equal(a0[0].userId, userId)
  assert.ok(String(a0[0].note).includes('زده شد'), a0[0].note)
  assert.ok(String(a0[0].note).includes('700,000') || String(a0[0].note).includes('۷۰۰'), a0[0].note)

  await salesService.managerDepositSetSeen({ paymentId: rA.paymentId, seen: false, userId })
  const l2 = await list()
  assert.equal(l2.unseenCount, 2, 'برداشتن تیک ⇐ دوباره تطبیق‌نشده')
  a0 = await audits()
  assert.equal(a0.length, 4, 'برداشتن هم در سابقه')
  assert.ok(String(a0[3].note).includes('برداشته شد'), a0[3].note)
  assert.equal(a0[3].userId, userId)

  // ---------- فقط واریزهای حساب مدیر ----------
  const invCash = await salesService.create({
    userId,
    shiftId,
    lines: [{ variantId: item(100_000), qty: 1, unitPrice: 100_000, discount: 0, tax: 0 }],
    payments: [{ methodId: cash, amount: 100_000, destination: 'CASH' }],
    saleRequestIdempotencyKey: 'tl-4-90-e'
  })
  const cashPayId = Number(
    seed.one('SELECT id FROM "Payment" WHERE invoiceId = ? ORDER BY id DESC LIMIT 1', invCash.id).id
  )
  await assert.rejects(
    () => salesService.managerDepositSetSeen({ paymentId: cashPayId, seen: true, userId }),
    /حساب مدیر/,
    'پرداختِ صندوقی رد می‌شود'
  )
  assert.equal((await list()).count, 4, 'پرداخت صندوقی به فهرست حساب مدیر نمی‌آید')

  // ---------- گزارش/پول پس از تیک‌ها ----------
  const after = await snap()
  assert.equal(after, before, 'تیک هیچ عدد پولی را عوض نکرد')

  // ---------- سیم‌کشی ----------
  const src = (rel) => readFileSync(join(ROOT, rel), 'utf8')
  const ipcShared = src('src/shared/ipc.ts')
  assert.ok(ipcShared.includes("managerDepositList: 'report:managerDeposits:list'"), 'کانال فهرست')
  assert.ok(ipcShared.includes("managerDepositSetSeen: 'report:managerDeposits:setSeen'"), 'کانال تیک')
  const ipcMain = src('src/main/ipc/index.ts')
  const listGate = ipcMain.slice(ipcMain.indexOf('IPC.managerDepositList'), ipcMain.indexOf('IPC.managerDepositSetSeen'))
  const seenGate = ipcMain.slice(
    ipcMain.indexOf('IPC.managerDepositSetSeen'),
    ipcMain.indexOf('IPC.managerDepositSetSeen') + 400
  )
  assert.ok(listGate.includes('assertSalesReportsRead'), 'فهرست پشت قفل گزارشات فروش')
  assert.ok(seenGate.includes('assertSalesReportsRead'), 'تیک پشت همان قفل (بند ۴: قفل تازه نیست)')
  const panels = src('src/shared/panels.ts')
  assert.ok(!panels.includes('managerDeposit') && !panels.includes('MANAGER_DEPOSIT'), 'هیچ قفل/پنل تازه‌ای ساخته نشد')
  const page = src('src/renderer/src/pages/SalesReports.tsx')
  assert.ok(page.includes("tab === 'managerDeposits'"), 'تب در گزارشات فروش')
  assert.ok(page.includes('واریزهای حساب مدیر'), 'دکمهٔ تب')
  assert.ok(page.includes("if (tab === 'managerDeposits') return"), 'خودش داده‌اش را می‌خواند')
  const panel = src('src/renderer/src/components/ManagerDepositsPanel.tsx')
  assert.ok(panel.includes('هنوز تطبیق نشده'), 'خط بالای فهرست (بند ۳)')
  assert.ok(panel.includes('type="checkbox"') && panel.includes('با پیامک بانک دیده شد'), 'تیک هر ردیف')
  assert.ok(panel.includes('managerDepositSetSeen'), 'زدن تیک از همین پنل')
  const enums = src('src/shared/enums.ts')
  assert.ok(enums.includes("MANAGER_DEPOSIT_SEEN: 'MANAGER_DEPOSIT_SEEN'"), 'اکشن سابقه')
  // پیام‌رسانِ ۲۴ ساعته (بند ۳، اختیاری) — عمداً اجرا نشده؛ فقط مطمئن شویم جایی وصل نشده
  assert.ok(!panel.includes('messenger') && !panel.includes('پیام‌رسان'), 'خط اختیاری پیام‌رسان وصل نشد')
})
