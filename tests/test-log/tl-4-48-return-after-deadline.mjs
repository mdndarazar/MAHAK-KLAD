/**
 * دفتر آزمون ۴-۴۸ — قفل «برگشت و تعویض پس از مهلت (با ۴-۴۹: یا بی کد)».
 *
 *  • بدون اثبات: همان پیام امروز (fix-r1-b07 دست نمی‌خورد) و هیچ نوشته‌ای نمی‌ماند.
 *  • با رمز مدیر + دلیل: باز می‌شود؛ پول و انبار عینِ برگشتِ عادی.
 *  • دلیل خالی/کوتاه: رد می‌شود؛ بلیت یک‌بارمصرف یک بار باز می‌کند و تلاش دوم قفل است.
 *  • فاکتورِ بی‌کد (۴-۴۹) از همین قفل می‌گذرد؛ تعویض هم از همان هسته.
 *  • ریز فاکتور برای پیام مجوز راه دور ثبت و با اولین درخواست مصرف می‌شود؛
 *    سابقهٔ برگشت دلیل و راهِ باز شدن را نگه می‌دارد.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-4-48-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'isolated.db')

const [{ harnessClient }, { makeSeeder }, { salesService }, { toJalaliDate }, { tehranStartOfDay }] = await Promise.all([
  import('../../test/harness/stubs/prismaClient.mjs'),
  import('../../test/harness/seed.mjs'),
  import('../../src/main/services/SalesService.ts'),
  import('../../src/shared/jalali.ts'),
  import('../../src/shared/tehranTime.ts')
])
const sessions = await import('../../src/main/services/panelSession.ts')
const { runInGateCall } = await import('../../src/main/services/locks/callContext.ts')
const tickets = await import('../../src/main/services/locks/tickets.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const { gateMethodNoteLine } = await import('../../src/shared/gateCatalog.ts')
const { requestCode, listPendingRequests } = await import('../../src/main/services/RemoteGrantRegistry.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('TL-4-48 deadline gate')
const cashMethodId = seed.insert('PaymentMethod', {
  key: 'TL448-CASH', label: 'نقدی تست', kind: 'CASH', isActive: 1, sortOrder: 1
})
const categoryId = seed.category('TL-4-48 category')
const today = toJalaliDate(new Date())
const shiftId = seed.insert('Shift', {
  name: 'TL-4-48 shift', number: 948, dayJalali: today, openedAt: Date.now(), userId
})
const OWNER = 8848
const REASON = 'مشتری دیر آمد و مدیر با باز کردن مهلت موافقت کرد'
let serial = 0

function makeVariant(price = 50000) {
  const productId = seed.product(`TL-4-48 product ${++serial}`, categoryId)
  const variantId = seed.variant(productId, `TL448-${serial}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 20, salePrice = ? WHERE id = ?').run(price, variantId)
  return { id: variantId, price }
}

async function makeSale(price = 50000) {
  const variant = makeVariant(price)
  const invoice = await salesService.create({
    userId,
    shiftId,
    lines: [{ variantId: variant.id, qty: 1, unitPrice: price, discount: 0, tax: 0 }],
    payments: [{ methodId: cashMethodId, amount: price, destination: 'CASH' }]
  })
  const item = seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId = ? ORDER BY id LIMIT 1', invoice.id)
  return { invoice, variant, itemId: Number(item.id) }
}

function setReturnCode(invoiceId, code, expiresAt) {
  sql.prepare('UPDATE "SaleInvoice" SET returnCode = ?, returnCodeExpiresAt = ? WHERE id = ?')
    .run(code, expiresAt == null ? null : expiresAt.getTime(), invoiceId)
}

function snapshot(variantIds) {
  const count = (table) => Number(seed.one(`SELECT COUNT(*) AS count FROM "${table}"`).count)
  const cashSum = Number(seed.one('SELECT COALESCE(SUM(amount), 0) AS s FROM "CashMovement"').s)
  return {
    invoices: count('SaleInvoice'),
    returns: count('SaleReturn'),
    payments: count('Payment'),
    credits: count('StoreCredit'),
    cashMovements: count('CashMovement'),
    cashSum,
    stockMovements: count('StockMovement'),
    stock: variantIds.map((id) => Number(seed.one('SELECT stock FROM "ProductVariant" WHERE id = ?', id).stock))
  }
}

function lastReturnNote() {
  const row = seed.one('SELECT note FROM "AuditLog" WHERE action = ? ORDER BY id DESC LIMIT 1', 'SALE_RETURN')
  return String(row?.note ?? '')
}

const expiredAt = () => new Date(tehranStartOfDay(new Date()).getTime() - 1)

// ── ۱) بدون اثبات: همان پیام امروز، هیچ نوشته‌ای، و ریز فاکتور برای مجوز راه دور ──
{
  const source = await makeSale()
  setReturnCode(source.invoice.id, 'TL448EXP', expiredAt())
  const before = snapshot([source.variant.id])
  await assert.rejects(
    () => salesService.createReturn({
      userId, invoiceId: Number(source.invoice.id), full: false,
      lines: [{ saleItemId: source.itemId, qty: 1 }],
      refundMethod: 'CASH', confirmOverpay: true,
      afterDeadlineReason: REASON
    }),
    (error) => String(error?.message ?? error).includes('مهلت برگشت فاکتور')
  )
  assert.deepEqual(snapshot([source.variant.id]), before, 'unpermitted expired return must not write anything')

  // همان درخواستِ ردشده، ریز فاکتور را برای پیام مجوز راه دور گذاشته است.
  requestCode('return.after-deadline', OWNER)
  const pending = listPendingRequests().find((p) => p.panel === 'return.after-deadline')
  assert.ok(pending?.detail?.length, 'remote grant request must carry invoice detail')
  assert.ok(pending.detail.some((l) => l.startsWith('فاکتور:')), 'detail has invoice number')
  assert.ok(pending.detail.some((l) => l.includes('تاریخ و ساعت صدور')), 'detail has issue date/time')
  assert.ok(pending.detail.some((l) => l.includes('ارزش افزوده')), 'detail has tax total')
  assert.ok(pending.detail.some((l) => l.includes('فروشنده')), 'detail has seller')
  assert.ok(pending.detail.some((l) => l.includes('دلیل فروشنده')), 'detail has the typed reason')
}

// ── ۲) رمز مدیر + دلیل ⇒ باز می‌شود؛ پول و انبار عینِ برگشتِ عادی ──
{
  const control = await makeSale()
  const beforeControl = snapshot([control.variant.id])
  await salesService.createReturn({
    userId, invoiceId: Number(control.invoice.id), full: false,
    lines: [{ saleItemId: control.itemId, qty: 1 }],
    refundMethod: 'CASH', confirmOverpay: true
  })
  const controlDelta = (() => {
    const after = snapshot([control.variant.id])
    return {
      returns: after.returns - beforeControl.returns,
      cashMovements: after.cashMovements - beforeControl.cashMovements,
      cashSum: after.cashSum - beforeControl.cashSum,
      stock: after.stock[0] - beforeControl.stock[0]
    }
  })()

  const late = await makeSale()
  setReturnCode(late.invoice.id, 'TL448PWD', expiredAt())
  const beforeLate = snapshot([late.variant.id])
  await salesService.createReturn({
    userId, invoiceId: Number(late.invoice.id), full: false,
    lines: [{ saleItemId: late.itemId, qty: 1 }],
    refundMethod: 'CASH', confirmOverpay: true,
    managerPassword: DEFAULT_MANAGER_PASSWORD,
    afterDeadlineReason: REASON
  })
  const afterLate = snapshot([late.variant.id])
  assert.equal(afterLate.returns - beforeLate.returns, controlDelta.returns, 'late return registers like a normal one')
  assert.equal(afterLate.cashMovements - beforeLate.cashMovements, controlDelta.cashMovements, 'same cash movement count')
  assert.equal(afterLate.cashSum - beforeLate.cashSum, controlDelta.cashSum, 'same money as an ordinary return')
  assert.equal(afterLate.stock[0] - beforeLate.stock[0], controlDelta.stock, 'same stock movement')
}

// ── ۳) دلیل اجباری است: خالی یا کوتاه ⇒ رد، حتی با رمز درست ──
{
  const source = await makeSale()
  setReturnCode(source.invoice.id, 'TL448RSN', expiredAt())
  const before = snapshot([source.variant.id])
  for (const reason of ['', 'کم', null]) {
    await assert.rejects(
      () => salesService.createReturn({
        userId, invoiceId: Number(source.invoice.id), full: false,
        lines: [{ saleItemId: source.itemId, qty: 1 }],
        refundMethod: 'CASH', confirmOverpay: true,
        managerPassword: DEFAULT_MANAGER_PASSWORD,
        afterDeadlineReason: reason
      }),
      (error) => String(error?.message ?? error).includes('دلیل باز کردن مهلت برگشت اجباری')
    )
  }
  assert.deepEqual(snapshot([source.variant.id]), before, 'missing reason must not write anything')
}

// ── ۴) فاکتورِ بی‌کد (۴-۴۹): همان قفل، همان دلیل، همان پول ──
{
  const source = await makeSale()
  setReturnCode(source.invoice.id, null, null)
  const before = snapshot([source.variant.id])
  await assert.rejects(
    () => salesService.createReturn({
      userId, invoiceId: Number(source.invoice.id), full: false,
      lines: [{ saleItemId: source.itemId, qty: 1 }],
      refundMethod: 'CASH', confirmOverpay: true,
      afterDeadlineReason: REASON
    }),
    (error) => String(error?.message ?? error).includes('کد برگشت معتبر ندارد')
  )
  assert.deepEqual(snapshot([source.variant.id]), before, 'unpermitted no-code return must not write anything')
  await salesService.createReturn({
    userId, invoiceId: Number(source.invoice.id), full: false,
    lines: [{ saleItemId: source.itemId, qty: 1 }],
    refundMethod: 'CASH', confirmOverpay: true,
    managerPassword: DEFAULT_MANAGER_PASSWORD,
    afterDeadlineReason: REASON
  })
  assert.equal(Number(seed.one('SELECT COUNT(*) AS n FROM "SaleReturn"').n), 3, 'no-code return opened by the gate')
}

// ── ۵) بلیت یک‌بارمصرف: یک ثبت، تلاش دوم قفل؛ سابقه دلیل و راهِ باز شدن را دارد ──
{
  const source = await makeSale()
  setReturnCode(source.invoice.id, 'TL448TCK', expiredAt())
  assert.equal(tickets.addGateTicket(OWNER, 'return.after-deadline', 120_000, 'SENSITIVE_CODE', { method: 'SENSITIVE_CODE', number: 7 }), true)
  const wrapped = () => sessions.runWithPanelSessionOwner(OWNER, () => runInGateCall(OWNER, () => salesService.createReturn({
    userId, invoiceId: Number(source.invoice.id), full: false,
    lines: [{ saleItemId: source.itemId, qty: 1 }],
    refundMethod: 'CASH', confirmOverpay: true,
    afterDeadlineReason: REASON
  })))
  await wrapped()
  const note = lastReturnNote()
  assert.ok(note.includes('دلیل باز کردن مهلت: ' + REASON), 'reason recorded in the return audit')
  assert.ok(note.includes('باز شدن مهلت/کد برگشت'), 'unlock recorded in the return audit')
  assert.ok(note.includes(gateMethodNoteLine('SENSITIVE_CODE', { number: 7 })), 'one-time code path recorded in the note')
  await assert.rejects(
    () => wrapped(),
    (error) => String(error?.message ?? error).includes('مهلت برگشت فاکتور'),
    'second attempt without a fresh proof must be locked again'
  )
}

// ── ۶) تعویض: از همان هستهٔ برگشت و همان قفل می‌گذرد ──
{
  const source = await makeSale()
  setReturnCode(source.invoice.id, 'TL448EX', expiredAt())
  const replacement = makeVariant(source.variant.price)
  const before = snapshot([source.variant.id, replacement.id])
  await assert.rejects(
    () => salesService.createExchange({
      userId, shiftId, invoiceId: Number(source.invoice.id),
      lines: [{ saleItemId: source.itemId, qty: 1 }],
      replacements: [{ variantId: replacement.id, qty: 1, unitPrice: replacement.price, discount: 0, tax: 0 }],
      afterDeadlineReason: REASON
    }),
    (error) => String(error?.message ?? error).includes('مهلت برگشت فاکتور')
  )
  assert.deepEqual(snapshot([source.variant.id, replacement.id]), before, 'unpermitted expired exchange must not write anything')
  await salesService.createExchange({
    userId, shiftId, invoiceId: Number(source.invoice.id),
    lines: [{ saleItemId: source.itemId, qty: 1 }],
    replacements: [{ variantId: replacement.id, qty: 1, unitPrice: replacement.price, discount: 0, tax: 0 }],
    managerPassword: DEFAULT_MANAGER_PASSWORD,
    afterDeadlineReason: REASON
  })
  const after = snapshot([source.variant.id, replacement.id])
  assert.ok(after.returns > before.returns, 'permitted exchange registers the return leg')
}

// ── ۷) سیم‌کشی: پنج راه، ریز پیام، دکمه و کادر دلیل، و پیام نتیجه ──
{
  const root = resolve(new URL('../../', import.meta.url).pathname)
  const read = (p) => readFileSync(join(root, p), 'utf8')
  const catalog = read('src/shared/gateCatalog.ts')
  assert.match(catalog, /\['return\.after-deadline', 'act-return-after-deadline', 'MANAGER_PASSWORD', null, 'panel'/, 'gate row exists')
  const svc = read('src/main/services/SalesService.ts')
  assert.match(svc, /gateAction\('return\.after-deadline', async \(\) => \{/, 'deadline paths enter the gate')
  assert.match(svc, /if \(await gateProbe\('return\.after-deadline'\)\)/, 'probe covers session/lock-off/ticket paths')
  assert.match(svc, /setPendingGateDetail\(\s*'return\.after-deadline'/, 'remote request gets the invoice detail')
  assert.match(svc, /reason\.length < 3/, 'empty reason rejects')
  assert.match(svc, /afterDeadlineReason: input\.afterDeadlineReason/, 'return path forwards the reason')
  assert.match(svc, /afterDeadlineReason: input\.afterDeadlineReason \?\? null/, 'exchange path forwards the reason')
  assert.match(svc, /managerPassword: input\.managerPassword \?\? null,\s*\n\s*afterDeadlineReason/, 'exchange path forwards the password too')
  assert.match(svc, /دلیل باز کردن مهلت: \$\{String\(input\.afterDeadlineReason/, 'audit note carries the reason')
  const registry = read('src/main/services/RemoteGrantRegistry.ts')
  assert.match(registry, /pendingGateDetail && pendingGateDetail\.panel === panel/, 'detail attaches to the pending request')
  const bot = read('src/main/services/cloud/messenger/messengerBot.ts')
  assert.match(bot, /\.\.\.\(Array\.isArray\(req\.detail\) && req\.detail\.length/, 'bot request message renders the detail')
  assert.match(bot, /detail\?: string\[\]/, 'BotRemoteRequest carries the detail')
  const page = read('src/renderer/src/pages/SalesReturn.tsx')
  assert.match(page, /باز کردن مهلت/, 'page has the unlock button')
  assert.match(page, /دلیل باز کردن مهلت \(اجباری/, 'page has the reason box')
  assert.equal((page.match(/afterDeadlineReason: deadlineReason/g) ?? []).length, 2, 'return and exchange both send the reason')
  const types = read('src/shared/types.ts')
  assert.equal((types.match(/afterDeadlineReason\?: string \| null/g) ?? []).length, 2, 'both input types carry the reason field')
}

console.log('✓ TL-4-48 deadline/no-code gate: five paths, mandatory reason, identical money, invoice detail, audit trail passed')
await db.$disconnect?.()
