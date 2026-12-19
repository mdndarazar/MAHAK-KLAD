/**
 * پروب موقت — فاکتورهای نسیه و چک با سهم نقدی صفر (فقط بررسی؛ کد تولید تغییر نمی‌کند)
 *
 * پرسش: وقتی سهم نقدی واقعی صفر است و فروشنده «بازپرداخت نقدی»، «کارتخان»،
 * «کارت‌به‌کارت مدیر» یا «بارکد» را انتخاب می‌کند، روش ذخیره‌شده چیست؟ پولی خارج می‌شود؟
 * درخواست کارت‌به‌کارت ساخته می‌شود؟ بارکد صادر می‌شود؟
 *
 * D1..D4  نسیه محض (هیچ پرداختی): نقد / کارتخان / کارت‌به‌کارت / بارکد
 * D5      نسیه با بخشی بارکد (۱٬۰۰۰٬۰۰۰ بارکد + ۱٬۰۰۰٬۰۰۰ بدهی): برگشت یک قلم با نقد
 * C1..C3  چک در جریان (PENDING): نقد / کارت‌به‌کارت / بارکد
 * C4      کنترل: چک پاس‌شده (CLEARED، مقصد نقد) → برگشت با نقد باید پول واقعی بدهد
 *
 * Run: node --import ./test/harness/register.mjs tests/audit-fixes/_probe-debt-cheque-zero-cash.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-debt-cheque-probe-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'isolated.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const { invoiceRemaining } = await import('../../src/main/services/invoiceDebt.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('probe-debt-cheque')
const cash = seed.insert('PaymentMethod', { key: 'DC-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const cheque = seed.insert('PaymentMethod', { key: 'DC-CHQ', label: 'چک', kind: 'CHEQUE', isActive: 1, sortOrder: 3 })
const category = seed.category('debt-cheque')
const today = toJalaliDate(new Date())
const shiftId = seed.insert('Shift', { name: 'dc', number: 1, dayJalali: today, openedAt: Date.now() - 3600_000, userId })
const debtor = { firstName: 'مشتری', lastName: 'آزمون', phone: '09120000000' }
const n = (x) => Number(x ?? 0)

let seq = 0
function variant(price) {
  const product = seed.product(`DC-${++seq}`, category)
  const id = seed.variant(product, `DC-${seq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=?, salePrice=? WHERE id=?').run(50, price, id)
  return id
}
const line = (variantId, unitPrice) => ({ variantId, qty: 1, unitPrice, discount: 0, tax: 0 })
const itemsOf = (invoiceId) => seed.rows('SELECT id,variantId,lineTotal FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', invoiceId)
const cashOut = () => n(seed.one(`SELECT COALESCE(SUM(amount),0) s FROM "CashMovement" WHERE type IN ('RETURN_REFUND','EXCHANGE_REFUND')`).s)
const cardTransfers = (returnId) => seed.count('CardTransferRequest', 'returnId=?', returnId)
const barcodesOf = (returnId) => seed.rows('SELECT id,amount FROM "StoreCredit" WHERE returnId=?', returnId).map((r) => n(r.amount))
const debtOf = async (invoiceId) => {
  const inv = seed.one('SELECT grandTotal,paidTotal FROM "SaleInvoice" WHERE id=?', invoiceId)
  const r = await invoiceRemaining(db, invoiceId, n(inv.grandTotal), n(inv.paidTotal))
  return Math.max(0, n(r.remaining))
}

const rows = []
async function run(label, { invoiceId, itemIndex, method, refundAmount, reason }) {
  const it = itemsOf(invoiceId)[itemIndex]
  const debtBefore = await debtOf(invoiceId)
  const before = cashOut()
  let res, error = ''
  try {
    res = await salesService.createReturn({
      userId, shiftId, invoiceId, full: false,
      lines: [{ saleItemId: it.id, qty: 1 }],
      refundMethod: method, refundAmount, refundDecision: 'METHOD',
      ...(reason ? { refundReason: reason, refundReasonNote: reason } : {})
    })
  } catch (e) {
    error = String(e?.message ?? e).split('\n')[0].slice(0, 110)
  }
  const after = cashOut()
  if (error) {
    rows.push({ label, requested: method, result: 'ردِ مرتب', detail: error, cashOut: after - before, debtBefore })
    return
  }
  rows.push({
    label,
    requested: method,
    debtBefore,
    storedMethod: res.refundMethod,
    cashOut: after - before,
    cardTransferRequests: cardTransfers(res.id),
    sourceCreditRestored: n(res.sourceCreditRestoredAmount ?? 0),
    barcodesIssued: barcodesOf(res.id),
    debtAfter: await debtOf(invoiceId)
  })
}

// ---- نسیه محض: دو قلم ۱٬۰۰۰٬۰۰۰، بدون پرداخت ----
function pureDebtInvoice() {
  return salesService.create({
    userId, shiftId, lines: [line(variant(1_000_000), 1_000_000), line(variant(1_000_000), 1_000_000)],
    payments: [], debtor
  })
}
for (const [label, method] of [['D1 نسیه+نقد', 'CASH'], ['D2 نسیه+کارتخان', 'CARD'], ['D3 نسیه+کارت‌به‌کارت', 'CARD_TO_CARD'], ['D4 نسیه+بارکد', 'STORE_CREDIT']]) {
  const inv = await pureDebtInvoice()
  await run(label, { invoiceId: inv.id, itemIndex: 0, method, refundAmount: 1_000_000, reason: 'آزمون زیاد' })
}

// ---- نسیه با بخشی بارکد: ۲٬۰۰۰٬۰۰۰ = بارکد ۱٬۰۰۰٬۰۰۰ + بدهی ۱٬۰۰۰٬۰۰۰ ----
{
  const issued = await storeCreditService.issueManual({
    amount: 1_000_000, multiUse: false, maxUses: 1, carryRemainder: true, days: 30, userId,
    managerPassword: DEFAULT_MANAGER_PASSWORD
  })
  const code = seed.one('SELECT code FROM "StoreCredit" WHERE id=?', issued.id).code
  const inv = await salesService.create({
    userId, shiftId, lines: [line(variant(1_000_000), 1_000_000), line(variant(1_000_000), 1_000_000)],
    payments: [], debtor, storeCredits: [{ code, requestedAmount: 1_000_000 }]
  })
  console.log(`  [D5] storeCreditApplied=${n(inv.storeCreditApplied)} paidTotal=${n(inv.paidTotal)}`)
  await run('D5 نسیه+بخشی بارکد، برگشت یک قلم با نقد', { invoiceId: inv.id, itemIndex: 0, method: 'CASH', refundAmount: 1_000_000, reason: 'آزمون زیاد' })
}

// ---- چک در جریان: دو قلم ۱٬۰۰۰٬۰۰۰، چک ۲٬۰۰۰٬۰۰۰ (PENDING) ----
async function pendingChequeInvoice() {
  const inv = await salesService.create({
    userId, shiftId, lines: [line(variant(1_000_000), 1_000_000), line(variant(1_000_000), 1_000_000)],
    payments: [], debtor
  })
  await salesService.addPayment({ invoiceId: inv.id, kind: 'CHEQUE', amount: 2_000_000, chequeNo: `DC-${inv.id}`, bankName: 'ملت', dueDateJalali: today, userId })
  return inv
}
for (const [label, method] of [['C1 چک در جریان+نقد', 'CASH'], ['C2 چک در جریان+کارت‌به‌کارت', 'CARD_TO_CARD'], ['C3 چک در جریان+بارکد', 'STORE_CREDIT']]) {
  const inv = await pendingChequeInvoice()
  await run(label, { invoiceId: inv.id, itemIndex: 0, method, refundAmount: 1_000_000, reason: 'آزمون زیاد' })
}

// ---- کنترل: چک پاس‌شده به نقد، سپس برگشت با نقد ----
{
  const inv = await pendingChequeInvoice()
  const chq = seed.one('SELECT id FROM "Payment" WHERE invoiceId=? AND kind=\'CHEQUE\'', inv.id)
  await salesService.setChequeStatus({ id: n(chq.id), status: 'CLEARED', clearedAtJalali: today, destination: 'MANAGER', userId, managerPassword: DEFAULT_MANAGER_PASSWORD })
  const paidNow = n(seed.one('SELECT paidTotal FROM "SaleInvoice" WHERE id=?', inv.id).paidTotal)
  console.log(`  [کنترل] پس از پاس‌شدن چک، paidTotal=${paidNow}`)
  await run('C4 کنترل: چک پاس‌شده+نقد', { invoiceId: inv.id, itemIndex: 0, method: 'CASH', refundAmount: 1_000_000, reason: 'آزمون زیاد' })
}

for (const r of rows) console.log(JSON.stringify(r))
console.log(`\nجمع خروج نقد در همه سناریوها: ${cashOut()}`)
void assert
