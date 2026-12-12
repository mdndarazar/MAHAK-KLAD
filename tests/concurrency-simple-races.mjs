/**
 * ===========================================================================
 * همزمانی · سطح ۱ — «دو صندوقِ همزمان» روی سرویسهای واقعی (ساده → متوسط)
 *
 *  هیچ کدی تغییر نمیکند؛ فقط رفتار را از بیرون میپرسیم. سناریوها:
 *   ۱) ده فروشِ همزمانِ آخرین قفسه  ⇒ نوشتهٔ موجودی نباید گم شود (lost-update)
 *   ۲) ثبتِ پرداختِ تکراری با idempotencyKey همزمان و پیاپی ⇒ دقیقاً یک Payment
 *   ۳) دو «بستنِ صندوق» در یک لحظه ⇒ حداکثر یک snapshot
 *   ۴) دو «برگشتِ کامل» همزمانِ یک فاکتورِ نقدی ⇒ حداکثر یک برگشتِ زنده
 *        و جمعِ بازپرداخت ≤ پرداختهای فاکتور
 *
 *  قاعدهٔ سیاست (مصوب، نه باگ): «موجودی کافی نیست» هشدار است نه مانع؛
 *  پس معیارِ درستِ فروشِ همزمان «برابری دقیق» است نه «ردِ فروشِ دوم»:
 *      موجودیِ نهایی = موجودیِ اولیه − (تعدادِ فروشهایی که واقعاً موفق شدند)
 *
 *     node --import ./test/harness/register.mjs tests/concurrency-simple-races.mjs
 * ===========================================================================
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-conc-simple-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../test/harness/seed.mjs')
const { salesService } = await import('../src/main/services/SalesService.ts')
const { cashboxService } = await import('../src/main/services/CashboxService.ts')
const { BusinessError } = await import('../src/main/errors.ts')
const { toJalaliDate } = await import('../src/shared/jalali.ts')

const db = harnessClient()
/**
 * محدودیتِ هارنس (نه محصول): `$transaction` هارنس با `depth` سراسری و اتصالِ
 * مشترک کار میکند؛ زیرِ فراخوانیِ همزمان، فراخوانِ دوم «تودرتو» تشخیص داده
 * میشود و SAVEPOINT/COMMIT ها روی هم میافتند (ذخایرِ بیمصرف). در تولید، Prisma
 * روی SQLite تراکنشها را صف میکند (تک-نویسنده). پس همینجا صفِ تراکنش میگذاریم
 * تا رفتارِ واقعیِ تولید شبیهسازی شود — منطقِ محصول و فایلِ هارنس دستنخورده.
 */
{
  const rawTx = db.$transaction.bind(db)
  let txChain = Promise.resolve()
  db.$transaction = (...args) => {
    const next = txChain.then(() => rawTx(...args), () => rawTx(...args))
    txChain = next.then(() => {}, () => {})
    return next
  }
}
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (x) => Number(x ?? 0)
const today = toJalaliDate(new Date())

let ok = 0
let bad = 0
const eq = (label, got, want) => {
  if (got === want) { ok++; console.log(`  ✓ ${label}`) }
  else { bad++; console.log(`  ✗ ${label} — انتظار ${JSON.stringify(want)}، دریافت ${JSON.stringify(got)}`) }
}
const truthy = (label, v) => (v ? (ok++, console.log(`  ✓ ${label}`)) : (bad++, console.log(`  ✗ ${label}`)))
const phase = (t) => console.log(`\n━━ ${t} ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`)

/** هر فراخوانی را میگیریم: موفق یا BusinessError یا خطای غیرمنتظره (که باگ است) */
const attempt = async (fn) => {
  try { return { ok: true, value: await fn() } }
  catch (e) {
    const who = String(e?.constructor?.name ?? typeof e)
    const isBiz = e instanceof BusinessError || e?.name === 'BusinessError' || /BusinessError/.test(who)
    return { ok: false, biz: !!isBiz, who, msg: String(e?.message ?? e) }
  }
}
const unexpected = (label, r) => {
  if (r.ok || r.biz) return
  bad++; console.log(`  ✗ ${label} — خطای غیرمنتظره (نه ردِ منطقی) [${r.who}]: ${r.msg.replace(/\s+/g, ' ').slice(0, 200)}`)
}

const userId = seed.user('همزمانیِ ساده')
const shiftId = seed.insert('Shift', {
  name: 'صبحِ همزمانی', number: 9300, dayJalali: today,
  openedAt: Date.now() - 3600_000, userId, staffConfirmed: 1
})
const cash = seed.insert('PaymentMethod', { key: 'RC-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const pid = seed.product('کالای همزمانی', seed.category('دستهٔ همزمانی'))
const mkVariant = (price, stock) => {
  const id = seed.variant(pid, `قلم ${price}-${Math.random().toString(36).slice(2, 6)}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = ?, salePrice = ? WHERE id = ?').run(stock, price, id)
  return id
}
const line = (variantId, price, qty = 1) => ({ variantId, qty, unitPrice: price, discount: 0, tax: 0 })
const stockOf = (id) => n(sql.prepare('SELECT stock FROM "ProductVariant" WHERE id = ?').get(id).stock)
const cashSale = (lines) => salesService.create({
  userId, shiftId, lines,
  payments: [{ methodId: cash, amount: lines.reduce((s, l) => s + l.qty * l.unitPrice, 0), destination: 'CASH' }]
})

/* ═══════════ ۱) ده فروشِ همزمانِ روی یک قفسه — lost-update ═══════════ */
phase('فروشِ همزمان · ۱۰ خریدارِ روی یک قفسه (گم-نشدنِ نوشته)')
{
  const price = 100_000
  const v = mkVariant(price, 5)
  const runs = await Promise.all(Array.from({ length: 10 }, () => attempt(() => cashSale([line(v, price)]))))
  const wins = runs.filter((r) => r.ok).length
  for (const r of runs) unexpected('فروشِ همزمان', r)
  const finalStock = stockOf(v)
  eq(`فروشهای موفق: ${wins} از ۱۰ (هر کدام یک قلم)`, finalStock, 5 - wins)
  truthy('هیچ فروشِ موفقی بدون سند نماند', wins >= 1 && wins <= 10)
  eq('سندِ فروشِ ثبتشده = تعدادِ موفق', seed.count('SaleInvoice'), wins)
}

/* ═══════════ ۲) پرداختِ تکراری — idempotencyKey ═══════════ */
phase('پرداختِ تکراری · کلیدِ idempotency (دو submit همزمان + retry پیاپی)')
{
  const price = 250_000
  const v = mkVariant(price, 10)
  const sale = await cashSale([line(v, price)])
  const key = `idem-${Date.now()}`
  const mk = () => salesService.addPayment({
    invoiceId: sale.id, kind: 'CHEQUE', amount: 50_000, chequeNo: 'CHQ-IDEM-1',
    bankName: 'ملت', dueDateJalali: today, userId, idempotencyKey: key
  })
  const [a, b] = await Promise.all([attempt(mk), attempt(mk)])
  unexpected('پرداختِ همزمان با یک کلید', a)
  unexpected('پرداختِ همزمان با یک کلید', b)
  truthy('حداقل یکی از دو submit ثبت شد', a.ok || b.ok)
  const retry = await attempt(mk)
  unexpected('retry پیاپی با همان کلید', retry)
  const rows = seed.count('Payment', "invoiceId = ? AND kind = 'CHEQUE'", sale.id)
  eq('دقیقاً یک Payment با آن کلید ثبت شد (دو همزمان + یک retry)', rows, 1)
}

/* ═══════════ ۳) دو بستنِ همزمانِ صندوق ═══════════ */
phase('صندوق · دو «بستن» در یک لحظه')
{
  const price = 300_000
  const v = mkVariant(price, 4)
  await cashSale([line(v, price)])
  sql.prepare('UPDATE "Shift" SET closedAt = NULL').run()
  const before = seed.count('CashSession')
  const close = () => cashboxService.close({
    fromJalali: today, toJalali: today, userId, closeShift: false, explicitShift: true, shiftId: null
  })
  const [a, b] = await Promise.all([attempt(close), attempt(close)])
  unexpected('بستنِ همزمان', a)
  unexpected('بستنِ همزمان', b)
  const wins = [a, b].filter((r) => r.ok).length
  const sessions = seed.count('CashSession') - before
  eq('حداکثر یکی از دو بستن موفق شد', wins <= 1, true)
  truthy('دستِ کم یکی (اولی) موفق شد', wins === 1)
  eq('تعداد snapshotهای تازه = تعدادِ بستنهای موفق', sessions, wins)
  if (wins === 2) console.log('  ! رِیس واقعی شد: هر دو بستن snapshot ساختند (همان C ثبتی fix-s79)')
}

/* ═══════════ ۴) دو برگشتِ کاملِ همزمانِ فاکتورِ نقدی ═══════════ */
phase('برگشت · دو «برگشتِ کامل» همزمانِ یک فاکتورِ نقدی')
{
  const price = 400_000
  const v = mkVariant(price, 8)
  const sale = await cashSale([line(v, price)])
  const before = seed.count('SaleReturn')
  const ret = () => salesService.createReturn({
    invoiceId: sale.id, full: true, refundMethod: 'CASH', refundAmount: price, confirmOverpay: true, userId
  })
  const [a, b] = await Promise.all([attempt(ret), attempt(ret)])
  unexpected('برگشتِ کاملِ همزمان', a)
  unexpected('برگشتِ کاملِ همزمان', b)
  const wins = [a, b].filter((r) => r.ok).length
  eq('حداکثر یک برگشتِ کاملِ زنده ثبت شد', seed.count('SaleReturn') - before, Math.min(wins, 1))
  truthy('دستِ کم یکی ثبت شد', wins >= 1)
  const paid = n(sql.prepare('SELECT COALESCE(SUM(amount),0) s FROM "Payment" WHERE invoiceId = ? AND voidedAt IS NULL').get(sale.id).s)
  const refunded = n(sql.prepare('SELECT COALESCE(SUM(refundAmount),0) s FROM "SaleReturn" WHERE invoiceId = ? AND voidedAt IS NULL').get(sale.id).s)
  truthy(`جمعِ بازپرداخت (${refunded}) ≤ پرداختهای فاکتور (${paid})`, refunded <= paid)
  const stock = stockOf(v)
  eq('موجودی = اولیه − فروش + برگشتِ ثبتشده', stock, 8 - 1 + Math.min(wins, 1))
}

console.log(`\n${bad === 0 ? '✓' : '✗'} ${ok} بررسی موفق · ${bad} ناموفق`)
process.exitCode = bad ? 1 : 0
