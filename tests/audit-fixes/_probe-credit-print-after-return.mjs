/**
 * پروب موقت — آیا بارکد اعتباری که مشتری بعد از برگشت باید داشته باشد،
 * در فهرست «چاپ گواهی» صفحه برگشت هست؟ و آیا چاپ آن از همان صفحه ممکن است؟
 *
 * سناریوها (فقط برای بررسی؛ کد تولید تغییر نمی‌کند):
 *   S1  فاکتور کاملاً بارکدی (یک بارکد کامل مصرف‌شده) → برگشت کامل با نقد
 *   S2  فاکتور کاملاً بارکدی از دو بارکد: A کامل مصرف، B نیمه مصرف (زنده)
 *       → برگشت کامل با نقد
 *   S3  مثل S2 ولی بارکد زنده B قبلاً یک‌بار چاپ شده (printCount=1)
 *
 * هر سناریو سه چیز را ثبت می‌کند:
 *   - بارکدهای ساخته‌شده با returnId همین برگشت (همان فهرستی که صفحه برگشت می‌خواند)
 *   - وضعیت و مانده‌ی بارکدهای منبع بعد از برگشت
 *   - آیا creditDeliveryPrint برای بارکد زنده (بدون صدور جدید) پذیرفته می‌شود
 *
 * Run: node --import ./test/harness/register.mjs tests/audit-fixes/_probe-credit-print-after-return.mjs
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-credit-print-probe-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'isolated.db')
register('./support/s129-hooks.mjs', import.meta.url)

const mock = await import('./support/s129-electron-mock.mjs')
const handlers = new Map()
mock.ipcMain.handle = (channel, fn) => handlers.set(channel, fn)
mock.BrowserWindow.fromWebContents = () => ({ isDestroyed: () => false })
const sender = { id: 91002, isDestroyed: () => false, once: () => {} }

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { registerIpcHandlers } = await import('../../src/main/ipc/index.ts')
const { IPC } = await import('../../src/shared/ipc.ts')
const { PANEL_KEYS } = await import('../../src/shared/panels.ts')
const { notePanelUnlocked } = await import('../../src/main/services/panelSession.ts')
const { DEFAULT_MANAGER_PASSWORD, DEFAULT_RECEIPT_TEMPLATE, SETTING_KEYS } = await import('../../src/shared/receipt.ts')
const { DEFAULT_CREDIT_SETTINGS } = await import('../../src/shared/credit.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('probe-print')
const cash = seed.insert('PaymentMethod', { key: 'PP-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const category = seed.category('probe-print')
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
const shiftId = seed.insert('Shift', { name: 'probe', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now() - 3600_000, userId })

const n = (x) => Number(x ?? 0)
let variantSeq = 0
function variant(price) {
  const product = seed.product(`PP-${++variantSeq}`, category)
  const id = seed.variant(product, `PP-${variantSeq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=?, salePrice=? WHERE id=?').run(50, price, id)
  return { id, price }
}
const line = (v) => ({ variantId: v.id, qty: 1, unitPrice: v.price, discount: 0, tax: 0 })
const raw = (id) => seed.one('SELECT id,code,amount,usedAmount,status,returnId,printCount FROM "StoreCredit" WHERE id=?', id)
async function issue(amount, label) {
  const issued = await storeCreditService.issueManual({
    amount, multiUse: false, maxUses: 1, carryRemainder: true, days: 30, userId,
    managerPassword: DEFAULT_MANAGER_PASSWORD
  })
  return { id: n(issued.id), code: raw(issued.id).code, label }
}
const out = (label, obj) => console.log(`  ${label}: ${JSON.stringify(obj)}`)

async function scenario(name, { codes, price, prePrint = [], markPrintedLabels = [], method = 'STORE_CREDIT' }) {
  console.log(`\n=== ${name} ===`)
  const v = variant(price)
  const creditRows = []
  for (const c of codes) creditRows.push({ ...(await issue(c.amount, c.label)), spend: c.spend })
  for (const c of creditRows) if (markPrintedLabels.includes(c.label)) sql.prepare('UPDATE "StoreCredit" SET printCount=1 WHERE id=?').run(c.id)
  for (const id of prePrint) {
    const res = await invoke(IPC.creditDeliveryPrint, { id })
    out(`پیش‌چاپ بارکد ${id}`, { ok: res?.ok ?? true })
  }
  // فروش: هر بارکد به مقدار spend
  const sale = await salesService.create({
    userId, shiftId, lines: [line(v)], payments: [],
    storeCredits: creditRows.map((c) => ({ code: c.code, requestedAmount: c.spend })),
    saleRequestIdempotencyKey: `probe-${name}`.padEnd(8, 'x').slice(0, 160)
  })
  const items = seed.rows('SELECT id,qty FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', sale.id)
  out('فاکتور', { invoiceId: n(sale.id), storeCreditApplied: n(sale.storeCreditApplied), paidTotal: n(sale.paidTotal ?? 0) })
  const before = creditRows.map((c) => ({ label: c.label, ...raw(c.id) }))
  out('منابع قبل از برگشت', before.map((r) => ({ label: r.label, status: r.status, used: n(r.usedAmount), amount: n(r.amount), printCount: n(r.printCount) })))

  const ret = await salesService.createReturn({
    userId, shiftId, invoiceId: sale.id, full: true,
    lines: items.map((i) => ({ saleItemId: i.id, qty: i.qty })),
    refundMethod: method
  })
  out('برگشت', { returnId: n(ret.id), refundMethod: ret.refundMethod, refundAmount: n(ret.refundAmount ?? 0), sourceCreditRestoredAmount: n(ret.sourceCreditRestoredAmount ?? 0) })

  // همان فیلتری که صفحه برگشت استفاده می‌کند: handoffCredits = returnId همین برگشت
  const handoff = seed.rows('SELECT id,code,status,amount,usedAmount,returnId FROM "StoreCredit" WHERE returnId=? ORDER BY id', ret.id)
  const printable = handoff.filter((r) => r.status === 'ACTIVE' || r.status === 'DRAFT')
  out('فهرست صفحه برگشت (returnId = همین برگشت)', handoff.map((r) => ({ id: n(r.id), status: r.status, amount: n(r.amount) })))
  out('قابل چاپ در صفحه برگشت (ACTIVE/DRAFT)', printable.map((r) => n(r.id)))

  const after = creditRows.map((c) => ({ label: c.label, ...raw(c.id) }))
  out('منابع بعد از برگشت', after.map((r) => ({ id: n(r.id), label: r.label, status: r.status, used: n(r.usedAmount), amount: n(r.amount), returnId: r.returnId, printCount: n(r.printCount) })))

  for (const r of printable) {
    notePanelUnlocked(PANEL_KEYS.salesReturn, 'PANEL', sender.id)
    let verdict
    try {
      const res = await invoke(IPC.creditDeliveryPrint, { id: n(r.id), copies: 1 })
      verdict = { accepted: res?.ok !== false }
    } catch (e) {
      verdict = { accepted: false, error: String(e?.message ?? e).split('\n')[0].slice(0, 160) }
    }
    out(`تلاش چاپ جانشین ${n(r.id)} از صفحه برگشت`, verdict)
  }
  // هر بارکد زنده‌ای که مشتری هنوز دارد: آیا چاپ آن (بدون صدور جدید) پذیرفته می‌شود؟
  for (const r of after.filter((x) => x.status === 'ACTIVE' || x.status === 'PARTIALLY_USED')) {
    let verdict
    // فروشنده در صفحه برگشت است: قفل بخش برگشت باز است (همان حالت واقعی صفحه)
    notePanelUnlocked(PANEL_KEYS.salesReturn, 'PANEL', sender.id)
    try {
      const res = await invoke(IPC.creditDeliveryPrint, { id: n(r.id), copies: 1 })
      verdict = { accepted: res?.ok !== false }
    } catch (e) {
      verdict = { accepted: false, error: String(e?.message ?? e).split('\n')[0].slice(0, 160) }
    }
    out(`تلاش چاپ بارکد زنده ${r.label} (printCount=${n(r.printCount)})`, verdict)
  }
  // ledger: کل بارکدهای گرفته‌شده در این سناریو (برای خواندن)
  return { ret, handoff, printable }
}

await scenario('S1 تک‌بارکد کامل', { codes: [{ amount: 100_000, label: 'A', spend: 100_000 }], price: 100_000 })
await scenario('S2 دو بارکد: A کامل، B نیمه', {
  codes: [{ amount: 60_000, label: 'A', spend: 60_000 }, { amount: 100_000, label: 'B', spend: 40_000 }],
  price: 100_000
})
await scenario('S4 مثل S2 با روش بارکد اعتباری', {
  codes: [{ amount: 60_000, label: 'A', spend: 60_000 }, { amount: 100_000, label: 'B', spend: 40_000 }],
  price: 100_000,
  method: 'STORE_CREDIT'
})
await scenario('S3 مثل S2 با B چاپ‌شده قبلی', {
  codes: [{ amount: 60_000, label: 'A', spend: 60_000 }, { amount: 100_000, label: 'B', spend: 40_000 }],
  price: 100_000,
  markPrintedLabels: ['B']
})
console.log('\ndone')
