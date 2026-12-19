/**
 * آزمون — برگشت از بارکد ALL استخری (قدیمی‌ترین سوخته، جدیدتر زنده) و تأثیر آن بر عدد مرجع
 * و امکان دوبار مصرف.
 *
 * سناریو (مثال مشتری):
 *   • بارکد A: ۱۰۰٬۰۰۰، قبلاً کامل مصرف شده (سوخته).
 *   • بارکد B: ۱۰۰٬۰۰۰، ۶۰٬۰۰۰ آن در یک فاکتور مصرف شده؛ ۴۰٬۰۰۰ زنده مانده.
 *   • فاکتور: قلم X (۴۰٬۰۰۰ از B)، قلم Y (۲۰٬۰۰۰ از B)، قلم Z (۲۰٬۰۰۰ نقد).
 *   • برگشت قلم X با روش بارکد.
 *
 * بررسی‌ها:
 *   1) برگشت نقد خارج نمی‌کند و عدد مرجع رسمی (نقد + کارت − بازپرداخت کارت) تغییر نمی‌کند.
 *   2) پایستگی: مجموع مانده‌ی زنده‌ها دقیقاً ۴۰٬۰۰۰ بیشتر می‌شود.
 *   3) هر بارکد جدید یکتا است و چاپ‌پذیر است.
 *   4) جمع قابل مصرف دقیقاً همان مبلغ است؛ هر بارکد فقط یک بار و تا سقف مانده مصرف می‌شود.
 *   5) بارکدهای سوخته (A و هر کد مصرف‌شده) دوباره قابل مصرف نیستند.
 *   6) تصمیم مالک: ترتیب فعلی (قدیمی‌ترین سوخته) بماند. این فقط وقتی رخ می‌دهد که A و B در یک فاکتور باشند؛
 *      در آن حالت جانشین جدید به A صادر می‌شود و B زنده همان کد می‌ماند. در چیدمان جدا از هم، به B برمی‌گردد.
 *
 * Run: node --import ./test/harness/register.mjs tests/audit-fixes/fix-credit-barcode-refund-reference-and-double-spend.mjs
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-credit-refund-ref-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'isolated.db')
register('./support/s129-hooks.mjs', import.meta.url)

const mock = await import('./support/s129-electron-mock.mjs')
const handlers = new Map()
mock.ipcMain.handle = (channel, fn) => handlers.set(channel, fn)
mock.BrowserWindow.fromWebContents = () => ({ isDestroyed: () => false })
const sender = { id: 91009, isDestroyed: () => false, once: () => {} }

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { cashboxService } = await import('../../src/main/services/CashboxService.ts')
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
const userId = seed.user('credit-refund-ref')
const cashId = seed.insert('PaymentMethod', { key: 'CRR-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const categoryA = seed.category('credit-refund-ref-A')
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
const shiftId = seed.insert('Shift', { name: 'crr', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now() - 3600_000, userId })

const n = (x) => Number(x ?? 0)
let seq = 0
function variant(price) {
  const product = seed.product(`CRR-${++seq}`, categoryA.id ?? categoryA)
  const id = seed.variant(product, `CRR-${seq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=?, salePrice=? WHERE id=?').run(50, price, id)
  return { id, price }
}
const line = (v, qty = 1) => ({ variantId: v.id, qty, unitPrice: v.price, discount: 0, tax: 0 })
const credit = (id) => seed.one('SELECT id,code,amount,usedAmount,status,returnId,restrictScope FROM "StoreCredit" WHERE id=?', id)
const itemsOf = (invoiceId) => seed.rows('SELECT id,qty FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', invoiceId)
const cashOut = () => n(seed.one(`SELECT COALESCE(SUM(amount),0) s FROM "CashMovement" WHERE type IN ('RETURN_REFUND','EXCHANGE_REFUND')`).s)
const liveRemaining = () => seed.rows('SELECT amount,usedAmount FROM "StoreCredit"').reduce((t, x) => t + n(x.amount) - n(x.usedAmount), 0)
const refReference = async () => (await cashboxService.expectedPhysicalTotal({})).total
const log = []
const say = (label, obj) => { log.push([label, obj]); console.log(`  ${label}: ${JSON.stringify(obj)}`) }

async function issue(amount, label) {
  const issued = await storeCreditService.issueManual({
    amount, multiUse: false, maxUses: 1, carryRemainder: true, days: 30, userId,
    managerPassword: DEFAULT_MANAGER_PASSWORD, days: 30
  })
  const row = credit(issued.id)
  return { id: n(row.id), code: row.code, label, amount }
}

/** فروش؛ `credits` = [{code, spend}] و `cash` مبلغ نقد اختیاری. */
async function sell({ items, credits = [], cash = 0 }) {
  return salesService.create({
    userId, shiftId, lines: items.map((v) => line(v)), payments: cash > 0 ? [{ methodId: cashId, amount: cash, destination: 'CASH' }] : [],
    storeCredits: credits.map((c) => ({ code: c.code, requestedAmount: c.spend })),
    saleRequestIdempotencyKey: `crr-${++seq}-${Date.now()}`.slice(0, 160)
  })
}

async function expectRejected(promise, label) {
  let rejected = false
  try { await promise } catch { rejected = true }
  assert.ok(rejected, `${label} باید رد شود`)
  say(`رد شد (درست)`, label)
}

const allCodes = new Map()
function track(row) {
  assert.ok(!allCodes.has(row.code), `کد تکراری: ${row.code}`)
  allCodes.set(row.code, row)
}

async function printVerdict(id) {
  notePanelUnlocked(PANEL_KEYS.salesReturn, 'PANEL', sender.id)
  try {
    const res = await invoke(IPC.creditDeliveryPrint, { id, copies: 1 })
    return res?.ok !== false
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
console.log('۱) بارکد A (۱۰۰٬۰۰۰) کامل مصرف می‌شود')
const A = await issue(100_000, 'A')
const vA = variant(100_000)
const saleA = await sell({ items: [vA], credits: [{ code: A.code, spend: 100_000 }] })
assert.equal(n(credit(A.id).usedAmount), 100_000, 'A کامل مصرف شد')
track({ code: A.code })
say('A', { amount: 100_000, used: 100_000, status: credit(A.id).status })

console.log('۲) بارکد B (۱۰۰٬۰۰۰) زده می‌شود؛ فاکتور: X ۴۰٬۰۰۰ + Y ۲۰٬۰۰۰ از B + Z ۲۰٬۰۰۰ نقد')
const B = await issue(100_000, 'B')
track({ code: B.code })
const vX = variant(40_000)
const vY = variant(20_000)
const vZ = variant(20_000)
const sale = await sell({ items: [vX, vY, vZ], credits: [{ code: B.code, spend: 60_000 }], cash: 20_000 })
const bAfterSale = credit(B.id)
say('B بعد از فاکتور', { amount: n(bAfterSale.amount), used: n(bAfterSale.usedAmount) })
assert.equal(n(bAfterSale.usedAmount), 60_000, 'B باید ۶۰٬۰۰۰ مصرف شده باشد')

const refBefore = await refReference()
const cashBefore = cashOut()
const liveBefore = liveRemaining()
say('عدد مرجع قبل از برگشت', refBefore)

console.log('۳) برگشت قلم X (۴۰٬۰۰۰) با روش بارکد')
const its = itemsOf(sale.id)
const ret = await salesService.createReturn({
  userId, shiftId, invoiceId: sale.id, full: false,
  lines: [{ saleItemId: its[0].id, qty: 1 }],
  refundMethod: 'STORE_CREDIT', refundDecision: 'METHOD'
})
const succ = seed.rows('SELECT id,code,amount,usedAmount,status,note FROM "StoreCredit" WHERE returnId=? ORDER BY id', ret.id)
const bAfterRet = credit(B.id)
say('جانشین‌های این برگشت', succ.map((x) => ({ amount: n(x.amount), status: x.status })))
say('B بعد از برگشت', { amount: n(bAfterRet.amount), used: n(bAfterRet.usedAmount) })

const refAfter = await refReference()
say('عدد مرجع بعد از برگشت', refAfter)

// ---- بررسی ۱: نقد و عدد مرجع
assert.equal(cashOut() - cashBefore, 0, 'برگشت با بارکد نقد خارج نمی‌کند')
assert.equal(refAfter, refBefore, 'عدد مرجع رسمی نباید با برگشت بارکدی تغییر کند')
console.log('  ✔ نقد خارج نشد و عدد مرجع ثابت ماند')

// ---- بررسی ۲: پایستگی
assert.equal(liveRemaining() - liveBefore, 40_000, 'مجموع مانده‌ی زنده‌ها ۴۰٬۰۰۰ بیشتر شود')
console.log('  ✔ پایستگی: مجموع مانده‌ها ۴۰٬۰۰۰ بیشتر شد')

// ---- بررسی ۳: کدهای جدید یکتا و چاپ‌پذیر
for (const x of succ) {
  track({ code: x.code })
  assert.equal(await printVerdict(n(x.id)), true, `جانشین ${x.code} باید چاپ‌پذیر باشد`)
}
console.log(`  ✔ ${succ.length} جانشین جدید یکتا و چاپ‌پذیر`)

// ---- بررسی ۶: انتساب (گزارشی)
const bUsedDrop = n(bAfterSale.usedAmount) - n(bAfterRet.usedAmount)
console.log(`  [انتساب] مصرف B از ${n(bAfterSale.usedAmount)} به ${n(bAfterRet.usedAmount)} کم شد (کاهش ${bUsedDrop})؛ جانشین: ${succ.length}`)
assert.equal(bUsedDrop, 40_000, 'در این چیدمان ۴۰٬۰۰۰ به B برگشت')
assert.equal(succ.length, 0, 'در این چیدمان جانشین لازم نیست')

// ---------------------------------------------------------------------------
console.log('۴) مصرف کامل همه‌ی مانده‌ها؛ هر بارکد فقط تا سقف مانده، و جمع دقیقاً همان مبلغ')
const live = seed.rows('SELECT id,code,amount,usedAmount FROM "StoreCredit" ORDER BY id')
  .filter((x) => n(x.amount) - n(x.usedAmount) > 0)
const totalBefore = liveRemaining()
let spentTotal = 0
for (const x of live) {
  const remaining = n(x.amount) - n(x.usedAmount)
  const v = variant(remaining)
  await sell({ items: [v], credits: [{ code: x.code, spend: remaining }] })
  spentTotal += remaining
  say(`مصرف کامل ${x.code}`, { remaining })
}
assert.equal(spentTotal, totalBefore, 'جمع قابل مصرف باید دقیقاً همان مبلغ باشد')
assert.equal(liveRemaining(), 0, 'بعد از مصرف همه، مانده‌ی زنده صفر است')
console.log(`  ✔ جمع قابل مصرف ${spentTotal} بود و همه مصرف شد`)

// ---- بررسی ۵: هیچ بارکدی دوباره مصرف نمی‌شود
const refFinal = await refReference()
assert.equal(refFinal, refBefore, 'مصرف بارکدها نقدی نیست؛ عدد مرجع همان بماند')
for (const [code] of allCodes) {
  const v = variant(1)
  await expectRejected(sell({ items: [v], credits: [{ code, spend: 1 }] }), `مصرف دوباره ${code}`)
}
console.log('  ✔ هیچ بارکدی دوباره مصرف نشد؛ عدد مرجع همچنان ثابت است')

// ---------------------------------------------------------------------------
console.log('۷) حالت هم‌فاکتور: A (۶۰٬۰۰۰) روی قلم X کامل؛ B (۱۰۰٬۰۰۰) روی قلم Y (۴۰٬۰۰۰)؛ برگشت Y')
const A2 = await issue(60_000, 'A2')
const B2 = await issue(100_000, 'B2')
track({ code: A2.code }); track({ code: B2.code })
const vX2 = variant(60_000)
const vY2 = variant(40_000)
const sale2 = await sell({ items: [vX2, vY2], credits: [{ code: A2.code, spend: 60_000 }, { code: B2.code, spend: 40_000 }] })
const ref2Before = await refReference()
const cash2Before = cashOut()
const live2Before = credit(A2.id) && n(credit(B2.id).amount) - n(credit(B2.id).usedAmount)
const its2 = itemsOf(sale2.id)
const ret2 = await salesService.createReturn({
  userId, shiftId, invoiceId: sale2.id, full: false,
  lines: [{ saleItemId: its2[1].id, qty: 1 }],
  refundMethod: 'STORE_CREDIT', refundDecision: 'METHOD'
})
const succ2 = seed.rows('SELECT id,code,amount,usedAmount,status FROM "StoreCredit" WHERE returnId=? ORDER BY id', ret2.id)
const B2after = credit(B2.id)
const A2after = credit(A2.id)
say('هم‌فاکتور جانشین‌ها', succ2.map((x) => ({ amount: n(x.amount), status: x.status })))
say('هم‌فاکتور B', { amount: n(B2after.amount), used: n(B2after.usedAmount) })
say('هم‌فاکتور A', { amount: n(A2after.amount), used: n(A2after.usedAmount) })
const ref2After = await refReference()
assert.equal(cashOut() - cash2Before, 0, 'برگشت بارکدی نقد خارج نمی‌کند')
assert.equal(ref2After, ref2Before, 'عدد مرجع در حالت هم‌فاکتور هم ثابت است')
const live2Total = seed.rows('SELECT amount,usedAmount FROM "StoreCredit" WHERE code IN (?,?) OR returnId=?', A2.code, B2.code, ret2.id)
  .reduce((t, x) => t + n(x.amount) - n(x.usedAmount), 0)
assert.equal(live2Total - live2Before, 40_000, 'پایستگی: ۴۰٬۰۰۰ به مانده‌ها برگردد')
for (const x of succ2) {
  track({ code: x.code })
  assert.equal(await printVerdict(n(x.id)), true, 'جانشین هم‌فاکتور چاپ‌پذیر')
  // مهلت جانشین باید همان مهلت A باشد؛ نه تمدید، نه مهلت تازه
  const aRow = seed.one('SELECT expiresAt FROM "StoreCredit" WHERE id=?', A2.id)
  assert.ok(aRow.expiresAt, 'A2 مهلت دارد')
  const succExp = seed.one('SELECT expiresAt FROM "StoreCredit" WHERE id=?', x.id).expiresAt
  assert.equal(new Date(succExp).getTime(), new Date(aRow.expiresAt).getTime(), 'مهلت جانشین با مهلت A یکی باشد')
  say('مهلت A و جانشین', { A: new Date(aRow.expiresAt).toISOString(), successor: new Date(succExp).toISOString() })
}
const a2ToSucc = succ2.length === 1
console.log(`  [انتساب هم‌فاکتور] ${a2ToSucc ? 'جانشین جدید صادر شد (به سوخته A)' : 'به B زنده برگشت'}`)
// مصرف همه‌ی مانده‌های این حالت؛ هر کد تا سقف مانده
const live2 = seed.rows('SELECT id,code,amount,usedAmount FROM "StoreCredit" WHERE code IN (?,?) OR returnId=? ORDER BY id', A2.code, B2.code, ret2.id)
  .filter((x) => n(x.amount) - n(x.usedAmount) > 0)
const want2 = live2.reduce((t, x) => t + n(x.amount) - n(x.usedAmount), 0)
let spent2 = 0
for (const x of live2) {
  const rem = n(x.amount) - n(x.usedAmount)
  await sell({ items: [variant(rem)], credits: [{ code: x.code, spend: rem }] })
  spent2 += rem
}
assert.equal(spent2, want2, 'جمع قابل مصرف حالت هم‌فاکتور دقیقاً همان مبلغ')
for (const code of [A2.code, B2.code, ...succ2.map((x) => x.code)]) {
  await expectRejected(sell({ items: [variant(1)], credits: [{ code, spend: 1 }] }), `مصرف دوباره ${code} (هم‌فاکتور)`)
}
console.log(`  ✔ حالت هم‌فاکتور: جمع ${spent2} مصرف شد؛ هیچ کدی دوباره مصرف نشد؛ عدد مرجع ثابت`)

console.log(`\nنتیجه: ${log.length} بررسی گزارش‌شده؛ همه‌ی assertها گذشتند.`)
console.log('done')
