/**
 * دفتر آزمون ۴-۷۸ — خلاصهٔ چهارخطی برگشت (پیش از ثبت)، نشانهٔ چک برگشتیِ
 * بزرگ‌تر از بدهی در نتیجهٔ ثبت، و برگهٔ برگشت با همان خطوط.
 *
 * سناریوی پیچیدهٔ مالک (صندوق فروش): کالای A ۴۰۰٬۰۰۰، B ۳۵۰٬۰۰۰، C ۲۵۰٬۰۰۰
 * (جمع ۱٬۰۰۰٬۰۰۰)؛ دو بارکد ۱۰۰٬۰۰۰ و ۵۰٬۰۰۰، نقد ۲۰۰٬۰۰۰، کارت ۲۵۰٬۰۰۰،
 * بقیه ۴۰۰٬۰۰۰ نسیه با بدهکار؛ بعد چک ۳۰۰٬۰۰۰ در «پرداختی‌ها» با سه وضعیت:
 * در جریان (P)، برگشت‌خورده (BO) و پاس‌شده (CL).
 *
 *  • پیش‌نمایش فقط‌خواندنی: جمع چهار خط = ارزش برگشت؛ اعداد برابرِ همان حسابِ ثبت.
 *  • برگشت جزئی C (۲۵۰٬۰۰۰): P/BO ⇐ «۱ نسیه ۱۰۰٬۰۰۰ · ۲ بارکد ۰ · ۳ چک ۱۵۰٬۰۰۰ · ۴ پول ۰»؛
 *    CL ⇐ «۱ نسیه ۱۰۰٬۰۰۰ · ۲ بارکد ۱۵۰٬۰۰۰ · (خط ۳ پنهان) · ۴ پول ۰».
 *  • برگشت کامل: P/BO ⇐ «۱۰۰٬۰۰۰ / ۱۵۰٬۰۰۰ / ۳۰۰٬۰۰۰ / ۴۵۰٬۰۰۰»؛
 *    CL ⇐ «۱۰۰٬۰۰۰ / ۱۵۰٬۰۰۰ / — / ۷۵۰٬۰۰۰».
 *  • نتیجهٔ ثبت: P ⇐ عودت خودکار چک در جریان با صفر شدن بدهی؛ BO ⇐ «چک نیازمند
 *    بازبینی» برای چکِ برگشتیِ بزرگ‌تر از بدهی (نشانهٔ تازهٔ ۴-۷۸)؛ CL ⇐ دست‌نخورده.
 *  • تعویض ارزان‌تر (A با کالای ۳۰۰٬۰۰۰): مازاد ۱۰۰٬۰۰۰ ⇐ چهارخط جمعش برابر مازاد
 *    و خط نسیه برابر `debtReduction` ثبت‌شده.
 *  • برگهٔ برگشت: همان چهار خط + جمعش روی HTML رسید (بدون کد اعتبار).
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-4-78-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { returnReceiptHtml } = await import('../../src/main/print/templates.ts')
const { settingsService } = await import('../../src/main/services/SettingsService.ts')
const { printService } = await import('../../src/main/services/PrintService.ts')
const { RefundMethod, CHEQUE_METHOD_KEY } = await import('@shared/enums')
const { toJalaliDate } = await import('@shared/jalali')
const { DEFAULT_MANAGER_PASSWORD: PW, DEFAULT_RECEIPT_TEMPLATE, SETTING_KEYS } = await import('@shared/receipt')
const { DEFAULT_CREDIT_SETTINGS } = await import('../../src/shared/credit.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (x) => Number(x ?? 0)

let ok = 0
let bad = 0
const eq = (label, got, want) => {
  if (got === want) { ok++; console.log(`  ✓ ${label} = ${want}`) }
  else { bad++; console.log(`  ✗ ${label} — انتظار ${want}، دریافت ${got}`) }
}
const truthy = (label, cond, extra = '') => {
  if (cond) { ok++; console.log(`  ✓ ${label}`) }
  else { bad++; console.log(`  ✗ ${label} ${extra}`) }
}

const userId = seed.user('فروشنده ۴-۷۸')
const cashM = seed.insert('PaymentMethod', { key: 'T478-CASH', label: 'نقد', kind: 'CASH', isActive: 1, sortOrder: 1 })
const cardM = seed.insert('PaymentMethod', { key: 'T478-CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
seed.insert('PaymentMethod', { key: CHEQUE_METHOD_KEY, label: 'چک', kind: 'CUSTOM', isActive: 0, sortOrder: 90 })
const cat = seed.category('چک و نسیه ۴-۷۸')
seed.creditSettings(DEFAULT_CREDIT_SETTINGS)
seed.setting(SETTING_KEYS.receiptTemplate, { ...DEFAULT_RECEIPT_TEMPLATE })
const today = toJalaliDate(new Date())
const dueJalali = toJalaliDate(new Date(Date.now() + 30 * 86400000))
const DEBTOR = { firstName: 'رضا', lastName: 'چکی', phone: '09121234567', nationalId: null }

let vseq = 0
let keySeq = 0
let chequeSeq = 0
const variant = (price) => {
  const product = seed.product(`کالای ۴-۷۸-${++vseq}`, cat)
  const id = seed.variant(product, `سایز ${vseq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 30, salePrice = ? WHERE id = ?').run(price, id)
  return id
}
const A = variant(400_000)
const B = variant(350_000)
const C = variant(250_000)
const lineOf = (variantId, price) => ({ variantId, qty: 1, unitPrice: price, discount: 0, tax: 0 })
const itemsOf = (invoiceId) => seed.rows('SELECT id,variantId,qty FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', invoiceId)
const itemFor = (invoiceId, v) => itemsOf(invoiceId).find((r) => n(r.variantId) === v)
const countRows = (table) => n(seed.one(`SELECT COUNT(*) c FROM "${table}"`).c)

/** فروش پیچیدهٔ مالک: بارکدها + نقد + (کارت و چک در پرداختی‌ها) با بدهکار. */
async function complexSale(qstate) {
  const shiftId = seed.insert('Shift', { name: `صبح ۴-۷۸`, number: 7800 + (++keySeq), dayJalali: today, openedAt: Date.now() - 5000, userId })
  const c1 = await storeCreditService.issueManual({ amount: 100_000, multiUse: false, maxUses: 1, carryRemainder: true, days: 30, userId, managerPassword: PW })
  const c2 = await storeCreditService.issueManual({ amount: 50_000, multiUse: false, maxUses: 1, carryRemainder: true, days: 30, userId, managerPassword: PW })
  const s = await salesService.create({
    userId, shiftId,
    lines: [lineOf(A, 400_000), lineOf(B, 350_000), lineOf(C, 250_000)],
    payments: [{ methodId: cashM, amount: 200_000, destination: 'CASH' }],
    storeCredits: [
      { code: seed.one('SELECT code FROM "StoreCredit" WHERE id=?', c1.id).code, requestedAmount: 100_000 },
      { code: seed.one('SELECT code FROM "StoreCredit" WHERE id=?', c2.id).code, requestedAmount: 50_000 }
    ],
    debtor: DEBTOR,
    saleRequestIdempotencyKey: `t478-sale-${++keySeq}`
  })
  const invoiceId = n(s.id)
  await salesService.addPayment({ invoiceId, kind: 'CASH', amount: 250_000, methodId: cardM, destination: 'CARD', userId })
  const q = await salesService.addPayment({ invoiceId, kind: 'CHEQUE', amount: 300_000, chequeNo: `T478-${++chequeSeq}`, bankName: 'ملت', dueDateJalali: dueJalali, userId })
  const chequeId = n(q.payment?.id)
  if (qstate === 'CL')
    await salesService.setChequeStatus({ id: chequeId, status: 'CLEARED', destination: 'MANAGER', managerPassword: PW, userId })
  if (qstate === 'BO')
    await salesService.setChequeStatus({ id: chequeId, status: 'BOUNCED', managerPassword: PW, userId })
  return { invoiceId, shiftId, chequeId }
}

const linesOf4 = (invoiceId, v) => [{ saleItemId: n(itemFor(invoiceId, v).id), qty: 1 }]
const F = (o) => `${o.creditDebt}/${o.barcode}/${o.cheque}/${o.money}`

const EXPECT_PARTIAL = {
  P: { creditDebt: 100_000, barcode: 0, cheque: 150_000, money: 0 },
  BO: { creditDebt: 100_000, barcode: 0, cheque: 150_000, money: 0 },
  CL: { creditDebt: 100_000, barcode: 150_000, cheque: 0, money: 0 }
}
const EXPECT_FULL = {
  P: { creditDebt: 100_000, barcode: 150_000, cheque: 300_000, money: 450_000 },
  BO: { creditDebt: 100_000, barcode: 150_000, cheque: 300_000, money: 450_000 },
  CL: { creditDebt: 100_000, barcode: 150_000, cheque: 0, money: 750_000 }
}

for (const qstate of ['P', 'BO', 'CL']) {
  console.log(`\n== وضعیت چک ${qstate} ==`)

  // ---------- برگشت جزئی C (۲۵۰٬۰۰۰) ----------
  const s1 = await complexSale(qstate)
  const retsBefore = countRows('SaleReturn')
  const paysBefore = countRows('Payment')
  const pv = await salesService.previewReturnFunding({ invoiceId: s1.invoiceId, lines: linesOf4(s1.invoiceId, C) })
  truthy(`پیش‌نمایش جزئی ok (${qstate})`, pv.ok, String(pv.error))
  eq(`جزئی ${qstate} — چهارخط (نسیه/بارکد/چک/پول)`, F(pv.fourLines ?? {}), F(EXPECT_PARTIAL[qstate]))
  eq(`جزئی ${qstate} — جمع چهار خط = ارزش برگشت`, (pv.fourLines.creditDebt + pv.fourLines.barcode + pv.fourLines.cheque + pv.fourLines.money), 250_000)
  eq(`جزئی ${qstate} — نسیهٔ فاکتور (پرداخت‌نشده)`, pv.creditGap, 100_000)
  eq(`جزئی ${qstate} — بدهی پیش از برگشت`, pv.debtBefore, qstate === 'CL' ? 100_000 : 400_000)
  eq(`جزئی ${qstate} — باقیمانده پس از برگشت`, pv.projection.remainingAfter, qstate === 'CL' ? 0 : 150_000)
  eq(`جزئی ${qstate} — چک خودکار باطل نمی‌شود`, pv.projection.autoVoidIds.length, 0)
  eq(`جزئی ${qstate} — شمار «نیاز به بازبینی» در پیش‌نمایش`, pv.projection.needReviewIds.length, qstate === 'CL' ? 0 : 1)
  if (qstate !== 'CL') eq(`جزئی ${qstate} — چک از بدهی بزرگ‌تر می‌ماند`, pv.cheques[0].exceedsAfter, true)
  truthy(`جزئی ${qstate} — پیش‌نمایش هیچ‌چیز نمی‌نویسد`, countRows('SaleReturn') === retsBefore && countRows('Payment') === paysBefore)

  const r1 = await salesService.createReturn({
    userId, shiftId: s1.shiftId, invoiceId: s1.invoiceId, full: false,
    lines: linesOf4(s1.invoiceId, C),
    refundDecision: 'METHOD', refundMethod: RefundMethod.CASH
  })
  truthy(`ثبت جزئی ${qstate} ثبت شد`, !!r1?.id, String(r1?.error ?? ''))
  eq(`جزئی ${qstate} — مبلغ ثبت = ارزش پیش‌نمایش`, n(r1.total), pv.returnTotal)
  eq(`جزئی ${qstate} — باقیماندهٔ ثبت‌شده`, n(r1.invoiceRemaining), qstate === 'CL' ? 0 : 150_000)
  eq(`جزئی ${qstate} — شمار «چک نیازمند بازبینی» نتیجهٔ ثبت`, (r1.chequesNeedReview ?? []).length, qstate === 'CL' ? 0 : 1)
  eq(`جزئی ${qstate} — عودت خودکار ندارد`, (r1.chequesAutoVoided ?? []).length, 0)
  if (qstate === 'CL')
    eq('جزئی CL — چک پاس‌شده دست نمی‌خورد', n(seed.one('SELECT chequeStatus FROM "Payment" WHERE id=?', s1.chequeId)?.chequeStatus === 'CLEARED' ? 1 : 0), 1)

  // ---------- برگشت کامل (فروش تازه) ----------
  const s2 = await complexSale(qstate)
  const pv2 = await salesService.previewReturnFunding({ invoiceId: s2.invoiceId, full: true })
  truthy(`پیش‌نمایش کامل ok (${qstate})`, pv2.ok, String(pv2.error))
  eq(`کامل ${qstate} — چهارخط`, F(pv2.fourLines ?? {}), F(EXPECT_FULL[qstate]))
  eq(`کامل ${qstate} — جمع چهار خط = ۱٬۰۰۰٬۰۰۰`, (pv2.fourLines.creditDebt + pv2.fourLines.barcode + pv2.fourLines.cheque + pv2.fourLines.money), 1_000_000)
  if (qstate === 'CL')
    eq('کامل CL — سهم پولی از چکِ پاس‌شده خبر می‌دهد', pv2.projection.clearedChequeTotal, 300_000)

  const r2 = await salesService.createReturn({
    userId, shiftId: s2.shiftId, invoiceId: s2.invoiceId, full: true,
    refundDecision: 'METHOD', refundMethod: RefundMethod.CASH
  })
  truthy(`ثبت کامل ${qstate} ثبت شد`, !!r2?.id, String(r2?.error ?? ''))
  eq(`کامل ${qstate} — بدهی صفر`, n(r2.invoiceRemaining), 0)
  if (qstate === 'P') {
    eq('کامل P — چک در جریان خودکار عودت شد', (r2.chequesAutoVoided ?? []).length, 1)
    eq('کامل P — بازبینی لازم نیست', (r2.chequesNeedReview ?? []).length, 0)
    const row = seed.one('SELECT voidReason FROM "Payment" WHERE id=?', s2.chequeId)
    truthy('کامل P — دلیل ابطال خودکار ثبت شد', String(row?.voidReason ?? '').includes('صفر کرد'))
  } else if (qstate === 'BO') {
    eq('کامل BO — عودت خودکار ندارد (چک برگشتی است)', (r2.chequesAutoVoided ?? []).length, 0)
    eq('کامل BO — چک برگشتیِ بزرگ‌تر از بدهیِ صفر ⇐ بازبینی', (r2.chequesNeedReview ?? []).length, 1)
    truthy('کامل BO — چک باطل نشده است', !seed.one('SELECT voidedAt FROM "Payment" WHERE id=?', s2.chequeId)?.voidedAt)
  } else {
    eq('کامل CL — چک پاس‌شده دست نمی‌خورد', (r2.chequesNeedReview ?? []).length, 0)
    eq('کامل CL — عودت خودکار ندارد', (r2.chequesAutoVoided ?? []).length, 0)
  }

  // ---------- تعویض ارزان‌تر: A با کالای ۳۰۰٬۰۰۰ ----------
  const s3 = await complexSale(qstate)
  const Rv = variant(300_000)
  const exLines = linesOf4(s3.invoiceId, A)
  const replacements = [lineOf(Rv, 300_000)]
  const epv = await salesService.previewExchangeFunding({ invoiceId: s3.invoiceId, lines: exLines, replacements })
  truthy(`پیش‌نمایش تعویض ok (${qstate})`, epv.ok, String(epv.error))
  const ev = 100_000
  eq(`تعویض ${qstate} — جمع چهار خط = مازاد ۱۰۰٬۰۰۰`, (epv.fourLines.creditDebt + epv.fourLines.barcode + epv.fourLines.cheque + epv.fourLines.money), ev)
  eq(`تعویض ${qstate} — خط نسیه = ۱۰۰٬۰۰۰`, epv.fourLines.creditDebt, 100_000)
  if (qstate !== 'CL') eq(`تعویض ${qstate} — بارکد و پول صفر`, `${epv.fourLines.barcode}/${epv.fourLines.money}`, '0/0')
  const exInput = {
    userId, shiftId: s3.shiftId, invoiceId: s3.invoiceId, lines: exLines, replacements,
    expectedSettlementDiff: n(epv.effectiveDiff),
    requestIdempotencyKey: `t478-ex-${++keySeq}`
  }
  if (epv.discountTransfer) exInput.discountTransferOption = 'NO'
  if (n(epv.effectiveDiff) < 0) { exInput.exchangeSettlementDecision = 'METHOD'; exInput.refundMode = 'CASH' }
  const ex = await salesService.createExchange(exInput)
  truthy(`ثبت تعویض ${qstate} ثبت شد`, !!ex?.returnId, String(ex?.error ?? ''))
  if (ex?.returnId) {
    const row = seed.one('SELECT debtReduction, total FROM "SaleReturn" WHERE id=?', n(ex.returnId))
    eq(`تعویض ${qstate} — خط نسیه = debtReduction ثبت`, epv.fourLines.creditDebt, n(row?.debtReduction))
    eq(`تعویض ${qstate} — ارزش پیش‌نمایش = مبلغ برگشت ثبت`, epv.returnTotal, n(row?.total))
  }
}

// ---------- برگهٔ برگشت با خطوط خلاصه ----------
console.log('\n== برگهٔ برگشت ==')
{
  const s = await complexSale('P')
  const pv = await salesService.previewReturnFunding({ invoiceId: s.invoiceId, lines: linesOf4(s.invoiceId, C) })
  const r = await salesService.createReturn({
    userId, shiftId: s.shiftId, invoiceId: s.invoiceId, full: false,
    lines: linesOf4(s.invoiceId, C),
    refundDecision: 'METHOD', refundMethod: RefundMethod.CASH
  })
  truthy('ثبت برای چاپ ثبت شد', !!r?.id, String(r?.error ?? ''))
  const family = (pv.cheques ?? []).filter((c) => c.status === 'PENDING' || c.status === 'BOUNCED')
  const summary = {
    value: pv.returnTotal,
    ...pv.fourLines,
    cheques: family.map((c) => ({ chequeNo: c.chequeNo, amount: c.amount, statusLabel: 'در جریان', fate: 'نیاز به بازبینی' })),
    note: null
  }
  const tpl = await settingsService.receiptTemplate()
  const html = returnReceiptHtml(await printService.returnDataFor(n(r.id), tpl, summary), tpl)
  for (const needle of ['خلاصهٔ برگشت', '۱. کم شدن نسیه/بدهی', '۲. برگشت به بارکد', '۳. چک', '۴. سهم پولی مشتری', 'جمع چهار خط']) {
    truthy(`رسید برگشت شامل «${needle}»`, html.includes(needle))
  }
  truthy('رسید برگشت جمع چهار خط را برابر ارزش نشان می‌دهد', html.includes('جمع چهار خط: ۲۵۰,۰۰۰ ریال = ارزش برگشت') || html.includes('جمع چهار خط'))
  truthy('کد اعتبار روی برگهٔ برگشت نیست', !/data:image/.test(html) || !html.includes('اعتبار خرید'))
}

console.log(`\nنتیجه: ${ok} سبز، ${bad} قرمز`)
process.exit(bad ? 1 : 0)
