/**
 * پروب موقت — فاکتور مخلوط بارکد + نسیه: آیا شرط «سهم نقدی صفر» بارکد را خراب می‌کند؟ (فقط بررسی)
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
const cashMethod = seed.insert('PaymentMethod', { key: 'DC-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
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


async function mixedInvoice({ barcode = 1_000_000, cash = 0, lines = [1_000_000, 1_000_000] }) {
  const credits = []
  if (barcode > 0) {
    const issued = await storeCreditService.issueManual({
      amount: barcode, multiUse: false, maxUses: 1, carryRemainder: true, days: 30, userId,
      managerPassword: DEFAULT_MANAGER_PASSWORD
    })
    credits.push({ code: seed.one('SELECT code FROM "StoreCredit" WHERE id=?', issued.id).code, requestedAmount: barcode })
  }
  const payments = cash > 0 ? [{ methodId: cashMethod, amount: cash, destination: 'CASH' }] : []
  const inv = await salesService.create({
    userId, shiftId, lines: lines.map((p) => line(variant(p), p)), payments, debtor,
    ...(credits.length ? { storeCredits: credits } : {})
  })
  console.log(`  [mixed] grand=${n(inv.grandTotal)} paid=${n(inv.paidTotal)} storeCredit=${n(inv.storeCreditApplied)}`)
  return inv
}

const scenarios = [
  ['M1 بارکد+نسیه، برگشت کامل با نقد', { barcode: 1_000_000 }, [0, 1], 'CASH'],
  ['M2 بارکد+نسیه، برگشت کامل با بارکد', { barcode: 1_000_000 }, [0, 1], 'STORE_CREDIT'],
  ['M3 بارکد+نسیه، برگشت کامل با کارت‌به‌کارت', { barcode: 1_000_000 }, [0, 1], 'CARD_TO_CARD'],
  ['M4 بارکد+نسیه، برگشت کامل با بدون بازپرداخت', { barcode: 1_000_000 }, [0, 1], 'NONE'],
  ['M5 بارکد+نسیه، برگشت یک قلم با بارکد', { barcode: 1_000_000 }, [0], 'STORE_CREDIT'],
  ['M6 بارکد+نقد+نسیه، برگشت کامل با نقد', { barcode: 1_000_000, cash: 500_000 }, [0, 1], 'CASH'],
  ['M7 بارکد+نقد+نسیه، برگشت کامل با بارکد', { barcode: 1_000_000, cash: 500_000 }, [0, 1], 'STORE_CREDIT'],
]
for (const [label, opts, idxs, method] of scenarios) {
  const inv = await mixedInvoice(opts)
  const its = itemsOf(inv.id)
  const before = cashOut()
  let res, error = ''
  try {
    res = await salesService.createReturn({
      userId, shiftId, invoiceId: inv.id, full: idxs.length === its.length,
      lines: idxs.map((i) => ({ saleItemId: its[i].id, qty: 1 })),
      refundMethod: method, refundAmount: null, refundDecision: 'METHOD',
      refundReason: 'آزمون زیاد', refundReasonNote: 'آزمون زیاد'
    })
  } catch (e) { error = String(e?.message ?? e).split('\n')[0].slice(0, 120) }
  if (error) { console.log(JSON.stringify({ label, requested: method, error, cashOut: cashOut() - before, debtAfter: await debtOf(inv.id) })); continue }
  console.log(JSON.stringify({
    label, requested: method, storedMethod: res.refundMethod, refundAmount: n(res.refundAmount),
    cashOut: cashOut() - before, sourceCreditRestored: n(res.sourceCreditRestoredAmount ?? 0),
    barcodesIssued: barcodesOf(res.id), debtAfter: await debtOf(inv.id)
  }))
}
