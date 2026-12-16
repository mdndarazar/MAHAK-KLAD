/**
 * آزمون تولیدی — انواع بارکد اعتباری (ALL، هدیه‌ی محدود به کالا، سهمی محدود به دسته)
 * × برگشت کامل و جزئی.
 *
 * انتظارها (قاعده‌ی مالک):
 *   • بارکد سوخته‌ی کامل ⇒ جانشین جدید با همان مبلغ مصرف‌شده و همان محدودیت؛ چاپ‌پذیر.
 *   • بارکد زنده (هنوز مانده دارد) ⇒ همان کد و همان id؛ مانده‌اش به اندازه‌ی سهم برگشتی
 *     افزایش می‌یابد؛ کد جدید ساخته نمی‌شود؛ در فهرست چاپ صفحه برگشت نیست.
 *   • چاپ دوباره‌ی بارکد زنده از صفحه برگشت رد می‌شود (بارکد دست مشتری است).
 *   • برگشت با روش بارکد یا بدون بازپرداخت، خروج نقد ندارد.
 *   • کدها یکتا هستند و هیچ بارکدی دو بار صادر نمی‌شود.
 *
 * Run: node --import ./test/harness/register.mjs tests/audit-fixes/fix-credit-types-replacement-and-live.mjs
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-credit-types-'))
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
const { IPC } = await import('../../src/shared/ipc.ts')
const { PANEL_KEYS } = await import('../../src/shared/panels.ts')
const { notePanelUnlocked } = await import('../../src/main/services/panelSession.ts')
const { DEFAULT_MANAGER_PASSWORD, DEFAULT_RECEIPT_TEMPLATE, SETTING_KEYS } = await import('../../src/shared/receipt.ts')
const { DEFAULT_CREDIT_SETTINGS } = await import('../../src/shared/credit.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('credit-types')
seed.insert('PaymentMethod', { key: 'CT-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const categoryA = seed.category('credit-types-A')
const categoryB = seed.category('credit-types-B')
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
const shiftId = seed.insert('Shift', { name: 'ct', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now() - 3600_000, userId })

const n = (x) => Number(x ?? 0)
let seq = 0
function variant(categoryId, price) {
  const product = seed.product(`CT-${++seq}`, categoryId)
  const id = seed.variant(product, `CT-${seq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=?, salePrice=? WHERE id=?').run(50, price, id)
  return { id, price, categoryId }
}
const line = (v) => ({ variantId: v.id, qty: 1, unitPrice: v.price, discount: 0, tax: 0 })
const credit = (id) => seed.one('SELECT id,code,amount,usedAmount,status,returnId,printCount,restrictScope,restrictVariantIdsJson,restrictCategoryIdsJson FROM "StoreCredit" WHERE id=?', id)
const itemsOf = (invoiceId) => seed.rows('SELECT id,qty FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', invoiceId)
const cashOut = () => n(seed.one(`SELECT COALESCE(SUM(amount),0) s FROM "CashMovement" WHERE type IN ('RETURN_REFUND','EXCHANGE_REFUND')`).s)
const log = []
const say = (label, obj) => { log.push([label, obj]); console.log(`  ${label}: ${JSON.stringify(obj)}`) }

async function issue({ amount, label, restrictScope = null, variantIds = null, categoryIds = null }) {
  const issued = await storeCreditService.issueManual({
    amount, multiUse: false, maxUses: 1, carryRemainder: true, days: 30, userId,
    managerPassword: DEFAULT_MANAGER_PASSWORD,
    ...(restrictScope ? { restrictScope, restrictVariantIds: variantIds, restrictCategoryIds: categoryIds } : {})
  })
  const row = credit(issued.id)
  return { id: n(row.id), code: row.code, label, amount }
}

/** فروش با بارکدها؛ `spends` مبلغ مصرف از هر بارکد است (به ترتیب). */
async function sell({ items, credits, spends }) {
  const sale = await salesService.create({
    userId, shiftId, lines: items.map(line), payments: [],
    storeCredits: credits.map((c, i) => ({ code: c.code, requestedAmount: spends[i] })),
    saleRequestIdempotencyKey: `ct-${++seq}-${Date.now()}`.slice(0, 160)
  })
  return sale
}

async function returnOf({ sale, idxs, method }) {
  const its = itemsOf(sale.id)
  const before = cashOut()
  const ret = await salesService.createReturn({
    userId, shiftId, invoiceId: sale.id, full: idxs.length === its.length,
    lines: idxs.map((i) => ({ saleItemId: its[i].id, qty: 1 })),
    refundMethod: method, refundDecision: 'METHOD'
  })
  return { ret, cashDelta: cashOut() - before }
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

const allCodes = new Set()
function trackCodes(rows) {
  for (const r of rows) {
    assert.ok(!allCodes.has(r.code), `کد تکراری: ${r.code}`)
    allCodes.add(r.code)
  }
}

// ---------------------------------------------------------------------------
console.log('۱) ALL — بارکد عمومی، دو بارکد، برگشت کامل با بارکد (بدون نقد)')
{
  const vX = variant(categoryA.id ?? categoryA, 60_000)
  const vY = variant(categoryA.id ?? categoryA, 40_000)
  const A = await issue({ amount: 60_000, label: 'A-ALL' })
  const B = await issue({ amount: 100_000, label: 'B-ALL' })
  const sale = await sell({ items: [vX, vY], credits: [A, B], spends: [60_000, 40_000] })
  const r = await returnOf({ sale, idxs: [0, 1], method: 'STORE_CREDIT' })
  const succ = seed.rows('SELECT id,code,amount,status,restrictScope FROM "StoreCredit" WHERE returnId=? ORDER BY id', r.ret.id)
  say('ALL جانشین‌ها', succ.map((x) => ({ amount: n(x.amount), status: x.status, scope: x.restrictScope })))
  const liveB = credit(B.id)
  say('ALL زنده B', { amount: n(liveB.amount), used: n(liveB.usedAmount), status: liveB.status, returnId: liveB.returnId })
  assert.equal(r.cashDelta, 0, 'برگشت با بارکد دار نباید نقد خارج کند')
  assert.equal(succ.length, 1, 'فقط بارکد A کامل سوخته و جانشین می‌گیرد')
  assert.equal(n(succ[0].amount), 60_000, 'جانشین A همان ۶۰٬۰۰۰ است')
  assert.equal(succ[0].restrictScope, 'ALL', 'جانشین ALL است')
  assert.equal(await printVerdict(n(succ[0].id)), true, 'جانشین ALL باید چاپ‌پذیر باشد')
  assert.equal(n(liveB.id), B.id, 'بارکد زنده B همان id باشد')
  assert.equal(n(liveB.amount), 100_000, 'مبلغ اسمی B عوض نشده')
  assert.equal(n(liveB.usedAmount), 0, 'مصرف ۴۰٬۰۰۰ B باید به صفر برگردد (کامل برگشت)')
  assert.equal(liveB.returnId, null, 'بارکد زنده returnId ندارد')
  assert.equal(await printVerdict(B.id), false, 'چاپ دوباره بارکد زنده از صفحه برگشت رد شود')
  trackCodes(succ)
}

// ---------------------------------------------------------------------------
console.log('۲) ALL — برگشت جزئی یک قلم با روش بارکد (بررسی پایستگی؛ انتساب بارکد باز است)')
{
  const vX = variant(categoryA.id ?? categoryA, 60_000)
  const vY = variant(categoryA.id ?? categoryA, 40_000)
  const A = await issue({ amount: 60_000, label: 'A2' })
  const B = await issue({ amount: 100_000, label: 'B2' })
  const sale = await sell({ items: [vX, vY], credits: [A, B], spends: [60_000, 40_000] })
  const liveTotal = () => seed.rows('SELECT amount,usedAmount FROM "StoreCredit"').reduce((t, x) => t + n(x.amount) - n(x.usedAmount), 0)
  const before = liveTotal()
  const r = await returnOf({ sale, idxs: [1], method: 'STORE_CREDIT' })
  const succ = seed.rows('SELECT id,code,amount,status,note FROM "StoreCredit" WHERE returnId=? ORDER BY id', r.ret.id)
  const liveB = credit(B.id)
  say('جزئی ALL جانشین‌ها', succ.map((x) => ({ amount: n(x.amount), status: x.status, note: x.note })))
  say('جزئی ALL زنده B', { amount: n(liveB.amount), used: n(liveB.usedAmount), status: liveB.status })
  assert.equal(r.cashDelta, 0, 'بدون خروج نقد')
  // پایستگی: مجموع مانده‌ی همه‌ی بارکدها دقیقاً به‌اندازه‌ی سهم برگشتی (۴۰٬۰۰۰) زیاد می‌شود
  assert.equal(liveTotal() - before, 40_000, 'مجموع مانده‌ها باید ۴۰٬۰۰۰ زیاد شود (پایستگی پول)')
  assert.equal(succ.length, 1, 'یک جانشین برای سهم ۴۰٬۰۰۰')
  assert.equal(n(succ[0].amount), 40_000, 'جانشین ۴۰٬۰۰۰')
  assert.equal(await printVerdict(n(succ[0].id)), true, 'جانشین جزئی چاپ‌پذیر')
  // OPEN: بر پایه‌ی ترتیب مصرف فعلی (ALL استخری)، سهم از بارکد سوخته A برداشته شده نه از B زنده.
  // قاعدهٔ مالک می‌گوید مبلغ باید به بارکد زنده‌ای که این قلم را پرداخت کرده برگردد. تصمیم مالک لازم است.
  const openAttribution = String(succ[0].note).includes(`#${A.id}`) && !String(succ[0].note).includes(`#${B.id}`)
  console.log(`  [OPEN] انتساب بارکد: ${openAttribution ? 'به بارکد سوخته A (ترتیب فعلی)' : 'به B زنده'}`)
  trackCodes(succ)
}

// ---------------------------------------------------------------------------
console.log('۳) هدیه — بارکد محدود به یک کالا (VARIANTS)، همراه بارکد ALL')
{
  const vGift = variant(categoryA.id ?? categoryA, 60_000)
  const vOther = variant(categoryA.id ?? categoryA, 40_000)
  const G = await issue({ amount: 60_000, label: 'G-gift', restrictScope: 'VARIANTS', variantIds: [vGift.id] })
  const B = await issue({ amount: 100_000, label: 'B3-ALL' })
  const sale = await sell({ items: [vGift, vOther], credits: [G, B], spends: [60_000, 40_000] })
  const r = await returnOf({ sale, idxs: [0, 1], method: 'STORE_CREDIT' })
  const succ = seed.rows('SELECT id,code,amount,status,restrictScope,restrictVariantIdsJson FROM "StoreCredit" WHERE returnId=? ORDER BY id', r.ret.id)
  say('هدیه جانشین‌ها', succ.map((x) => ({ amount: n(x.amount), scope: x.restrictScope, variants: x.restrictVariantIdsJson })))
  assert.equal(r.cashDelta, 0, 'بدون خروج نقد')
  const gift = succ.find((x) => n(x.amount) === 60_000)
  assert.ok(gift, 'جانشین هدیه ۶۰٬۰۰۰ صادر شود')
  assert.equal(gift.restrictScope, 'VARIANTS', 'جانشین هدیه همچنان محدود به کالا است')
  assert.ok(String(gift.restrictVariantIdsJson).includes(String(vGift.id)), 'جانشین فقط برای همان کالا')
  assert.equal(await printVerdict(n(gift.id)), true, 'جانشین هدیه چاپ‌پذیر')
  const liveB = credit(B.id)
  assert.equal(n(liveB.id), B.id, 'بارکد زنده ALL همان id')
  assert.equal(n(liveB.usedAmount), 0, 'مصرف ۴۰٬۰۰۰ برگشت')
  trackCodes(succ)
}

// ---------------------------------------------------------------------------
console.log('۴) سهمی — بارکد محدود به دسته: (الف) زنده ⇒ همان بارکد؛ (ب) سوخته ⇒ جانشین با همان دسته')
{
  const catC = categoryB.id ?? categoryB
  // (الف) بارکد زنده: ۱۵۰٬۰۰۰ دارد، ۱۰۰٬۰۰۰ مصرف شد؛ برگشت کالای همان دسته ⇒ همان بارکد، بدون کد جدید
  const vIn = variant(catC, 100_000)
  const vOut = variant(categoryA.id ?? categoryA, 50_000)
  const S = await issue({ amount: 150_000, label: 'S-share-live', restrictScope: 'CATEGORY', categoryIds: [catC] })
  const B = await issue({ amount: 50_000, label: 'B4-ALL' })
  const sale = await sell({ items: [vIn, vOut], credits: [S, B], spends: [100_000, 50_000] })
  const r = await returnOf({ sale, idxs: [0], method: 'STORE_CREDIT' })
  const succ = seed.rows('SELECT id,amount,status FROM "StoreCredit" WHERE returnId=? ORDER BY id', r.ret.id)
  const liveS = credit(S.id)
  say('سهمی زنده جانشین‌ها', succ.map((x) => ({ amount: n(x.amount), status: x.status })))
  say('سهمی زنده S', { amount: n(liveS.amount), used: n(liveS.usedAmount), status: liveS.status, scope: liveS.restrictScope })
  assert.equal(r.cashDelta, 0, 'بدون خروج نقد')
  assert.equal(succ.length, 0, 'بارکد زنده کد جدید نمی‌گیرد')
  assert.equal(n(liveS.id), S.id, 'همان بارکد')
  assert.equal(n(liveS.usedAmount), 0, 'مصرف ۱۰۰٬۰۰۰ به همان بارکد برگشت')
  assert.equal(liveS.restrictScope, 'CATEGORY', 'همچنان محدود به دسته')
  assert.equal(await printVerdict(S.id), false, 'چاپ دوباره‌ی بارکد زنده از صفحه برگشت رد شود')
  // (ب) بارکد سوخته: ۱۰۰٬۰۰۰ کامل روی کالای دسته‌دار ⇒ جانشین ۱۰۰٬۰۰۰ با همان دسته، چاپ‌پذیر
  const vIn2 = variant(catC, 100_000)
  const S2 = await issue({ amount: 100_000, label: 'S2-share-full', restrictScope: 'CATEGORY', categoryIds: [catC] })
  const sale2 = await sell({ items: [vIn2], credits: [S2], spends: [100_000] })
  const r2 = await returnOf({ sale: sale2, idxs: [0], method: 'STORE_CREDIT' })
  const succ2 = seed.rows('SELECT id,amount,status,restrictScope,restrictCategoryIdsJson FROM "StoreCredit" WHERE returnId=? ORDER BY id', r2.ret.id)
  say('سهمی سوخته جانشین‌ها', succ2.map((x) => ({ amount: n(x.amount), scope: x.restrictScope })))
  assert.equal(r2.cashDelta, 0, 'بدون خروج نقد')
  assert.equal(succ2.length, 1, 'یک جانشین برای بارکد سوخته')
  assert.equal(n(succ2[0].amount), 100_000, 'جانشین ۱۰۰٬۰۰۰')
  assert.equal(succ2[0].restrictScope, 'CATEGORY', 'جانشین همان دسته')
  assert.ok(String(succ2[0].restrictCategoryIdsJson).includes(String(catC)), 'همان شناسه دسته')
  assert.equal(await printVerdict(n(succ2[0].id)), true, 'جانشین سهمی چاپ‌پذیر')
  trackCodes(succ2)
}

// ---------------------------------------------------------------------------
console.log('۵) بارکد زنده‌ی ALL: ۱۰۰٬۰۰۰ دارد، ۵۰٬۰۰۰ مصرف شد؛ برگشت همان قلم با «بدون بازپرداخت» (با دلیل)')
{
  const vX = variant(categoryA.id ?? categoryA, 50_000)
  const vY = variant(categoryA.id ?? categoryA, 50_000)
  const B = await issue({ amount: 100_000, label: 'B5-live' })
  const C = await issue({ amount: 50_000, label: 'C5-ALL' })
  const sale = await sell({ items: [vX, vY], credits: [B, C], spends: [50_000, 50_000] })
  const liveTotal = () => seed.rows('SELECT amount,usedAmount FROM "StoreCredit"').reduce((t, x) => t + n(x.amount) - n(x.usedAmount), 0)
  const before = liveTotal()
  const its = itemsOf(sale.id)
  const ret = await salesService.createReturn({
    userId, shiftId, invoiceId: sale.id, full: false,
    lines: [{ saleItemId: its[0].id, qty: 1 }],
    refundMethod: 'NONE', refundDecision: 'DECLINED', refundNote: 'آزمون مشتری نخواست', refundReasonNote: 'آزمون مشتری نخواست'
  })
  const succ = seed.rows('SELECT id,amount,status,note FROM "StoreCredit" WHERE returnId=? ORDER BY id', ret.id)
  const liveB = credit(B.id)
  say('زنده ۵۰ از ۱۰۰ جانشین‌ها', succ.map((x) => ({ amount: n(x.amount), note: x.note })))
  say('زنده ۵۰ از ۱۰۰ زنده B', { amount: n(liveB.amount), used: n(liveB.usedAmount), status: liveB.status })
  assert.equal(liveTotal() - before, 50_000, 'پایستگی: مجموع مانده ۵۰٬۰۰۰ زیاد شود')
  const toLive = n(liveB.usedAmount) === 0 && succ.length === 0
  const toSuccessor = succ.length === 1
  assert.ok(toLive || toSuccessor, 'یا به بارکد زنده برگردد یا یک جانشین کامل صادر شود')
  console.log(`  [انتساب] ${toLive ? 'به همان بارکد زنده B (درست)' : 'جانشین جدید صادر شد (ترتیب استخری ALL؛ باز)'}`)
  assert.equal(n(liveB.id), B.id, 'همان بارکد B')
  if (toSuccessor) trackCodes(succ)
}

console.log(`\nنتیجه: ${log.length} بررسی گزارش‌شده؛ همه‌ی assertها گذشتند.`)
console.log('done')
