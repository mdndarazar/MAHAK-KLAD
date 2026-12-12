/**
 * پروب موقت — آزادیِ انتخابِ فروشنده در روش بازپرداختِ برگشت:
 * آیا انتخابِ «خلافِ راهنما» یا «به دلخواهِ فروشنده» یا «نامعتبر» باعثِ خطا/خرابی
 * میشود یا سیستم یا ردِ مرتب میدهد یا به مسیرِ امن تبدیل میکند؟
 * Run: node --import ./test/harness/register.mjs tests/audit-fixes/_probe-return-method-choice.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-refund-choice-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { invoiceRemaining } = await import('../../src/main/services/invoiceDebt.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('refund-choice-probe')
const today = toJalaliDate(new Date())
const cashMethod = seed.insert('PaymentMethod', { key: 'RPC-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const cardMethod = seed.insert('PaymentMethod', { key: 'RPC-CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
const chequeMethod = seed.insert('PaymentMethod', { key: 'RPC-CHQ', label: 'چک', kind: 'CHEQUE', isActive: 1, sortOrder: 3 })
const categoryId = seed.category('refund-choice')
const shiftId = seed.insert('Shift', { name: 'rpc', number: 1, dayJalali: today, openedAt: Date.now() - 3600_000, userId })

let vseq = 0
function variant(price, stock = 50) {
  const productId = seed.product(`RPC ${++vseq}`, categoryId)
  const id = seed.variant(productId, `RPC-V${vseq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=?, salePrice=? WHERE id=?').run(stock, price, id)
  return id
}
const line = (variantId, unitPrice) => ({ variantId, qty: 1, unitPrice, discount: 0, tax: 0 })
const asNum = (x) => Number(x ?? 0)

/** خروجِ نقدِ بازپرداختِ یک فاکتور (CashMovement های RETURN_REFUND همان شیفت) */
function cashRefunded() {
  const row = seed.one(`SELECT COALESCE(SUM(amount),0) s FROM "CashMovement"
    WHERE type IN ('RETURN_REFUND','EXCHANGE_REFUND')`)
  return asNum(row.s)
}
function invoiceRow(id) {
  return seed.one('SELECT id,grandTotal,paidTotal,refundMethod FROM "SaleInvoice" WHERE id=?', id)
}
const debtOf = async (invoiceId) => {
  const inv = seed.one('SELECT grandTotal,paidTotal FROM "SaleInvoice" WHERE id=?', invoiceId)
  const r = await invoiceRemaining(db, invoiceId, asNum(inv.grandTotal), asNum(inv.paidTotal))
  return Math.max(0, asNum(r.remaining))
}
const itemsOf = (invoiceId) => seed.rows('SELECT id,variantId,lineTotal FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', invoiceId)

const results = []
function record(id, verdict, detail) {
  results.push({ id, verdict, detail })
  const mark = verdict === 'قبول' ? '✅' : verdict === 'ردِ مرتب' ? '🛑' : '❌'
  console.log(`${mark} ${id} — ${verdict}${detail ? ` · ${detail}` : ''}`)
}

/** اجرای یک کیس: فقط BusinessError = ردِ مرتب؛ هر خطای دیگری = خرابکاری */
async function attempt(id, fn) {
  try {
    const out = await fn()
    return { ok: true, out }
  } catch (e) {
    if (e?.isBusinessError || e?.constructor?.name === 'BusinessError') {
      return { ok: false, business: true, message: String(e.message ?? e).split('\n')[0] }
    }
    record(id, 'خطا', `NON-BusinessError: ${e?.message ?? e}`)
    throw e
  }
}

async function sale({ lines, payments = [], debtor = null }) {
  return salesService.create({ userId, shiftId, lines, payments, ...(debtor ? { debtor } : {}) })
}
const debtor = { firstName: 'مشتری', lastName: 'آزمون', phone: '09120000000' }

console.log('\n══ G1 — فاکتور نسیهٔ محض (۲,۰۰۰,۰۰۰ بدهی = دو قلمِ ۱,۰۰۰,۰۰۰) ══')
{
  const debtSale = async () => {
    const a = variant(1_000_000); const b = variant(1_000_000)
    const inv = await sale({ lines: [line(a, 1_000_000), line(b, 1_000_000)], payments: [], debtor })
    return { inv, it: itemsOf(inv.id)[0] }
  }
  // R1: فروشنده «نقدی» میخواهد — خلافِ راهنما
  const { inv, it } = await debtSale()
  const before = cashRefunded()
  const r = await attempt('R1 نسیه+درخواست نقدی', () => salesService.createReturn({
    userId, shiftId, invoiceId: inv.id, full: false,
    lines: [{ saleItemId: it.id, qty: 1 }],
    refundMethod: 'CASH', refundAmount: 1_000_000, refundDecision: 'METHOD'
  }))
  if (r.ok) {
    const out = cashRefunded() - before
    const debt = await debtOf(inv.id)
    record('R1 نسیه+درخواست نقدی', 'قبول', `ثبت شد؛ خروج نقد=${out}؛ بدهی=${debt}`)
    assert.equal(out, 0, 'R1: نقد نباید از فاکتورِ نسیهٔ محض خارج شود')
    assert.equal(debt, 1_000_000, 'R1: بدهی باید ۱,۰۰۰,۰۰۰ کم شود')
  } else {
    record('R1 نسیه+درخواست نقدی', 'ردِ مرتب', r.message)
    assert.ok(r.message.length > 10, 'R1: پیام رد باید خوانا باشد')
  }

  // R2: فروشنده «بارکد اعتبار» میخواهد در حالی که بدهی دارد — خلافِ راهنما
  const s2 = await debtSale()
  const creditsBefore = asNum(seed.one('SELECT COUNT(*) c FROM "StoreCredit"').c)
  const r2 = await attempt('R2 نسیه+درخواست بارکد', () => salesService.createReturn({
    userId, shiftId, invoiceId: s2.inv.id, full: false,
    lines: [{ saleItemId: s2.it.id, qty: 1 }],
    refundMethod: 'STORE_CREDIT', refundAmount: 1_000_000, refundDecision: 'METHOD'
  }))
  const creditsAfter = asNum(seed.one('SELECT COUNT(*) c FROM "StoreCredit"').c)
  if (r2.ok) {
    record('R2 نسیه+درخواست بارکد', 'قبول', `ثبت شد؛ بدهی=${await debtOf(s2.inv.id)}؛ بارکد صادرشد=${creditsAfter - creditsBefore}`)
    assert.equal(await debtOf(s2.inv.id), 1_000_000, 'R2: باید بدهی کم شود')
    assert.equal(creditsAfter, creditsBefore, 'R2: با بدهیِ باقیمانده نباید بارکد صادر شود')
  } else {
    record('R2 نسیه+درخواست بارکد', 'ردِ مرتب', r2.message)
    assert.equal(creditsAfter, creditsBefore, 'R2: در رد، بارکدی ساخته نشود')
  }

  // R3: «بدون بازپرداخت» بدون دلیل با حق مثبت — باید رد شود
  const s3 = await debtSale()
  const r3 = await attempt('R3 نسیه+NONE بی دلیل', () => salesService.createReturn({
    userId, shiftId, invoiceId: s3.inv.id, full: false,
    lines: [{ saleItemId: s3.it.id, qty: 1 }],
    refundMethod: 'NONE', refundDecision: 'DECLINED'
  }))
  assert.equal(r3.ok, false, 'R3: NONE بدون دلیل باید رد شود')
  record('R3 نسیه+NONE بی دلیل', 'ردِ مرتب', r3.message)

  // R4: «بدون بازپرداخت» با دلیل — باید قبول شود و بدهی کم شود
  const s4 = await debtSale()
  const r4 = await attempt('R4 نسیه+NONE با دلیل', () => salesService.createReturn({
    userId, shiftId, invoiceId: s4.inv.id, full: false,
    lines: [{ saleItemId: s4.it.id, qty: 1 }],
    refundMethod: 'NONE', refundDecision: 'DECLINED', refundNote: 'مشتری انصراف داد'
  }))
  assert.ok(r4.ok, `R4: باید قبول شود (${r4.message ?? ''})`)
  assert.equal(await debtOf(s4.inv.id), 1_000_000, 'R4: بدهی باید ۱,۰۰۰,۰۰۰ کم شود')
  record('R4 نسیه+NONE با دلیل', 'قبول', `بدهی=${await debtOf(s4.inv.id)}`)

  // R5: هیچ روشی انتخاب نشود روی فاکتورِ پولی (حق وجه > ۰) — باید ردِ مرتب شود
  const v5 = variant(1_000_000); const v5b = variant(1_000_000)
  const inv5 = await sale({ lines: [line(v5, 1_000_000), line(v5b, 1_000_000)], payments: [{ methodId: cashMethod, amount: 2_000_000, destination: 'CASH' }] })
  const it5 = itemsOf(inv5.id)[0]
  const r5 = await attempt('R5 نقدی+انتخاب‌نشده', () => salesService.createReturn({
    userId, shiftId, invoiceId: inv5.id, full: false,
    lines: [{ saleItemId: it5.id, qty: 1 }],
    refundDecision: 'UNSELECTED'
  }))
  assert.equal(r5.ok, false, 'R5: با حقِ وجهِ مثبت، بدون انتخاب باید رد شود')
  record('R5 نقدی+انتخاب‌نشده', 'ردِ مرتب', r5.message)

  // R5b: انتخابِ نشده روی فاکتورِ نسیهٔ بدون پول (حق وجه = ۰) — پولی در کار نیست
  const s5b = await debtSale()
  const r5b = await attempt('R5b نسیه+انتخاب‌نشده (بدون پول)', () => salesService.createReturn({
    userId, shiftId, invoiceId: s5b.inv.id, full: false,
    lines: [{ saleItemId: s5b.it.id, qty: 1 }],
    refundDecision: 'UNSELECTED'
  }))
  if (r5b.ok) {
    record('R5b نسیه+انتخاب‌نشده (بدون پول)', 'قبول', `پولی در کار نبود؛ بدهی=${await debtOf(s5b.inv.id)}`)
    assert.equal(cashRefunded(), 0, 'R5b: پولی خارج نشود')
  } else {
    record('R5b نسیه+انتخاب‌نشده (بدون پول)', 'ردِ مرتب', r5b.message)
  }
}

console.log('\n══ G2 — فاکتور نقدیِ محض (۲,۰۰۰,۰۰۰ نقد) ══')
{
  // R6: درخواستِ بیش از ارزش اقلام
  const v = variant(1_000_000); const vb = variant(1_000_000)
  const inv = await sale({ lines: [line(v, 1_000_000), line(vb, 1_000_000)], payments: [{ methodId: cashMethod, amount: 2_000_000, destination: 'CASH' }] })
  const it = itemsOf(inv.id)[0]
  const r = await attempt('R6 نقد+درخواست ۳,۰۰۰,۰۰۰', () => salesService.createReturn({
    userId, shiftId, invoiceId: inv.id, full: false,
    lines: [{ saleItemId: it.id, qty: 1 }],
    refundMethod: 'CASH', refundAmount: 3_000_000, refundDecision: 'METHOD'
  }))
  assert.equal(r.ok, false, 'R6: بیش از ارزش رسمی باید رد شود')
  record('R6 نقد+درخواست ۳,۰۰۰,۰۰۰', 'ردِ مرتب', r.message)

  // R7: درخواستِ درست — قبول با خروجِ نقدِ درست
  const v7 = variant(1_000_000); const v7b = variant(1_000_000)
  const inv7 = await sale({ lines: [line(v7, 1_000_000), line(v7b, 1_000_000)], payments: [{ methodId: cashMethod, amount: 2_000_000, destination: 'CASH' }] })
  const it7 = itemsOf(inv7.id)[0]
  const before7 = cashRefunded()
  const r7 = await attempt('R7 نقد+درخواست ۱,۰۰۰,۰۰۰', () => salesService.createReturn({
    userId, shiftId, invoiceId: inv7.id, full: false,
    lines: [{ saleItemId: it7.id, qty: 1 }],
    refundMethod: 'CASH', refundAmount: 1_000_000, refundDecision: 'METHOD'
  }))
  assert.ok(r7.ok, `R7: باید قبول شود (${r7.message ?? ''})`)
  assert.equal(cashRefunded() - before7, 1_000_000, 'R7: خروج نقد باید ۱,۰۰۰,۰۰۰ باشد')
  record('R7 نقد+درخواست ۱,۰۰۰,۰۰۰', 'قبول', `خروج نقد=${cashRefunded() - before7}`)

  // R8: روشِ نامعتبر
  const v8 = variant(1_000_000)
  const inv8 = await sale({ lines: [line(v8, 2_000_000)], payments: [{ methodId: cashMethod, amount: 2_000_000, destination: 'CASH' }] })
  const it8 = itemsOf(inv8.id)[0]
  const r8 = await attempt('R8 روش نامعتبر', () => salesService.createReturn({
    userId, shiftId, invoiceId: inv8.id, full: false,
    lines: [{ saleItemId: it8.id, qty: 1 }],
    refundMethod: 'BITCOIN', refundDecision: 'METHOD'
  }))
  assert.equal(r8.ok, false, 'R8: روش نامعتبر باید رد شود')
  assert.ok(/روش بازپرداخت/.test(r8.message), 'R8: پیام باید فهرست روشها را بگوید')
  record('R8 روش نامعتبر', 'ردِ مرتب', r8.message.slice(0, 90))
}

console.log('\n══ G3 — ترکیبی نقد+نسیه (۳,۰۰۰,۰۰۰ = نقد ۱,۰۰۰,۰۰۰ + بدهی ۲,۰۰۰,۰۰۰) ══')
{
  // R9: برگشتِ قلمِ ۲,۰۰۰,۰۰۰ با درخواست نقدی — سقف = پولِ دریافتی (۱,۰۰۰,۰۰۰)
  const vA = variant(1_000_000)
  const vB = variant(2_000_000)
  const inv = await sale({
    lines: [line(vA, 1_000_000), line(vB, 2_000_000)],
    payments: [{ methodId: cashMethod, amount: 1_000_000, destination: 'CASH' }],
    debtor
  })
  const itB = itemsOf(inv.id).find((i) => asNum(i.lineTotal) === 2_000_000)
  const before = cashRefunded()
  const r = await attempt('R9 ترکیبی+نقد ۲,۰۰۰,۰۰۰', () => salesService.createReturn({
    userId, shiftId, invoiceId: inv.id, full: false,
    lines: [{ saleItemId: itB.id, qty: 1 }],
    refundMethod: 'CASH', refundAmount: 2_000_000, refundDecision: 'METHOD'
  }))
  const out = cashRefunded() - before
  if (r.ok) {
    record('R9 ترکیبی+نقد ۲,۰۰۰,۰۰۰', 'قبول', `خروج نقد=${out}؛ بدهی=${await debtOf(inv.id)}`)
    assert.ok(out <= 1_000_000, `R9: خروج نقد (${out}) نباید از دریافتیِ نقدی بیشتر باشد`)
  } else {
    record('R9 ترکیبی+نقد ۲,۰۰۰,۰۰۰', 'ردِ مرتب', r.message)
    assert.equal(out, 0, 'R9: در رد، پولی نباید رفته باشد')
  }

  // R10: همان برگشت با بارکد — در حالی که بدهی میماند نباید اعتبار صادر شود
  const vC = variant(1_000_000)
  const vD = variant(2_000_000)
  const inv10 = await sale({
    lines: [line(vC, 1_000_000), line(vD, 2_000_000)],
    payments: [{ methodId: cashMethod, amount: 1_000_000, destination: 'CASH' }],
    debtor
  })
  const itC = itemsOf(inv10.id).find((i) => asNum(i.lineTotal) === 1_000_000)
  const creditsBefore = asNum(seed.one('SELECT COUNT(*) c FROM "StoreCredit"').c)
  const r10 = await attempt('R10 ترکیبی+بارکد با بدهی', () => salesService.createReturn({
    userId, shiftId, invoiceId: inv10.id, full: false,
    lines: [{ saleItemId: itC.id, qty: 1 }],
    refundMethod: 'STORE_CREDIT', refundAmount: 1_000_000, refundDecision: 'METHOD'
  }))
  const creditsAfter = asNum(seed.one('SELECT COUNT(*) c FROM "StoreCredit"').c)
  if (r10.ok) {
    record('R10 ترکیبی+بارکد با بدهی', 'قبول', `بارکد صادرشد=${creditsAfter - creditsBefore}؛ بدهی=${await debtOf(inv10.id)}`)
    assert.equal(creditsAfter - creditsBefore, 0, 'R10: با بدهیِ باقیمانده نباید بارکد صادر شود')
  } else {
    record('R10 ترکیبی+بارکد با بدهی', 'ردِ مرتب', r10.message)
    assert.equal(creditsAfter, creditsBefore, 'R10: در رد، بارکدی ساخته نشود')
  }
}

console.log('\n══ G4 — فاکتور چکی (۲,۰۰۰,۰۰۰ چکِ در جریان) ══')
{
  const v = variant(1_000_000)
  const inv = await sale({ lines: [line(v, 2_000_000)], payments: [], debtor })
  await salesService.addPayment({ invoiceId: inv.id, kind: 'CHEQUE', amount: 2_000_000, chequeNo: `RPC-${inv.id}`, bankName: 'ملت', dueDateJalali: today, userId })
  const it = itemsOf(inv.id)[0]
  const before = cashRefunded()
  const r = await attempt('R11 چکی+درخواست نقدی', () => salesService.createReturn({
    userId, shiftId, invoiceId: inv.id, full: false,
    lines: [{ saleItemId: it.id, qty: 1 }],
    refundMethod: 'CASH', refundAmount: 1_000_000, refundDecision: 'METHOD'
  }))
  const out = cashRefunded() - before
  const chq = seed.one('SELECT chequeStatus,voidedAt FROM "Payment" WHERE invoiceId=? AND kind=\'CHEQUE\'', inv.id)
  if (r.ok) {
    record('R11 چکی+درخواست نقدی', 'قبول', `خروج نقد=${out}؛ چک=${chq.chequeStatus}${chq.voidedAt ? ' (باطلشد)' : ''}`)
    assert.ok(out <= 0, 'R11: چکِ پاس‌نشده پولِ نقد نیست؛ نقد نباید خارج شود')
  } else {
    record('R11 چکی+درخواست نقدی', 'ردِ مرتب', r.message)
    assert.equal(out, 0, 'R11: در رد، پولی نرفته باشد')
  }

  // R12: NONE با دلیل روی فاکتور چکی
  const v12 = variant(1_000_000)
  const inv12 = await sale({ lines: [line(v12, 2_000_000)], payments: [], debtor })
  await salesService.addPayment({ invoiceId: inv12.id, kind: 'CHEQUE', amount: 2_000_000, chequeNo: `RPC2-${inv12.id}`, bankName: 'ملت', dueDateJalali: today, userId })
  const it12 = itemsOf(inv12.id)[0]
  const r12 = await attempt('R12 چکی+NONE با دلیل', () => salesService.createReturn({
    userId, shiftId, invoiceId: inv12.id, full: false,
    lines: [{ saleItemId: it12.id, qty: 1 }],
    refundMethod: 'NONE', refundDecision: 'DECLINED', refundNote: 'توافق با مشتری'
  }))
  assert.ok(r12.ok, `R12: باید قبول شود (${r12.message ?? ''})`)
  record('R12 چکی+NONE با دلیل', 'قبول', 'بدون خروج پول')
}

console.log('\n══ G5 — «ترتیب بهدلخواه» روی فاکتور نقدی (دو برگشت متوالی، روش متفاوت) ══')
{
  const v1 = variant(1_000_000)
  const v2 = variant(1_000_000)
  const inv = await sale({
    lines: [line(v1, 1_000_000), line(v2, 1_000_000)],
    payments: [{ methodId: cashMethod, amount: 2_000_000, destination: 'CASH' }]
  })
  const [it1, it2] = itemsOf(inv.id)
  // فروشنده اول «بدون بازپرداخت» میزند (با دلیل)
  const r1 = await attempt('R13 برگشت۱=NONE', () => salesService.createReturn({
    userId, shiftId, invoiceId: inv.id, full: false,
    lines: [{ saleItemId: it1.id, qty: 1 }],
    refundMethod: 'NONE', refundDecision: 'DECLINED', refundNote: 'مشتری نقد نخواست',
    confirmOverpay: true
  }))
  assert.ok(r1.ok, `R13: باید قبول شود (${r1.message ?? ''})`)
  // بعد همان فاکتور «نقدی» — روشِ متفاوت در انتخابِ دوم
  const before = cashRefunded()
  const r2 = await attempt('R14 برگشت۲=CASH', () => salesService.createReturn({
    userId, shiftId, invoiceId: inv.id, full: false,
    lines: [{ saleItemId: it2.id, qty: 1 }],
    refundMethod: 'CASH', refundAmount: 1_000_000, refundDecision: 'METHOD'
  }))
  assert.ok(r2.ok, `R14: باید قبول شود (${r2.message ?? ''})`)
  assert.equal(cashRefunded() - before, 1_000_000, 'R14: خروج نقد=۱,۰۰۰,۰۰۰')
  assert.equal(await debtOf(inv.id), 0, 'G5: فاکتور نقدی بدهی ندارد')
  record('R13+R14 ترتیب دلخواه (NONE سپس CASH)', 'قبول', `خروج نقد=${cashRefunded() - before}`)
}

console.log('\n══ خلاصه ══')
const crashes = results.filter((r) => r.verdict === 'خطا')
const accepted = results.filter((r) => r.verdict === 'قبول').length
const refused = results.filter((r) => r.verdict === 'ردِ مرتب').length
console.log(`قبول=${accepted} · ردِ مرتب=${refused} · خطا=${crashes.length} · جمع=${results.length}`)
assert.equal(crashes.length, 0, 'هیچ خطای غیر-BusinessError نباید رخ دهد')
console.log('PROBE PASS — انتخابِ آزادِ فروشنده یا ردِ مرتب میشود یا به مسیرِ امن میافتد؛ هیچ خرابکاری ندیدیم.')
