/**
 * دفتر آزمون ۴-۵۶ — «نقد + کارت + نسیه» در یک فاکتور: پنل فروش و فاکتور فروش عمده.
 *
 *  - هستهٔ ثبت فروش (دست‌نخورده) با همان محموله‌ای که دو صفحه اکنون می‌فرستند (`splitPayment`، `allowPartial` و `debtor`):
 *    ۱۰۰٬۰۰۰ = ۳۰٬۰۰۰ نقد + ۲۰٬۰۰۰ کارت + ۵۰٬۰۰۰ نسیه ⇐ یک فاکتور؛ نقد به صندوق و کارت به کارت‌خوان؛ رسید همان لحظه هر روش را جدا
 *    و «مبلغ پرداختی ۵۰٬۰۰۰ · مانده حساب ۵۰٬۰۰۰» دارد؛ بی بدهکار یا بی پرچم صریح ⇐ رد و هیچ نوشتنی؛ فاکتور، پرداخت‌ها، صندوق
 *    و گزارش شیفت با راه دومرحله‌ای امروز (نسیه با نقد، سپس پرداخت کارت) یکی است.
 *  - پنل فروش (`Pos.tsx`) و فاکتور عمده (`SalesInvoice.tsx`): خودِ خط‌های تصمیم صفحه (سنجش‌ها، بدهی، محموله) از متن پرونده
 *    برداشته، با esbuild ساخته و با ورودی‌های گوناگون اجرا می‌شوند؛ ردیف دوم عمده با react-dom/server کشیده می‌شود.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-56-cash-card-credit.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtempSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-56-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
const require = createRequire(import.meta.url)

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { cashboxService } = await import('../../src/main/services/CashboxService.ts')
const { printService } = await import('../../src/main/services/PrintService.ts')
const { toJalaliDate, money } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')
const pos = read('src/renderer/src/pages/Pos.tsx')
const page = read('src/renderer/src/pages/SalesInvoice.tsx')

const userId = seed.user('آزمون ۴-۵۶')
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
const buyer = seed.insert('Customer', { code: 'W456', name: 'خریدار عمدهٔ ۴-۵۶', phone: '09121234567', isWholesale: 1 })
const productId = seed.product('کالای ۴-۵۶', seed.category('دستهٔ ۴-۵۶'))
let seq = 0
const variant = () => {
  const id = seed.variant(productId, `سایز ${++seq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 10, salePrice = 100000 WHERE id = ?').run(id)
  return id
}
let shiftNo = 0
/** هر راه در شیفت جدای خودش؛ همیشه فقط یک شیفت باز است (پرداخت بعدی به شیفت باز می‌رود). */
const openShift = () => {
  sql.prepare('UPDATE "Shift" SET closedAt = ? WHERE closedAt IS NULL').run(Date.now())
  return seed.insert('Shift', { name: `شیفت ${++shiftNo}`, number: shiftNo, dayJalali: toJalaliDate(new Date()), openedAt: Date.now() - 1000, userId })
}
const MARYAM = { firstName: 'مریم', lastName: 'رضایی', phone: '09121234567', nationalId: null }
const SPLIT = [{ methodId: cash, amount: 30000, destination: 'CASH' }, { methodId: card, amount: 20000, destination: 'CARD' }]
/** همان شکل محمولهٔ `settle` پنل فروش. */
const posPayload = (shiftId, extra) => ({
  userId, shiftId, lines: [{ variantId: variant(), qty: 1, unitPrice: 100000, discount: 0, tax: 0 }],
  invoiceDiscount: 0, serviceCharge: 0, invoiceTax: 0, tableNo: null, customerPhone: null, customerName: null, remoteCustomer: false,
  autoCentralWithdraw: false, storeCredits: [], saleRequestIdempotencyKey: null, ...extra
})
/** همان شکل محمولهٔ `save` فاکتور عمده. */
const wholesalePayload = (shiftId, extra) => ({
  userId, shiftId, customerId: buyer, orderType: 'WHOLESALE', issuedAtJalali: toJalaliDate(new Date()), deductInventory: true,
  wholesaleDiscountPercent: null, invoiceDiscount: 0, invoiceTax: 0, serviceCharge: 0,
  lines: [{ variantId: variant(), code: 'K', barcode: null, name: 'کالای ۴-۵۶', qty: 1, unitPrice: 100000, discount: 0, tax: 0 }],
  remoteCustomer: false, autoCentralWithdraw: false, storeCreditCode: null, ...extra
})
const counts = () => ['SaleInvoice', 'SaleInvoiceItem', 'Payment', 'StockMovement'].map((t) => Number(seed.count(t)))
const paymentsOf = (id) => sql.prepare('SELECT m.kind, p.amount, p.destination FROM "Payment" p JOIN "PaymentMethod" m ON m.id = p.methodId WHERE p.invoiceId = ? AND p.voidedAt IS NULL ORDER BY m.kind')
  .all(id).map((r) => ({ kind: r.kind, amount: Number(r.amount), destination: r.destination }))
const invoiceOf = (id) => {
  const r = sql.prepare('SELECT grandTotal, paidTotal, debtorFirstName, debtorLastName, debtorPhone FROM "SaleInvoice" WHERE id = ?').get(id)
  return { ...r, grandTotal: Number(r.grandTotal), paidTotal: Number(r.paidTotal) }
}
/** عددهای صندوق و گزارش یک شیفت، بی شناسه و زمان. */
const shiftNumbers = async (shiftId) => {
  // فقط شناسه، زمان و نام شیفت، ترتیب و کد تصادفی برگشت کنار می‌روند؛ همهٔ مبلغ‌ها و شمارها سنجیده می‌شوند
  const strip = (v) => JSON.parse(JSON.stringify(v, (k, x) => (/(^id$|Id$|At$|Jalali$|^time$|^receiptNo$|^key$|^order$|^returnCode$|^shift(Name|Number|SessionLabel)$|^sessionLabel$|^title$|^from$|^to$)/.test(k) ? undefined : typeof x === 'bigint' ? Number(x) : x)))
  return { summary: strip(await salesService.summary({ shiftId })), expected: strip(await cashboxService.expected({ shiftId })) }
}

for (const [name, shape] of [['POS panel', posPayload], ['wholesale invoice', wholesalePayload]]) {
  test(`${name}: 30,000 cash + 20,000 card + 50,000 credit is one invoice; cash to the drawer, card to the reader; the receipt lists each method, paid and left`, async () => {
    const shiftId = openShift()
    const before = counts()
    const inv = await salesService.create(shape(shiftId, { splitPayment: true, allowPartial: true, payments: SPLIT, debtor: MARYAM }))
    assert.equal(inv.remaining, 50000)
    assert.deepEqual(invoiceOf(inv.id), { grandTotal: 100000, paidTotal: 50000, debtorFirstName: 'مریم', debtorLastName: 'رضایی', debtorPhone: '09121234567' })
    assert.deepEqual(paymentsOf(inv.id), [{ kind: 'CARD', amount: 20000, destination: 'CARD' }, { kind: 'CASH', amount: 30000, destination: 'CASH' }])
    const after = counts()
    assert.deepEqual([after[0] - before[0], after[2] - before[2]], [1, 2], 'one invoice, two payment rows')
    const html = await printService.invoiceHtml(inv.id, undefined, 50000, name === 'POS panel' ? 'RETAIL' : 'WHOLESALE')
    assert.ok(html.includes(`نقدی : ${money(30000)} ریال`) && html.includes(`کارت : ${money(20000)} ریال`), 'each method on the receipt')
    assert.ok(html.includes(`<span>مبلغ پرداختی</span><span>${money(50000)}</span>`), 'paid 50,000')
    assert.ok(html.includes(`<span>مانده حساب</span><span>${money(50000)}</span>`), 'left 50,000')
  })

  test(`${name}: without a debtor, or without the explicit partial flag, nothing is written`, async () => {
    const shiftId = openShift()
    const before = counts()
    await assert.rejects(salesService.create(shape(shiftId, { splitPayment: true, allowPartial: true, payments: SPLIT })),
      (e) => /^این فروش ۵۰٬۰۰۰ ریال بدهی می‌سازد؛ نام، نام خانوادگی و شماره تلفن بدهکار الزامی است\. هیچ فاکتور، بدهی یا حرکتی ثبت نشد\.$/.test(e.message))
    await assert.rejects(salesService.create(shape(shiftId, { splitPayment: true, payments: SPLIT, debtor: MARYAM })),
      (e) => /^جمع نقد و کارت از مبلغ فاکتور کمتر است\. برای ثبت نسیه\/پرداخت جزئی باید آن گزینه را صریح انتخاب کنید\.$/.test(e.message))
    assert.deepEqual(counts(), before)
  })

  test(`${name}: the invoice, payments, drawer and shift report equal today's two-step way (credit with cash, then the card payment)`, async () => {
    const one = openShift()
    const a = await salesService.create(shape(one, { splitPayment: true, allowPartial: true, payments: SPLIT, debtor: MARYAM }))
    const oneNumbers = await shiftNumbers(one)
    const two = openShift()
    const b = await salesService.create(shape(two, { payments: [SPLIT[0]], debtor: MARYAM }))
    assert.equal(b.remaining, 70000)
    await salesService.addPayment({ invoiceId: b.id, amount: 20000, methodId: card, destination: 'CARD', userId })
    assert.deepEqual(invoiceOf(b.id), invoiceOf(a.id))
    assert.deepEqual(paymentsOf(b.id), paymentsOf(a.id))
    const twoNumbers = await shiftNumbers(two)
    assert.deepEqual(twoNumbers, oneNumbers)
    assert.equal(oneNumbers.expected.expectedCash - (oneNumbers.expected.openingFloat ?? 0), 30000, 'the drawer expects only the cash share')
  })
}

/* ---------------- خودِ خط‌های تصمیم دو صفحه، ساخته و اجرا ---------------- */
const pick = (src, re, what) => {
  const m = src.match(re)
  assert.ok(m, `${what} not found`)
  return m[0]
}
// پنل فروش: سنجش‌های ترکیبی، مبلغ همین حالا، بدهی، پرچم و ردیف‌های پرداخت
const posChecks = pick(pos, /        if \(isSplit && \(\(splitCashAmount \?\? 0\) <= 0[\s\S]*?\n        const saleDebt = creditMode \? .+\n/, 'POS split checks … saleDebt')
const posFlag = pick(pos, /          allowPartial: isSplit && saleDebt > 0 \? true : undefined,\n/, 'POS allowPartial')
const posPays = pick(pos, /          payments: isSplit\n[\s\S]*?\n              : \[\]\n/, 'POS payments')
const posButton = pick(pos, /disabled=\{busy \|\| splitTotal == null \|\| [^\n]+\}/, 'POS split button').slice('disabled={'.length, -1)
const posBox = pick(pos, /\{creditMode && splitTotal != null && splitTotal < cashDue \? [^\n]+\}/, 'POS «نسیه: …»').slice(1, -1)
const posRemaining = pick(pos, /    \(\) => \(creditMode \? Math\.max\(0, cashDue - [^\n]+\n/, 'POS creditRemaining').trim().replace(/,$/, '')
// فاکتور عمده: نقد + کارت، همگام‌سازی «مبلغ دریافتی»، بدهی، سنجش‌ها و محموله
const wsDerived = pick(page, /  const cashMethod = methods\.find[\s\S]*?\n  const splitCardAmount = .+\n/, 'wholesale split derived')
const wsDebt = pick(page, /  const saleDebt = .+\n/, 'wholesale saleDebt')
const wsChecks = pick(page, /    if \(split && !\(splitCashAmount > 0 && splitCardAmount > 0\)\)\n.+\n    if \(split && splitCashAmount \+ splitCardAmount > cashDue\)\n.+\n/, 'wholesale split checks')
const wsPays = pick(page, /        payments: split\n[\s\S]*?\n        \.\.\.\(split \? \{ splitPayment: true[^\n]+\n/, 'wholesale payments')
const wsBlockStart = page.indexOf('            {!editId && cashMethod && cardMethod ? (\n')
const wsBlockEnd = page.indexOf('\n            ) : null}\n', wsBlockStart)
assert.ok(wsBlockStart > 0 && wsBlockEnd > wsBlockStart, 'wholesale second payment row')
const wsBlock = page.slice(wsBlockStart, wsBlockEnd + '\n            ) : null}'.length)

const entry = `
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { money } from '@shared/jalali'
import AmountInput from './src/renderer/src/components/AmountInput.tsx'
export { renderToStaticMarkup }
const fail = (err) => ({ err })
export function posSettle({ isSplit, creditMode, creditPaid = 0, cashDue, splitCash, splitCard }) {
  const setErr = fail, setBusy = () => {}
  const splitCashAmount = splitCash, splitCardAmount = splitCard
  const splitTotal = splitCash == null || splitCard == null ? null : splitCash + splitCard
  const cashMethod = { id: 1 }, cardMethod = { id: 2 }, method = { id: 3 }, destination = null
  const debtorReady = true
${posChecks}  const paidNowCheck = paidNow
  return { paidNow: paidNowCheck, saleDebt, ${posFlag.trim()}
${posPays.replace(/^ {10}/, '  ').replace(/,?\n$/, '')} }
}
export function posUi({ creditMode, cashDue, splitTotal, splitCashAmount, splitCardAmount, busy = false, splitPayment = true, creditPaid = 0 }) {
  return { buttonDisabled: ${posButton}, box: ${posBox}, creditRemaining: (${posRemaining})() }
}
export function wholesale({ methods, on = true, cash = '', card = '', cardId = null, editId = null, cashDue, methodId = 1, paid }) {
  const setErr = fail
  const split2 = { on, cash, card, cardId }
${wsDerived}  if (split) paid = splitCashAmount + splitCardAmount
${wsDebt}  const check = (() => {
${wsChecks}    return null
  })()
  const sent = {
${wsPays}  }
  return { split, paid, saleDebt, check, sent }
}
export function wholesaleRow({ methods, on = true, cash = '', card = '', cardId = null, editId = null, cashDue, methodId = 1 }) {
  const calls = []
  const setSplit2 = (f) => calls.push(f({ on, cash, card, cardId })), setPaidTouched = (v) => calls.push({ paidTouched: v })
  const split2 = { on, cash, card, cardId }
${wsDerived}  const paid = split ? splitCashAmount + splitCardAmount : 0
${wsDebt}  const tree = <div>
${wsBlock}
  </div>
  return { tree, calls }
}
`
const OUT = mkdtempSync(join(tmpdir(), 'mahak-tl-4-56-build-'))
const bundle = join(OUT, 'bundle.cjs')
await build({
  stdin: { contents: entry, resolveDir: ROOT, loader: 'tsx', sourcefile: 'tl-4-56-entry.tsx' }, outfile: bundle, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
  alias: { '@shared': join(ROOT, 'src/shared') }
})
const ui = require(bundle)
const M = (n) => money(n)

test('POS panel: credit + split work together; the exact-total rule only with credit off; more than the total is refused; the flag and debtor only for a short split', () => {
  const ok = ui.posSettle({ isSplit: true, creditMode: true, cashDue: 100000, splitCash: 30000, splitCard: 20000 })
  assert.deepEqual(ok, {
    paidNow: 50000, saleDebt: 50000, allowPartial: true,
    payments: [{ methodId: 1, amount: 30000, destination: 'CASH' }, { methodId: 2, amount: 20000, destination: 'CARD' }]
  })
  const full = ui.posSettle({ isSplit: true, creditMode: true, cashDue: 100000, splitCash: 60000, splitCard: 40000 })
  assert.deepEqual([full.saleDebt, full.allowPartial], [0, undefined], 'credit on but fully paid ⇒ a normal sale')
  assert.deepEqual(ui.posSettle({ isSplit: true, creditMode: true, cashDue: 100000, splitCash: 70000, splitCard: 40000 }),
    { err: `جمع نقد و کارت از قابل پرداخت (${M(100000)} ریال) بیشتر است؛ اکنون ${M(110000)} ریال است.` })
  assert.deepEqual(ui.posSettle({ isSplit: true, creditMode: false, cashDue: 100000, splitCash: 30000, splitCard: 20000 }),
    { err: `جمع نقد و کارت باید دقیقاً ${M(100000)} ریال باشد؛ اکنون ${M(50000)} ریال است.` }, 'credit off ⇒ today\'s rule')
  const offFull = ui.posSettle({ isSplit: true, creditMode: false, cashDue: 100000, splitCash: 60000, splitCard: 40000 })
  assert.deepEqual([offFull.saleDebt, offFull.allowPartial, offFull.payments.length], [0, undefined, 2])
  assert.deepEqual(ui.posSettle({ isSplit: true, creditMode: true, cashDue: 100000, splitCash: 0, splitCard: 20000 }),
    { err: 'پرداخت ترکیبی باید یک سهم نقدیِ مثبت و یک سهم کارتیِ مثبت داشته باشد.' })
  const single = ui.posSettle({ isSplit: false, creditMode: true, creditPaid: 30000, cashDue: 100000 })
  assert.deepEqual([single.saleDebt, single.allowPartial, single.payments], [70000, undefined, [{ methodId: 3, amount: 30000, destination: undefined }]], 'one method + credit as today')
  assert.ok(!pos.includes('هم‌زمان نیست'), 'the «ترکیبی + نسیه» blocker is gone')
  assert.match(pos, /checked=\{splitPayment\} onChange=\{\(e\) => setSplitPayment\(e\.target\.checked\)\} \/>/, 'the split box is not disabled by credit')
  assert.match(pos, /\.\.\.\(saleDebt > 0\n\s+\? \{\n\s+debtor: \{/, 'the debtor goes with any debt (as today)')
})

test('POS panel: the split box says «نسیه: …» before saving, the save button follows the same rules, and the credit box counts cash + card', () => {
  const v = (p) => ui.posUi({ cashDue: 100000, splitCashAmount: 30000, splitCardAmount: 20000, splitTotal: 50000, ...p })
  assert.equal(v({ creditMode: true }).box, ` · نسیه: ${M(50000)} ریال`)
  assert.equal(v({ creditMode: false }).box, '')
  assert.equal(v({ creditMode: true, splitTotal: 100000 }).box, '')
  assert.equal(v({ creditMode: true }).buttonDisabled, false)
  assert.equal(v({ creditMode: false }).buttonDisabled, true, 'credit off ⇒ must be the whole amount')
  assert.equal(v({ creditMode: false, splitTotal: 100000 }).buttonDisabled, false)
  assert.equal(v({ creditMode: true, splitTotal: 110000 }).buttonDisabled, true)
  assert.equal(v({ creditMode: true, splitCashAmount: 0 }).buttonDisabled, true)
  assert.equal(v({ creditMode: true }).creditRemaining, 50000, 'the remaining debt and the debtor boxes follow cash + card')
  assert.equal(v({ creditMode: true, splitPayment: false, creditPaid: 80000 }).creditRemaining, 20000, 'one method: the typed amount as today')
  assert.equal(v({ creditMode: false }).creditRemaining, 0)
  assert.match(pos, /\{splitPayment \? \(\n\s+<div className="kbd leading-6">پرداخت ترکیبی روشن است: مبلغ همین حالا = نقد \+ کارت پایین؛ هرچه از قابل پرداخت کمتر باشد، نسیه می‌شود\.<\/div>\n\s+\) : <>/)
  assert.match(pos, /\{creditPaid > 0 && !splitPayment \? \(/, 'no money destination box for a split (cash ⇒ drawer, card ⇒ reader)')
})

const METHODS = [{ id: 1, kind: 'CASH', label: 'نقدی' }, { id: 2, kind: 'CARD', label: 'کارت ملت' }, { id: 4, kind: 'CARD', label: 'کارت سامان' }]
test('wholesale invoice: a second payment row (new invoice only) with the same rules; «مبلغ دریافتی» is cash + card, so the debt, the debtor and the print use it', () => {
  const w = (p) => ui.wholesale({ methods: METHODS, cashDue: 100000, paid: 100000, ...p })
  const short = w({ cash: '30000', card: '20000' })
  assert.deepEqual(short, {
    split: true, paid: 50000, saleDebt: 50000, check: null,
    sent: { payments: [{ methodId: 1, amount: 30000, destination: 'CASH' }, { methodId: 2, amount: 20000, destination: 'CARD' }], splitPayment: true, allowPartial: true }
  })
  assert.deepEqual(w({ cash: '60000', card: '40000' }).sent, {
    payments: [{ methodId: 1, amount: 60000, destination: 'CASH' }, { methodId: 2, amount: 40000, destination: 'CARD' }], splitPayment: true
  }, 'fully paid ⇒ no partial flag')
  assert.equal(w({ cash: '30000', card: '20000', cardId: 4 }).sent.payments[1].methodId, 4, 'the chosen card method')
  assert.equal(w({ cash: '0', card: '20000' }).check?.err, 'پرداخت ترکیبی باید یک سهم نقدیِ مثبت و یک سهم کارتیِ مثبت داشته باشد.')
  assert.equal(w({ cash: '70000', card: '40000' }).check?.err, `جمع نقد و کارت از قابل پرداخت (${M(100000)} ریال) بیشتر است؛ اکنون ${M(110000)} ریال است.`)
  const off = w({ on: false, paid: 30000 })
  assert.deepEqual([off.split, off.saleDebt, off.sent], [false, 70000, { payments: [{ methodId: 1, amount: 30000 }] }], 'off ⇒ today\'s single row')
  assert.equal(w({ editId: 9, cash: '30000', card: '20000' }).split, false, 'never while editing (payments are kept)')
  assert.equal(ui.wholesale({ methods: [METHODS[0]], cashDue: 100000, paid: 100000, cash: '30000', card: '20000' }).split, false, 'needs a card method')
  const save = page.slice(page.indexOf('  const save = useCallback(async'), page.indexOf('const MAX_STALE_RETRY'))
  assert.ok(save.indexOf(wsChecks) > 0 && save.indexOf(wsChecks) < save.indexOf('    setBusy(true)\n'), 'checked before anything else happens')
  assert.ok(save.indexOf(wsPays) > save.indexOf('const base = {'), 'in the payload the save sends')
  const sync = pick(page, /  useEffect\(\(\) => void \(split && \(setPaidTouched\(true\), setPaid\(splitCashAmount \+ splitCardAmount\)\)\), \[split, splitCashAmount, splitCardAmount\]\)\n/, 'paid sync')
  const runSync = (split) => { const calls = []; new Function('useEffect', 'split', 'splitCashAmount', 'splitCardAmount', 'setPaidTouched', 'setPaid', sync)((f) => f(), split, 30000, 20000, (v) => calls.push(['touched', v]), (v) => calls.push(['paid', v])); return calls }
  assert.deepEqual(runSync(true), [['touched', true], ['paid', 50000]], '«مبلغ دریافتی» follows cash + card')
  assert.deepEqual(runSync(false), [], 'and nothing when the split is off')
  assert.match(page, /setLastSaved\(\{ id: inv\.id, receiptNo: inv\.receiptNo, paid: Math\.max\(0, Math\.round\(paid\)\) \}\)/, 'the print after saving uses that same paid amount')
  assert.match(page, /disabled=\{!!editId \|\| split\}/, '«مبلغ دریافتی» is read-only while split')
  assert.match(page, /disabled=\{split\}\n\s+value=\{methodId \?\? ''\}/, 'the single method is not used while split')
  const resetAt = page.indexOf('  const resetForm = useCallback(')
  const reset = page.slice(resetAt, page.indexOf('searchRef.current?.clear()', resetAt))
  assert.ok(reset.includes("setSplit2((s) => ({ ...s, on: false, cash: '', card: '' }))"), 'the next invoice starts without the split')
})

test('wholesale invoice: the row shows only for a new invoice with a cash and a card method; it writes its own fields and says «نسیه: …» before saving', () => {
  const r = (p) => ui.wholesaleRow({ methods: METHODS, cashDue: 100000, ...p })
  const html = (p) => ui.renderToStaticMarkup(r(p).tree)
  assert.equal(html({ editId: 9 }), '<div></div>')
  assert.equal(html({ methods: [METHODS[0], { id: 7, kind: 'CHEQUE', label: 'چک' }] }), '<div></div>')
  const offHtml = html({ on: false })
  assert.match(offHtml, /پرداخت ترکیبی نقد \+ کارت/)
  assert.ok(!offHtml.includes('نقد (صندوق)'), 'off ⇒ only the tick box')
  const onHtml = html({ cash: '30000', card: '20000' })
  for (const s of ['نقد (صندوق)', 'کارت (کارت‌خوان)', 'روش کارت', 'کارت ملت', 'کارت سامان', `جمع: ${M(50000)} ریال · قابل پرداخت: ${M(100000)} ریال`, ` · نسیه: ${M(50000)} ریال`])
    assert.ok(onHtml.includes(s), s)
  assert.ok(!html({ cash: '60000', card: '40000' }).includes('نسیه:'), 'fully paid ⇒ no «نسیه»')
  const kids = (n, out = []) => { if (Array.isArray(n)) n.forEach((x) => kids(x, out)); else if (n && typeof n === 'object' && n.props) { out.push(n); kids(n.props.children, out) } return out }
  const row = r({ cash: '30000', card: '20000' })
  const nodes = kids(row.tree)
  nodes.find((n) => n.type === 'input' && n.props.type === 'checkbox').props.onChange({ target: { checked: false } })
  const amounts = nodes.filter((n) => n.props && typeof n.props.onChange === 'function' && n.type !== 'input' && n.type !== 'select')
  amounts[0].props.onChange('35000')
  amounts[1].props.onChange('15000')
  nodes.find((n) => n.type === 'select').props.onChange({ target: { value: '4' } })
  assert.deepEqual(row.calls, [
    { on: false, cash: '30000', card: '20000', cardId: null }, { paidTouched: false },
    { on: true, cash: '35000', card: '20000', cardId: null }, { on: true, cash: '30000', card: '15000', cardId: null },
    { on: true, cash: '30000', card: '20000', cardId: 4 }
  ])
})
