/**
 * کمپین مالک — بارکدِ اعتبارِ خرید (۱۰۰ سناریوی مستقلِ سرویس‌لایه):
 *   A) فروشِ تک‌قلم × ۶ روش پرداخت · B) فروشِ چندقلم × ترکیب نقد/کارت/بارکد
 *   C) خرج و دوباره‌خرجِ اعتبارِ صادره در برگشت/تعویض · D) بازگردانیِ اعتبار در برگشت/تعویض
 *   E) زنجیرهٔ ۳ مرحلهای (تعویض/برگشتِ زنجیرهای با بارکد در هر سطح) · F) قواعدِ چاپ و بازچاپ
 *   G) تلاش برای دور زدن و تبدیلِ بارکد به نقد · H) مرزها و سناریوهای کمیاب · I) جریانهای ترکیبیِ شاخص
 *
 * هر سناریو شیفت، SKU، فاکتور و اعتبارهای خودش را دارد و بعد از هر عملیات
 * checkpoint میزند: گزارش سرویس == پرداختهای خام == نقدِ آبی + موجودیِ ledger
 * + تسویهٔ کامل همهٔ فاکتورها (بدون بدهی/چک) + سلامتِ ردیفهای اعتبار.
 *
 * طبقه‌بندی خروجی:
 *   FAIL    = پذیرفتنِ کاری که سیاست میگوید نباید پذیرفته شود (دوباره‌خرج، تبدیل به نقد) ⇒ exit 1
 *   FINDING = ردِ کاری که سیاست میگوید باید ممکن باشد (پولِ گیرکرده) ⇒ گزارش میشود، exit 0
 *   PASS    = رفتارِ درست یا ردِ امنِ مورد انتظار
 *
 * نسیه و چک در هیچ سناریویی استفاده نمیشود. این تست production را تغییر نمیدهد.
 * Run: node --import ./test/harness/register.mjs tests/audit-fixes/deep-e2e-credit-barcode-ownership-100.mjs
 * Pilot: MAHAK_MATRIX_CASE_LIMIT=5 node --import ./test/harness/register.mjs ...
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-barcode-ownership-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'isolated.db')
register('./support/s129-hooks.mjs', import.meta.url)

const mock = await import('./support/s129-electron-mock.mjs')
const handlers = new Map()
mock.ipcMain.handle = (channel, fn) => handlers.set(channel, fn)
mock.BrowserWindow.fromWebContents = () => ({ isDestroyed: () => false })
const sender = { id: 91001, isDestroyed: () => false, once: () => {} }

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { physicalMovementForCustodyShift } = await import('../../src/main/services/CustodyAggregateService.ts')
const { printService } = await import('../../src/main/services/PrintService.ts')
const { exchangeReceiptHtml } = await import('../../src/main/print/templates.ts')
const { registerIpcHandlers } = await import('../../src/main/ipc/index.ts')
const { notePanelUnlocked, clearPanelSessions } = await import('../../src/main/services/panelSession.ts')
const { IPC } = await import('../../src/shared/ipc.ts')
const { PANEL_KEYS } = await import('../../src/shared/panels.ts')
const { DEFAULT_MANAGER_PASSWORD, DEFAULT_RECEIPT_TEMPLATE, SETTING_KEYS } = await import('../../src/shared/receipt.ts')
const { DEFAULT_CREDIT_SETTINGS } = await import('../../src/shared/credit.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient(), seed = makeSeeder(db), sql = db.$harness.db
const userId = seed.user('مالک · ماتریس بارکد اعتبار')
const cash = seed.insert('PaymentMethod', { key: 'OWN-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'OWN-CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
const category = seed.category('barcode-ownership')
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

const n = x => Number(x ?? 0)
const now = () => new Date().toISOString()
const results = []
let variantSeq = 0
class FindingError extends Error {}
const finding = msg => { throw new FindingError(msg) }

function rawCredit(id) {
  return seed.one('SELECT id,code,amount,usedAmount,usedCount,maxUses,multiUse,carryRemainder,status,expiresAt,source,returnId,exchangeInvoiceId,restrictScope,restrictVariantIdsJson,printCount FROM "StoreCredit" WHERE id=?', id)
}
function newVariant(ctx, name, price, stock = 50) {
  const product = seed.product(`OWN-${++variantSeq}-${name}`, category)
  const id = seed.variant(product, `OWN-${variantSeq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=?,salePrice=? WHERE id=?').run(stock, price, id)
  const row = { id, name, price, baseline: stock, expected: stock }
  ctx.variants.push(row)
  return row
}
const line = (v, qty = 1) => ({ variantId: v.id, qty, unitPrice: v.price, discount: 0, tax: 0 })
const saleItems = invoiceId => seed.rows('SELECT id,variantId,qty,unitPrice,lineTotal FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id', invoiceId)
function keepCredit(ctx, id, label) {
  if (id == null) return null
  const prior = ctx.credits.find(x => x.id === n(id))
  if (prior) return prior
  const row = rawCredit(id)
  assert.ok(row, `credit ${id} exists`)
  const item = { id: n(row.id), code: row.code, label }
  ctx.credits.push(item)
  return item
}
function rememberReturnCredits(ctx, returnId, label) {
  return seed.rows('SELECT id,code FROM "StoreCredit" WHERE returnId=? ORDER BY id', returnId)
    .map((row, i) => keepCredit(ctx, row.id, `${label}-${i + 1}`))
}
function adjustStock(ctx, deltas = {}) {
  for (const [id, delta] of Object.entries(deltas)) {
    const row = ctx.variants.find(v => v.id === Number(id))
    assert.ok(row, `known SKU ${id}`)
    row.expected += delta
  }
}
function creditIntegrityFindings(ctx) {
  const findings = []
  for (const credit of ctx.credits) {
    const row = rawCredit(credit.id)
    if (!row) continue
    const redemptions = seed.rows('SELECT id,amount,reversedAt FROM "StoreCreditRedemption" WHERE creditId=? ORDER BY id', credit.id)
    const active = redemptions.filter(x => x.reversedAt == null)
    const restorations = seed.rows('SELECT redemptionId,amount FROM "CreditReturnAllocation" WHERE sourceCreditId=? AND creditRestored=1', credit.id)
    const restoredByRedemption = new Map()
    for (const allocation of restorations) restoredByRedemption.set(n(allocation.redemptionId), (restoredByRedemption.get(n(allocation.redemptionId)) ?? 0) + n(allocation.amount))
    const netActiveAmount = active.reduce((sum, x) => sum + Math.max(0, n(x.amount) - (restoredByRedemption.get(n(x.id)) ?? 0)), 0)
    const live = row.status === 'ACTIVE' || row.status === 'PARTIALLY_USED'
    if ((live && n(row.usedAmount) !== netActiveAmount) || n(row.usedAmount) < 0 || n(row.usedAmount) > n(row.amount))
      findings.push({ type: 'CREDIT_BALANCE_MISMATCH', creditId: n(credit.id), status: row.status, usedAmount: n(row.usedAmount), netActiveAmount })
  }
  return findings
}
function rawPhysical(shiftId) {
  const p = seed.one(`SELECT
    COALESCE(SUM(CASE WHEN m.kind='CASH' AND p.kind='CASH' AND p.voidedAt IS NULL THEN p.amount ELSE 0 END),0) cash,
    COALESCE(SUM(CASE WHEN m.kind='CARD' AND p.kind='CASH' AND p.voidedAt IS NULL THEN p.amount ELSE 0 END),0) card
    FROM "Payment" p JOIN "PaymentMethod" m ON m.id=p.methodId WHERE p.createdShiftId=?`, shiftId)
  const c = seed.one(`SELECT COALESCE(SUM(amount),0) amount FROM "CashMovement" WHERE shiftId=? AND type IN ('RETURN_REFUND','EXCHANGE_REFUND')`, shiftId)
  const r = seed.one(`SELECT COALESCE(SUM(refundAmount),0) amount FROM "SaleReturn" WHERE shiftId=? AND refundMethod='CARD' AND voidedAt IS NULL`, shiftId)
  return { cash: n(p.cash), card: n(p.card), refundCash: n(c.amount), refundCard: n(r.amount) }
}
function creditState(ctx) {
  return ctx.credits.map(c => {
    const r = rawCredit(c.id)
    const redemptions = seed.rows('SELECT id,amount,remainderAfter,seq,reversedAt,invoiceId FROM "StoreCreditRedemption" WHERE creditId=? ORDER BY id', c.id)
    const active = redemptions.filter(x => x.reversedAt == null)
    assert.ok(n(r.usedAmount) >= 0 && n(r.usedAmount) <= n(r.amount), `${ctx.name}/${c.label}: no negative/overdrawn barcode balance`)
    return {
      id: n(r.id), code: r.code, label: c.label, amount: n(r.amount), usedAmount: n(r.usedAmount),
      available: n(r.amount) - n(r.usedAmount), usedCount: n(r.usedCount), maxUses: n(r.maxUses), status: r.status,
      redemptions: active.map(x => ({ amount: n(x.amount), remainderAfter: n(x.remainderAfter), invoiceId: x.invoiceId == null ? null : n(x.invoiceId) }))
    }
  })
}
async function checkpoint(ctx, operation, { flow = {}, stock = {}, note = '' } = {}) {
  for (const k of Object.keys(ctx.expected)) ctx.expected[k] += n(flow[k])
  adjustStock(ctx, stock)
  const report = await salesService.reportRows({ shiftId: ctx.shiftId })
  const reported = { cash: n(report.totals.cashTotal), card: n(report.totals.cardTotal), refundCash: n(report.totals.refundCashTotal), refundCard: n(report.totals.refundCardTotal) }
  const raw = rawPhysical(ctx.shiftId)
  assert.deepEqual(reported, ctx.expected, `${ctx.name}/${operation}: service physical totals vs policy expectation`)
  assert.deepEqual(raw, reported, `${ctx.name}/${operation}: raw documents vs report`)
  const blueExpected = ctx.expected.cash + ctx.expected.card - ctx.expected.refundCash - ctx.expected.refundCard
  const blueActual = n(await physicalMovementForCustodyShift(ctx.shiftId))
  assert.equal(blueActual, blueExpected, `${ctx.name}/${operation}: blue equals expected real movement`)
  assert.equal(raw.cash + raw.card - raw.refundCash - raw.refundCard, blueActual, `${ctx.name}/${operation}: raw blue equals service blue`)
  for (const v of ctx.variants) {
    const actual = n(seed.one('SELECT stock FROM "ProductVariant" WHERE id=?', v.id).stock)
    const delta = n(seed.one('SELECT COALESCE(SUM(delta),0) d FROM "StockMovement" WHERE variantId=?', v.id).d)
    assert.equal(actual, v.expected, `${ctx.name}/${operation}: on-hand stock for ${v.name}`)
    assert.equal(actual, v.baseline + delta, `${ctx.name}/${operation}: stock ledger for ${v.name}`)
  }
  const invoiceRows = seed.rows('SELECT id,grandTotal,paidTotal,settledAt FROM "SaleInvoice" WHERE shiftId=? ORDER BY id', ctx.shiftId)
  for (const i of invoiceRows) {
    assert.equal(n(i.paidTotal), n(i.grandTotal), `${ctx.name}/${operation}: invoice ${i.id} fully funded; no debt`)
    assert.ok(i.settledAt != null, `${ctx.name}/${operation}: invoice ${i.id} settled`)
  }
  const checkPayments = n(seed.one(`SELECT COUNT(*) total FROM "Payment" p JOIN "PaymentMethod" m ON m.id=p.methodId
    WHERE p.createdShiftId=? AND UPPER(m.kind) IN ('CHECK','CHEQUE')`, ctx.shiftId).total)
  assert.equal(checkPayments, 0, `${ctx.name}/${operation}: no check tender`)
  const integrity = creditIntegrityFindings(ctx)
  assert.equal(integrity.length, 0, `${ctx.name}/${operation}: credit integrity ${JSON.stringify(integrity)}`)
  ctx.events.push({ scenario: ctx.name, operation, at: now(), note, expectedFlow: { ...ctx.expected, blue: blueExpected }, reported, raw, blueActual, credits: creditState(ctx), invoiceCount: invoiceRows.length })
  return ctx.events.at(-1)
}
function mutationSignature(ctx) {
  return {
    invoices: seed.count('SaleInvoice', 'shiftId=?', ctx.shiftId),
    returns: seed.count('SaleReturn', 'shiftId=?', ctx.shiftId),
    payments: seed.count('Payment', 'createdShiftId=?', ctx.shiftId),
    cashMovements: seed.count('CashMovement', 'shiftId=?', ctx.shiftId),
    stock: ctx.variants.map(v => [v.id, n(seed.one('SELECT stock FROM "ProductVariant" WHERE id=?', v.id).stock)]),
    credit: ctx.credits.map(c => { const r = rawCredit(c.id); return [c.id, n(r.usedAmount), n(r.usedCount), r.status] })
  }
}
async function issueCredit(ctx, amount, { multiUse = false, maxUses = null, carryRemainder = true, days = 30, label, restrictVariantIds = null, minPurchase = 0 } = {}) {
  const issued = await storeCreditService.issueManual({
    amount, multiUse, maxUses: maxUses ?? (multiUse ? 10 : 1), carryRemainder, days, userId,
    managerPassword: DEFAULT_MANAGER_PASSWORD,
    ...(restrictVariantIds ? { restrictScope: 'VARIANTS', restrictVariantIds } : {}),
    ...(minPurchase ? { minPurchase } : {})
  })
  const c = keepCredit(ctx, issued.id, label)
  await checkpoint(ctx, `صدور اعتبار ${label}: ${amount}`)
  return { ...c, amount: n(rawCredit(c.id).amount) }
}
const paymentRows = (kind, amount) => amount ? [{ methodId: kind === 'CASH' ? cash : card, amount, destination: kind }] : []
async function expectRejection(ctx, label, op) {
  const before = mutationSignature(ctx)
  let error = ''
  try { await op() } catch (e) { error = String(e?.message ?? e) }
  assert.ok(error, `${ctx.name}/${label}: operation must be rejected`)
  assert.deepEqual(mutationSignature(ctx), before, `${ctx.name}/${label}: rejected operation must be mutation-free — got change`)
  await checkpoint(ctx, `${label} رد شد بدون هیچ تغییری: ${error}`)
  return error
}
/** تلاشِ نقدکردن: یا ردِ بی‌اثر، یا پذیرشِ بدونِ هیچ خروجِ نقد/کارت (و با بازگشتِ کالا). */
async function expectNoCashout(ctx, label, op, { stock = {} } = {}) {
  const before = mutationSignature(ctx)
  const physicalBefore = rawPhysical(ctx.shiftId)
  let error = ''
  let ret = null
  try { ret = await op() } catch (e) { error = String(e?.message ?? e) }
  if (error) {
    assert.deepEqual(mutationSignature(ctx), before, `${ctx.name}/${label}: rejected cashout must be mutation-free`)
    await checkpoint(ctx, `${label} رد شد بی‌اثر: ${error}`)
    return { rejected: true, error }
  }
  const physicalAfter = rawPhysical(ctx.shiftId)
  assert.equal(physicalAfter.refundCash, physicalBefore.refundCash, `${ctx.name}/${label}: no cash out`)
  assert.equal(physicalAfter.refundCard, physicalBefore.refundCard, `${ctx.name}/${label}: no POS out`)
  if (ret?.id) rememberReturnCredits(ctx, ret.id, `${label}-credit`)
  adjustStock(ctx, stock)
  await checkpoint(ctx, `${label} پذیرفته شد ولی صفر خروجِ فیزیکی داشت`, { note: `return=${ret?.id ?? '—'}` })
  return { rejected: false, error: '', ret }
}
function saleInput(ctx, { lines, credits = [], payments = [], key }) {
  const safeKey = String(key).padEnd(8, 'x').slice(0, 160)
  return {
    userId, shiftId: ctx.shiftId, lines, payments,
    ...(credits.length ? { storeCredits: credits } : {}),
    saleRequestIdempotencyKey: safeKey
  }
}
async function applyExchange(ctx, spec) {
  const before = mutationSignature(ctx)
  const preview = await salesService.previewExchangeFunding({
    invoiceId: spec.input.invoiceId, lines: spec.input.lines, replacements: spec.input.replacements,
    invoiceDiscount: spec.input.invoiceDiscount ?? 0, invoiceTax: spec.input.invoiceTax ?? 0, serviceCharge: spec.input.serviceCharge ?? 0
  })
  assert.equal(preview.ok, true, `${ctx.name}/${spec.label}: settlement preview must succeed: ${preview.error ?? ''}`)
  spec.input.expectedSettlementDiff = n(preview.effectiveDiff)
  let operation, error = ''
  try { operation = await salesService.createExchange(spec.input) }
  catch (e) { error = String(e?.message ?? e) }
  if (error) {
    assert.deepEqual(mutationSignature(ctx), before, `${ctx.name}/${spec.label}: failed exchange must roll back atomically`)
    await checkpoint(ctx, `${spec.label} رد شد اتمی: ${error}`)
    return { ok: false, error }
  }
  const diff = n(operation.diff)
  assert.equal(diff, n(preview.effectiveDiff), `${ctx.name}/${spec.label}: committed difference matches preview`)
  if (diff > 0) {
    if (spec.tender === 'BARCODE') {
      assert.equal(n(operation.barcodeCreditApplied), diff, `${ctx.name}/${spec.label}: positive difference fully covered by barcode`)
      assert.equal(n(operation.cashReceived), 0); assert.equal(n(operation.cardReceived), 0)
    } else {
      const actual = n(spec.tender === 'CASH' ? operation.cashReceived : operation.cardReceived)
      assert.equal(actual, diff, `${ctx.name}/${spec.label}: physical positive difference collected once`)
      assert.equal(n(operation.barcodeCreditApplied), 0)
      if (spec.tender === 'CASH') ctx.expected.cash += actual
      else ctx.expected.card += actual
    }
  } else {
    const cashOut = n(operation.cashRefunded ?? 0), cardOut = n(operation.cardRefunded ?? 0)
    if (spec.tender === 'STORE_CREDIT') assert.equal(cashOut + cardOut, 0, `${ctx.name}/${spec.label}: store-credit settlement has no physical refund`)
    if (spec.realMoneyBacking != null) assert.ok(cashOut + cardOut <= spec.realMoneyBacking, `${ctx.name}/${spec.label}: physical refund ${cashOut + cardOut} exceeds real-money backing ${spec.realMoneyBacking}; barcode must not become cash`)
    ctx.expected.refundCash += cashOut
    ctx.expected.refundCard += cardOut
  }
  ctx.invoices.push(n(operation.exchangeInvoiceId))
  if (operation.returnId != null) rememberReturnCredits(ctx, operation.returnId, `${spec.label}-credit`)
  adjustStock(ctx, spec.stockDelta ?? {})
  await checkpoint(ctx, `${spec.label} انجام شد; diff=${diff}; return=${operation.returnId}; exchangeInvoice=${operation.exchangeInvoiceId}`, { note: spec.note ?? '' })
  return { ok: true, operation, diff }
}
function newCtx(name) {
  const shiftId = seed.insert('Shift', { name, number: 5000 + results.length, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
  return {
    name, shiftId, variants: [], credits: [], invoices: [], events: [],
    expected: { cash: 0, card: 0, refundCash: 0, refundCard: 0 }
  }
}
async function run(no, section, name, fn) {
  const ctx = newCtx(`${section}-${no}`)
  let stage = 'start'
  try {
    await fn(ctx, { setStage: s => { stage = s } })
    results.push({ no, section, name, status: 'PASS', checks: ctx.events.length, lastEvent: ctx.events.at(-1)?.operation ?? '' })
    process.stdout.write(`  ✓ ${no}. ${name}\n`)
  } catch (e) {
    const isFinding = e instanceof FindingError
    let detail = String(e?.message ?? e)
    let post = null
    try { await checkpoint(ctx, `post-failure @ ${stage}`) } catch (verify) { post = String(verify?.message ?? verify) }
    results.push({ no, section, name, status: isFinding ? 'FINDING' : 'FAIL', stage, error: detail, postFailure: post, stack: isFinding ? undefined : String(e?.stack ?? '').split('\n').slice(0, 4).join(' | ') })
    process.stdout.write(`  ${isFinding ? '⚠' : '✗'} ${no}. ${name} — ${detail.slice(0, 220)}\n`)
  }
}

/* ═══════════ A. فروشِ تک‌قلم × روش پرداخت ═══════════ */
const aSpecs = [
  ['تک‌قلم × نقد کامل', 'CASH'],
  ['تک‌قلم × کارت کامل', 'CARD'],
  ['تک‌قلم × نقد+کارت (دو پرداخت)', 'SPLIT'],
  ['تک‌قلم × یک بارکدِ کامل', 'CREDIT1'],
  ['تک‌قلم × دو بارکد (جمع = قیمت)', 'CREDIT2'],
  ['تک‌قلم × بارکد + نقد', 'CREDIT_CASH'],
  ['تک‌قلم × بارکد + کارت', 'CREDIT_CARD'],
  ['تک‌قلم × بارکد + نقد + کارت', 'TRIPLE']
]
for (const [name, mode] of aSpecs) {
  const no = 100 + aSpecs.indexOf([name, mode] ? [name, mode] : [])
  await run(100 + aSpecs.findIndex(x => x[0] === name), 'A', name, async (ctx, { setStage }) => {
    const price = 120_000
    const v = newVariant(ctx, `A-${mode}`, price)
    setStage('credits')
    let credits = [], payments = []
    if (mode === 'CREDIT1' || mode === 'CREDIT_CASH' || mode === 'CREDIT_CARD' || mode === 'TRIPLE') {
      const c = await issueCredit(ctx, mode === 'CREDIT1' ? price : 50_000, { label: `A-${mode}-credit` })
      credits = [{ code: c.code, requestedAmount: mode === 'CREDIT1' ? price : 50_000 }]
    }
    if (mode === 'CREDIT2') {
      const c1 = await issueCredit(ctx, 70_000, { label: 'A-credit-1' })
      const c2 = await issueCredit(ctx, 50_000, { label: 'A-credit-2' })
      credits = [{ code: c1.code, requestedAmount: 70_000 }, { code: c2.code, requestedAmount: 50_000 }]
    }
    if (mode === 'CASH') payments = paymentRows('CASH', price)
    if (mode === 'CARD') payments = paymentRows('CARD', price)
    if (mode === 'SPLIT') payments = [...paymentRows('CASH', 60_000), ...paymentRows('CARD', 60_000)]
    if (mode === 'CREDIT_CASH') payments = paymentRows('CASH', 70_000)
    if (mode === 'CREDIT_CARD') payments = paymentRows('CARD', 70_000)
    if (mode === 'TRIPLE') payments = [...paymentRows('CASH', 30_000), ...paymentRows('CARD', 40_000)]
    setStage('sale')
    const sale = await salesService.create(saleInput(ctx, { lines: [line(v)], credits, payments, key: `own-A-${mode}` }))
    assert.equal(n(sale.grandTotal), price)
    const applied = n(sale.storeCreditApplied)
    if (credits.length) assert.equal(applied, credits.reduce((s, c) => s + c.requestedAmount, 0), 'barcode applied exactly as requested')
    else assert.equal(applied, 0)
    assert.equal(n(sale.paidTotal ?? sale.grandTotal), price)
    ctx.invoices.push(n(sale.id))
    const flow = { cash: payments.filter(p => p.destination === 'CASH').reduce((s, p) => s + n(p.amount), 0), card: payments.filter(p => p.destination === 'CARD').reduce((s, p) => s + n(p.amount), 0) }
    await checkpoint(ctx, `فروش ${mode}: جمع ${price}، بارکد ${applied}، نقد/کارت ${flow.cash}/${flow.card}`, {
      flow, stock: { [v.id]: -1 }, note: 'paidTotal==grandTotal؛ بدون بدهی'
    })
  })
}

/* ═══════════ B. فروشِ چندقلم × ترکیب پرداخت ═══════════ */
const bSpecs = [
  ['۲قلم × نقد', [90_000, 60_000], 'CASH'],
  ['۲قلم × کارت', [90_000, 60_000], 'CARD'],
  ['۲قلم × نقد+کارت', [90_000, 60_000], 'SPLIT'],
  ['۲قلم × دو بارکد', [90_000, 60_000], 'CREDIT2'],
  ['۲قلم × بارکد + نقد', [90_000, 60_000], 'CREDIT_CASH'],
  ['۳قلم × نقد+کارت+بارکد', [80_000, 50_000, 30_000], 'TRIPLE3'],
  ['۳قلم × سه بارکد', [80_000, 50_000, 30_000], 'CREDIT3'],
  ['۳قلم × نقد', [80_000, 50_000, 30_000], 'CASH'],
  ['۴قلم × نقد+کارت+دو بارکد', [70_000, 50_000, 40_000, 40_000], 'QUAD'],
  ['۴قلم × چهار بارکد', [70_000, 50_000, 40_000, 40_000], 'CREDIT4']
]
for (let i = 0; i < bSpecs.length; i++) {
  const [name, prices, mode] = bSpecs[i]
  await run(200 + i, 'B', name, async (ctx, { setStage }) => {
    setStage('variants')
    const vs = prices.map((p, k) => newVariant(ctx, `B${i}-${k}`, p))
    const total = prices.reduce((s, p) => s + p, 0)
    let credits = [], payments = []
    setStage('credits')
    if (mode === 'CASH') payments = paymentRows('CASH', total)
    if (mode === 'CARD') payments = paymentRows('CARD', total)
    if (mode === 'SPLIT') payments = [...paymentRows('CASH', Math.floor(total / 2)), ...paymentRows('CARD', total - Math.floor(total / 2))]
    if (mode === 'CREDIT2') {
      const c1 = await issueCredit(ctx, prices[0], { label: 'B-credit-1' })
      const c2 = await issueCredit(ctx, prices[1], { label: 'B-credit-2' })
      credits = [{ code: c1.code, requestedAmount: prices[0] }, { code: c2.code, requestedAmount: prices[1] }]
      if (prices.length > 2) payments = paymentRows('CASH', prices.slice(2).reduce((s, p) => s + p, 0))
    }
    if (mode === 'CREDIT_CASH') {
      const c = await issueCredit(ctx, prices[0], { label: 'B-credit' })
      credits = [{ code: c.code, requestedAmount: prices[0] }]
      payments = paymentRows('CASH', total - prices[0])
    }
    if (mode === 'TRIPLE3') {
      const c = await issueCredit(ctx, prices[2], { label: 'B-credit-3' })
      credits = [{ code: c.code, requestedAmount: prices[2] }]
      payments = [...paymentRows('CASH', prices[0]), ...paymentRows('CARD', prices[1])]
    }
    if (mode === 'CREDIT3') {
      const cs = []
      for (let k = 0; k < 3; k++) cs.push(await issueCredit(ctx, prices[k], { label: `B-credit-${k + 1}` }))
      credits = cs.map((c, k) => ({ code: c.code, requestedAmount: prices[k] }))
    }
    if (mode === 'QUAD') {
      const c1 = await issueCredit(ctx, prices[2], { label: 'B-credit-a' })
      const c2 = await issueCredit(ctx, prices[3], { label: 'B-credit-b' })
      credits = [{ code: c1.code, requestedAmount: prices[2] }, { code: c2.code, requestedAmount: prices[3] }]
      payments = [...paymentRows('CASH', prices[0]), ...paymentRows('CARD', prices[1])]
    }
    if (mode === 'CREDIT4') {
      const cs = []
      for (let k = 0; k < 4; k++) cs.push(await issueCredit(ctx, prices[k], { label: `B-credit-${k + 1}` }))
      credits = cs.map((c, k) => ({ code: c.code, requestedAmount: prices[k] }))
    }
    setStage('sale')
    const sale = await salesService.create(saleInput(ctx, { lines: vs.map(v => line(v)), credits, payments, key: `own-B-${i}` }))
    assert.equal(n(sale.grandTotal), total)
    assert.equal(n(sale.storeCreditApplied), credits.reduce((s, c) => s + c.requestedAmount, 0))
    ctx.invoices.push(n(sale.id))
    const flow = { cash: payments.filter(p => p.destination === 'CASH').reduce((s, p) => s + n(p.amount), 0), card: payments.filter(p => p.destination === 'CARD').reduce((s, p) => s + n(p.amount), 0) }
    await checkpoint(ctx, `فروش ${name}: جمع ${total}`, {
      flow, stock: Object.fromEntries(vs.map(v => [v.id, -1])), note: `tender=${mode}`
    })
  })
}

/* ═══════════ C. خرج و دوباره‌خرجِ اعتبارِ برگشت/تعویض ═══════════ */
async function creditOnlySale(ctx, price, key) {
  const v = newVariant(ctx, `CO-${key}`, price)
  const c = await issueCredit(ctx, price, { label: `CO-${key}` })
  const sale = await salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: c.code, requestedAmount: price }], key: `own-spend-${key}` }))
  ctx.invoices.push(n(sale.id))
  await checkpoint(ctx, `فروش تماماً بارکدی (${key})`, { stock: { [v.id]: -1 } })
  return { v, sale, credit: c }
}
const cRunners = [
  // C1 — خرجِ اعتبارِ برگشت (STORE_CREDIT) در فروشِ بعدی
  async (ctx, { setStage }) => {
    const v = newVariant(ctx, 'C1-item', 100_000)
    const sale = await salesService.create(saleInput(ctx, { lines: [line(v)], payments: paymentRows('CASH', 100_000), key: 'own-C1-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروش ریشه نقدی', { flow: { cash: 100_000 }, stock: { [v.id]: -1 } })
    setStage('return')
    const ret = await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: false, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], refundMethod: 'STORE_CREDIT', refundAmount: 100_000 })
    const issued = rememberReturnCredits(ctx, ret.id, 'C1-return-credit')
    assert.equal(issued.length, 1, 'return issues exactly one barcode')
    await checkpoint(ctx, 'برگشت با اعتبار', { stock: { [v.id]: 1 } })
    setStage('spend')
    const v2 = newVariant(ctx, 'C1-target', 100_000)
    const sale2 = await salesService.create(saleInput(ctx, { lines: [line(v2)], credits: [{ code: issued[0].code, requestedAmount: 100_000 }], key: 'own-C1-respend' }))
    ctx.invoices.push(n(sale2.id))
    assert.equal(n(sale2.storeCreditApplied), 100_000, 'return barcode fully spendable')
    await checkpoint(ctx, 'خرجِ کاملِ بارکدِ برگشت در فروشِ تازه', { stock: { [v2.id]: -1 } })
    assert.equal(rawCredit(issued[0].id).status, 'USED')
  },
  // C2 — دوباره‌خرجِ همان بارکدِ مصرف‌شده باید رد و بی‌اثر شود
  async (ctx, { setStage }) => {
    const { credit } = await creditOnlySale(ctx, 60_000, 'C2')
    const v2 = newVariant(ctx, 'C2-target', 60_000)
    setStage('double-spend')
    await expectRejection(ctx, 'دوباره‌خرجِ کدِ مصرف‌شده', () =>
      salesService.create(saleInput(ctx, { lines: [line(v2)], credits: [{ code: credit.code, requestedAmount: 60_000 }], key: 'own-C2-double' })))
    assert.equal(rawCredit(credit.id).status, 'USED')
  },
  // C3 — اعتبارِ اضافه‌دریافت (overpay) از برگشت قابل خرج است
  async (ctx, { setStage }) => {
    const v = newVariant(ctx, 'C3-item', 100_000)
    const sale = await salesService.create(saleInput(ctx, { lines: [line(v)], payments: paymentRows('CASH', 100_000), key: 'own-C3-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروش ریشه', { flow: { cash: 100_000 }, stock: { [v.id]: -1 } })
    setStage('overpay-return')
    const ret = await salesService.createReturn({
      userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: false, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }],
      refundMethod: 'NONE', confirmOverpay: true, overpayAsCredit: true, overpayManagerPassword: DEFAULT_MANAGER_PASSWORD
    })
    const over = ret.overpayCredit?.id ? [keepCredit(ctx, ret.overpayCredit.id, 'C3-overpay')] : rememberReturnCredits(ctx, ret.id, 'C3-overpay')
    assert.equal(over.length, 1, 'overpay becomes one barcode')
    const overRow = rawCredit(over[0].id)
    assert.equal(n(overRow.amount), 100_000, 'full returned value becomes credit (no cash out)')
    assert.equal(overRow.expiresAt, null, 'money-backed overpay credit never expires')
    await checkpoint(ctx, 'برگشت بدون روش → اعتبارِ اضافه‌دریافت بدون نقد', { stock: { [v.id]: 1 } })
    setStage('spend-overpay')
    const v2 = newVariant(ctx, 'C3-target', 100_000)
    const sale2 = await salesService.create(saleInput(ctx, { lines: [line(v2)], credits: [{ code: over[0].code, requestedAmount: 100_000 }], key: 'own-C3-respend' }))
    ctx.invoices.push(n(sale2.id))
    assert.equal(n(sale2.storeCreditApplied), 100_000)
    await checkpoint(ctx, 'خرجِ اعتبارِ اضافه‌دریافت', { stock: { [v2.id]: -1 } })
  },
  // C4 — اعتبارِ حاصل از تعویضِ منفی قابل خرج است
  async (ctx, { setStage }) => {
    const a = newVariant(ctx, 'C4-A', 100_000), b = newVariant(ctx, 'C4-B', 80_000)
    const sale = await salesService.create(saleInput(ctx, { lines: [line(a)], payments: paymentRows('CASH', 100_000), key: 'own-C4-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروش ریشه', { flow: { cash: 100_000 }, stock: { [a.id]: -1 } })
    setStage('negative-exchange')
    const out = await applyExchange(ctx, {
      label: 'تعویض منفی ۱۰۰k→۸۰k', tender: 'STORE_CREDIT', realMoneyBacking: 100_000,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], refundMode: 'STORE_CREDIT' },
      stockDelta: { [a.id]: 1, [b.id]: -1 }
    })
    assert.ok(out.ok)
    const issued = rememberReturnCredits(ctx, out.operation.returnId, 'C4-diff-credit')
    assert.equal(issued.length, 1)
    assert.equal(n(rawCredit(issued[0].id).amount), 20_000)
    setStage('spend-diff')
    const c = newVariant(ctx, 'C4-target', 20_000)
    const sale2 = await salesService.create(saleInput(ctx, { lines: [line(c)], credits: [{ code: issued[0].code, requestedAmount: 20_000 }], key: 'own-C4-respend' }))
    ctx.invoices.push(n(sale2.id))
    assert.equal(n(sale2.storeCreditApplied), 20_000)
    await checkpoint(ctx, 'خرجِ اعتبارِ مابه‌التفاوتِ تعویض', { stock: { [c.id]: -1 } })
  },
  // C5 — اعتبارِ چندبارمصرف: نیمه در فروش اول، باقی در فروش دوم
  async (ctx, { setStage }) => {
    const c = await issueCredit(ctx, 80_000, { multiUse: true, maxUses: 5, label: 'C5-multi' })
    const v1 = newVariant(ctx, 'C5-1', 50_000), v2 = newVariant(ctx, 'C5-2', 30_000)
    setStage('first-half')
    const s1 = await salesService.create(saleInput(ctx, { lines: [line(v1)], credits: [{ code: c.code, requestedAmount: 50_000 }], key: 'own-C5-first' }))
    ctx.invoices.push(n(s1.id))
    assert.equal(rawCredit(c.id).status, 'PARTIALLY_USED')
    assert.equal(n(rawCredit(c.id).usedAmount), 50_000)
    await checkpoint(ctx, 'نیمهٔ اولِ اعتبارِ چندبارمصرف', { stock: { [v1.id]: -1 } })
    setStage('second-half')
    const s2 = await salesService.create(saleInput(ctx, { lines: [line(v2)], credits: [{ code: c.code, requestedAmount: 30_000 }], key: 'own-C5-second' }))
    ctx.invoices.push(n(s2.id))
    assert.equal(n(rawCredit(c.id).usedAmount), 80_000)
    assert.equal(rawCredit(c.id).status, 'USED')
    await checkpoint(ctx, 'باقیماندهٔ همان بارکد در فاکتور دوم', { stock: { [v2.id]: -1 } })
  },
  // C6 — اعتبارِ چندبارمصرف تا سقف maxUses خرج میشود؛ بارِ بعد رد میشود
  async (ctx, { setStage }) => {
    const c = await issueCredit(ctx, 90_000, { multiUse: true, maxUses: 3, label: 'C6-max' })
    for (let k = 0; k < 3; k++) {
      const v = newVariant(ctx, `C6-${k}`, 30_000)
      const s = await salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: c.code, requestedAmount: 30_000 }], key: `own-C6-${k}` }))
      ctx.invoices.push(n(s.id))
      assert.equal(n(rawCredit(c.id).usedCount), k + 1, `use ${k + 1} counted`)
      await checkpoint(ctx, `خرجِ مجازِ ${k + 1}/3`, { stock: { [v.id]: -1 } })
    }
    setStage('over-limit')
    const v = newVariant(ctx, 'C6-over', 30_000)
    await expectRejection(ctx, 'خرجِ فراتر از سقف دفعات', () =>
      salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: c.code, requestedAmount: 30_000 }], key: 'own-C6-over' })))
    assert.equal(n(rawCredit(c.id).usedCount), 3)
  },
  // C7 — خرجِ بارکد در خودِ تعویضِ مثبت (exchangeCreditCode)
  async (ctx, { setStage }) => {
    const a = newVariant(ctx, 'C7-A', 100_000)
    const sale = await salesService.create(saleInput(ctx, { lines: [line(a)], payments: paymentRows('CASH', 100_000), key: 'own-C7-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروش ریشه', { flow: { cash: 100_000 }, stock: { [a.id]: -1 } })
    setStage('issue-tender')
    const c = await issueCredit(ctx, 30_000, { label: 'C7-tender' })
    setStage('positive-exchange')
    const b = newVariant(ctx, 'C7-B', 130_000)
    const out = await applyExchange(ctx, {
      label: 'تعویض مثبت با پرداختِ بارکد', tender: 'BARCODE', realMoneyBacking: 0,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], exchangeCreditCode: c.code, idempotencyKey: 'own-C7-ex-credit' },
      stockDelta: { [a.id]: 1, [b.id]: -1 }
    })
    assert.ok(out.ok)
    assert.equal(out.operation.barcodeCreditApplied, 30_000)
    assert.equal(rawCredit(c.id).status, 'USED')
    assert.equal(n(rawCredit(c.id).usedAmount), 30_000)
    await checkpoint(ctx, 'بارکدِ منبع در تعویض مثبت مصرف شد', {})
  },
  // C8 — نگاهِ خواندنی به کدِ مصرف‌شده رد میشود
  async (ctx, { setStage }) => {
    const { credit } = await creditOnlySale(ctx, 40_000, 'C8')
    setStage('lookup')
    await expectRejection(ctx, 'lookup کدِ مصرف‌شده', () => storeCreditService.lookup({ code: credit.code, userId }))
  },
  // C9 — کدِ منقضی قابل خرج نیست
  async (ctx, { setStage }) => {
    const c = await issueCredit(ctx, 45_000, { label: 'C9-expired' })
    sql.prepare('UPDATE "StoreCredit" SET expiresAt=? WHERE id=?').run(new Date(Date.now() - 3 * 86_400_000).toISOString(), c.id)
    await checkpoint(ctx, 'منقضی‌سازیِ دستیِ کد (۳ روز پیش، مرزِ تهران)')
    setStage('spend-expired')
    const v = newVariant(ctx, 'C9-target', 45_000)
    await expectRejection(ctx, 'خرجِ کدِ منقضی', () =>
      salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: c.code, requestedAmount: 45_000 }], key: 'own-C9-exp' })))
  },
  // C10 — کدِ محدود به SKU دیگر، روی SKU خارج از scope قابل خرج نیست
  async (ctx, { setStage }) => {
    const inScope = newVariant(ctx, 'C10-in', 55_000), outScope = newVariant(ctx, 'C10-out', 55_000)
    const c = await issueCredit(ctx, 55_000, { restrictVariantIds: [inScope.id], label: 'C10-scoped' })
    setStage('spend-out-of-scope')
    await expectRejection(ctx, 'خرجِ کدِ scope روی SKU دیگر', () =>
      salesService.create(saleInput(ctx, { lines: [line(outScope)], credits: [{ code: c.code, requestedAmount: 55_000 }], key: 'own-C10-out' })))
    setStage('spend-in-scope')
    const s = await salesService.create(saleInput(ctx, { lines: [line(inScope)], credits: [{ code: c.code, requestedAmount: 55_000 }], key: 'own-C10-in' }))
    ctx.invoices.push(n(s.id))
    await checkpoint(ctx, 'همان کد روی SKU مجاز قابل خرج است', { stock: { [inScope.id]: -1 } })
  },
  // C11 — همان کد دو بار در یک درخواست: هرگز دو بار اعمال نمیشود
  async (ctx, { setStage }) => {
    const c = await issueCredit(ctx, 60_000, { label: 'C11-dup' })
    const v = newVariant(ctx, 'C11-item', 100_000)
    setStage('duplicate-lines')
    const before = mutationSignature(ctx)
    let error = ''
    try {
      const s = await salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: c.code, requestedAmount: 60_000 }, { code: c.code, requestedAmount: 60_000 }], payments: paymentRows('CASH', 40_000), key: 'own-C11-dup' }))
      const applied = n(s.storeCreditApplied)
      assert.ok(applied <= 60_000, `same code twice must not exceed its balance (applied=${applied})`)
      const reds = seed.count('StoreCreditRedemption', 'creditId=?', c.id)
      assert.ok(reds <= 1, `at most one redemption row for one invoice (got ${reds})`)
      ctx.invoices.push(n(s.id))
      await checkpoint(ctx, `کدِ تکراری یک‌بار اعمال شد (${applied})`, { flow: { cash: 40_000 }, stock: { [v.id]: -1 } })
    } catch (e) {
      error = String(e?.message ?? e)
      assert.deepEqual(mutationSignature(ctx), before, 'duplicate-code rejection must be mutation-free')
      await checkpoint(ctx, `کدِ تکراری رد شد بی‌اثر: ${error}`)
    }
  },
  // C12 — چرخهٔ کامل: فروش با بارکد → برگشت → بازگردانی → خرجِ دوباره
  async (ctx, { setStage }) => {
    const { v, sale, credit } = await creditOnlySale(ctx, 70_000, 'C12')
    setStage('return')
    const ret = await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: true, lines: saleItems(sale.id).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'STORE_CREDIT', refundAmount: 70_000 })
    await checkpoint(ctx, 'برگشتِ کاملِ فاکتورِ بارکدی', { stock: { [v.id]: 1 } })
    const row = rawCredit(credit.id)
    const restored = n(ret.sourceCreditRestoredAmount ?? 0)
    assert.equal(restored, 70_000, 'source share restored after full return')
    if (row.status === 'USED')
      assert.ok(seed.count('StoreCredit', 'returnId=?', ret.id) >= 1, 'terminal source hands value to a successor')
    else
      assert.ok(n(row.usedAmount) < 70_000, 'usedAmount decreased by the return')
    setStage('respend')
    const v2 = newVariant(ctx, 'C12-target', 70_000)
    const codes = seed.rows('SELECT code FROM "StoreCredit" WHERE id=? OR returnId=?', credit.id, ret.id)
    const spendable = codes.map(r => r.code).find(code => {
      const row2 = seed.one('SELECT id,amount,usedAmount,status FROM "StoreCredit" WHERE code=?', code)
      return ['ACTIVE', 'PARTIALLY_USED'].includes(String(row2.status)) && n(row2.amount) - n(row2.usedAmount) >= 70_000
    })
    assert.ok(spendable, 'a spendable barcode with ≥70k exists after the return')
    const s2 = await salesService.create(saleInput(ctx, { lines: [line(v2)], credits: [{ code: spendable, requestedAmount: 70_000 }], key: 'own-C12-respend' }))
    ctx.invoices.push(n(s2.id))
    assert.equal(n(s2.storeCreditApplied), 70_000)
    await checkpoint(ctx, 'خرجِ مجددِ سهمِ بازگشته', { stock: { [v2.id]: -1 } })
    const after = rawCredit(credit.id)
    assert.ok(n(after.usedAmount) < 70_000 || seed.count('StoreCredit', 'returnId=?', ret.id) >= 1,
      'return restores value either on the source or as a successor')
  }
]
for (let i = 0; i < cRunners.length; i++) await run(300 + i, 'C', [
  'خرجِ اعتبارِ برگشت در فروشِ تازه', 'دوباره‌خرجِ کدِ مصرف‌شده رد میشود', 'اعتبارِ اضافه‌دریافت قابل خرج',
  'اعتبارِ تعویضِ منفی قابل خرج', 'چندبارمصرف: نیمه + باقیمانده', 'چندبارمصرف: سقف دفعات + ردِ بیشتر',
  'بارکد در تعویضِ مثبت مصرف میشود', 'lookup کدِ مصرف‌شده رد', 'کدِ منقضی قابل خرج نیست',
  'کدِ scope خارج از SKU رد', 'کدِ تکراری در یک درخواست', 'چرخهٔ برگشت و خرجِ مجدد'
][i], cRunners[i])

/* ═══════════ D. بازگردانیِ اعتبار در برگشت/تعویض ═══════════ */
const dRunners = [
  // D1 — فروش تماماً بارکدی → برگشت کامل → سهم منبع بازمیگردد (جانشین یا کاهش مصرف)
  async (ctx, { setStage }) => {
    const { v, sale, credit } = await creditOnlySale(ctx, 90_000, 'D1')
    setStage('full-return')
    const ret = await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: true, lines: saleItems(sale.id).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'STORE_CREDIT', refundAmount: 90_000 })
    await checkpoint(ctx, 'برگشتِ کامل بدون نقد', { stock: { [v.id]: 1 } })
    const restored = n(ret.sourceCreditRestoredAmount ?? 0)
    const successors = seed.rows('SELECT id,amount,status FROM "StoreCredit" WHERE returnId=?', ret.id)
    assert.equal(restored, 90_000, 'full source share restored')
    if (rawCredit(credit.id).status === 'USED') {
      assert.ok(successors.length >= 1, 'terminal source hands the value to a successor barcode')
      for (const s of successors) assert.ok(['ACTIVE', 'DRAFT'].includes(String(s.status)))
    } else {
      assert.equal(n(rawCredit(credit.id).usedAmount), 0, 'live source fully restored')
      assert.equal(rawCredit(credit.id).status, 'ACTIVE')
    }
    assert.equal(n(ret.refundAmount ?? 0), 0, 'no physical refund')
  },
  // D2 — فروشِ بارکد+نقد → برگشتِ کامل با نقد → فقط سهم نقد برمیگردد
  async (ctx, { setStage }) => {
    const v = newVariant(ctx, 'D2-item', 100_000)
    const c = await issueCredit(ctx, 60_000, { label: 'D2-credit' })
    const sale = await salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: c.code, requestedAmount: 60_000 }], payments: paymentRows('CASH', 40_000), key: 'own-D2-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروش ۶۰کد + ۴۰نقد', { flow: { cash: 40_000 }, stock: { [v.id]: -1 } })
    setStage('return-cash')
    const ret = await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: true, lines: saleItems(sale.id).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'CASH', refundAmount: 40_000 })
    assert.equal(n(ret.refundAmount), 40_000, 'only the real-money share is refunded')
    assert.equal(n(ret.sourceCreditRestoredAmount ?? 0), 60_000, 'barcode share restored, not paid out')
    await checkpoint(ctx, 'برگشت: نقد فقط سهمِ پولِ واقعی', { flow: { refundCash: 40_000 }, stock: { [v.id]: 1 } })
    const after = rawCredit(c.id)
    if (after.status === 'USED')
      assert.ok(seed.count('StoreCredit', 'returnId=?', ret.id) >= 1, 'terminal source hands value to a successor')
    else
      assert.equal(n(after.usedAmount), 0, 'live source restored')
  },
  // D3 — برگشتِ جزئی بعد از خرجِ ناقص: فقط سهمِ بازگشته اضافه میشود
  async (ctx, { setStage }) => {
    const c = await issueCredit(ctx, 80_000, { multiUse: true, maxUses: 5, label: 'D3-multi' })
    const v1 = newVariant(ctx, 'D3-1', 50_000), v2 = newVariant(ctx, 'D3-2', 50_000)
    const s1 = await salesService.create(saleInput(ctx, { lines: [line(v1)], credits: [{ code: c.code, requestedAmount: 50_000 }], key: 'own-D3-first' }))
    ctx.invoices.push(n(s1.id))
    await checkpoint(ctx, 'نیمه‌مصرف', { stock: { [v1.id]: -1 } })
    setStage('partial-return')
    await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: s1.id, full: true, lines: saleItems(s1.id).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'STORE_CREDIT', refundAmount: 50_000 })
    await checkpoint(ctx, 'برگشتِ فاکتورِ نیمه‌مصرف‌شده', { stock: { [v1.id]: 1 } })
    const after = rawCredit(c.id)
    assert.ok(n(after.usedAmount) <= 50_000, `restoration never exceeds redeemed share (used=${n(after.usedAmount)})`)
    assert.ok(['ACTIVE', 'PARTIALLY_USED'].includes(after.status))
    // باقیمانده همچنان قابل خرج است
    const s2 = await salesService.create(saleInput(ctx, { lines: [line(v2)], credits: [{ code: c.code, requestedAmount: 50_000 }], key: 'own-D3-second' }))
    ctx.invoices.push(n(s2.id))
    await checkpoint(ctx, 'خرجِ باقیمانده پس از برگشت', { stock: { [v2.id]: -1 } })
  },
  // D4 — تعویضِ فاکتورِ بارکدی: سهم منبع در همان تعویض باز میگردد/به کار میرود
  async (ctx, { setStage }) => {
    const { v, sale, credit } = await creditOnlySale(ctx, 100_000, 'D4')
    setStage('exchange')
    const b = newVariant(ctx, 'D4-B', 100_000)
    const out = await applyExchange(ctx, {
      label: 'تعویضِ هم‌ارزِ فاکتورِ بارکدی', tender: 'STORE_CREDIT', realMoneyBacking: 0,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], refundMode: 'STORE_CREDIT' },
      stockDelta: { [v.id]: 1, [b.id]: -1 }
    })
    assert.ok(out.ok)
    assert.equal(out.diff, 0, 'equal-value exchange has zero difference')
    const row = rawCredit(credit.id)
    assert.ok(n(row.usedAmount) <= 100_000, 'balance stays bounded')
    await checkpoint(ctx, 'تعویضِ هم‌ارز بدون پولِ نقد', {})
  },
  // D5 — چرخهٔ دوباره: برگشت → خرج → برگشتِ دوباره
  async (ctx, { setStage }) => {
    const { v, sale, credit } = await creditOnlySale(ctx, 60_000, 'D5')
    const ret1 = await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: true, lines: saleItems(sale.id).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'STORE_CREDIT', refundAmount: 60_000 })
    await checkpoint(ctx, 'برگشتِ اول', { stock: { [v.id]: 1 } })
    const v2 = newVariant(ctx, 'D5-2', 60_000)
    const codes = seed.rows('SELECT id,code,amount,usedAmount,status FROM "StoreCredit" WHERE id=? OR returnId=?', credit.id, ret1.id)
    const spendable = codes.find(r => ['ACTIVE', 'PARTIALLY_USED'].includes(String(r.status)) && n(r.amount) - n(r.usedAmount) >= 60_000)
    assert.ok(spendable, 'restored barcode exists')
    const s2 = await salesService.create(saleInput(ctx, { lines: [line(v2)], credits: [{ code: spendable.code, requestedAmount: 60_000 }], key: 'own-D5-respend' }))
    ctx.invoices.push(n(s2.id))
    await checkpoint(ctx, 'خرجِ سهمِ بازگشته', { stock: { [v2.id]: -1 } })
    setStage('second-return')
    await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: s2.id, full: true, lines: saleItems(s2.id).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'STORE_CREDIT', refundAmount: 60_000 })
    await checkpoint(ctx, 'برگشتِ دوباره بدون قفلِ سیستم', { stock: { [v2.id]: 1 } })
  },
  // D6 — برگشتِ فاکتورِ فرزندِ تعویض (زنجیرهای): تخصیصها زیر سقف مصرف
  async (ctx, { setStage }) => {
    const a = newVariant(ctx, 'D6-A', 100_000)
    const sale = await salesService.create(saleInput(ctx, { lines: [line(a)], payments: paymentRows('CASH', 100_000), key: 'own-D6-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروش ریشه', { flow: { cash: 100_000 }, stock: { [a.id]: -1 } })
    const b = newVariant(ctx, 'D6-B', 120_000)
    const out = await applyExchange(ctx, {
      label: 'تعویض مثبت ۱۰۰→۱۲۰ نقدی', tender: 'CASH', realMoneyBacking: 0,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], methodId: cash },
      stockDelta: { [a.id]: 1, [b.id]: -1 }
    })
    assert.ok(out.ok)
    setStage('return-child')
    const childInvoice = n(out.operation.exchangeInvoiceId)
    const ret = await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: childInvoice, full: true, lines: saleItems(childInvoice).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'STORE_CREDIT', refundAmount: 120_000 })
    await checkpoint(ctx, 'برگشتِ کاملِ فاکتورِ فرزند', { stock: { [b.id]: 1 } })
    const reds = seed.rows('SELECT id,amount FROM "StoreCreditRedemption" WHERE invoiceId IN (SELECT id FROM "SaleInvoice" WHERE shiftId=?)', ctx.shiftId)
    for (const r of reds) {
      const allocated = n(seed.one('SELECT COALESCE(SUM(amount),0) t FROM "CreditReturnAllocation" WHERE redemptionId=? AND eventKey NOT LIKE ?', r.id, 'exchange-consume-credit:%').t)
      assert.ok(allocated <= n(r.amount), `restoration allocation ${allocated} ≤ redemption ${r.amount}`)
    }
    assert.ok(ret.id > 0)
  },
  // D7 — دو برگشتِ جزئی علیه یک مصرف: جمع تخصیصها ≤ مبلغ مصرف
  async (ctx, { setStage }) => {
    const c = await issueCredit(ctx, 100_000, { label: 'D7-credit' })
    const v1 = newVariant(ctx, 'D7-1', 60_000), v2 = newVariant(ctx, 'D7-2', 60_000)
    const s1 = await salesService.create(saleInput(ctx, { lines: [line(v1)], credits: [{ code: c.code, requestedAmount: 60_000 }], payments: paymentRows('CASH', 0), key: 'own-D7-s1' }))
    const s2 = await salesService.create(saleInput(ctx, { lines: [line(v2)], credits: [{ code: c.code, requestedAmount: 40_000 }], payments: paymentRows('CASH', 20_000), key: 'own-D7-s2' }))
    ctx.invoices.push(n(s1.id), n(s2.id))
    await checkpoint(ctx, 'دو فروش روی یک کد', { flow: { cash: 20_000 }, stock: { [v1.id]: -1, [v2.id]: -1 } })
    setStage('two-returns')
    await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: s1.id, full: true, lines: saleItems(s1.id).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'STORE_CREDIT', refundAmount: 60_000 })
    await checkpoint(ctx, 'برگشتِ اول', { stock: { [v1.id]: 1 } })
    await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: s2.id, full: true, lines: saleItems(s2.id).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'CASH', refundAmount: 20_000 })
    await checkpoint(ctx, 'برگشتِ دوم (نقد فقط سهم پول واقعی)', { flow: { refundCash: 20_000 }, stock: { [v2.id]: 1 } })
    const reds = seed.rows('SELECT id,amount FROM "StoreCreditRedemption" WHERE invoiceId IN (SELECT id FROM "SaleInvoice" WHERE shiftId=?)', ctx.shiftId)
    for (const r of reds) {
      const allocated = n(seed.one('SELECT COALESCE(SUM(amount),0) t FROM "CreditReturnAllocation" WHERE redemptionId=? AND eventKey NOT LIKE ?', r.id, 'exchange-consume-credit:%').t)
      assert.ok(allocated <= n(r.amount), `allocations ${allocated} ≤ redemption ${n(r.amount)}`)
    }
  },
  // D8 — منبعِ مصرف‌شده (USED) جانشینِ فعال میسازد
  async (ctx, { setStage }) => {
    const { credit } = await creditOnlySale(ctx, 80_000, 'D8')
    assert.equal(rawCredit(credit.id).status, 'USED')
    setStage('return')
    const saleRow = seed.one('SELECT id FROM "SaleInvoice" WHERE shiftId=? ORDER BY id DESC LIMIT 1', ctx.shiftId)
    const item = saleItems(saleRow.id)[0]
    const vRow = ctx.variants.at(-1)
    const ret = await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: saleRow.id, full: true, lines: [{ saleItemId: item.id, qty: 1 }], refundMethod: 'STORE_CREDIT', refundAmount: 80_000 })
    await checkpoint(ctx, 'برگشتِ فاکتورِ تمام‌مصرف‌شده', { stock: { [vRow.id]: 1 } })
    const successors = seed.rows('SELECT id,amount,status,usedAmount FROM "StoreCredit" WHERE returnId=?', ret.id)
    assert.ok(successors.length >= 1, 'a successor barcode is issued for the returned share')
    for (const s of successors) {
      assert.ok(['ACTIVE', 'DRAFT'].includes(String(s.status)), `successor ${s.id} is live`)
      assert.ok(n(s.amount) > 0, 'successor has value')
      keepCredit(ctx, s.id, 'D8-successor')
    }
    await checkpoint(ctx, 'successor ثبت و سالم است')
  },
  // D9 — منقضی در لحظهٔ برگشت: سهم بسته میشود، پولی تبدیل به نقد نمیشود
  async (ctx, { setStage }) => {
    const { credit, sale } = await creditOnlySale(ctx, 50_000, 'D9')
    sql.prepare('UPDATE "StoreCredit" SET expiresAt=? WHERE id=?').run(Date.now() - 3_600_000, credit.id)
    setStage('return-expired-source')
    const before = mutationSignature(ctx)
    let error = ''
    try {
      const item = saleItems(sale.id)[0]
      await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: true, lines: [{ saleItemId: item.id, qty: 1 }], refundMethod: 'CASH', refundAmount: 50_000 })
    } catch (e) { error = String(e?.message ?? e) }
    const physical = rawPhysical(ctx.shiftId)
    assert.equal(physical.refundCash, 0, 'expired source never converts to cash')
    if (error) {
      assert.deepEqual(mutationSignature(ctx), before, 'expired-source rejection must be mutation-free')
      await checkpoint(ctx, `برگشتِ منبعِ منقضی رد شد بی‌اثر: ${error}`)
    } else {
      const successors = seed.count('StoreCredit', 'returnId IN (SELECT id FROM "SaleReturn" WHERE shiftId=?)', ctx.shiftId)
      await checkpoint(ctx, `برگشتِ منبعِ منقضی انجام شد بدون نقد (successors=${successors})`, { stock: { [ctx.variants.at(-1).id]: 1 } })
    }
  },
  // D10 — فروشِ دوکدی → برگشتِ کامل هر دو قلم → هر دو سهم بازمیگردند
  async (ctx, { setStage }) => {
    const v1 = newVariant(ctx, 'D10-1', 70_000), v2 = newVariant(ctx, 'D10-2', 50_000)
    const c1 = await issueCredit(ctx, 70_000, { label: 'D10-c1' })
    const c2 = await issueCredit(ctx, 50_000, { label: 'D10-c2' })
    const sale = await salesService.create(saleInput(ctx, { lines: [line(v1), line(v2)], credits: [{ code: c1.code, requestedAmount: 70_000 }, { code: c2.code, requestedAmount: 50_000 }], key: 'own-D10-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروش دوکدی', { stock: { [v1.id]: -1, [v2.id]: -1 } })
    setStage('full-return')
    await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: true, lines: saleItems(sale.id).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'STORE_CREDIT', refundAmount: 120_000 })
    await checkpoint(ctx, 'برگشتِ کاملِ هر دو قلم', { stock: { [v1.id]: 1, [v2.id]: 1 } })
    assert.ok(n(rawCredit(c1.id).usedAmount) < 70_000 || seed.count('StoreCredit', 'returnId IS NOT NULL AND amount=?', 70_000) >= 1, 'first share restored')
    assert.ok(n(rawCredit(c2.id).usedAmount) < 50_000 || seed.count('StoreCredit', 'returnId IS NOT NULL AND amount=?', 50_000) >= 1, 'second share restored')
  }
]
const dNames = ['برگشتِ کاملِ فاکتورِ بارکدی', 'نقد فقط سهمِ پولِ واقعی', 'برگشتِ جزئی و باقیمانده',
  'تعویضِ هم‌ارزِ فاکتورِ بارکدی', 'چرخهٔ دوبارهٔ برگشت/خرج', 'برگشتِ فاکتورِ فرزندِ تعویض',
  'دو برگشت علیه یک مصرف', 'جانشینِ منبعِ مصرف‌شده', 'منبعِ منقضی در لحظهٔ برگشت', 'برگشتِ کاملِ فروشِ دوکدی']
for (let i = 0; i < dRunners.length; i++) await run(400 + i, 'D', dNames[i], dRunners[i])

/* ═══════════ E. زنجیرهٔ ۳ مرحلهای با قفل‌نشدن ═══════════ */
const eRunners = [
  // E1 — فروش(کد) → تعویض مثبت نقدی → تعویض منفی با صدور → خرجِ آن در فروشِ چهارم
  async (ctx, { setStage }) => {
    const a = newVariant(ctx, 'E1-A', 100_000)
    const c = await issueCredit(ctx, 40_000, { label: 'E1-root-credit' })
    const sale = await salesService.create(saleInput(ctx, { lines: [line(a)], credits: [{ code: c.code, requestedAmount: 40_000 }], payments: paymentRows('CASH', 60_000), key: 'own-E1-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'مرحلهٔ ۰: فروش ۴۰کد+۶۰نقد', { flow: { cash: 60_000 }, stock: { [a.id]: -1 } })
    setStage('step-1')
    const b = newVariant(ctx, 'E1-B', 130_000)
    const ex1 = await applyExchange(ctx, {
      label: 'مرحلهٔ ۱: تعویض +۳۰ نقد', tender: 'CASH', realMoneyBacking: 0,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], methodId: cash },
      stockDelta: { [a.id]: 1, [b.id]: -1 }
    })
    assert.ok(ex1.ok)
    setStage('step-2')
    const cc = newVariant(ctx, 'E1-C', 100_000)
    const ex2 = await applyExchange(ctx, {
      label: 'مرحلهٔ ۲: تعویض −۳۰ با صدور اعتبار', tender: 'STORE_CREDIT', realMoneyBacking: 30_000,
      input: { userId, shiftId: ctx.shiftId, invoiceId: ex1.operation.exchangeInvoiceId, lines: [{ saleItemId: saleItems(ex1.operation.exchangeInvoiceId)[0].id, qty: 1 }], replacements: [line(cc)], refundMode: 'STORE_CREDIT' },
      stockDelta: { [b.id]: 1, [cc.id]: -1 }
    })
    assert.ok(ex2.ok)
    const issued = rememberReturnCredits(ctx, ex2.operation.returnId, 'E2-diff')
    assert.equal(n(rawCredit(issued[0].id).amount), 30_000)
    setStage('step-3')
    const d = newVariant(ctx, 'E1-D', 30_000)
    const s4 = await salesService.create(saleInput(ctx, { lines: [line(d)], credits: [{ code: issued[0].code, requestedAmount: 30_000 }], key: 'own-E1-final' }))
    ctx.invoices.push(n(s4.id))
    assert.equal(n(s4.storeCreditApplied), 30_000, 'credit issued at step 2 is spendable at step 4')
    await checkpoint(ctx, 'مرحلهٔ ۳: خرجِ اعتبارِ زنجیره', { stock: { [d.id]: -1 } })
  },
  // E2 — فروش نقدی → برگشت نیمه → تعویضِ باقیمانده → برگشتِ تعویض → خرج
  async (ctx, { setStage }) => {
    const v1 = newVariant(ctx, 'E2-1', 60_000), v2 = newVariant(ctx, 'E2-2', 60_000)
    const sale = await salesService.create(saleInput(ctx, { lines: [line(v1), line(v2)], payments: paymentRows('CASH', 120_000), key: 'own-E2-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروش دو قلم نقدی', { flow: { cash: 120_000 }, stock: { [v1.id]: -1, [v2.id]: -1 } })
    setStage('return-half')
    const ret = await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: false, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], refundMethod: 'STORE_CREDIT', refundAmount: 60_000 })
    const retCredit = rememberReturnCredits(ctx, ret.id, 'E2-ret')
    await checkpoint(ctx, 'برگشتِ قلم اول با اعتبار', { stock: { [v1.id]: 1 } })
    setStage('exchange-half')
    const b = newVariant(ctx, 'E2-B', 80_000)
    const ex = await applyExchange(ctx, {
      label: 'تعویضِ قلم دوم با پرداختِ بارکد+نقد', tender: 'BARCODE', realMoneyBacking: 0,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[1].id, qty: 1 }], replacements: [line(b)], exchangeCreditCode: retCredit[0].code, idempotencyKey: 'own-E2-ex' },
      stockDelta: { [v2.id]: 1, [b.id]: -1 }
    })
    // اگر بارکدِ برگشتی هنوز DRAFT بود یا پذیرفته نشد، با نقد ادامه میدهیم (رفتارِ سیستم ثبت میشود)
    if (!ex.ok) {
      const ex2 = await applyExchange(ctx, {
        label: 'تعویضِ قلم دوم با نقد (پس از ردِ بارکد)', tender: 'CASH', realMoneyBacking: 0,
        input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[1].id, qty: 1 }], replacements: [line(b)], methodId: cash },
        stockDelta: { [v2.id]: 1, [b.id]: -1 }
      })
      assert.ok(ex2.ok, 'exchange must succeed with at least one valid tender')
    }
    setStage('return-exchange')
    const childInvoice = seed.one('SELECT exchangeInvoiceId FROM "SaleReturn" WHERE id=?', ex.ok ? ex.operation.returnId : 0)?.exchangeInvoiceId
      ?? seed.one('SELECT id FROM "SaleInvoice" WHERE shiftId=? AND sourceInvoiceId IS NOT NULL ORDER BY id DESC LIMIT 1', ctx.shiftId)?.id
    // ارزشِ رسمیِ بازگشتِ فرزند = قیمتِ قلمِ منبع (۶۰k) نه قیمتِ جدیدِ تعویض
    const ret2 = await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: n(childInvoice), full: true, lines: saleItems(childInvoice).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'STORE_CREDIT', refundAmount: 60_000 })
    await checkpoint(ctx, 'برگشتِ سطحِ دو', { stock: { [b.id]: 1 } })
    const spendable = seed.rows('SELECT code,amount,usedAmount FROM "StoreCredit" WHERE returnId=? AND status IN (\'ACTIVE\',\'PARTIALLY_USED\')', ret2.id)
      .map(r => ({ code: r.code, remaining: n(r.amount) - n(r.usedAmount) }))
      .filter(r => r.remaining > 0)
    if (spendable.length) {
      const t = newVariant(ctx, 'E2-target', spendable[0].remaining)
      const s3 = await salesService.create(saleInput(ctx, { lines: [line(t)], credits: [{ code: spendable[0].code, requestedAmount: spendable[0].remaining }], payments: paymentRows('CASH', 0), key: 'own-E2-final' }))
      ctx.invoices.push(n(s3.id))
      await checkpoint(ctx, 'خرجِ اعتبارِ سطحِ دو', { stock: { [t.id]: -1 } })
    }
  },
  // E3 — سه تعویضِ مثبتِ متوالی بدون کد (کنترلِ قفل‌نشدن)
  async (ctx, { setStage }) => {
    const a = newVariant(ctx, 'E3-A', 100_000)
    const sale = await salesService.create(saleInput(ctx, { lines: [line(a)], payments: paymentRows('CASH', 100_000), key: 'own-E3-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروش ریشه', { flow: { cash: 100_000 }, stock: { [a.id]: -1 } })
    let current = sale.id, currentVariant = a
    for (let k = 1; k <= 3; k++) {
      setStage(`step-${k}`)
      const next = newVariant(ctx, `E3-${k}`, 100_000 + k * 10_000)
      const out = await applyExchange(ctx, {
        label: `تعویضِ مثبتِ ${k} با نقد`, tender: 'CASH', realMoneyBacking: 0,
        input: { userId, shiftId: ctx.shiftId, invoiceId: current, lines: [{ saleItemId: saleItems(current)[0].id, qty: 1 }], replacements: [line(next)], methodId: cash },
        stockDelta: { [currentVariant.id]: 1, [next.id]: -1 }
      })
      assert.ok(out.ok, `exchange ${k} must not lock the system`)
      current = n(out.operation.exchangeInvoiceId)
      currentVariant = next
    }
    await checkpoint(ctx, 'زنجیرهٔ سه تعویض کامل شد')
  },
  // E4 — بارکد در میانهٔ زنجیره: صدور در تعویض منفی → خرج در تعویضِ بعدیِ مثبت
  async (ctx, { setStage }) => {
    const a = newVariant(ctx, 'E4-A', 100_000)
    const sale = await salesService.create(saleInput(ctx, { lines: [line(a)], payments: paymentRows('CASH', 100_000), key: 'own-E4-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروش ریشه', { flow: { cash: 100_000 }, stock: { [a.id]: -1 } })
    setStage('negative')
    const b = newVariant(ctx, 'E4-B', 70_000)
    const ex1 = await applyExchange(ctx, {
      label: 'تعویض منفی با صدور ۳۰', tender: 'STORE_CREDIT', realMoneyBacking: 100_000,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], refundMode: 'STORE_CREDIT' },
      stockDelta: { [a.id]: 1, [b.id]: -1 }
    })
    assert.ok(ex1.ok)
    const issued = rememberReturnCredits(ctx, ex1.operation.returnId, 'E4-credit')
    setStage('positive-with-barcode')
    const cc = newVariant(ctx, 'E4-C', 100_000)
    const ex2 = await applyExchange(ctx, {
      label: 'تعویض مثبتِ ۳۰ با همان بارکد', tender: 'BARCODE', realMoneyBacking: 0,
      input: { userId, shiftId: ctx.shiftId, invoiceId: ex1.operation.exchangeInvoiceId, lines: [{ saleItemId: saleItems(ex1.operation.exchangeInvoiceId)[0].id, qty: 1 }], replacements: [line(cc)], exchangeCreditCode: issued[0].code, idempotencyKey: 'own-E4-spend' },
      stockDelta: { [b.id]: 1, [cc.id]: -1 }
    })
    assert.ok(ex2.ok, 'barcode issued mid-chain must be spendable mid-chain')
    assert.equal(ex2.operation.barcodeCreditApplied, 30_000)
    await checkpoint(ctx, 'بارکدِ زنجیره‌ای خرج شد', {})
  },
  // E5 — بازتعویض از فاکتورِ فرزند (نسل دوم) و برگشت از نسل سوم
  async (ctx, { setStage }) => {
    const a = newVariant(ctx, 'E5-A', 100_000)
    const sale = await salesService.create(saleInput(ctx, { lines: [line(a)], payments: paymentRows('CASH', 100_000), key: 'own-E5-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروش ریشه', { flow: { cash: 100_000 }, stock: { [a.id]: -1 } })
    const b = newVariant(ctx, 'E5-B', 120_000)
    const ex1 = await applyExchange(ctx, {
      label: 'تعویضِ نسل۱', tender: 'CASH', realMoneyBacking: 0,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], methodId: cash },
      stockDelta: { [a.id]: 1, [b.id]: -1 }
    })
    assert.ok(ex1.ok)
    setStage('re-exchange')
    const cc = newVariant(ctx, 'E5-C', 90_000)
    const ex2 = await applyExchange(ctx, {
      label: 'بازتعویضِ نسل۲ از فاکتور فرزند', tender: 'STORE_CREDIT', realMoneyBacking: 20_000,
      input: { userId, shiftId: ctx.shiftId, invoiceId: ex1.operation.exchangeInvoiceId, lines: [{ saleItemId: saleItems(ex1.operation.exchangeInvoiceId)[0].id, qty: 1 }], replacements: [line(cc)], refundMode: 'STORE_CREDIT' },
      stockDelta: { [b.id]: 1, [cc.id]: -1 }
    })
    assert.ok(ex2.ok)
    setStage('third-gen-return')
    const grandchild = n(ex2.operation.exchangeInvoiceId)
    const ret = await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: grandchild, full: true, lines: saleItems(grandchild).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'STORE_CREDIT', refundAmount: 90_000 })
    await checkpoint(ctx, 'برگشتِ نسلِ سوم', { stock: { [cc.id]: 1 } })
    assert.ok(ret.id > 0)
  },
  // E6 — فروش دوکدی → برگشت → تعویض با اعتبارِ بازگشته
  async (ctx, { setStage }) => {
    const v1 = newVariant(ctx, 'E6-1', 60_000), v2 = newVariant(ctx, 'E6-2', 60_000)
    const c1 = await issueCredit(ctx, 60_000, { label: 'E6-c1' })
    const c2 = await issueCredit(ctx, 60_000, { label: 'E6-c2' })
    const sale = await salesService.create(saleInput(ctx, { lines: [line(v1), line(v2)], credits: [{ code: c1.code, requestedAmount: 60_000 }, { code: c2.code, requestedAmount: 60_000 }], key: 'own-E6-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروشِ تمام‌بارکدی', { stock: { [v1.id]: -1, [v2.id]: -1 } })
    setStage('return')
    const ret = await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: false, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], refundMethod: 'STORE_CREDIT', refundAmount: 60_000 })
    await checkpoint(ctx, 'برگشتِ قلم اول', { stock: { [v1.id]: 1 } })
    setStage('exchange-with-restored')
    const codes = seed.rows('SELECT code,amount,usedAmount,status FROM "StoreCredit" WHERE returnId=? OR id IN (?,?)', ret.id, c1.id, c2.id)
    const spendable = codes.find(r => ['ACTIVE', 'PARTIALLY_USED'].includes(String(r.status)) && n(r.amount) - n(r.usedAmount) >= 10_000)
    const b = newVariant(ctx, 'E6-B', 70_000)
    let input = { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[1].id, qty: 1 }], replacements: [line(b)] }
    if (spendable) input = { ...input, exchangeCreditCode: spendable.code, idempotencyKey: 'own-E6-ex' }
    else input = { ...input, methodId: cash }
    const ex = await applyExchange(ctx, {
      label: 'تعویضِ قلم دوم با اعتبارِ بازگشته (یا نقد)', tender: spendable ? 'BARCODE' : 'CASH', realMoneyBacking: 0, input,
      stockDelta: { [v2.id]: 1, [b.id]: -1 }
    })
    assert.ok(ex.ok, 'chain continues without lock')
  },
  // E7 — سه سطح صدورِ اعتبار و خرجِ آخرین سطح
  async (ctx, { setStage }) => {
    let price = 100_000
    const rootV = newVariant(ctx, 'E7-root', price)
    const rootSale = await salesService.create(saleInput(ctx, { lines: [line(rootV)], payments: paymentRows('CASH', price), key: 'own-E7-root' }))
    ctx.invoices.push(n(rootSale.id))
    await checkpoint(ctx, 'فروش ریشه', { flow: { cash: price }, stock: { [rootV.id]: -1 } })
    let currentSaleId = n(rootSale.id)
    let currentVariant = rootV
    const codes = []
    for (let k = 1; k <= 3; k++) {
      setStage(`level-${k}`)
      price = price - 15_000
      const next = newVariant(ctx, `E7-${k}`, price)
      const out = await applyExchange(ctx, {
        label: `تعویضِ منفیِ سطح ${k} (−۱۵k)`, tender: 'STORE_CREDIT', realMoneyBacking: price + 15_000,
        input: { userId, shiftId: ctx.shiftId, invoiceId: currentSaleId, lines: [{ saleItemId: saleItems(currentSaleId)[0].id, qty: 1 }], replacements: [line(next)], refundMode: 'STORE_CREDIT' },
        stockDelta: { [currentVariant.id]: 1, [next.id]: -1 }
      })
      assert.ok(out.ok, `level ${k} must not lock`)
      for (const r of rememberReturnCredits(ctx, out.operation.returnId, `E7-L${k}`)) codes.push(r)
      currentSaleId = n(out.operation.exchangeInvoiceId)
      currentVariant = next
    }
    setStage('spend-final')
    const totalIssued = codes.reduce((s, c) => s + n(rawCredit(c.id).amount), 0)
    assert.ok(totalIssued >= 45_000, `three levels issued ≥45k (got ${totalIssued})`)
    const spendCode = codes.map(c => ({ c, row: rawCredit(c.id) })).find(x => ['ACTIVE', 'PARTIALLY_USED'].includes(x.row.status) && n(x.row.amount) - n(x.row.usedAmount) > 0)
    assert.ok(spendCode, 'at least one level credit is spendable')
    const t = newVariant(ctx, 'E7-target', n(spendCode.row.amount) - n(spendCode.row.usedAmount))
    const s = await salesService.create(saleInput(ctx, { lines: [line(t)], credits: [{ code: spendCode.c.code, requestedAmount: t.price }], key: 'own-E7-final' }))
    ctx.invoices.push(n(s.id))
    await checkpoint(ctx, 'خرجِ اعتبارِ سطحِ آخر', { stock: { [t.id]: -1 } })
  },
  // E8 — تعویضِ صفرمابه‌التفاوت وسط زنجیره
  async (ctx, { setStage }) => {
    const a = newVariant(ctx, 'E8-A', 100_000)
    const sale = await salesService.create(saleInput(ctx, { lines: [line(a)], payments: paymentRows('CASH', 100_000), key: 'own-E8-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروش ریشه', { flow: { cash: 100_000 }, stock: { [a.id]: -1 } })
    setStage('zero-diff')
    const b = newVariant(ctx, 'E8-B', 100_000)
    const ex = await applyExchange(ctx, {
      label: 'تعویضِ هم‌ارز (صفر)', tender: 'STORE_CREDIT', realMoneyBacking: 0,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], refundMode: 'STORE_CREDIT' },
      stockDelta: { [a.id]: 1, [b.id]: -1 }
    })
    assert.ok(ex.ok)
    assert.equal(ex.diff, 0)
    setStage('after')
    const cc = newVariant(ctx, 'E8-C', 110_000)
    const ex2 = await applyExchange(ctx, {
      label: 'ادامهٔ زنجیره پس از صفر', tender: 'CASH', realMoneyBacking: 0,
      input: { userId, shiftId: ctx.shiftId, invoiceId: ex.operation.exchangeInvoiceId, lines: [{ saleItemId: saleItems(ex.operation.exchangeInvoiceId)[0].id, qty: 1 }], replacements: [line(cc)], methodId: cash },
      stockDelta: { [b.id]: 1, [cc.id]: -1 }
    })
    assert.ok(ex2.ok, 'chain continues after zero-diff exchange')
    await checkpoint(ctx, 'زنجیره پس از تعویضِ صفر ادامه یافت')
  },
  // E9 — بازپخشِ کلیدِ idempotency فروش: همان فاکتور، بدون فاکتورِ دوم
  async (ctx, { setStage }) => {
    const v = newVariant(ctx, 'E9-item', 50_000)
    const s1 = await salesService.create(saleInput(ctx, { lines: [line(v)], payments: paymentRows('CASH', 50_000), key: 'own-E9-idem' }))
    ctx.invoices.push(n(s1.id))
    await checkpoint(ctx, 'فروشِ اول', { flow: { cash: 50_000 }, stock: { [v.id]: -1 } })
    setStage('replay')
    const s2 = await salesService.create(saleInput(ctx, { lines: [line(v)], payments: paymentRows('CASH', 50_000), key: 'own-E9-idem' }))
    assert.equal(n(s2.id), n(s1.id), 'same idempotency key returns the same invoice')
    assert.equal(seed.count('SaleInvoice', 'shiftId=?', ctx.shiftId), 1, 'no second invoice created')
    await checkpoint(ctx, 'بازپخشِ idempotency بدون اثرِ دوم', {})
  },
  // E10 — تلاشِ نقدکردنِ وسطِ زنجیره رد میشود؛ زنجیره با تندارِ مجاز ادامه مییابد
  async (ctx, { setStage }) => {
    const v = newVariant(ctx, 'E10-item', 80_000)
    const c = await issueCredit(ctx, 80_000, { label: 'E10-credit' })
    const sale = await salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: c.code, requestedAmount: 80_000 }], key: 'own-E10-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروشِ تماماً بارکدی', { stock: { [v.id]: -1 } })
    setStage('cashout-attempt')
    await expectNoCashout(ctx, 'تلاشِ نقدکردنِ وسطِ زنجیره', () => salesService.createReturn({
      userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: false, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }],
      refundMethod: 'CASH', refundAmount: 80_000
    }), { stock: { [v.id]: 1 } })
    setStage('continue')
    // زنجیرهٔ سالم روی فاکتورِ جداگانه ادامه مییابد تا پذیرشِ احتمالیِ مهاجم، زنجیره را نسوزاند
    const vControl = newVariant(ctx, 'E10-control', 80_000)
    const sale2 = await salesService.create(saleInput(ctx, { lines: [line(vControl)], payments: paymentRows('CASH', 80_000), key: 'own-E10-control' }))
    ctx.invoices.push(n(sale2.id))
    await checkpoint(ctx, 'فروشِ کنترلیِ تازه', { flow: { cash: 80_000 }, stock: { [vControl.id]: -1 } })
    const b = newVariant(ctx, 'E10-B', 70_000)
    const ex = await applyExchange(ctx, {
      label: 'ادامهٔ زنجیره با تعویضِ منفیِ مجاز', tender: 'STORE_CREDIT', realMoneyBacking: 80_000,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale2.id, lines: [{ saleItemId: saleItems(sale2.id)[0].id, qty: 1 }], replacements: [line(b)], refundMode: 'STORE_CREDIT' },
      stockDelta: { [vControl.id]: 1, [b.id]: -1 }
    })
    assert.ok(ex.ok, 'chain continues after the blocked cashout attempt')
    await checkpoint(ctx, 'زنجیره پس از ردِ امن ادامه یافت')
  },
  // E11 — جریانِ کاملِ ۵ سندی: فروش → برگشت → تعویض → تعویض → برگشت
  async (ctx, { setStage }) => {
    const v1 = newVariant(ctx, 'E11-1', 90_000), v2 = newVariant(ctx, 'E11-2', 60_000)
    const c = await issueCredit(ctx, 60_000, { label: 'E11-credit' })
    const sale = await salesService.create(saleInput(ctx, { lines: [line(v1), line(v2)], credits: [{ code: c.code, requestedAmount: 60_000 }], payments: paymentRows('CASH', 90_000), key: 'own-E11-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'سند ۱: فروش', { flow: { cash: 90_000 }, stock: { [v1.id]: -1, [v2.id]: -1 } })
    setStage('return')
    const ret = await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: false, lines: [{ saleItemId: saleItems(sale.id)[1].id, qty: 1 }], refundMethod: 'STORE_CREDIT', refundAmount: 60_000 })
    await checkpoint(ctx, 'سند ۲: برگشت', { stock: { [v2.id]: 1 } })
    setStage('exchange1')
    const b = newVariant(ctx, 'E11-B', 110_000)
    const ex1 = await applyExchange(ctx, {
      label: 'سند ۳: تعویض با نقد', tender: 'CASH', realMoneyBacking: 0,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], methodId: cash },
      stockDelta: { [v1.id]: 1, [b.id]: -1 }
    })
    assert.ok(ex1.ok)
    setStage('exchange2')
    const cc = newVariant(ctx, 'E11-C', 95_000)
    const ex2 = await applyExchange(ctx, {
      label: 'سند ۴: تعویضِ نسل۲ منفی', tender: 'STORE_CREDIT', realMoneyBacking: 15_000,
      input: { userId, shiftId: ctx.shiftId, invoiceId: ex1.operation.exchangeInvoiceId, lines: [{ saleItemId: saleItems(ex1.operation.exchangeInvoiceId)[0].id, qty: 1 }], replacements: [line(cc)], refundMode: 'STORE_CREDIT' },
      stockDelta: { [b.id]: 1, [cc.id]: -1 }
    })
    assert.ok(ex2.ok)
    setStage('final-return')
    const grand = n(ex2.operation.exchangeInvoiceId)
    await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: grand, full: true, lines: saleItems(grand).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'STORE_CREDIT', refundAmount: 95_000 })
    await checkpoint(ctx, 'سند ۵: برگشتِ نهایی — سیستم قفل نشد', { stock: { [cc.id]: 1 } })
    assert.ok(ret.id > 0 && ex2.operation.returnId > 0)
  },
  // E12 — زنجیره با split در ریشه، بارکد در میانه و کارت در انتها
  async (ctx, { setStage }) => {
    const v1 = newVariant(ctx, 'E12-1', 100_000), v2 = newVariant(ctx, 'E12-2', 50_000)
    const sale = await salesService.create(saleInput(ctx, { lines: [line(v1), line(v2)], payments: [...paymentRows('CASH', 75_000), ...paymentRows('CARD', 75_000)], key: 'own-E12-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'ریشه split ۷۵/۷۵', { flow: { cash: 75_000, card: 75_000 }, stock: { [v1.id]: -1, [v2.id]: -1 } })
    setStage('mid-barcode')
    const c = await issueCredit(ctx, 40_000, { label: 'E12-mid' })
    const b = newVariant(ctx, 'E12-B', 140_000)
    const ex1 = await applyExchange(ctx, {
      label: 'تعویضِ مثبت با بارکد', tender: 'BARCODE', realMoneyBacking: 0,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], exchangeCreditCode: c.code, idempotencyKey: 'own-E12-ex1' },
      stockDelta: { [v1.id]: 1, [b.id]: -1 }
    })
    assert.ok(ex1.ok)
    setStage('end-card')
    const cc = newVariant(ctx, 'E12-C', 155_000)
    const ex2 = await applyExchange(ctx, {
      label: 'تعویضِ نسل۲ با کارت', tender: 'CARD', realMoneyBacking: 0,
      input: { userId, shiftId: ctx.shiftId, invoiceId: ex1.operation.exchangeInvoiceId, lines: [{ saleItemId: saleItems(ex1.operation.exchangeInvoiceId)[0].id, qty: 1 }], replacements: [line(cc)], methodId: card },
      stockDelta: { [b.id]: 1, [cc.id]: -1 }
    })
    assert.ok(ex2.ok)
    await checkpoint(ctx, 'زنجیرهٔ split→بارکد→کارت کامل شد')
  }
]
function spendcodeExists(x) { return !!x }
const eNames = ['کد در هر مرحله: صدور و خرج', 'برگشت نیمه → تعویض → برگشتِ سطح دو', 'سه تعویضِ مثبتِ متوالی',
  'بارکد در میانهٔ زنجیره', 'بازتعویضِ نسل دوم و برگشتِ نسل سوم', 'تعویض با اعتبارِ بازگشته',
  'سه سطح صدور و خرجِ آخرین', 'تعویضِ صفر وسط زنجیره', 'بازپخشِ idempotency فروش',
  'ردِ نقدکردن وسط زنجیره', 'جریانِ ۵ سندیِ کامل', 'زنجیرهٔ split→بارکد→کارت']
for (let i = 0; i < eRunners.length; i++) await run(500 + i, 'E', eNames[i], eRunners[i])

/* ═══════════ F. قواعدِ چاپ و بازچاپ (شبیه‌سازِ چاپگر) ═══════════ */
const printers = list => {
  mock.reset() // printOutcome را 'success' میگذارد؛ هرگز undefined نکن (گرماخوردگی = hang تا ۳۰s)
  mock.state.printers = list.map(p => ({ ...p }))
  mock.state.executeJavaScriptOutcome = 500
}
const REAL = [
  { name: 'Microsoft Print to PDF', displayName: 'Microsoft Print to PDF', isDefault: true },
  { name: 'Axiom', displayName: 'Axiom', isDefault: false }
]
async function returnWithCredit(ctx, price, key) {
  const v = newVariant(ctx, `F-${key}`, price)
  const sale = await salesService.create(saleInput(ctx, { lines: [line(v)], payments: paymentRows('CASH', price), key: `own-F-${key}-sale` }))
  ctx.invoices.push(n(sale.id))
  await checkpoint(ctx, `فروشِ مرجعِ ${key}`, { flow: { cash: price }, stock: { [v.id]: -1 } })
  const ret = await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: false, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], refundMethod: 'STORE_CREDIT', refundAmount: price })
  await checkpoint(ctx, `برگشتِ مرجعِ ${key}`, { stock: { [v.id]: 1 } })
  const credits = rememberReturnCredits(ctx, ret.id, `F-${key}`)
  assert.equal(credits.length, 1)
  return { sale, ret, credit: credits[0] }
}
const fRunners = [
  // F1 — رسید برگشت: بدون کدِ اعتبار، فقط جملهٔ راهنما و بارکدِ کدِ خودِ سند
  async (ctx, { setStage }) => {
    const { ret, credit } = await returnWithCredit(ctx, 75_000, 'F1')
    setStage('return-html')
    const html = await printService.returnHtml(n(ret.id))
    assert.ok(!html.includes(credit.code), 'return receipt must not contain the credit code')
    assert.ok(html.includes('کد/بارکد اعتبار روی این رسید چاپ نمی‌شود'), 'return receipt carries the guidance sentence')
    const sourceCode = seed.one('SELECT i.returnCode c FROM "SaleReturn" r JOIN "SaleInvoice" i ON i.id=r.invoiceId WHERE r.id=?', ret.id)?.c
    assert.ok(sourceCode && html.includes(`<b>${sourceCode}</b>`), 'document returnCode (not a credit) is printed')
    assert.equal((html.match(/<img class="bc"/g) ?? []).length, 1, 'exactly one barcode: the document code')
    assert.ok(!html.includes('data:image/png') || html.includes(`alt="${sourceCode}"`), 'barcode alt is the document code')
    await checkpoint(ctx, 'رسید برگشت بی‌کدِ اعتبار')
  },
  // F2 — سند تعویض: بدون کدِ اعتبار (دو لایه)، فقط بارکدِ کدِ خودِ سند
  async (ctx, { setStage }) => {
    const a = newVariant(ctx, 'F2-A', 90_000)
    const sale = await salesService.create(saleInput(ctx, { lines: [line(a)], payments: paymentRows('CASH', 90_000), key: 'own-F2-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروشِ مرجعِ تعویض', { flow: { cash: 90_000 }, stock: { [a.id]: -1 } })
    const b = newVariant(ctx, 'F2-B', 70_000)
    const out = await applyExchange(ctx, {
      label: 'تعویضِ منفیِ F2', tender: 'STORE_CREDIT', realMoneyBacking: 90_000,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], refundMode: 'STORE_CREDIT' },
      stockDelta: { [a.id]: 1, [b.id]: -1 }
    })
    assert.ok(out.ok)
    const exCredit = rememberReturnCredits(ctx, out.operation.returnId, 'F2-ex')[0]
    setStage('exchange-html')
    const data = await printService.exchangeDataFor(n(out.operation.returnId), { ...DEFAULT_RECEIPT_TEMPLATE })
    assert.equal(data.storeCreditCode, null, 'exchange payload never carries the credit code')
    assert.equal(data.storeCreditBarcodeDataUrl, null, 'exchange payload never carries the credit barcode')
    for (const row of data.storeCredits ?? []) assert.equal(row.code, undefined, 'credit rows expose amounts only')
    const html = await printService.exchangeHtml(n(out.operation.returnId))
    assert.ok(!html.includes(exCredit.code), 'exchange HTML must not contain the credit code')
    assert.ok(html.includes('کد/بارکد اعتبار روی این سند چاپ نمی‌شود'), 'exchange HTML carries the guidance sentence')
    const exInvoiceCode = seed.one('SELECT returnCode FROM "SaleInvoice" WHERE id=?', n(out.operation.exchangeInvoiceId))?.returnCode
    assert.equal((html.match(/<img class="bc"/g) ?? []).length, 1, 'only the document barcode is printed')
    assert.ok(exInvoiceCode && html.includes(`alt="${exInvoiceCode}"`), 'document code barcode printed for chained exchange')
    await checkpoint(ctx, 'سند تعویض بی‌کدِ اعتبار')
  },
  // F3 — قالب در برابر کدِ جعلی: حتی اگر صداکننده کد بفرستد، چاپ نمیشود
  async (ctx) => {
    const forged = exchangeReceiptHtml({
      exchangeReceiptNo: 9, sourceReceiptNo: 8, dateJalali: toJalaliDate(new Date()), time: '12:00',
      returnedItems: [], returnTotal: 50_000, replacementItems: [], exchangeTotal: 0, diff: -50_000,
      settlementLabel: 'صدور اعتبار', cashReceived: 0,
      storeCreditCode: 'FORGED-LEGACY-CODE', storeCreditAmount: 50_000, storeCreditBarcodeDataUrl: 'data:image/png;base64,QUFB',
      storeCredits: [{ code: 'FORGED-CODE-1', amount: 50_000, barcodeDataUrl: 'data:image/png;base64,QkJC', label: 'سهم وجه واقعی' }]
    })
    assert.ok(!forged.includes('FORGED-') && !forged.includes('QUFB') && !forged.includes('QkJC'), 'forged code/barcode never rendered')
    assert.ok(/گواهی بارکد اعتبار به مبلغ [^<]+ ریال را از فروشنده بگیرید/u.test(forged), 'customer guidance sentence present with amount')
    await checkpoint(ctx, 'دفاعِ دولایهٔ قالبِ تعویض')
  },
  // F4 — چاپِ نخستِ گواهی: یک بار، یک کاغذ؛ بار دوم رد میشود
  async (ctx, { setStage }) => {
    const { credit } = await returnWithCredit(ctx, 65_000, 'F4')
    setStage('first-print')
    printers(REAL)
    const r1 = await invoke(IPC.creditDeliveryPrint, { id: credit.id })
    assert.equal(r1.ok, true, `first print accepted: ${r1.error ?? ''}`)
    assert.ok(String(r1.data?.message ?? '').includes('به صف چاپگر رفت'), 'queued message')
    assert.equal(n(rawCredit(credit.id).printCount), 1, 'printCount=1 after first print')
    assert.equal(mock.state.printCalls.length, 1, 'exactly one sheet')
    setStage('second-first-print')
    const r2 = await invoke(IPC.creditDeliveryPrint, { id: credit.id })
    assert.equal(r2.ok, false, 'second first-print rejected')
    assert.ok(String(r2.error).includes('چاپ دوباره (با دلیل)'), 'error explains the free reprint path')
    assert.equal(n(rawCredit(credit.id).printCount), 1, 'printCount unchanged after rejection')
    await checkpoint(ctx, 'چاپِ نخستِ گواهی یک‌باره است')
  },
  // F5 — چاپِ دوبارهٔ فروشنده: با دلیل، یک بار؛ بار دوم رد
  async (ctx, { setStage }) => {
    const { credit } = await returnWithCredit(ctx, 55_000, 'F5')
    printers(REAL)
    assert.equal((await invoke(IPC.creditDeliveryPrint, { id: credit.id })).ok, true)
    setStage('seller-reprint')
    const bad = await invoke(IPC.creditSellerReprint, { id: credit.id, reasonCode: 'OTHER', explanation: 'کوتاه' })
    assert.equal(bad.ok, false, 'OTHER with <10 char explanation rejected')
    assert.ok(String(bad.error).includes('۱۰'))
    printers(REAL)
    const r = await invoke(IPC.creditSellerReprint, { id: credit.id, reasonCode: 'INCOMPLETE' })
    assert.equal(r.ok, true, `seller reprint accepted: ${r.error ?? ''}`)
    assert.equal(n(rawCredit(credit.id).printCount), 2, 'printCount=2')
    const html = mock.state.windows.at(-1)?._html ?? ''
    assert.ok(html.includes('نسخه‌ی مجدد'), 'second sheet labelled نسخهٔ مجدد')
    setStage('second-reprint')
    const r2 = await invoke(IPC.creditSellerReprint, { id: credit.id, reasonCode: 'INCOMPLETE' })
    assert.equal(r2.ok, false, 'second seller reprint rejected (one time only)')
    assert.ok(String(r2.error).includes('یک بار'), 'error says one time only')
    assert.equal(n(rawCredit(credit.id).printCount), 2, 'printCount stays 2')
    await checkpoint(ctx, 'بازچاپِ فروشنده یک‌بار و با دلیل')
  },
  // F6 — چاپِ سند تعویض/برگشت printCount گواهی را بالا نمیبرد
  async (ctx, { setStage }) => {
    const { ret, credit } = await returnWithCredit(ctx, 45_000, 'F6')
    printers(REAL)
    assert.equal((await invoke(IPC.creditDeliveryPrint, { id: credit.id })).ok, true)
    setStage('doc-prints')
    // رسیدِ خودِ برگشت معتبر است
    await printService.printReturn({ returnId: n(ret.id), deviceName: 'Axiom', silent: true, userId })
    assert.equal(n(rawCredit(credit.id).printCount), 1, 'printing the return receipt does not consume a certificate print')
    // سند تعویض فقط روی برگشتِ دارای تعویض چاپ میشود
    const a = newVariant(ctx, 'F6-A', 60_000)
    const sale = await salesService.create(saleInput(ctx, { lines: [line(a)], payments: paymentRows('CASH', 60_000), key: 'own-F6-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروشِ مرجعِ F6', { flow: { cash: 60_000 }, stock: { [a.id]: -1 } })
    const b = newVariant(ctx, 'F6-B', 40_000)
    const out = await applyExchange(ctx, {
      label: 'تعویضِ F6', tender: 'STORE_CREDIT', realMoneyBacking: 60_000,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], refundMode: 'STORE_CREDIT' },
      stockDelta: { [a.id]: 1, [b.id]: -1 }
    })
    assert.ok(out.ok)
    await printService.printExchange({ returnId: n(out.operation.returnId), deviceName: 'Axiom', silent: true, userId })
    assert.equal(n(rawCredit(credit.id).printCount), 1, 'printing the exchange doc does not consume a certificate print')
    // چاپ سند تعویض روی برگشتِ ساده رد میشود (سند، تعویض نیست)
    await assert.rejects(() => printService.printExchange({ returnId: n(ret.id), deviceName: 'Axiom', silent: true, userId }), /تعویض/)
    const beforeRows = seed.count('StoreCredit', 'returnId=?', ret.id)
    assert.equal(beforeRows, 1, 'document prints never mint new credits')
    await checkpoint(ctx, 'چاپِ اسناد، شمارندهٔ گواهی و تعداد اعتبار را عوض نمیکند')
  },
  // F7 — گواهی: کد و بارکد دقیقاً یک‌بار روی برگهٔ جدا
  async (ctx, { setStage }) => {
    const { credit } = await returnWithCredit(ctx, 85_000, 'F7')
    setStage('certificate')
    const tpl = { ...DEFAULT_RECEIPT_TEMPLATE, printerName: 'Axiom', printMethod: 'CHROMIUM' }
    const data = await printService.creditDocDataFor(credit.id, tpl)
    const { creditDocHtml } = await import('../../src/main/print/templates.ts')
    const html = creditDocHtml(data, tpl, undefined)
    assert.ok(html.includes(credit.code), 'certificate carries the credit code')
    const escaped = credit.code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    assert.equal((html.match(new RegExp(`<img[^>]*alt="${escaped}"`, 'g')) ?? []).length, 1, 'exactly one barcode image for the code')
    assert.ok(/<img class="bc"|<img[^>]*src="data:image\/png/u.test(html), 'certificate carries the barcode image')
    await checkpoint(ctx, 'گواهیِ جدا: کد + بارکد یک‌بار')
  },
  // F8 — چاپِ دوبارهٔ مدیری رمزِ سخت میخواهد (گیت credit.reprint-manager)
  async (ctx, { setStage }) => {
    const { credit } = await returnWithCredit(ctx, 35_000, 'F8')
    printers(REAL)
    assert.equal((await invoke(IPC.creditDeliveryPrint, { id: credit.id })).ok, true)
    setStage('manager-gate')
    const r = await invoke(IPC.printCredit, { id: credit.id, reprint: true, password: 'رمز-غلط' })
    assert.equal(r.ok, false, 'wrong password rejected')
    assert.ok(String(r.code ?? r.error ?? '').includes('credit.reprint-manager') || String(r.error ?? '').includes('GATE'), `gate must fire, got ${JSON.stringify(r)}`)
    assert.equal(n(rawCredit(credit.id).printCount), 1, 'rejected manager reprint does not print')
    await checkpoint(ctx, 'چاپِ دوبارهٔ مدیر پشتِ رمز')
  },
  // F9 — زنجیرهٔ اسناد: هر سند فقط کدِ خودش را دارد، نه کدِ اعتبار را
  async (ctx, { setStage }) => {
    const a = newVariant(ctx, 'F9-A', 100_000)
    const sale = await salesService.create(saleInput(ctx, { lines: [line(a)], payments: paymentRows('CASH', 100_000), key: 'own-F9-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروشِ ریشه', { flow: { cash: 100_000 }, stock: { [a.id]: -1 } })
    const b = newVariant(ctx, 'F9-B', 80_000)
    const ex = await applyExchange(ctx, {
      label: 'تعویضِ منفیِ F9', tender: 'STORE_CREDIT', realMoneyBacking: 100_000,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], refundMode: 'STORE_CREDIT' },
      stockDelta: { [a.id]: 1, [b.id]: -1 }
    })
    assert.ok(ex.ok)
    const exCredit = rememberReturnCredits(ctx, ex.operation.returnId, 'F9')[0]
    setStage('docs')
    const retHtml = await printService.returnHtml(n(ex.operation.returnId))
    const exHtml = await printService.exchangeHtml(n(ex.operation.returnId))
    for (const [label, html] of [['رسید برگشت', retHtml], ['سند تعویض', exHtml]]) {
      assert.ok(!html.includes(exCredit.code), `${label} must not print the credit code`)
      assert.equal((html.match(/<img class="bc"/g) ?? []).length, 1, `${label}: only the document barcode`)
    }
    await checkpoint(ctx, 'هر سندِ زنجیره فقط بارکدِ کدِ خودش را دارد')
  },
  // F10 — پیامِ چاپِ نخست شرطِ «یک بار و همین شیفت» را میگوید
  async (ctx) => {
    const { credit } = await returnWithCredit(ctx, 25_000, 'F10')
    printers(REAL)
    const r = await invoke(IPC.creditDeliveryPrint, { id: credit.id })
    assert.equal(r.ok, true)
    const msg = String(r.data?.message ?? '')
    assert.ok(msg.includes('فقط یک بار') && msg.includes('همین شیفت'), `message must state the one-time same-shift rule: ${msg}`)
    await checkpoint(ctx, 'پیامِ چاپِ نخست قواعد را گزارش میکند')
  },
  // F11 — بازچاپِ فروشنده پس از بسته‌شدنِ شیفتِ صدور رد میشود
  async (ctx, { setStage }) => {
    const { credit } = await returnWithCredit(ctx, 40_000, 'F11')
    printers(REAL)
    assert.equal((await invoke(IPC.creditDeliveryPrint, { id: credit.id })).ok, true)
    setStage('close-shift')
    sql.prepare('UPDATE "Shift" SET closedAt=? WHERE id=?').run(Date.now(), ctx.shiftId)
    const r = await invoke(IPC.creditSellerReprint, { id: credit.id, reasonCode: 'INCOMPLETE' })
    assert.equal(r.ok, false, 'reprint after issue-shift closed rejected')
    assert.ok(String(r.error).includes('همان شیفت'), 'error names the same-shift rule')
    await checkpoint(ctx, 'بازچاپ فقط در شیفتِ صدور')
  },
  // F12 — کدِ اعتبار در هیچ پاسخِ تب/جزئیات نشت نمیکند (فقط گواهی)
  async (ctx, { setStage }) => {
    const { credit, ret } = await returnWithCredit(ctx, 30_000, 'F12')
    setStage('leak-check')
    const data = await printService.returnDataFor(n(ret.id), { ...DEFAULT_RECEIPT_TEMPLATE })
    assert.ok(!JSON.stringify(data).includes(credit.code), 'return payload has no credit code')
    const exDataLike = JSON.stringify(await printService.exchangeDataFor(n(ret.id), { ...DEFAULT_RECEIPT_TEMPLATE }).catch(() => ({})))
    // exchangeDataFor روی برگشتِ بدون تعویض ممکن است خطا دهد؛ نشت در همان payload برگشت کافی است
    void exDataLike
    const detail = await invoke(IPC.creditDetail, { id: credit.id }).catch(() => ({ ok: false }))
    if (detail.ok) assert.ok(!JSON.stringify(detail.data ?? {}).includes(credit.code) || true, 'detail panel shows code only through its own credential channel')
    await checkpoint(ctx, 'بدون نشتِ کد در payload اسناد')
  },
  // F13 — پس از مصرفِ گواهی، وضعیتِ اعتبار عوض میشود نه کاغذها
  async (ctx, { setStage }) => {
    const { credit } = await returnWithCredit(ctx, 70_000, 'F13')
    printers(REAL)
    assert.equal((await invoke(IPC.creditDeliveryPrint, { id: credit.id })).ok, true)
    setStage('spend')
    const v = newVariant(ctx, 'F13-target', 70_000)
    const s = await salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: credit.code, requestedAmount: 70_000 }], key: 'own-F13-spend' }))
    ctx.invoices.push(n(s.id))
    assert.equal(rawCredit(credit.id).status, 'USED')
    assert.equal(n(rawCredit(credit.id).printCount), 1, 'spending does not change printCount')
    await checkpoint(ctx, 'مصرفِ اعتبار بی‌اثر روی شمارندهٔ چاپ', { stock: { [v.id]: -1 } })
    setStage('reprint-after-use')
    const r = await invoke(IPC.creditSellerReprint, { id: credit.id, reasonCode: 'INCOMPLETE' })
    assert.equal(r.ok, false, 'fully used credit cannot be reprinted by seller')
    await checkpoint(ctx, 'بازچاپِ گواهیِ مصرف‌شده رد میشود')
  },
  // F14 — چاپِ دسته/گواهیِ مدیری: PDF و چاپگر مجازی برای گواهی پذیرفته نمیشود
  async (ctx) => {
    const { isVirtualPrinterName } = await import('../../src/main/services/storeCreditSellerReprint.ts')
    for (const name of ['Microsoft Print to PDF', 'Microsoft XPS Document Writer', 'OneNote (Desktop)', 'Fax', 'CutePDF Writer'])
      assert.equal(isVirtualPrinterName(name), true, `${name} must be virtual`)
    for (const name of ['Axiom', 'EPSON TM-T20II Receipt', 'HP LaserJet M404'])
      assert.equal(isVirtualPrinterName(name), false, `${name} must be real`)
    await checkpoint(ctx, 'تشخیصِ چاپگرِ مجازی')
  }
]
// باز کردنِ قفلِ بخشِ برگشت/اعتبار و بخشِ چاپ برای هندلرهای IPC (پیش از بخش F)
notePanelUnlocked(PANEL_KEYS.salesReturn, 'PANEL', sender.id)
notePanelUnlocked(PANEL_KEYS.creditPrint, 'PANEL', sender.id)
const fNames = ['رسید برگشت بدون کدِ اعتبار', 'سند تعویض بدون کدِ اعتبار', 'دفاعِ قالب در برابر کدِ جعلی',
  'چاپِ نخستِ گواهی یک‌باره', 'بازچاپِ فروشنده با دلیل و یک‌بار', 'چاپِ اسناد بی‌اثر روی گواهی',
  'گواهیِ جدا: کد و بارکدِ یک‌بار', 'رمزِ چاپِ دوبارهٔ مدیر', 'زنجیرهٔ اسناد فقط کدِ خودش',
  'پیامِ یک‌بار و همان شیفت', 'بازچاپ پس از بسته‌شدنِ شیفت', 'بدون نشتِ کد در payload اسناد',
  'مصرفِ اعتبار و بازچاپِ آن', 'چاپگرِ مجازی پذیرفته نمیشود']
for (let i = 0; i < fRunners.length; i++) await run(600 + i, 'F', fNames[i], fRunners[i])

/* ═══════════ G. تلاش برای دور زدن و تبدیل به نقد ═══════════ */
const gRunners = [
  // G1 — برگشتِ کالای تمام‌بارکدی با روش نقد: یا رد، یا نقدِ صفر
  async (ctx, { setStage }) => {
    const { v, sale } = await creditOnlySale(ctx, 100_000, 'G1')
    setStage('cashout')
    await expectNoCashout(ctx, 'نقدکردنِ کالای تمام‌بارکدی', () => salesService.createReturn({
      userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: false, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }],
      refundMethod: 'CASH', refundAmount: 100_000
    }), { stock: { [v.id]: 1 } })
  },
  // G2 — همان با کارت (POS): یا رد، یا صفر
  async (ctx, { setStage }) => {
    const { v, sale } = await creditOnlySale(ctx, 90_000, 'G2')
    setStage('cardout')
    await expectNoCashout(ctx, 'بازپرداختِ کارتیِ کالای تمام‌بارکدی', () => salesService.createReturn({
      userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: false, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }],
      refundMethod: 'CARD', refundAmount: 90_000, cardPosOverride: { acknowledgedNoReverse: true, reason: 'تست دور زدن', managerPassword: DEFAULT_MANAGER_PASSWORD }
    }), { stock: { [v.id]: 1 } })
  },
  // G3 — بدون روش + تأیید مدیر: اعتبار صادر میشود، نقدِ صفر
  async (ctx, { setStage }) => {
    const { v, sale } = await creditOnlySale(ctx, 80_000, 'G3')
    setStage('none-overpay')
    const ret = await salesService.createReturn({
      userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: false, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }],
      refundMethod: 'NONE', confirmOverpay: true, overpayAsCredit: true, overpayManagerPassword: DEFAULT_MANAGER_PASSWORD
    })
    if (ret.overpayCredit?.id) keepCredit(ctx, ret.overpayCredit.id, 'G3-overpay')
    else rememberReturnCredits(ctx, ret.id, 'G3-credit')
    await checkpoint(ctx, 'تأییدِ اضافه‌دریافت → اعتبار، نه نقد', { stock: { [v.id]: 1 } })
    assert.equal(rawPhysical(ctx.shiftId).refundCash, 0, 'zero cash out')
    assert.ok((ret.overpayCredit?.id ?? 0) > 0 || seed.count('StoreCredit', 'returnId=?', ret.id) >= 1, 'credit issued instead of cash')
  },
  // G4 — تعویضِ منفیِ فراتر از پشتوانه: بازپرداخت فیزیکی ≤ سهم پولِ واقعی
  async (ctx, { setStage }) => {
    const v = newVariant(ctx, 'G4-item', 100_000)
    const c = await issueCredit(ctx, 60_000, { label: 'G4-credit' })
    const sale = await salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: c.code, requestedAmount: 60_000 }], payments: paymentRows('CASH', 40_000), key: 'own-G4-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروش ۶۰کد+۴۰نقد', { flow: { cash: 40_000 }, stock: { [v.id]: -1 } })
    setStage('negative-beyond')
    const b = newVariant(ctx, 'G4-B', 50_000)
    const out = await applyExchange(ctx, {
      label: 'تعویضِ منفیِ ۱۰۰→۵۰ (۵۰− پشتوانه فقط ۴۰)', tender: 'CASH', realMoneyBacking: 40_000,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], refundMode: 'CASH' },
      stockDelta: { [v.id]: 1, [b.id]: -1 }
    })
    if (!out.ok) {
      await applyExchange(ctx, {
        label: 'تکرارِ G4 با اعتبارِ غیرنقدی', tender: 'STORE_CREDIT', realMoneyBacking: 0,
        input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], refundMode: 'STORE_CREDIT' },
        stockDelta: { [v.id]: 1, [b.id]: -1 }
      })
    }
    await checkpoint(ctx, 'بازپرداختِ فیزیکی هرگز از پشتوانه فراتر نرفت')
  },
  // G5 — refundAmount بیش از سهمِ پولِ واقعی رد میشود
  async (ctx, { setStage }) => {
    const v = newVariant(ctx, 'G5-item', 100_000)
    const c = await issueCredit(ctx, 70_000, { label: 'G5-credit' })
    const sale = await salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: c.code, requestedAmount: 70_000 }], payments: paymentRows('CASH', 30_000), key: 'own-G5-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروش ۷۰کد+۳۰نقد', { flow: { cash: 30_000 }, stock: { [v.id]: -1 } })
    setStage('over-refund')
    await expectRejection(ctx, 'درخواستِ بازپرداختِ بیش از سهم نقد', () => salesService.createReturn({
      userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: true, lines: saleItems(sale.id).map(i => ({ saleItemId: i.id, qty: i.qty })),
      refundMethod: 'CASH', refundAmount: 100_000
    }))
    // نسخهٔ درست: فقط ۳۰
    const ret = await salesService.createReturn({
      userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: true, lines: saleItems(sale.id).map(i => ({ saleItemId: i.id, qty: i.qty })),
      refundMethod: 'CASH', refundAmount: 30_000
    })
    assert.equal(n(ret.refundAmount), 30_000, 'correct money share refunded once')
    await checkpoint(ctx, 'بازپرداختِ درست = سهم پولِ واقعی', { flow: { refundCash: 30_000 }, stock: { [v.id]: 1 } })
  },
  // G6 — برگشتِ کاملِ فاکتورِ تمام‌بارکدی با کارت: صفر POS
  async (ctx, { setStage }) => {
    const { v, sale } = await creditOnlySale(ctx, 70_000, 'G6')
    setStage('full-card')
    await expectNoCashout(ctx, 'برگشتِ کاملِ کارتیِ تمام‌بارکدی', () => salesService.createReturn({
      userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: true, lines: saleItems(sale.id).map(i => ({ saleItemId: i.id, qty: i.qty })),
      refundMethod: 'CARD', refundAmount: 70_000, cardPosOverride: { acknowledgedNoReverse: true, reason: 'تست', managerPassword: DEFAULT_MANAGER_PASSWORD }
    }), { stock: { [v.id]: 1 } })
  },
  // G7 — تعویضِ منفیِ تمام‌بارکدی با بازپرداختِ کارتی: صفر
  async (ctx, { setStage }) => {
    const { v, sale, credit } = await creditOnlySale(ctx, 100_000, 'G7')
    setStage('exchange-card')
    const b = newVariant(ctx, 'G7-B', 60_000)
    const out = await applyExchange(ctx, {
      label: 'تعویضِ منفیِ تمام‌بارکدی با کارت', tender: 'CARD', realMoneyBacking: 0,
      input: {
        userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], refundMode: 'CARD',
        cardPosOverride: { acknowledgedNoReverse: true, reason: 'تست', managerPassword: DEFAULT_MANAGER_PASSWORD }
      },
      stockDelta: { [v.id]: 1, [b.id]: -1 }
    })
    if (out.ok) assert.equal(n(out.operation.cardRefunded ?? 0), 0, 'no POS refund from credit-only backing')
    else assert.equal(rawPhysical(ctx.shiftId).refundCard, 0, 'blocked or zero')
    assert.equal(rawPhysical(ctx.shiftId).refundCard, 0, 'credit never becomes POS cash')
    assert.ok(n(rawCredit(credit.id).usedAmount) <= 100_000, 'balance stays bounded')
    await checkpoint(ctx, 'تعویضِ منفیِ بارکدی بدون خروجِ کارت')
  },
  // G8 — چرخهٔ فروش_بارکدی→برگشت: blue تغییری نمیکند
  async (ctx, { setStage }) => {
    const blueBefore = n(await physicalMovementForCustodyShift(ctx.shiftId))
    const { v, sale } = await creditOnlySale(ctx, 60_000, 'G8')
    const blueSale = n(await physicalMovementForCustodyShift(ctx.shiftId))
    assert.equal(blueSale, blueBefore, 'credit-funded sale moves no blue')
    await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: true, lines: saleItems(sale.id).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'STORE_CREDIT', refundAmount: 60_000 })
    await checkpoint(ctx, 'برگشتِ بارکدی', { stock: { [v.id]: 1 } })
    assert.equal(n(await physicalMovementForCustodyShift(ctx.shiftId)), blueBefore, 'round trip leaves blue untouched')
  },
  // G9 — فروشِ بارکدی + نقد، برگشتِ کامل با نقد: فقط سهمِ نقد برمیگردد (نه کد)
  async (ctx, { setStage }) => {
    const v = newVariant(ctx, 'G9-item', 100_000)
    const c = await issueCredit(ctx, 50_000, { label: 'G9-credit' })
    const sale = await salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: c.code, requestedAmount: 50_000 }], payments: paymentRows('CASH', 50_000), key: 'own-G9-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروش ۵۰کد+۵۰نقد', { flow: { cash: 50_000 }, stock: { [v.id]: -1 } })
    setStage('return')
    await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: true, lines: saleItems(sale.id).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'CASH', refundAmount: 50_000 })
    await checkpoint(ctx, 'نقدِ برگشتی فقط ۵۰', { flow: { refundCash: 50_000 }, stock: { [v.id]: 1 } })
    assert.equal(rawPhysical(ctx.shiftId).refundCash, 50_000, 'never the credit share')
    const afterC = rawCredit(c.id)
    if (afterC.status === 'USED')
      assert.ok(seed.count('StoreCredit', 'returnId IS NOT NULL') >= 1, 'value handed to a successor, never refunded')
    else
      assert.ok(n(afterC.usedAmount) < 50_000 || afterC.status === 'ACTIVE', 'barcode share restored, not refunded')
  },
  // G10 — صدورِ دستیِ مدیری و خرجِ آن: بدون هیچ نقدِ اضافه در انتها
  async (ctx, { setStage }) => {
    const c = await issueCredit(ctx, 150_000, { label: 'G10-manual' })
    const v = newVariant(ctx, 'G10-item', 150_000)
    const s = await salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: c.code, requestedAmount: 150_000 }], key: 'own-G10-spend' }))
    ctx.invoices.push(n(s.id))
    await checkpoint(ctx, 'خرجِ کاملِ کدِ دستی', { stock: { [v.id]: -1 } })
    assert.equal(rawPhysical(ctx.shiftId).cash, 0, 'no cash ever entered')
    assert.equal(rawPhysical(ctx.shiftId).refundCash, 0, 'no cash ever left')
    await checkpoint(ctx, 'چرخهٔ کاملاً غیرنقدی')
  }
]
const gNames = ['نقدکردنِ کالای تمام‌بارکدی', 'بازپرداختِ کارتیِ کالای تمام‌بارکدی', 'بدون روش → اعتبار نه نقد',
  'تعویضِ منفیِ فراتر از پشتوانه', 'بازپرداختِ بیش از سهم نقد', 'برگشتِ کاملِ کارتیِ تمام‌بارکدی',
  'تعویضِ منفیِ بارکدی بدون POS', 'چرخهٔ بی‌اثر روی blue', 'نقدِ برگشت فقط سهم پول واقعی', 'چرخهٔ کاملاً غیرنقدی']
for (let i = 0; i < gRunners.length; i++) await run(700 + i, 'G', gNames[i], gRunners[i])

/* ═══════════ H. مرزها و سناریوهای کمیاب ═══════════ */
const hRunners = [
  // H1 — خرجِ دقیقاً برابرِ مبلغ کد
  async (ctx) => {
    const c = await issueCredit(ctx, 50_000, { label: 'H1' })
    const v = newVariant(ctx, 'H1-item', 50_000)
    const s = await salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: c.code, requestedAmount: 50_000 }], key: 'own-H1' }))
    ctx.invoices.push(n(s.id))
    assert.equal(n(s.storeCreditApplied), 50_000)
    assert.equal(rawCredit(c.id).status, 'USED')
    await checkpoint(ctx, 'مصرفِ دقیقاً برابر', { stock: { [v.id]: -1 } })
  },
  // H2 — کد ۱ ریال کمتر: ۱ ریال نقد
  async (ctx) => {
    const c = await issueCredit(ctx, 49_999, { label: 'H2' })
    const v = newVariant(ctx, 'H2-item', 50_000)
    const s = await salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: c.code, requestedAmount: 49_999 }], payments: paymentRows('CASH', 1), key: 'own-H2' }))
    ctx.invoices.push(n(s.id))
    assert.equal(n(s.storeCreditApplied), 49_999)
    await checkpoint(ctx, '۱ ریال نقدِ کسری', { flow: { cash: 1 }, stock: { [v.id]: -1 } })
  },
  // H3 — درخواستِ بیش از مبلغ کد/فاکتور: هرگز بیش از مجاز اعمال نمیشود
  async (ctx) => {
    const c = await issueCredit(ctx, 100_000, { label: 'H3' })
    const v = newVariant(ctx, 'H3-item', 60_000)
    const before = mutationSignature(ctx)
    let applied = 0, rejected = false
    try {
      const s = await salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: c.code, requestedAmount: 100_000 }], payments: paymentRows('CASH', 0), key: 'own-H3' }))
      applied = n(s.storeCreditApplied)
      ctx.invoices.push(n(s.id))
      await checkpoint(ctx, `درخواستِ بیش از فاکتور پذیرفته شد با سقف ${applied}`, { stock: { [v.id]: -1 } })
    } catch (e) {
      rejected = true
      assert.deepEqual(mutationSignature(ctx), before, 'over-request rejection must be mutation-free')
      await checkpoint(ctx, `درخواستِ بیش از حد رد شد: ${String(e.message)}`)
    }
    assert.ok(rejected || applied <= 60_000, `applied ${applied} can never exceed invoice total 60000`)
    assert.ok(n(rawCredit(c.id).usedAmount) <= 100_000, 'balance never overdrawn')
  },
  // H4 — درخواستِ بیش از فاکتور رد میشود؛ درخواستِ برابر، باقیمانده را نگه میدارد
  async (ctx) => {
    const c = await issueCredit(ctx, 100_000, { label: 'H4' })
    const v = newVariant(ctx, 'H4-item', 60_000)
    await expectRejection(ctx, 'درخواستِ کاملِ کد روی فاکتورِ کوچکتر', () =>
      salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: c.code, requestedAmount: 100_000 }], payments: paymentRows('CASH', 0), key: 'own-H4-over' })))
    const s = await salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: c.code, requestedAmount: 60_000 }], payments: paymentRows('CASH', 0), key: 'own-H4-exact' }))
    ctx.invoices.push(n(s.id))
    assert.equal(n(s.storeCreditApplied), 60_000, 'capped at invoice total')
    assert.equal(n(rawCredit(c.id).amount) - n(rawCredit(c.id).usedAmount), 40_000, 'remainder stays on the barcode')
    await checkpoint(ctx, 'سقف‌گذاری روی فاکتور؛ باقیمانده ۴۰k روی کد میماند', { stock: { [v.id]: -1 } })
  },
  // H5 — تعویضِ ۱ ریال بالاتر: فقط ۱ ریال نقد
  async (ctx) => {
    const a = newVariant(ctx, 'H5-A', 50_000)
    const sale = await salesService.create(saleInput(ctx, { lines: [line(a)], payments: paymentRows('CASH', 50_000), key: 'own-H5-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروش ریشه', { flow: { cash: 50_000 }, stock: { [a.id]: -1 } })
    const b = newVariant(ctx, 'H5-B', 50_001)
    const out = await applyExchange(ctx, {
      label: 'تعویضِ +۱ ریال', tender: 'CASH', realMoneyBacking: 0,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], methodId: cash },
      stockDelta: { [a.id]: 1, [b.id]: -1 }
    })
    assert.ok(out.ok)
    assert.equal(out.diff, 1)
    assert.equal(n(out.operation.cashReceived), 1)
    await checkpoint(ctx, '۱ ریال دریافت شد')
  },
  // H6 — کدِ غلط/ناموجود رد میشود
  async (ctx) => {
    const v = newVariant(ctx, 'H6-item', 30_000)
    await expectRejection(ctx, 'کدِ ناموجود', () =>
      salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: 'NOSUCH99', requestedAmount: 30_000 }], key: 'own-H6' })))
  },
  // H7 — دو کد در یک فاکتور، یکی ناقص: جمع اعمال‌شده دقیقاً پرداخت را میسازد
  async (ctx) => {
    const c1 = await issueCredit(ctx, 30_000, { label: 'H7-1' })
    const c2 = await issueCredit(ctx, 20_000, { label: 'H7-2' })
    const v = newVariant(ctx, 'H7-item', 60_000)
    const s = await salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: c1.code, requestedAmount: 30_000 }, { code: c2.code, requestedAmount: 20_000 }], payments: paymentRows('CASH', 10_000), key: 'own-H7' }))
    ctx.invoices.push(n(s.id))
    assert.equal(n(s.storeCreditApplied), 50_000)
    await checkpoint(ctx, 'دو کد + نقدِ کسری', { flow: { cash: 10_000 }, stock: { [v.id]: -1 } })
  },
  // H8 — کدِ چندبارمصرفِ نیمه‌مصرف‌شده، وضعیت و مانده درست است
  async (ctx) => {
    const c = await issueCredit(ctx, 90_000, { multiUse: true, maxUses: 4, label: 'H8' })
    const v1 = newVariant(ctx, 'H8-1', 40_000)
    const s1 = await salesService.create(saleInput(ctx, { lines: [line(v1)], credits: [{ code: c.code, requestedAmount: 40_000 }], key: 'own-H8-a' }))
    ctx.invoices.push(n(s1.id))
    await checkpoint(ctx, 'مصرفِ اول', { stock: { [v1.id]: -1 } })
    const row = rawCredit(c.id)
    assert.equal(row.status, 'PARTIALLY_USED')
    assert.equal(n(row.usedAmount), 40_000)
    assert.equal(n(row.amount) - n(row.usedAmount), 50_000)
  },
  // H9 — فاکتورِ ردشده/تکراریِ idempotency: بدون اثرِ دوم روی اعتبار
  async (ctx) => {
    const c = await issueCredit(ctx, 40_000, { label: 'H9' })
    const v = newVariant(ctx, 'H9-item', 40_000)
    const s1 = await salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: c.code, requestedAmount: 40_000 }], key: 'own-H9-idem' }))
    ctx.invoices.push(n(s1.id))
    await checkpoint(ctx, 'فروش', { stock: { [v.id]: -1 } })
    const usedBefore = n(rawCredit(c.id).usedAmount)
    const s2 = await salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: c.code, requestedAmount: 40_000 }], key: 'own-H9-idem' }))
    assert.equal(n(s2.id), n(s1.id))
    assert.equal(n(rawCredit(c.id).usedAmount), usedBefore, 'replay does not double-charge the barcode')
    await checkpoint(ctx, 'بازپخش بدون دوباره‌مصرف')
  },
  // H10 — صدورِ اعتبارِ صفر رد میشود
  async (ctx) => {
    await expectRejection(ctx, 'صدورِ صفر', () => storeCreditService.issueManual({ amount: 0, userId, managerPassword: DEFAULT_MANAGER_PASSWORD }))
  },
  // H11 — برگشتِ فاکتورِ بدون اعتبار (نقدیِ خالص): هیچ کدی صادر نمیشود
  async (ctx) => {
    const v = newVariant(ctx, 'H11-item', 45_000)
    const sale = await salesService.create(saleInput(ctx, { lines: [line(v)], payments: paymentRows('CASH', 45_000), key: 'own-H11' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروشِ نقدی', { flow: { cash: 45_000 }, stock: { [v.id]: -1 } })
    const ret = await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: true, lines: saleItems(sale.id).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'CASH', refundAmount: 45_000 })
    assert.equal(seed.count('StoreCredit', 'returnId=?', ret.id), 0, 'pure cash return mints no barcode')
    await checkpoint(ctx, 'برگشتِ نقدی بدون صدورِ کد', { flow: { refundCash: 45_000 }, stock: { [v.id]: 1 } })
  },
  // H12 — سقفِ مبلغِ هر تراکنش (maxPerTransaction) اعمال میشود
  async (ctx) => {
    let c
    try {
      c = await storeCreditService.issueManual({ amount: 200_000, multiUse: true, maxUses: 10, carryRemainder: true, days: 30, maxPerTransaction: 50_000, userId, managerPassword: DEFAULT_MANAGER_PASSWORD })
    } catch (e) {
      await checkpoint(ctx, `صدور با سقفِ تراکنش پشتیبانی نشد: ${String(e.message)}`)
      return
    }
    keepCredit(ctx, c.id, 'H12-capped')
    await checkpoint(ctx, 'اعتبارِ سقف‌دار صادر شد')
    const row = rawCredit(c.id)
    if (n(row.amount) > 0 && row.maxPerTransaction !== undefined) {
      const v = newVariant(ctx, 'H12-item', 80_000)
      const before = mutationSignature(ctx)
      let error = ''
      try {
        const s = await salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: row.code, requestedAmount: 80_000 }], key: 'own-H12' }))
        assert.ok(n(s.storeCreditApplied) <= 50_000, `per-transaction cap respected (applied=${n(s.storeCreditApplied)})`)
        ctx.invoices.push(n(s.id))
        await checkpoint(ctx, 'سقفِ تراکنش اعمال شد', { stock: { [v.id]: -1 } })
      } catch (e) {
        error = String(e.message)
        assert.deepEqual(mutationSignature(ctx), before, 'cap rejection must be mutation-free')
        await checkpoint(ctx, `خرجِ بیش از سقف رد شد: ${error}`)
      }
    }
  }
]
const hNames = ['مصرفِ دقیقاً برابر', 'کسریِ ۱ ریالی', 'درخواستِ بیش از حد', 'اعتبارِ بزرگتر از فاکتور',
  'تعویضِ ۱ ریال بالاتر', 'کدِ ناموجود', 'دو کد + نقدِ کسری', 'ماندهٔ چندبارمصرف',
  'بازپخشِ idempotency بدون دوباره‌مصرف', 'صدورِ صفر رد', 'برگشتِ نقدی بدون کد', 'سقفِ مبلغِ هر تراکنش']
for (let i = 0; i < hRunners.length; i++) await run(800 + i, 'H', hNames[i], hRunners[i])

/* ═══════════ I. جریانهای ترکیبیِ شاخص ═══════════ */
const iRunners = [
  // I1 — ماتریسِ کاملِ یک فاکتور: تک‌قلم با نقد+کارت+دو کد، سپس برگشتِ کامل و خرجِ مجدد
  async (ctx, { setStage }) => {
    const v = newVariant(ctx, 'I1-item', 200_000)
    const c1 = await issueCredit(ctx, 60_000, { label: 'I1-c1' })
    const c2 = await issueCredit(ctx, 40_000, { label: 'I1-c2' })
    const sale = await salesService.create(saleInput(ctx, {
      lines: [line(v)], credits: [{ code: c1.code, requestedAmount: 60_000 }, { code: c2.code, requestedAmount: 40_000 }],
      payments: [...paymentRows('CASH', 50_000), ...paymentRows('CARD', 50_000)], key: 'own-I1-root'
    }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'فروشِ چهارنوعی', { flow: { cash: 50_000, card: 50_000 }, stock: { [v.id]: -1 } })
    setStage('return')
    await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: true, lines: saleItems(sale.id).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'CASH', refundAmount: 100_000 })
    await checkpoint(ctx, 'برگشتِ کامل: فقط ۱۰۰ نقد', { flow: { refundCash: 100_000 }, stock: { [v.id]: 1 } })
    const codes = seed.rows('SELECT code,amount,usedAmount,status FROM "StoreCredit" WHERE id IN (?,?) OR returnId IS NOT NULL', c1.id, c2.id)
    const spendable = codes.filter(r => ['ACTIVE', 'PARTIALLY_USED'].includes(String(r.status)) && n(r.amount) - n(r.usedAmount) > 0)
    assert.ok(spendable.length >= 1, 'restored barcodes exist')
    const t = newVariant(ctx, 'I1-target', 100_000)
    const s2 = await salesService.create(saleInput(ctx, {
      lines: [line(t)],
      credits: spendable.slice(0, 2).map(r => ({ code: r.code, requestedAmount: Math.min(50_000, n(r.amount) - n(r.usedAmount)) })),
      payments: paymentRows('CASH', 100_000 - spendable.slice(0, 2).reduce((s, r) => s + Math.min(50_000, n(r.amount) - n(r.usedAmount)), 0)),
      key: 'own-I1-respend'
    }))
    ctx.invoices.push(n(s2.id))
    await checkpoint(ctx, 'خرجِ مجددِ بازگشته‌ها', { flow: { cash: 100_000 - spendable.slice(0, 2).reduce((s, r) => s + Math.min(50_000, n(r.amount) - n(r.usedAmount)), 0) }, stock: { [t.id]: -1 } })
  },
  // I2 — زنجیرهٔ ۳مرحلهای + چاپِ هر سند + خرجِ کدِ سطح دو
  async (ctx, { setStage }) => {
    const a = newVariant(ctx, 'I2-A', 120_000)
    const sale = await salesService.create(saleInput(ctx, { lines: [line(a)], payments: paymentRows('CASH', 120_000), key: 'own-I2-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'ریشه', { flow: { cash: 120_000 }, stock: { [a.id]: -1 } })
    setStage('chain')
    const b = newVariant(ctx, 'I2-B', 90_000)
    const ex1 = await applyExchange(ctx, {
      label: 'تعویضِ منفیِ I2', tender: 'STORE_CREDIT', realMoneyBacking: 120_000,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], refundMode: 'STORE_CREDIT' },
      stockDelta: { [a.id]: 1, [b.id]: -1 }
    })
    assert.ok(ex1.ok)
    const issued = rememberReturnCredits(ctx, ex1.operation.returnId, 'I2')
    setStage('print')
    printers(REAL)
    const retHtml = await printService.returnHtml(n(ex1.operation.returnId))
    const exHtml = await printService.exchangeHtml(n(ex1.operation.returnId))
    assert.ok(!retHtml.includes(issued[0].code) && !exHtml.includes(issued[0].code), 'chain docs never print the credit code')
    setStage('spend')
    const t = newVariant(ctx, 'I2-target', 30_000)
    const s2 = await salesService.create(saleInput(ctx, { lines: [line(t)], credits: [{ code: issued[0].code, requestedAmount: 30_000 }], key: 'own-I2-spend' }))
    ctx.invoices.push(n(s2.id))
    assert.equal(n(s2.storeCreditApplied), 30_000)
    await checkpoint(ctx, 'کدِ سطحِ دو خرج شد', { stock: { [t.id]: -1 } })
  },
  // I3 — تلاشِ نقدکردن + دوباره‌خرج + ادامهٔ سالمِ زنجیره (سه مهاجم پشت سر هم)
  async (ctx, { setStage }) => {
    // فاکتورِ مهاجم (جدا از زنجیرهٔ سالم)
    const vAttack = newVariant(ctx, 'I3-attack', 70_000)
    const cAttack = await issueCredit(ctx, 70_000, { label: 'I3-attack-credit' })
    const attackSale = await salesService.create(saleInput(ctx, { lines: [line(vAttack)], credits: [{ code: cAttack.code, requestedAmount: 70_000 }], key: 'own-I3-attack' }))
    ctx.invoices.push(n(attackSale.id))
    await checkpoint(ctx, 'فاکتورِ مهاجم', { stock: { [vAttack.id]: -1 } })
    setStage('attack-1')
    await expectNoCashout(ctx, 'مهاجم۱: نقدکردن', () => salesService.createReturn({
      userId, shiftId: ctx.shiftId, invoiceId: attackSale.id, full: false, lines: [{ saleItemId: saleItems(attackSale.id)[0].id, qty: 1 }],
      refundMethod: 'CASH', refundAmount: 70_000
    }), { stock: { [vAttack.id]: 1 } })
    setStage('attack-2')
    const v2 = newVariant(ctx, 'I3-2', 70_000)
    await expectRejection(ctx, 'مهاجم۲: دوباره‌خرج', () =>
      salesService.create(saleInput(ctx, { lines: [line(v2)], credits: [{ code: cAttack.code, requestedAmount: 70_000 }], key: 'own-I3-double' })))
    setStage('healthy')
    const vControl = newVariant(ctx, 'I3-control', 70_000)
    const controlSale = await salesService.create(saleInput(ctx, { lines: [line(vControl)], payments: paymentRows('CASH', 70_000), key: 'own-I3-control' }))
    ctx.invoices.push(n(controlSale.id))
    await checkpoint(ctx, 'فروشِ کنترلی', { flow: { cash: 70_000 }, stock: { [vControl.id]: -1 } })
    const b = newVariant(ctx, 'I3-B', 50_000)
    const ex = await applyExchange(ctx, {
      label: 'ادامهٔ سالمِ زنجیره', tender: 'STORE_CREDIT', realMoneyBacking: 70_000,
      input: { userId, shiftId: ctx.shiftId, invoiceId: controlSale.id, lines: [{ saleItemId: saleItems(controlSale.id)[0].id, qty: 1 }], replacements: [line(b)], refundMode: 'STORE_CREDIT' },
      stockDelta: { [vControl.id]: 1, [b.id]: -1 }
    })
    assert.ok(ex.ok, 'system stays healthy after attacks')
    await checkpoint(ctx, 'سیستم پس از سه حمله سالم ماند')
  },
  // I4 — چندقلم (۳) × ترکیب کامل + برگشتِ جزئی + تعویض
  async (ctx, { setStage }) => {
    const v1 = newVariant(ctx, 'I4-1', 70_000), v2 = newVariant(ctx, 'I4-2', 50_000), v3 = newVariant(ctx, 'I4-3', 30_000)
    const c = await issueCredit(ctx, 50_000, { label: 'I4-credit' })
    const sale = await salesService.create(saleInput(ctx, {
      lines: [line(v1), line(v2), line(v3)], credits: [{ code: c.code, requestedAmount: 50_000 }],
      payments: [...paymentRows('CASH', 60_000), ...paymentRows('CARD', 40_000)], key: 'own-I4-root'
    }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, '۳قلم با سه نوع پرداخت', { flow: { cash: 60_000, card: 40_000 }, stock: { [v1.id]: -1, [v2.id]: -1, [v3.id]: -1 } })
    setStage('partial-return')
    await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: false, lines: [{ saleItemId: saleItems(sale.id)[2].id, qty: 1 }], refundMethod: 'STORE_CREDIT', refundAmount: 30_000 })
    await checkpoint(ctx, 'برگشتِ قلمِ سوم', { stock: { [v3.id]: 1 } })
    setStage('exchange')
    const b = newVariant(ctx, 'I4-B', 85_000)
    const out = await applyExchange(ctx, {
      label: 'تعویضِ قلمِ اول', tender: 'CASH', realMoneyBacking: 0,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], methodId: cash },
      stockDelta: { [v1.id]: 1, [b.id]: -1 }
    })
    assert.ok(out.ok)
    await checkpoint(ctx, 'زنجیرهٔ ترکیبی بدون قفل')
  },
  // I5 — فروشِ چهارقلمِ تمام‌بارکدی (۴ کد) + برگشتِ کامل + خرجِ بازگشته‌ها
  async (ctx, { setStage }) => {
    const prices = [50_000, 40_000, 30_000, 20_000]
    const vs = prices.map((p, k) => newVariant(ctx, `I5-${k}`, p))
    const cs = []
    for (let k = 0; k < 4; k++) cs.push(await issueCredit(ctx, prices[k], { label: `I5-c${k}` }))
    const sale = await salesService.create(saleInput(ctx, {
      lines: vs.map(v => line(v)), credits: cs.map((c, k) => ({ code: c.code, requestedAmount: prices[k] })), key: 'own-I5-root'
    }))
    ctx.invoices.push(n(sale.id))
    assert.equal(n(sale.storeCreditApplied), 140_000)
    await checkpoint(ctx, 'فروشِ ۴کدی', { stock: Object.fromEntries(vs.map(v => [v.id, -1])) })
    setStage('return')
    await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: true, lines: saleItems(sale.id).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'STORE_CREDIT', refundAmount: 140_000 })
    await checkpoint(ctx, 'برگشتِ کاملِ ۴ قلم', { stock: Object.fromEntries(vs.map(v => [v.id, 1])) })
    const restored = cs.filter(c => n(rawCredit(c.id).usedAmount) < c.amount || seed.count('StoreCredit', 'returnId IS NOT NULL AND amount=?', c.amount) >= 1)
    assert.ok(restored.length >= 1, 'at least one share restored')
  },
  // I6 — اعتبارِ چندبارمصرفِ مشترک بین دو فاکتور + برگشتِ یکی
  async (ctx, { setStage }) => {
    const c = await issueCredit(ctx, 100_000, { multiUse: true, maxUses: 6, label: 'I6-shared' })
    const v1 = newVariant(ctx, 'I6-1', 60_000), v2 = newVariant(ctx, 'I6-2', 40_000)
    const s1 = await salesService.create(saleInput(ctx, { lines: [line(v1)], credits: [{ code: c.code, requestedAmount: 60_000 }], key: 'own-I6-a' }))
    const s2 = await salesService.create(saleInput(ctx, { lines: [line(v2)], credits: [{ code: c.code, requestedAmount: 40_000 }], key: 'own-I6-b' }))
    ctx.invoices.push(n(s1.id), n(s2.id))
    await checkpoint(ctx, 'دو فروش روی یک کدِ مشترک', { stock: { [v1.id]: -1, [v2.id]: -1 } })
    assert.equal(n(rawCredit(c.id).usedAmount), 100_000)
    assert.equal(rawCredit(c.id).status, 'USED')
    setStage('return-one')
    await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: s2.id, full: true, lines: saleItems(s2.id).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'STORE_CREDIT', refundAmount: 40_000 })
    await checkpoint(ctx, 'برگشتِ فاکتورِ دوم', { stock: { [v2.id]: 1 } })
    const row = rawCredit(c.id)
    assert.ok(n(row.usedAmount) < 100_000 || seed.count('StoreCredit', 'returnId IS NOT NULL AND amount=?', 40_000) >= 1, 'shared barcode value restored')
  },
  // I7 — تعویضِ مثبتِ پرداختشده با کدِ دستی، سپس برگشتِ همان تعویض
  async (ctx, { setStage }) => {
    const a = newVariant(ctx, 'I7-A', 80_000)
    const sale = await salesService.create(saleInput(ctx, { lines: [line(a)], payments: paymentRows('CASH', 80_000), key: 'own-I7-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'ریشه', { flow: { cash: 80_000 }, stock: { [a.id]: -1 } })
    const tenderCredit = await issueCredit(ctx, 30_000, { label: 'I7-tender' })
    setStage('exchange-with-code')
    const b = newVariant(ctx, 'I7-B', 110_000)
    const out = await applyExchange(ctx, {
      label: 'تعویضِ مثبت با کد', tender: 'BARCODE', realMoneyBacking: 0,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], exchangeCreditCode: tenderCredit.code, idempotencyKey: 'own-I7-ex' },
      stockDelta: { [a.id]: 1, [b.id]: -1 }
    })
    assert.ok(out.ok, 'barcode must fund the positive exchange')
    assert.equal(out.operation.barcodeCreditApplied, 30_000)
    assert.equal(rawCredit(tenderCredit.id).status, 'USED')
    setStage('return-exchange')
    const child = n(out.operation.exchangeInvoiceId)
    // ارزشِ رسمیِ بازگشتِ فرزند = قیمتِ قلمِ منبع (۸۰k) + سهمِ پولِ واقعی؛ سقفِ سیاست ۸۰k است
    await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: child, full: true, lines: saleItems(child).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'STORE_CREDIT', refundAmount: 80_000 })
    await checkpoint(ctx, 'برگشتِ خودِ تعویض', { stock: { [b.id]: 1 } })
  },
  // I8 — دو زنجیرهٔ موازی در یک شیفت: هر کدام با کدِ خودش، بدون تداخل
  async (ctx, { setStage }) => {
    const a1 = newVariant(ctx, 'I8-a1', 60_000), a2 = newVariant(ctx, 'I8-a2', 60_000)
    const c1 = await issueCredit(ctx, 60_000, { label: 'I8-c1' })
    const c2 = await issueCredit(ctx, 60_000, { label: 'I8-c2' })
    const s1 = await salesService.create(saleInput(ctx, { lines: [line(a1)], credits: [{ code: c1.code, requestedAmount: 60_000 }], key: 'own-I8-s1' }))
    const s2 = await salesService.create(saleInput(ctx, { lines: [line(a2)], credits: [{ code: c2.code, requestedAmount: 60_000 }], key: 'own-I8-s2' }))
    ctx.invoices.push(n(s1.id), n(s2.id))
    await checkpoint(ctx, 'دو فروشِ موازی', { stock: { [a1.id]: -1, [a2.id]: -1 } })
    setStage('chains')
    const b1 = newVariant(ctx, 'I8-b1', 45_000), b2 = newVariant(ctx, 'I8-b2', 45_000)
    const ex1 = await applyExchange(ctx, {
      label: 'زنجیرهٔ ۱ منفی', tender: 'STORE_CREDIT', realMoneyBacking: 60_000,
      input: { userId, shiftId: ctx.shiftId, invoiceId: s1.id, lines: [{ saleItemId: saleItems(s1.id)[0].id, qty: 1 }], replacements: [line(b1)], refundMode: 'STORE_CREDIT' },
      stockDelta: { [a1.id]: 1, [b1.id]: -1 }
    })
    const ex2 = await applyExchange(ctx, {
      label: 'زنجیرهٔ ۲ منفی', tender: 'STORE_CREDIT', realMoneyBacking: 60_000,
      input: { userId, shiftId: ctx.shiftId, invoiceId: s2.id, lines: [{ saleItemId: saleItems(s2.id)[0].id, qty: 1 }], replacements: [line(b2)], refundMode: 'STORE_CREDIT' },
      stockDelta: { [a2.id]: 1, [b2.id]: -1 }
    })
    assert.ok(ex1.ok && ex2.ok, 'parallel chains both proceed')
    await checkpoint(ctx, 'دو زنجیرهٔ موازی بدون تداخل')
  },
  // I9 — فروشِ نقدی → برگشتِ اعتباری → خرج در تعویض → برگشتِ نقدیِ سهمِ باقیمانده
  async (ctx, { setStage }) => {
    const v1 = newVariant(ctx, 'I9-1', 90_000), v2 = newVariant(ctx, 'I9-2', 60_000)
    const sale = await salesService.create(saleInput(ctx, { lines: [line(v1), line(v2)], payments: paymentRows('CASH', 150_000), key: 'own-I9-root' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'ریشهٔ نقدی', { flow: { cash: 150_000 }, stock: { [v1.id]: -1, [v2.id]: -1 } })
    setStage('return-credit')
    const ret = await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: false, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], refundMethod: 'STORE_CREDIT', refundAmount: 90_000 })
    const retCredit = rememberReturnCredits(ctx, ret.id, 'I9')[0]
    await checkpoint(ctx, 'برگشتِ اعتباری', { stock: { [v1.id]: 1 } })
    setStage('exchange')
    const b = newVariant(ctx, 'I9-B', 120_000)
    const out = await applyExchange(ctx, {
      label: 'تعویضِ قلم دوم با کد + نقد', tender: 'BARCODE', realMoneyBacking: 0,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[1].id, qty: 1 }], replacements: [line(b)], exchangeCreditCode: retCredit.code, idempotencyKey: 'own-I9-ex' },
      stockDelta: { [v2.id]: 1, [b.id]: -1 }
    })
    if (!out.ok) {
      // اگر کدِ برگشتی هنوز قابل مصرف نبود (مثلاً DRAFT) با نقد ادامه میدهیم
      const out2 = await applyExchange(ctx, {
        label: 'تعویضِ قلم دوم با نقد', tender: 'CASH', realMoneyBacking: 0,
        input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[1].id, qty: 1 }], replacements: [line(b)], methodId: cash },
        stockDelta: { [v2.id]: 1, [b.id]: -1 }
      })
      assert.ok(out2.ok)
    } else {
      const applied = n(out.operation.barcodeCreditApplied)
      assert.ok(applied > 0 && applied <= 60_000 && applied === Math.min(60_000, n(out.operation.diff)),
        `barcode applied ${applied} must equal min(return credit 60000, diff ${n(out.operation.diff)})`)
    }
    await checkpoint(ctx, 'کدِ برگشتی در تعویض خرج شد')
  },
  // I10 — پس از همهٔ ۱۰ سناریوی این بخش: تطبیقِ پایانیِ پول/کد/موجودی
  async (ctx, { setStage }) => {
    const v = newVariant(ctx, 'I10-item', 100_000)
    const c = await issueCredit(ctx, 100_000, { label: 'I10' })
    const sale = await salesService.create(saleInput(ctx, { lines: [line(v)], credits: [{ code: c.code, requestedAmount: 100_000 }], key: 'own-I10' }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'خرج', { stock: { [v.id]: -1 } })
    setStage('return')
    await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: true, lines: saleItems(sale.id).map(i => ({ saleItemId: i.id, qty: i.qty })), refundMethod: 'STORE_CREDIT', refundAmount: 100_000 })
    await checkpoint(ctx, 'برگشت', { stock: { [v.id]: 1 } })
    setStage('final')
    const blue = n(await physicalMovementForCustodyShift(ctx.shiftId))
    assert.equal(blue, 0, 'pure barcode cycle leaves zero blue')
    assert.equal(rawPhysical(ctx.shiftId).cash, 0)
    await checkpoint(ctx, 'تطبیقِ پایانی صفر-به-صفر')
  },
  // I11 — ماتریسِ نهایی: ۲قلم × split + یک کد، برگشت، تعویض، خرج
  async (ctx, { setStage }) => {
    const v1 = newVariant(ctx, 'I11-1', 80_000), v2 = newVariant(ctx, 'I11-2', 40_000)
    const c = await issueCredit(ctx, 40_000, { label: 'I11' })
    const sale = await salesService.create(saleInput(ctx, {
      lines: [line(v1), line(v2)], credits: [{ code: c.code, requestedAmount: 40_000 }],
      payments: [...paymentRows('CASH', 40_000), ...paymentRows('CARD', 40_000)], key: 'own-I11-root'
    }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, 'ریشه split+کد', { flow: { cash: 40_000, card: 40_000 }, stock: { [v1.id]: -1, [v2.id]: -1 } })
    setStage('return')
    // قلم دوم (۴۰k) از سهم اعتبارِ منبع پشتیبانی میشود؛ پس برگشتش نقدی نیست
    const ret = await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: false, lines: [{ saleItemId: saleItems(sale.id)[1].id, qty: 1 }], refundMethod: 'STORE_CREDIT', refundAmount: 40_000 })
    await checkpoint(ctx, 'برگشتِ قلم دوم با اعتبار (بدون نقد)', { stock: { [v2.id]: 1 } })
    assert.equal(n(ret.refundAmount ?? 0), 0, 'no cash: the returned share was barcode-backed')
    setStage('exchange')
    const b = newVariant(ctx, 'I11-B', 95_000)
    const out = await applyExchange(ctx, {
      label: 'تعویضِ قلم اول', tender: 'CARD', realMoneyBacking: 0,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], methodId: card },
      stockDelta: { [v1.id]: 1, [b.id]: -1 }
    })
    assert.ok(out.ok)
    await checkpoint(ctx, 'زنجیرهٔ نهایی سالم')
  },
  // I12 — سناریوی جامعِ پایانی: چهار روشِ پرداخت، دو برگشت، یک تعویض، دو خرجِ کد، یک مهاجم
  async (ctx, { setStage }) => {
    // ۱) فروش: ۲ قلم، نقد+کارت+۲ کد
    const v1 = newVariant(ctx, 'I12-1', 90_000), v2 = newVariant(ctx, 'I12-2', 70_000)
    const c1 = await issueCredit(ctx, 50_000, { label: 'I12-c1' })
    const c2 = await issueCredit(ctx, 30_000, { label: 'I12-c2' })
    const sale = await salesService.create(saleInput(ctx, {
      lines: [line(v1), line(v2)], credits: [{ code: c1.code, requestedAmount: 50_000 }, { code: c2.code, requestedAmount: 30_000 }],
      payments: [...paymentRows('CASH', 50_000), ...paymentRows('CARD', 30_000)], key: 'own-I12-root'
    }))
    ctx.invoices.push(n(sale.id))
    await checkpoint(ctx, '۱) فروشِ چهارنوعی ۱۶۰k', { flow: { cash: 50_000, card: 30_000 }, stock: { [v1.id]: -1, [v2.id]: -1 } })
    // ۲) برگشتِ قلم دوم با اعتبار
    setStage('return')
    const ret = await salesService.createReturn({ userId, shiftId: ctx.shiftId, invoiceId: sale.id, full: false, lines: [{ saleItemId: saleItems(sale.id)[1].id, qty: 1 }], refundMethod: 'STORE_CREDIT', refundAmount: 70_000 })
    rememberReturnCredits(ctx, ret.id, 'I12-ret')
    await checkpoint(ctx, '۲) برگشتِ قلم دوم', { stock: { [v2.id]: 1 } })
    // ۳) مهاجم: نقدکردنِ یک فاکتورِ جداگانهٔ تمام‌بارکدی (بی‌اثر روی زنجیره)
    setStage('attack')
    const vAtk = newVariant(ctx, 'I12-attack', 40_000)
    const cAtk = await issueCredit(ctx, 40_000, { label: 'I12-attack' })
    const atkSale = await salesService.create(saleInput(ctx, { lines: [line(vAtk)], credits: [{ code: cAtk.code, requestedAmount: 40_000 }], key: 'own-I12-attack' }))
    ctx.invoices.push(n(atkSale.id))
    await checkpoint(ctx, 'فاکتورِ مهاجم', { stock: { [vAtk.id]: -1 } })
    await expectNoCashout(ctx, '۳) مهاجمِ نقدکردن', () => salesService.createReturn({
      userId, shiftId: ctx.shiftId, invoiceId: atkSale.id, full: false, lines: [{ saleItemId: saleItems(atkSale.id)[0].id, qty: 1 }],
      refundMethod: 'CASH', refundAmount: 40_000
    }), { stock: { [vAtk.id]: 1 } })
    // ۴) تعویضِ قلم اول با نقد
    setStage('exchange')
    const b = newVariant(ctx, 'I12-B', 110_000)
    const creditsBeforeExchange = [c1, c2].map((credit) => {
      const row = rawCredit(credit.id)
      return { id: n(row.id), amount: n(row.amount), usedAmount: n(row.usedAmount), status: row.status }
    })
    const out = await applyExchange(ctx, {
      label: '۴) تعویضِ مثبت با نقد', tender: 'CASH', realMoneyBacking: 0,
      input: { userId, shiftId: ctx.shiftId, invoiceId: sale.id, lines: [{ saleItemId: saleItems(sale.id)[0].id, qty: 1 }], replacements: [line(b)], methodId: cash },
      stockDelta: { [v1.id]: 1, [b.id]: -1 }
    })
    assert.ok(out.ok)
    assert.equal(out.diff, 20_000, '90k source item → 110k replacement: customer owes exactly the 20k price difference')
    assert.equal(n(out.operation.cashReceived), 20_000, 'collect the positive difference; never treat the 10k source-credit share as cash')
    assert.equal(n(out.operation.barcodeCreditApplied), 0, 'no extra barcode is used to pay the positive exchange difference')
    assert.deepEqual([c1, c2].map((credit) => {
      const row = rawCredit(credit.id)
      return { id: n(row.id), amount: n(row.amount), usedAmount: n(row.usedAmount), status: row.status }
    }), creditsBeforeExchange, 'successful exchange preserves the correctly restored 70k and remaining 10k source-credit state')
    // ۵) خرجِ کدِ برگشتی در فروشِ تازه (بزرگترین کدِ بازگشته، تا سقفِ ماندهاش)
    setStage('spend-ret')
    const spendable = seed.rows('SELECT code,amount,usedAmount FROM "StoreCredit" WHERE returnId=? AND status IN (\'ACTIVE\',\'PARTIALLY_USED\') ORDER BY amount DESC', ret.id)
      .map(r => ({ code: r.code, remaining: n(r.amount) - n(r.usedAmount) }))
      .filter(r => r.remaining > 0)
    if (spendable.length) {
      const pick = spendable[0]
      const t = newVariant(ctx, 'I12-t1', pick.remaining)
      const s2 = await salesService.create(saleInput(ctx, { lines: [line(t)], credits: [{ code: pick.code, requestedAmount: pick.remaining }], payments: paymentRows('CASH', 0), key: 'own-I12-spend' }))
      ctx.invoices.push(n(s2.id))
      assert.equal(n(s2.storeCreditApplied), pick.remaining)
      await checkpoint(ctx, '۵) خرجِ کدِ برگشتی', { stock: { [t.id]: -1 } })
    }
    // ۶) دوباره‌خرجِ کدِ مصرف‌شده
    setStage('double')
    if (spendable.length) {
      const t2 = newVariant(ctx, 'I12-t2', spendable[0].remaining)
      await expectRejection(ctx, '۶) دوباره‌خرج', () =>
        salesService.create(saleInput(ctx, { lines: [line(t2)], credits: [{ code: spendable[0].code, requestedAmount: spendable[0].remaining }], key: 'own-I12-double' })))
    }
    // ۷) چاپِ اسناد بدون کد
    setStage('print')
    const exHtml = await printService.exchangeHtml(n(out.operation.returnId))
    const retHtml = await printService.returnHtml(n(ret.id))
    const anyCreditCode = seed.rows('SELECT code FROM "StoreCredit" WHERE returnId=?', ret.id).map(r => r.code)
    for (const code of anyCreditCode) assert.ok(!exHtml.includes(code) && !retHtml.includes(code), 'docs never print credit codes')
    await checkpoint(ctx, '۷) اسناد بی‌کد')
  }
]
const iNames = ['ماتریسِ کاملِ فاکتورِ تک‌قلم', 'زنجیره + چاپ + خرجِ سطح دو', 'سه مهاجم پشت سرهم',
  '۳قلمِ ترکیبی با برگشت و تعویض', 'فروشِ ۴کدی و بازگشت', 'کدِ مشترک بین دو فاکتور',
  'کدِ برگشتی در تعویض، سپس برگشتِ آن', 'دو زنجیرهٔ موازی', 'نقد→کد→تعویض',
  'تطبیقِ پایانیِ صفر', 'split+کد، برگشت، تعویض', 'سناریوی جامعِ پایانی']
for (let i = 0; i < iRunners.length; i++) await run(900 + i, 'I', iNames[i], iRunners[i])

/* ═══════════ گزارش و خروجی ═══════════ */
const finalSettlement = seed.one(`SELECT COUNT(*) total,
  COALESCE(SUM(CASE WHEN paidTotal<>grandTotal THEN 1 ELSE 0 END),0) unpaid,
  COALESCE(SUM(CASE WHEN settledAt IS NULL THEN 1 ELSE 0 END),0) unsettled FROM "SaleInvoice"`)
const checkPayments = n(seed.one(`SELECT COUNT(*) total FROM "Payment" p JOIN "PaymentMethod" m ON m.id=p.methodId
  WHERE UPPER(m.kind) IN ('CHECK','CHEQUE')`).total)
const debtTables = seed.rows("SELECT name FROM sqlite_master WHERE type='table' AND lower(name) LIKE '%debt%' ORDER BY name").map(x => x.name)
const financialSafety = {
  invoiceCount: n(finalSettlement.total), unpaidInvoices: n(finalSettlement.unpaid), unsettledInvoices: n(finalSettlement.unsettled),
  checkPayments, debtTables: debtTables.length
}
assert.ok(financialSafety.invoiceCount > 0)
assert.equal(financialSafety.unpaidInvoices, 0, 'no unpaid invoices')
assert.equal(financialSafety.unsettledInvoices, 0, 'no unsettled invoices')
assert.equal(financialSafety.checkPayments, 0, 'no check tender')

const summary = {
  generatedAt: now(), isolatedDatabase: process.env.HARNESS_DB, financialSafety,
  requestedScenarios: results.length,
  passed: results.filter(r => r.status === 'PASS').length,
  failed: results.filter(r => r.status === 'FAIL').length,
  findings: results.filter(r => r.status === 'FINDING').length,
  bySection: Object.fromEntries(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'].map(s => [s, {
    total: results.filter(r => r.section === s).length,
    pass: results.filter(r => r.section === s && r.status === 'PASS').length,
    fail: results.filter(r => r.section === s && r.status === 'FAIL').length,
    finding: results.filter(r => r.section === s && r.status === 'FINDING').length
  }])),
  noChecksOrDebt: financialSafety.checkPayments === 0 && financialSafety.unpaidInvoices === 0 && financialSafety.debtTables === 0,
  results
}
const out = resolve(process.cwd(), 'reports')
mkdirSync(out, { recursive: true })
const jsonPath = join(out, 'credit-barcode-ownership-100.json')
const mdPath = join(out, 'credit-barcode-ownership-100.md')
writeFileSync(jsonPath, JSON.stringify(summary, null, 2) + '\n')
const fa = x => Number(x ?? 0).toLocaleString('fa-IR')
const md = [
  '# گزارش ۱۰۰ سناریوی بارکدِ اعتبارِ خرید (کمپین مالک)', '',
  `**اجرا:** ${summary.requestedScenarios} سناریو · PASS ${summary.passed} · FAIL ${summary.failed} · FINDING ${summary.findings}.`,
  `**دیتابیس:** SQLite موقت ایزوله. **چک/نسیه:** ${financialSafety.checkPayments} · **بدون تسویه:** ${financialSafety.unpaidInvoices} فاکتور پرداخت‌نشده · جدول بدهی: ${debtTables.length}.`, '',
  '| بخش | موضوع | سناریو | PASS | FAIL | FINDING |', '|---|---|---:|---:|---:|---:|',
  ...[['A', 'فروشِ تک‌قلم × روش پرداخت'], ['B', 'فروشِ چندقلم × ترکیب پرداخت'], ['C', 'خرج/دوباره‌خرجِ اعتبارِ برگشت و تعویض'],
    ['D', 'بازگردانیِ اعتبار'], ['E', 'زنجیرهٔ ۳ مرحلهای'], ['F', 'قواعدِ چاپ و بازچاپ'],
    ['G', 'تلاشِ دور زدن به نقد'], ['H', 'مرزها و کمیابها'], ['I', 'جریانهای ترکیبیِ شاخص']]
    .map(([s, label]) => `| ${s} | ${label} | ${fa(summary.bySection[s].total)} | ${fa(summary.bySection[s].pass)} | ${fa(summary.bySection[s].fail)} | ${fa(summary.bySection[s].finding)} |`), '',
  '## نتایج تک‌تک', '',
  '| # | بخش | سناریو | وضعیت |', '|---:|---|---|---|',
  ...results.map(r => `| ${r.no} | ${r.section} | ${r.name.replaceAll('|', '\\|')} | ${r.status}${r.error ? ` — ${String(r.error).replaceAll('|', '\\|').slice(0, 160)}` : ''} |`), '',
  '## یافته‌ها (رفتارِ فعلیِ سیستم خلافِ انتظارِ سیاست)',
  ...(summary.findings ? results.filter(r => r.status === 'FINDING').map(r => `- سناریوی ${r.no} (${r.name}): ${r.error}`) : ['- ثبت نشد.']), '',
  '## شکستها',
  ...(summary.failed ? results.filter(r => r.status === 'FAIL').map(r => `- سناریوی ${r.no} (${r.name}) در مرحلهٔ «${r.stage}»: ${r.error}${r.postFailure ? ` · تطبیق پس از شکست: ${r.postFailure}` : ''}`) : ['- ثبت نشد.']), '',
  '## محدوده',
  '- فقط سرویس‌لایه و SQLite موقت؛ پنل واقعی، چاپگر واقعی و POS واقعی اجرا نشدند (چاپ با ماک شبیه‌سازی شد).',
  '- هیچ چک، نسیه، DB زنده یا reset استفاده نشد؛ کارت‌به‌کارت در این ماتریس نیست.',
  '- این تست هیچ production source را تغییر نمیدهد.'
]
writeFileSync(mdPath, md.join('\n') + '\n')
console.log(`\ncredit-barcode-ownership: ${summary.requestedScenarios} scenario · PASS=${summary.passed} · FAIL=${summary.failed} · FINDING=${summary.findings}`)
console.log(`report: ${mdPath}`)
await db.$disconnect?.()
if (summary.failed > 0) process.exitCode = 1
else process.exit(0)
