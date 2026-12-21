/**
 * ===========================================================================
 * همزمانی · سطح ۲ — «جهنم»: ریسِ آخرین اجازه، ریسِ باقیمانده، آشوبِ چند صندوق
 *
 *  هیچ کدی تغییر نمیکند. سناریوها (ساده → جهنمی):
 *   A) فاکتورِ نسیهٔ ۱ قلمی: دو کارگر همزمان «برگشت» · «تعویض» · «برگشت+تعویض»
 *      ⇒ دقیقاً یکی باید ببرد؛ بازنده با پیامِ واحدِ «یک بار» رد شود.
 *   B) فاکتورِ چکی: برگشت ‖ تعویض همزمان ⇒ دقیقاً یکی.
 *   C) فاکتورِ نقدی، یک قلمِ تکی: دو «برگشتِ جزئیِ همزمانِ همان قلم»
 *      ⇒ حتماً یکی رد شود (گیتِ «تعداد قابل برگشت» نباید TOCTOU بدهد).
 *   D) پرداختِ همزمانِ دو نیمهٔ بدهی ⇒ جمع دقیقاً = بدهی، بدون گم-شدن.
 *   E) آشوب: ۴ فروشِ همزمانِ مشترک + ۶ مسابقهٔ همزمان روی ۶ فاکتورِ نسیهای
 *      + داوریِ پایانیِ سراسری (سندِ برگشتِ زنده، بازپرداخت ≤ پرداخت،
 *      موجودی = انتظارِ شمردهشده، پرداختِ نسیه ≤ فاکتور، صفر خطای غیرمنتظره).
 *
 *  محدودیتِ هارنس (ثبت شد، نه باگِ محصول): `$transaction` هارنس با `depth`
 *  سراسری زیرِ همزمانی SAVEPOINT ها را روی هم میاندازد؛ در تولید Prisma روی
 *  SQLite تراکنشها را صف میکند. پس صفِ تراکنش در همین تست گذاشته میشود.
 *
 *     node --import ./test/harness/register.mjs tests/concurrency-hell-credit-race.mjs
 * ===========================================================================
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-conc-hell-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../test/harness/seed.mjs')
const { salesService } = await import('../src/main/services/SalesService.ts')
const { BusinessError } = await import('../src/main/errors.ts')
const { toJalaliDate } = await import('../src/shared/jalali.ts')

const db = harnessClient()
/** صفِ تراکنش (رفتارِ تک-نویسندهٔ تولید) — توضیح کامل در سربرگ. */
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

const attempt = async (fn) => {
  try { return { ok: true, value: await fn() } }
  catch (e) {
    const who = String(e?.constructor?.name ?? typeof e)
    const isBiz = e instanceof BusinessError || e?.name === 'BusinessError' || /BusinessError/.test(who)
    return { ok: false, biz: !!isBiz, who, msg: String(e?.message ?? e) }
  }
}
let unexpectedTotal = 0
const unexpected = (label, r) => {
  if (r.ok || r.biz) return
  unexpectedTotal++
  bad++; console.log(`  ✗ ${label} — خطای غیرمنتظره [${r.who}]: ${r.msg.replace(/\s+/g, ' ').slice(0, 200)}`)
}
/** پیامِ واحدِ قراردادِ «یک بار» (خانوادهٔ الف و ب از قرارداد ۴-۷۷) */
const isOneShotBlock = (r) => r.biz && /یک بار برگشت یا تعویض شده|تعویض ندارد|قبلاً در تعویض ثبت شده|تعویض تکراری/.test(r.msg)
/** پیامِ ردِ «باقیماندهٔ قابل برگشت» */
const isRemainingBlock = (r) => r.biz && /قابل برگشت|چیزی برای برگشت نمانده|بیشتر است/.test(r.msg)
/** بازندهٔ ریسِ همزمان: یا پیامِ واحدِ «یک بار» (زمانِ بیرونی) یا پیامِ
 *  «باقیمانده» (زمانِ داخلِ تراکنش) — هر دو ردِ منطقیِ درستاند. */
const isLogicalLoss = (r) => isOneShotBlock(r) || isRemainingBlock(r)

const userId = seed.user('همزمانیِ جهنمی')
const shiftId = seed.insert('Shift', {
  name: 'صبحِ جهنم', number: 9400, dayJalali: today,
  openedAt: Date.now() - 3600_000, userId, staffConfirmed: 1
})
const cash = seed.insert('PaymentMethod', { key: 'HC-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const pid = seed.product('کالای جهنم', seed.category('دستهٔ جهنم'))
const mkVariant = (price, stock) => {
  const id = seed.variant(pid, `قلم ${price}-${Math.random().toString(36).slice(2, 6)}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = ?, salePrice = ? WHERE id = ?').run(stock, price, id)
  return id
}
const line = (variantId, price, qty = 1) => ({ variantId, qty, unitPrice: price, discount: 0, tax: 0 })
const stockOf = (id) => n(sql.prepare('SELECT stock FROM "ProductVariant" WHERE id = ?').get(id).stock)
const debtor = (tag) => ({ firstName: 'مشتری', lastName: tag, phone: '09120000000' })
const nasiyehSale = (lines, tag) => salesService.create({ debtor: debtor(tag), userId, shiftId, deductInventory: false, lines, payments: [] })
const cashSale = (lines) => salesService.create({
  userId, shiftId, lines,
  payments: [{ methodId: cash, amount: lines.reduce((s, l) => s + l.qty * l.unitPrice, 0), destination: 'CASH' }]
})
const retNone = (invoiceId, saleItemId, qty = 1) => salesService.createReturn({
  invoiceId, full: false, lines: [{ saleItemId, qty }], refundMethod: 'NONE', userId, confirmOverpay: true
})
const exchange = (invoiceId, srcItems, repl) => salesService.createExchange({
  invoiceId,
  lines: srcItems.map((s) => ({ saleItemId: s.id ?? s.saleItemId, qty: s.qty ?? 1 })),
  replacements: repl, userId, shiftId, refundMode: 'STORE_CREDIT'
})
const itemsOf = (invoiceId) => seed.rows('SELECT id, variantId, unitPrice FROM "SaleInvoiceItem" WHERE invoiceId = ? ORDER BY id', invoiceId)
const liveReturnsOf = (invoiceId) => seed.count('SaleReturn', 'invoiceId = ? AND voidedAt IS NULL', invoiceId)
const paidOf = (invoiceId) => n(sql.prepare('SELECT COALESCE(SUM(amount),0) s FROM "Payment" WHERE invoiceId = ? AND voidedAt IS NULL').get(invoiceId).s)
const totalOf = (invoiceId) => n(sql.prepare('SELECT grandTotal FROM "SaleInvoice" WHERE id = ?').get(invoiceId).grandTotal)

/** دو فراخوانی همزمان: {wins, losers} + بررسیِ پیامِ بازنده */
const race2 = async (label, fnA, fnB, judge) => {
  const [a, b] = await Promise.all([attempt(fnA), attempt(fnB)])
  unexpected(`${label} (نامزد الف)`, a)
  unexpected(`${label} (نامزد ب)`, b)
  const wins = [a, b].filter((r) => r.ok).length
  const losers = [a, b].filter((r) => !r.ok)
  eq(`${label} — دقیقاً یک برنده`, wins, 1)
  for (const l of losers) {
    if (judge(l)) { ok++; console.log(`  ✓ ${label} — بازنده با پیامِ منطقی رد شد`) }
    else { bad++; console.log(`  ✗ ${label} — بازنده پیامِ غیرمنتظره: ${l.msg.replace(/\s+/g, ' ').slice(0, 160)}`) }
  }
  return { wins, a, b }
}

/* ═══════════ A) نسیه — ریسِ «آخرین اجازه» (۳ مسابقه) ═══════════ */
phase('نسیه · ریسِ آخرین اجازه (۱ قلم · برگشت‖برگشت · تعویض‖تعویض · برگشت‖تعویض)')
{
  const p1 = 500_000
  const inv1 = await nasiyehSale([line(mkVariant(p1, 0), p1)], 'ریس-۱')
  const i1 = itemsOf(inv1.id)[0]
  await race2('نسیه: برگشت ‖ برگشت',
    () => retNone(inv1.id, i1.id), () => retNone(inv1.id, i1.id), isLogicalLoss)
  eq('نسیه: سندِ برگشتِ زنده = ۱', liveReturnsOf(inv1.id), 1)

  const p2 = 600_000
  const repl2a = mkVariant(50_000, 10)
  const repl2b = mkVariant(70_000, 10)
  const inv2 = await nasiyehSale([line(mkVariant(p2, 0), p2)], 'ریس-۲')
  const i2 = itemsOf(inv2.id)[0]
  await race2('نسیه: تعویض ‖ تعویض',
    () => exchange(inv2.id, [i2], [line(repl2a, 50_000)]),
    () => exchange(inv2.id, [i2], [line(repl2b, 70_000)]), isLogicalLoss)

  const p3 = 700_000
  const repl3 = mkVariant(90_000, 10)
  const inv3 = await nasiyehSale([line(mkVariant(p3, 0), p3)], 'ریس-۳')
  const i3 = itemsOf(inv3.id)[0]
  await race2('نسیه: برگشت ‖ تعویض',
    () => retNone(inv3.id, i3.id),
    () => exchange(inv3.id, [i3], [line(repl3, 90_000)]), isLogicalLoss)
  eq('نسیه: در هر مسابقه فقط یک سندِ برگشتِ زنده ماند (۳ فاکتور)',
    [inv1.id, inv2.id, inv3.id].reduce((s, id) => s + liveReturnsOf(id), 0), 3)
}

/* ═══════════ B) چک — ریسِ برگشت ‖ تعویض ═══════════ */
phase('چک · ریسِ برگشت ‖ تعویض')
{
  const p = 800_000
  const replChq = mkVariant(100_000, 10)
  const inv = await nasiyehSale([line(mkVariant(p, 0), p)], 'چک-ریس')
  await salesService.addPayment({
    invoiceId: inv.id, kind: 'CHEQUE', amount: p, chequeNo: 'CHQ-HELL-1',
    bankName: 'ملت', dueDateJalali: today, userId
  })
  const it = itemsOf(inv.id)[0]
  await race2('چک: برگشت ‖ تعویض',
    () => retNone(inv.id, it.id),
    () => exchange(inv.id, [it], [line(replChq, 100_000)]), isLogicalLoss)
  eq('چک: فقط یک سندِ برگشتِ زنده', liveReturnsOf(inv.id), 1)
}

/* ═══════════ C) نقدی — ریسِ «باقیماندهٔ همان قلم» (TOCTOU) ═══════════ */
phase('نقدی · دو «برگشتِ جزئیِ همزمانِ همان قلمِ تکی»')
{
  const p = 300_000
  const v = mkVariant(p, 10)
  const inv = await cashSale([line(v, p)])
  const it = itemsOf(inv.id)[0]
  const before = seed.count('SaleReturn', 'invoiceId = ?', inv.id)
  await race2('نقدی: برگشتِ همان قلم ‖ برگشتِ همان قلم',
    () => salesService.createReturn({ invoiceId: inv.id, full: false, lines: [{ saleItemId: it.id, qty: 1 }], refundMethod: 'NONE', userId, confirmOverpay: true }),
    () => salesService.createReturn({ invoiceId: inv.id, full: false, lines: [{ saleItemId: it.id, qty: 1 }], refundMethod: 'NONE', userId, confirmOverpay: true }),
    isRemainingBlock)
  eq('دقیقاً یک سندِ برگشتِ تازه ثبت شد', seed.count('SaleReturn', 'invoiceId = ?', inv.id) - before, 1)
}

/* ═══════════ D) پرداختِ همزمانِ دو نیمهٔ بدهی ═══════════ */
phase('نسیه · دو نفر همزمان نیمهٔ بدهی را وصول میکنند')
{
  const p = 900_000
  const inv = await nasiyehSale([line(mkVariant(p, 0), p)], 'وصول-دو')
  const half = p / 2
  const pay = (tag) => salesService.addPayment({ userId, invoiceId: inv.id, amount: half, methodId: cash, destination: 'CASH' })
  const [a, b] = await Promise.all([attempt(() => pay('الف')), attempt(() => pay('ب'))])
  unexpected('وصولِ همزمان', a)
  unexpected('وصولِ همزمان', b)
  truthy('هر دو نیمه ثبت شد', a.ok && b.ok)
  eq('جمعِ پرداخت = بدهیِ کامل (گم-شدنِ نوشته ندارد)', paidOf(inv.id), p)
  eq('دقیقاً دو سندِ پرداخت', seed.count('Payment', 'invoiceId = ?', inv.id), 2)
}

/* ═══════════ E) آشوب — ۴ فروشِ همزمانِ مشترک + ۶ مسابقهٔ نسیهای ═══════════ */
phase('آشوب · ۴ کارگر × ۱۰ فروشِ همزمان + ۶ مسابقهٔ همزمانِ نسیهای + داوریِ پایانی')
{
  /* E1 — فروشِ مشترک: موجودی باید دقیقاً = اولیه − فروشهای موفق */
  const p = 100_000
  const v = mkVariant(p, 40)
  const workers = Array.from({ length: 4 }, () =>
    Array.from({ length: 10 }, () => () => cashSale([line(v, p)])))
  const runs = (await Promise.all(workers.flat().map((fn) => attempt(fn))))
  for (const r of runs) unexpected('فروشِ آشوبی', r)
  const wins = runs.filter((r) => r.ok).length
  eq(`فروشهای موفق: ${wins} از ۴۰`, stockOf(v), 40 - wins)

  /* E2 — ۶ فاکتورِ نسیهای، هر کدام یک مسابقهٔ همزمانِ برگشت‖تعویض */
  const creditInvs = []
  for (let i = 0; i < 6; i++) {
    const price = (i + 1) * 100_000
    const repl = mkVariant(50_000, 10)
    const inv = await nasiyehSale([line(mkVariant(price, 0), price)], `آشوب-${i}`)
    const it = itemsOf(inv.id)[0]
    const [a, b] = await Promise.all([
      attempt(() => retNone(inv.id, it.id)),
      attempt(() => exchange(inv.id, [it], [line(repl, 50_000)]))
    ])
    unexpected(`مسابقهٔ ${i} — برگشت`, a)
    unexpected(`مسابقهٔ ${i} — تعویض`, b)
    const wins = [a, b].filter((r) => r.ok).length
    eq(`مسابقهٔ ${i}: دقیقاً یک برنده`, wins, 1)
    const loser = [a, b].find((r) => !r.ok)
    truthy(`مسابقهٔ ${i}: بازنده با یکی از دو پیامِ منطقی رد شد`, loser && isLogicalLoss(loser))
    creditInvs.push(inv.id)
  }

  /* E3 — داوریِ پایانیِ سراسری */
  phase('داوریِ پایانیِ سراسری')
  const overLive = seed.rows('SELECT invoiceId, COUNT(*) c FROM "SaleReturn" WHERE voidedAt IS NULL GROUP BY invoiceId HAVING c > 1')
  const creditLive = creditInvs.map((id) => [id, liveReturnsOf(id)]).filter(([, c]) => c > 1)
  eq('هیچ فاکتورِ نسیه/چکی بیش از یک سندِ برگشتِ زنده ندارد', creditLive.length, 0)
  eq('در کلِ این آشوب هیچ فاکتوری دو سندِ برگشتِ زنده ندارد', overLive.length, 0)
  let overpaid = 0
  for (const id of creditInvs) if (paidOf(id) > totalOf(id)) overpaid++
  eq('هیچ فاکتورِ نسیهای بیش از فاکتورش وصول نشده', overpaid, 0)
  eq('صفر خطای غیرمنتظره در کل آشوب', unexpectedTotal, 0)
}

console.log(`\n${bad === 0 ? '✓' : '✗'} ${ok} بررسی موفق · ${bad} ناموفق`)
process.exitCode = bad ? 1 : 0
