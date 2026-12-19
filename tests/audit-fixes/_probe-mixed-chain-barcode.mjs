/**
 * پروب موقت — زنجیرهٔ کامل بارکد با فاکتور چندقلمی ترکیبی (فقط بررسی؛ کد تولید تغییر نمی‌کند)
 *
 * گام ۱: فاکتور I1 (سه قلم، ۳۰۰٬۰۰۰): بارکد C1 = ۶۰٬۰۰۰ (کامل مصرف)، نقد ۱۰۰٬۰۰۰، کارتخان ۱۴۰٬۰۰۰
 * گام ۲: برگشت یک قلم (P1 = ۱۵۰٬۰۰۰) با روش «بارکد اعتباری»
 *        انتظار: بارکد جانشین برای سهم C1 (چاپ‌پذیر) + بارکد جدید برای سهم پولی (N1)
 * گام ۳: فاکتور I2 فقط با بارکدهای گام ۲ (N1 و جانشین C1)، سهم نقدی صفر
 * گام ۴: برگشت کامل I2 با «بارکد اعتباری» → انتظار دو جانشین
 * گام ۵: فاکتور I3 مشابه با بارکدهای گام ۴؛ برگشت کامل با «نقد» (سیستم چه می‌کند؟)
 *
 * Run: node --import ./test/harness/register.mjs tests/audit-fixes/_probe-mixed-chain-barcode.mjs
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-mixed-chain-probe-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'isolated.db')
register('./support/s129-hooks.mjs', import.meta.url)

const mock = await import('./support/s129-electron-mock.mjs')
const handlers = new Map()
mock.ipcMain.handle = (channel, fn) => handlers.set(channel, fn)
mock.BrowserWindow.fromWebContents = () => ({ isDestroyed: () => false })
const sender = { id: 91003, isDestroyed: () => false, once: () => {} }

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { registerIpcHandlers } = await import('../../src/main/ipc/index.ts')
const { notePanelUnlocked } = await import('../../src/main/services/panelSession.ts')
const { IPC } = await import('../../src/shared/ipc.ts')
const { PANEL_KEYS } = await import('../../src/shared/panels.ts')
const { DEFAULT_MANAGER_PASSWORD, DEFAULT_RECEIPT_TEMPLATE, SETTING_KEYS } = await import('../../src/shared/receipt.ts')
const { DEFAULT_CREDIT_SETTINGS } = await import('../../src/shared/credit.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('probe-chain')
const cash = seed.insert('PaymentMethod', { key: 'MC-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'MC-CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
const category = seed.category('mixed-chain')
seed.setting(SETTING_KEYS.receiptTemplate, { ...DEFAULT_RECEIPT_TEMPLATE, printerName: 'Axiom', printMethod: 'CHROMIUM' })
seed.creditSettings(DEFAULT_CREDIT_SETTINGS)
seed.setting(SETTING_KEYS.creditCertificatePrinter, { printerName: 'Axiom' })
mock.state.printers = [
  { name: 'Microsoft Print to PDF', displayName: 'Microsoft Print to PDF', isDefault: true },
  { name: 'Axiom', displayName: 'Axiom', isDefault: false }
]
registerIpcHandlers()
const invoke = (channel, payload) => {
  const fn = handlers.get(channel)
  assert.ok(fn, `handler for ${channel}`)
  return fn({ sender }, payload)
}
const shiftId = seed.insert('Shift', { name: 'mixed', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now() - 3600_000, userId })

const n = (x) => Number(x ?? 0)
let seq = 0
function variant(price) {
  const product = seed.product(`MC-${++seq}`, category)
  const id = seed.variant(product, `MC-${seq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=?, salePrice=? WHERE id=?').run(50, price, id)
  return { id, price }
}
const line = (v) => ({ variantId: v.id, qty: 1, unitPrice: v.price, discount: 0, tax: 0 })
const raw = (id) => seed.one('SELECT id,code,amount,usedAmount,status,returnId,printCount FROM "StoreCredit" WHERE id=?', id)
const itemsOf = (invoiceId) => seed.rows('SELECT id,variantId,lineTotal FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', invoiceId)
const creditsWithReturn = (returnId) => seed.rows('SELECT id,code,amount,usedAmount,status,returnId FROM "StoreCredit" WHERE returnId=? ORDER BY id', returnId)
const show = (label, obj) => console.log(`${label}: ${JSON.stringify(obj)}`)
async function issue(amount) {
  const issued = await storeCreditService.issueManual({
    amount, multiUse: false, maxUses: 1, carryRemainder: true, days: 30, userId,
    managerPassword: DEFAULT_MANAGER_PASSWORD
  })
  return { id: n(issued.id), code: raw(issued.id).code }
}
async function printCredit(id, label) {
  notePanelUnlocked(PANEL_KEYS.salesReturn, 'PANEL', sender.id)
  try {
    const res = await invoke(IPC.creditDeliveryPrint, { id, copies: 1 })
    console.log(`  چاپ ${label} (#${id}): پذیرفته شد=${res?.ok !== false}`)
    return true
  } catch (e) {
    console.log(`  چاپ ${label} (#${id}): رد شد — ${String(e?.message ?? e).split('\n')[0].slice(0, 120)}`)
    return false
  }
}

// ---------- گام ۱: فروش چندقلمی ترکیبی ----------
console.log('\n### گام ۱: فاکتور I1 (سه قلم، ۳۰۰٬۰۰۰) با بارکد ۶۰٬۰۰۰ + نقد ۱۰۰٬۰۰۰ + کارتخان ۱۴۰٬۰۰۰')
const P1 = variant(150_000), P2 = variant(100_000), P3 = variant(50_000)
const C1 = await issue(60_000)
const I1 = await salesService.create({
  userId, shiftId, lines: [line(P1), line(P2), line(P3)],
  storeCredits: [{ code: C1.code, requestedAmount: 60_000 }],
  payments: [
    { methodId: cash, amount: 100_000, destination: 'CASH' },
    { methodId: card, amount: 140_000, destination: 'CARD' }
  ],
  saleRequestIdempotencyKey: 'probe-mc-i1'
})
show('فاکتور I1', { id: n(I1.id), grandTotal: n(I1.grandTotal), paidTotal: n(I1.paidTotal), storeCreditApplied: n(I1.storeCreditApplied) })
const I1items = itemsOf(I1.id)
const P1line = I1items[0]
show('C1 بعد از فروش', raw(C1.id))

// ---------- گام ۲: برگشت یک قلم با بارکد اعتباری ----------
console.log('\n### گام ۲: برگشت P1 (۱۵۰٬۰۰۰) با «بارکد اعتباری»')
const ret1 = await salesService.createReturn({
  userId, shiftId, invoiceId: I1.id, full: false,
  lines: [{ saleItemId: P1line.id, qty: 1 }],
  refundMethod: 'STORE_CREDIT'
})
show('نتیجه برگشت', {
  returnId: n(ret1.id), refundMethod: ret1.refundMethod, refundAmount: n(ret1.refundAmount ?? 0),
  sourceCreditRestoredAmount: n(ret1.sourceCreditRestoredAmount ?? 0),
  newStoreCreditAmount: n(ret1.newStoreCreditAmount ?? 0),
  cashRefunded: n(ret1.cashRefunded ?? 0), cardRefunded: n(ret1.cardRefunded ?? 0)
})
const made1 = creditsWithReturn(ret1.id)
show('بارکدهای ساخته‌شده با این برگشت', made1)
show('C1 بعد از برگشت', raw(C1.id))
const S1 = made1.find((c) => n(c.amount) === 60_000)
const N1 = made1.find((c) => n(c.amount) !== 60_000)
assert.ok(S1 && N1, 'expected a successor for C1 (60k) and a new barcode for the money share')
assert.equal(raw(C1.id).status, 'USED', 'C1 remains burned')
console.log(`  جانشین C1: #${S1.id} (${S1.amount}) · بارکد جدید پولی: #${N1.id} (${N1.amount})`)
await printCredit(S1.id, 'جانشین C1')
await printCredit(N1.id, 'بارکد جدید پولی N1')

// ---------- گام ۳: فاکتور I2 فقط با بارکدهای گام ۲ ----------
console.log('\n### گام ۳: فاکتور I2 با N1 و جانشین C1، بدون نقد و کارت (سهم نقدی صفر)')
const Q1 = variant(N1.amount), Q2 = variant(S1.amount)
const I2 = await salesService.create({
  userId, shiftId, lines: [line(Q1), line(Q2)],
  storeCredits: [{ code: N1.code, requestedAmount: n(N1.amount) }, { code: S1.code, requestedAmount: n(S1.amount) }],
  payments: [],
  saleRequestIdempotencyKey: 'probe-mc-i2'
})
show('فاکتور I2', { id: n(I2.id), grandTotal: n(I2.grandTotal), paidTotal: n(I2.paidTotal), storeCreditApplied: n(I2.storeCreditApplied) })
const I2items = itemsOf(I2.id)

// ---------- گام ۴: برگشت کامل I2 با بارکد اعتباری ----------
console.log('\n### گام ۴: برگشت کامل I2 با «بارکد اعتباری»')
const ret2 = await salesService.createReturn({
  userId, shiftId, invoiceId: I2.id, full: true,
  lines: I2items.map((i) => ({ saleItemId: i.id, qty: 1 })),
  refundMethod: 'STORE_CREDIT'
})
show('نتیجه برگشت', {
  returnId: n(ret2.id), refundMethod: ret2.refundMethod, refundAmount: n(ret2.refundAmount ?? 0),
  sourceCreditRestoredAmount: n(ret2.sourceCreditRestoredAmount ?? 0), newStoreCreditAmount: n(ret2.newStoreCreditAmount ?? 0)
})
const made2 = creditsWithReturn(ret2.id)
show('بارکدهای ساخته‌شده با برگشت ۴', made2)
show('N1 و S1 بعد از برگشت ۴', [raw(N1.id), raw(S1.id)])
const sum2 = made2.reduce((s, c) => s + n(c.amount), 0)
console.log(`  جمع بارکدهای جانشین: ${sum2} (انتظار ${n(N1.amount) + n(S1.amount)})`)
assert.equal(sum2, n(N1.amount) + n(S1.amount), 'successors cover both barcodes exactly')
for (const c of made2) await printCredit(c.id, `جانشین برگشت ۴ (${c.amount})`)

// ---------- گام ۵: مثل گام ۳ و ۴، ولی روش «نقد» ----------
console.log('\n### گام ۵: I3 با جانشین‌های گام ۴، برگشت کامل با روش «نقد»')
const R1 = variant(made2[0].amount), R2 = variant(made2[1].amount)
const I3 = await salesService.create({
  userId, shiftId, lines: [line(R1), line(R2)],
  storeCredits: made2.map((c) => ({ code: c.code, requestedAmount: n(c.amount) })),
  payments: [],
  saleRequestIdempotencyKey: 'probe-mc-i3'
})
const I3items = itemsOf(I3.id)
const cashBefore = seed.one(`SELECT COALESCE(SUM(amount),0) s FROM "CashMovement" WHERE type IN ('RETURN_REFUND','EXCHANGE_REFUND')`).s
const ret3 = await salesService.createReturn({
  userId, shiftId, invoiceId: I3.id, full: true,
  lines: I3items.map((i) => ({ saleItemId: i.id, qty: 1 })),
  refundMethod: 'CASH', refundAmount: 0
})
const cashAfter = seed.one(`SELECT COALESCE(SUM(amount),0) s FROM "CashMovement" WHERE type IN ('RETURN_REFUND','EXCHANGE_REFUND')`).s
show('نتیجه برگشت با «نقد»', {
  returnId: n(ret3.id), requestedMethod: 'CASH', storedRefundMethod: ret3.refundMethod,
  refundAmount: n(ret3.refundAmount ?? 0), sourceCreditRestoredAmount: n(ret3.sourceCreditRestoredAmount ?? 0),
  cashMovementAdded: n(cashAfter) - n(cashBefore)
})
const made3 = creditsWithReturn(ret3.id)
show('بارکدهای ساخته‌شده با برگشت ۵', made3.map((c) => ({ id: n(c.id), amount: n(c.amount) })))

console.log('\ndone')
