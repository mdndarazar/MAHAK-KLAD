/**
 * دفتر آزمون ۴-۷۸ — «چاپ و تاریخچه و ابزارِ مرحله» (حالتهای P):
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-78-print-history-tool.mjs
 *
 *  - چاپ با خلاصه: بلوک «خلاصهٔ برگشت» + ردیف چک با وضعیت/سرنوشت + یادداشتِ
 *    «چک به حساب مدیر» + جمعِ برابر؛ بدون کد اعتبار.
 *  - چاپِ تاریخچه (بدون summary): همان برگه بدون بلوک خلاصه — شکافِ شناخته‌شده.
 *  - ابزارِ مرحله: عودتِ چک = `deletePayment` با دلیل دقیق «عودت به مشتری»
 *    (بی‌رمز برای چک در جریان) ⇒ `Payment.voidReason` + ردیفِ ممیزی + پیش‌نمایشِ
 *    تازه بدون آن چک.
 *  - تاریخچه: `returnList` همان سندِ برگشت را با مبلغ/بازپرداخت/قلم‌ها برمی‌گرداند.
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-4-78-print-'))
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

const userId = seed.user('فروشنده ۴-۷۸ چاپ')
const cashM = seed.insert('PaymentMethod', { key: 'T478P-CASH', label: 'نقد', kind: 'CASH', isActive: 1, sortOrder: 1 })
const cardM = seed.insert('PaymentMethod', { key: 'T478P-CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
seed.insert('PaymentMethod', { key: CHEQUE_METHOD_KEY, label: 'چک', kind: 'CUSTOM', isActive: 0, sortOrder: 90 })
const cat = seed.category('چک و نسیه ۴-۷۸ چاپ')
seed.creditSettings(DEFAULT_CREDIT_SETTINGS)
seed.setting(SETTING_KEYS.receiptTemplate, { ...DEFAULT_RECEIPT_TEMPLATE })
const today = toJalaliDate(new Date())
const dueJalali = toJalaliDate(new Date(Date.now() + 30 * 86400000))
const DEBTOR = { firstName: 'رضا', lastName: 'چکی', phone: '09121234567', nationalId: null }

let vseq = 0
let keySeq = 0
let chequeSeq = 0
const variant = (price) => {
  const product = seed.product(`کالای ۴-۷۸-چاپ-${++vseq}`, cat)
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
const linesOf4 = (invoiceId, v) => [{ saleItemId: n(itemFor(invoiceId, v).id), qty: 1 }]

/** فروش پیچیدهٔ مالک با چک در جریان (P). */
async function complexSale() {
  const shiftId = seed.insert('Shift', { name: 'صبح ۴-۷۸ چاپ', number: 7900 + (++keySeq), dayJalali: today, openedAt: Date.now() - 5000, userId })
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
    saleRequestIdempotencyKey: `t478p-sale-${++keySeq}`
  })
  const invoiceId = n(s.id)
  await salesService.addPayment({ invoiceId, kind: 'CASH', amount: 250_000, methodId: cardM, destination: 'CARD', userId })
  const q = await salesService.addPayment({ invoiceId, kind: 'CHEQUE', amount: 300_000, chequeNo: `T478P-${++chequeSeq}`, bankName: 'ملت', dueDateJalali: dueJalali, userId })
  return { invoiceId, shiftId, chequeId: n(q.payment?.id) }
}

// ---------- ۱) چاپ با خلاصه و بدون خلاصه ----------
{
  const s1 = await complexSale()
  const pv = await salesService.previewReturnFunding({ invoiceId: s1.invoiceId, lines: linesOf4(s1.invoiceId, C) })
  truthy('پیش‌نمایش ok', pv.ok, String(pv.error))
  eq('چک در پیش‌نمایش', (pv.cheques ?? []).length, 1)
  truthy('چک نیاز به بازبینی دارد', (pv.projection?.needReviewIds ?? []).includes(s1.chequeId))

  const r = await salesService.createReturn({
    userId, shiftId: s1.shiftId, invoiceId: s1.invoiceId, full: false,
    lines: linesOf4(s1.invoiceId, C),
    refundDecision: 'METHOD', refundMethod: RefundMethod.CASH
  })
  truthy('ثبت جزئی', !!r?.id, String(r?.error ?? ''))

  const tpl = await settingsService.receiptTemplate()
  const summary = {
    value: n(pv.returnTotal),
    ...pv.fourLines,
    cheques: (pv.cheques ?? []).map((c) => ({
      chequeNo: c.chequeNo,
      amount: n(c.amount),
      statusLabel: c.status === 'PENDING' ? 'در جریان' : c.status === 'CLEARED' ? 'پاس شد' : 'برگشت خورد',
      fate: (pv.projection?.needReviewIds ?? []).includes(c.id) ? 'نیاز به بازبینی'
        : (pv.projection?.autoVoidIds ?? []).includes(c.id) ? 'عودت خودکار' : 'دست نمی‌خورد'
    })),
    note: '۳۰۰٬۰۰۰ ریال از این پول با چک به حساب مدیر رفته بود؛ می‌توانید «کارت‌به‌کارت توسط مدیر» را بزنید.'
  }
  const withSummary = returnReceiptHtml(await printService.returnDataFor(n(r.id), tpl, summary), tpl)
  truthy('چاپ با خلاصه — بلوک خلاصه', withSummary.includes('خلاصهٔ برگشت'))
  truthy('خط ۱', withSummary.includes('۱. کم شدن نسیه/بدهی'))
  truthy('خط ۲', withSummary.includes('۲. برگشت به بارکد'))
  truthy('خط ۳', withSummary.includes('۳. چک'))
  truthy('وضعیت و سرنوشت چک', withSummary.includes('در جریان — نیاز به بازبینی'))
  truthy('خط ۴', withSummary.includes('۴. سهم پولی مشتری'))
  truthy('جمع برابر', withSummary.includes('جمع چهار خط: ۲۵۰٬۰۰۰ ریال = ارزش برگشت'))
  truthy('یادداشت چکِ مدیر', withSummary.includes('کارت‌به‌کارت توسط مدیر'))
  truthy('کد اعتبار روی برگه نیست', !withSummary.includes('اعتبارهای صادرشده از این برگشت'))

  const withoutSummary = returnReceiptHtml(await printService.returnDataFor(n(r.id), tpl), tpl)
  truthy('بازچاپِ تاریخچه بلوک خلاصه ندارد', !withoutSummary.includes('خلاصهٔ برگشت'))
  truthy('ولی خودِ رسید هست', withoutSummary.includes('رسید برگشت از فروش'))
  truthy('مبلغ برگشت روی رسید', withoutSummary.includes('۲۵۰٬۰۰۰'))
}

// ---------- ۲) ابزارِ مرحله: عودت چک ----------
{
  const s1 = await complexSale()
  const before = await salesService.previewReturnFunding({ invoiceId: s1.invoiceId, lines: linesOf4(s1.invoiceId, C) })
  truthy('پیش‌نمایش اولیه چکِ نیازمند بازبینی', (before.projection?.needReviewIds ?? []).includes(s1.chequeId))

  // بند ۴-۷۹: ابطال چک در جریان رمز پنل نسیه می‌خواهد
  const del = await salesService.deletePayment({ id: s1.chequeId, reason: 'عودت به مشتری', userId, managerPassword: PW })
  truthy('حذف انجام شد', del != null, String(del?.error ?? ''))
  const row = seed.one('SELECT "voidedAt", "voidReason" FROM "Payment" WHERE id=?', s1.chequeId)
  truthy('چک باطل شد', row?.voidedAt != null)
  truthy(`دلیل = «عودت به مشتری» (${row?.voidReason})`, String(row?.voidReason ?? '').includes('عودت به مشتری'))
  const audited = seed.one(
    `SELECT id FROM "AuditLog" WHERE action='SALE_PAYMENT_DELETE' AND "entityId"=? ORDER BY id DESC LIMIT 1`,
    s1.chequeId
  )
  truthy('ردیف ممیزی حذف پرداختی', audited != null)

  const after = await salesService.previewReturnFunding({ invoiceId: s1.invoiceId, lines: linesOf4(s1.invoiceId, C) })
  truthy('پیش‌نمایش تازه ok', after.ok, String(after.error))
  eq('چکِ باطل‌شده از خانواده رفت', (after.cheques ?? []).length, 0)
  eq('نیاز به بازبینی صفر شد', (after.projection?.needReviewIds ?? []).length, 0)
  eq('بدهی دست‌نخورده می‌ماند', after.debtBefore, 400_000)
}

// ---------- ۳) تاریخچه: returnList ----------
{
  const s1 = await complexSale()
  const r = await salesService.createReturn({
    userId, shiftId: s1.shiftId, invoiceId: s1.invoiceId, full: false,
    lines: linesOf4(s1.invoiceId, C),
    refundDecision: 'METHOD', refundMethod: RefundMethod.CASH
  })
  truthy('ثبت', !!r?.id)
  const list = await salesService.returnList({})
  const row = [...list].find((x) => n(x.id) === n(r.id))
  truthy('ردیف در تاریخچه', row != null)
  eq('مبلغ برگشت', n(row?.total), n(r.total))
  eq('سهم پولیِ این برگشت صفر ⇒ بازپرداخت NONE', String(row?.refundMethod ?? ''), 'NONE')
  eq('بازپرداخت پولی = سهم پولی (اینجا صفر)', n(row?.refundAmount), 0)
  truthy('تاریخ ثبت', String(row?.returnedAtJalali ?? '').length > 0)
  truthy('قلم‌های ردیف', (row?.items ?? []).length >= 1)
}

console.log(`\nنتیجه: ${ok} سبز، ${bad} قرمز`)
if (bad) process.exit(1)
