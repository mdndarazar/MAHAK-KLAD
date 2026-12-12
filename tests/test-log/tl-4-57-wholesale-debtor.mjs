/**
 * دفتر آزمون ۴-۵۷ — فاکتور فروش عمده: کادرهای بدهکار برای فروش نسیه.
 *
 *  - هستهٔ ثبت فروش (دست‌نخورده)، با همان شکلی که صفحهٔ عمده اکنون می‌فرستد: فاکتور ۱۰۰٬۰۰۰ با ۳۰٬۰۰۰ دریافتی و بدهکار ⇐ ثبت،
 *    ماندهٔ ۷۰٬۰۰۰، نام بدهکار روی فاکتور و «تسویه‌نشده» در فهرست عمده؛ بی بدهکار ⇐ رد و هیچ نوشتنی؛ پرداخت کامل ⇐ ثبت بی بدهکار.
 *  - صفحهٔ «فاکتور فروش عمده» (`SalesInvoice.tsx`): خودِ عبارت‌ها و بلوک کادرهای صفحه با esbuild ساخته و با react-dom/server
 *    کشیده می‌شوند: کادرها فقط وقتی دریافتی کمتر از قابل پرداخت است (نه در پرداخت کامل و نه در ویرایش)؛ تلفن خریدار خودکار و
 *    قابل تغییر؛ همان پیام پنل فروش تکی پیش از هر تماس؛ `debtor` فقط برای فاکتور تازهٔ بدهکار؛ پاک شدن کادرها با فاکتور بعدی.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-57-wholesale-debtor.mjs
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
const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-57-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
const require = createRequire(import.meta.url)

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')
const page = read('src/renderer/src/pages/SalesInvoice.tsx')
const pos = read('src/renderer/src/pages/Pos.tsx')

const userId = seed.user('آزمون ۴-۵۷')
const shiftId = seed.insert('Shift', { name: 'صبح', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now() - 3600_000, userId })
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const buyer = seed.insert('Customer', { code: 'W457', name: 'خریدار عمدهٔ ۴-۵۷', phone: '09121234567', isWholesale: 1 })
const productId = seed.product('کالای ۴-۵۷', seed.category('دستهٔ ۴-۵۷'))
let seq = 0
const variant = () => {
  const id = seed.variant(productId, `سایز ${++seq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 10, salePrice = 100000 WHERE id = ?').run(id)
  return id
}
/** همان شکلی که `save` صفحهٔ عمده برای فاکتور تازه می‌سازد: ردیف پرداخت بی مقصد، و `debtor` فقط وقتی بدهی هست. */
const pagePayload = (v, paid, debtor) => ({
  userId,
  shiftId,
  customerId: buyer,
  orderType: 'WHOLESALE',
  issuedAtJalali: toJalaliDate(new Date()),
  deductInventory: true,
  wholesaleDiscountPercent: null,
  invoiceDiscount: 0,
  invoiceTax: 0,
  serviceCharge: 0,
  lines: [{ variantId: v, code: `K${v}`, barcode: null, name: 'کالای ۴-۵۷', qty: 1, unitPrice: 100000, discount: 0, tax: 0 }],
  remoteCustomer: false,
  autoCentralWithdraw: false,
  storeCreditCode: null,
  payments: paid > 0 ? [{ methodId: cash, amount: paid }] : [],
  ...(debtor ? { debtor } : {})
})
const counts = () => ['SaleInvoice', 'SaleInvoiceItem', 'Payment', 'StockMovement', 'Customer'].map((t) => Number(seed.count(t)))
const MARYAM = { firstName: 'مریم', lastName: 'رضایی', phone: '09121234567', nationalId: null }

test('the sale core (untouched) with the page shape: 100,000 with 30,000 received and a debtor ⇒ saved, 70,000 left, the debtor on the invoice, «تسویه‌نشده» in the wholesale list', async () => {
  const before = counts()
  const inv = await salesService.create(pagePayload(variant(), 30000, MARYAM))
  assert.equal(inv.remaining, 70000)
  const row = sql.prepare('SELECT grandTotal, paidTotal, debtorFirstName, debtorLastName, debtorPhone, debtorNationalId, customerId FROM "SaleInvoice" WHERE id = ?').get(inv.id)
  assert.deepEqual(
    { ...row, grandTotal: Number(row.grandTotal), paidTotal: Number(row.paidTotal) },
    { grandTotal: 100000, paidTotal: 30000, debtorFirstName: 'مریم', debtorLastName: 'رضایی', debtorPhone: '09121234567', debtorNationalId: null, customerId: buyer }
  )
  const after = counts()
  assert.deepEqual(after.slice(0, 2), [before[0] + 1, before[1] + 1], 'one invoice, one line')
  assert.equal(after[4], before[4], 'no global customer card is made for the debtor')
  const list = await salesService.list({ orderType: 'WHOLESALE' })
  const listed = list.find((r) => r.id === inv.id)
  assert.ok(listed, 'the invoice is in the wholesale list')
  assert.deepEqual([listed.grandTotal, listed.paidTotal], [100000, 30000])
  assert.match(page, /\{money\(Math\.max\(0, r\.grandTotal - r\.paidTotal\)\)\}/, 'the list «مانده» column is grandTotal − paidTotal = 70,000')
  assert.ok(listed.paidTotal < listed.grandTotal && /\{r\.paidTotal >= r\.grandTotal \? 'تسویه‌شده ✔' : 'تسویه‌نشده'\}/.test(page), 'so the list column says «تسویه‌نشده»')
})

test('the sale core: without a debtor the same invoice is refused and nothing is written; a fully paid invoice needs no debtor', async () => {
  const v = variant()
  const before = counts()
  await assert.rejects(salesService.create(pagePayload(v, 30000, null)), (e) => {
    assert.match(String(e?.message), /^این فروش ۷۰٬۰۰۰ ریال بدهی می‌سازد؛ نام، نام خانوادگی و شماره تلفن بدهکار الزامی است\. هیچ فاکتور، بدهی یا حرکتی ثبت نشد\.$/)
    return true
  })
  assert.deepEqual(counts(), before, 'no invoice, line, payment or stock movement')
  const paid = await salesService.create(pagePayload(v, 100000, null))
  assert.equal(paid.remaining, 0)
  const row = sql.prepare('SELECT debtorFirstName, debtorPhone FROM "SaleInvoice" WHERE id = ?').get(paid.id)
  assert.deepEqual({ ...row }, { debtorFirstName: null, debtorPhone: null })
})

/* ---------------- صفحهٔ «فاکتور فروش عمده»: خودِ متن پرونده، ساخته و کشیده ---------------- */
const pick = (re, what) => {
  const m = page.match(re)
  assert.ok(m, `SalesInvoice.tsx: ${what} not found`)
  return m[0]
}
const debtLine = pick(/  const saleDebt = .+\n/, 'saleDebt')
const phoneLine = pick(/  const debtorPhone = .+\n/, 'debtorPhone')
const readyLines = pick(/  const debtorReady =\n.+\n/, 'debtorReady')
const blockStart = page.indexOf('            {saleDebt > 0 ? (\n')
const blockEnd = page.indexOf('\n            ) : null}\n', blockStart)
assert.ok(blockStart > 0 && blockEnd > blockStart, 'the debtor block')
const block = page.slice(blockStart, blockEnd + '\n            ) : null}'.length)
const spread = pick(/        \.\.\.\(saleDebt > 0\n {10}\? \{\n {14}debtor: \{[\s\S]*?\n {10}: \{\}\)\n/, 'debtor spread')

const entry = `
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { money } from '@shared/jalali'
import DebtDuePicker from 'src/renderer/src/components/DebtDuePicker'
export { renderToStaticMarkup }
export function view({ editId = null, cashDue, methodId = 1, paid, customer = null, debtorPhoneTyped = null, debtorFirst = '', debtorLast = '', debtorNationalId = '' }) {
  const calls = []
  const setter = (name) => (value) => calls.push([name, value])
  const setDebtorFirst = setter('first'), setDebtorLast = setter('last'), setDebtorPhoneTyped = setter('phone'), setDebtorNationalId = setter('nationalId')
  // ردیف تازهٔ ۴-۸۳ (موعد پرداخت) داخل بلوک است؛ برای رندر استخراج‌شده، مقدار/نویسندهٔ ساکن می‌دهیم.
  const debtDue = null
  const setDebtDue = () => {}
${debtLine}${phoneLine}${readyLines}  const tree = <div>
${block}
  </div>
  const sent = {
${spread}  }
  return { saleDebt, debtorPhone, debtorReady, tree, sent, calls }
}
`
const OUT = mkdtempSync(join(tmpdir(), 'mahak-tl-4-57-build-'))
const bundle = join(OUT, 'bundle.cjs')
await build({
  stdin: { contents: entry, resolveDir: ROOT, loader: 'tsx', sourcefile: 'tl-4-57-entry.tsx' }, outfile: bundle, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
  alias: { '@shared': join(ROOT, 'src/shared') }
})
const ui = require(bundle)
const html = (props) => ui.renderToStaticMarkup(ui.view(props).tree)
/** همهٔ کادرهای درخت React، با برچسب بالایشان. */
const inputs = (node, label = null, out = []) => {
  if (Array.isArray(node)) { for (const n of node) inputs(n, label, out); return out }
  if (!node || typeof node !== 'object' || !node.props) return out
  if (node.type === 'input') out.push({ label, props: node.props })
  const kids = node.props.children
  const own = node.type === 'label' && Array.isArray(kids) ? kids.find((k) => k?.type === 'div')?.props?.children : null
  inputs(kids, typeof own === 'string' ? own : label, out)
  return out
}

test('the page: the debt of a new invoice is what the server counts; nothing in a fully paid invoice or while editing', () => {
  const debt = (p) => ui.view(p).saleDebt
  assert.equal(debt({ cashDue: 100000, paid: 30000 }), 70000)
  assert.equal(debt({ cashDue: 100000, paid: 0 }), 100000)
  assert.equal(debt({ cashDue: 100000, paid: 100000 }), 0)
  assert.equal(debt({ cashDue: 100000, paid: 150000 }), 0, 'paying more is the overpay flow, not a debt')
  assert.equal(debt({ cashDue: 100000, paid: 30000, editId: 7 }), 0, 'editing keeps the payments, asks nothing')
  assert.equal(debt({ cashDue: 100000, paid: 30000, methodId: null }), 100000, 'no method ⇒ no payment row is sent ⇒ all of it is a debt')
})

test('the page: the four boxes (three required, national id optional) show only with a debt; the buyer phone sits in the phone box and can be changed', () => {
  const props = { cashDue: 100000, paid: 30000, customer: { id: 3, phone: '09121234567' } }
  const shown = html(props)
  assert.match(shown, /مشخصات بدهکار · بدهی این فاکتور: ۷۰٬۰۰۰ ریال/)
  const boxes = inputs(ui.view(props).tree)
  assert.deepEqual(boxes.map((b) => b.label), ['نام *', 'نام خانوادگی *', 'شماره تلفن *', 'کد ملی (اختیاری)'])
  assert.equal(boxes[2].props.value, '09121234567', 'the selected buyer phone is in the box')
  assert.match(shown, /تلفن از خریدار انتخاب‌شده آمد و قابل تغییر است/)
  const typed = ui.view({ ...props, debtorPhoneTyped: '09350000000' })
  assert.equal(inputs(typed.tree)[2].props.value, '09350000000', 'what the user typed wins over the buyer phone')
  assert.ok(!ui.renderToStaticMarkup(typed.tree).includes('تلفن از خریدار'))
  assert.equal(ui.view({ cashDue: 100000, paid: 30000 }).debtorPhone, '', 'no buyer phone ⇒ an empty box')
  const v = ui.view(props)
  inputs(v.tree).forEach((b, i) => b.props.onChange({ target: { value: `x${i}` } }))
  assert.deepEqual(v.calls, [['first', 'x0'], ['last', 'x1'], ['phone', 'x2'], ['nationalId', 'x3']], 'each box writes its own field')
  for (const p of [{ cashDue: 100000, paid: 100000 }, { cashDue: 100000, paid: 30000, editId: 7 }, { cashDue: 0, paid: 0 }])
    assert.equal(html(p), '<div></div>', `no boxes: ${JSON.stringify(p)}`)
  assert.match(page, /useEffect\(\(\) => setDebtorPhoneTyped\(null\), \[customer\?\.id\]\)/, 'another buyer brings its own phone again')
})

test('the page: the same readiness and the same message as the POS panel before any call; `debtor` only for a new invoice with a debt', () => {
  const ready = (first, last, phone) => ui.view({ cashDue: 1, paid: 0, debtorFirst: first, debtorLast: last, debtorPhoneTyped: phone }).debtorReady
  assert.equal(ready('مریم', 'رضایی', '09121234567'), true)
  assert.equal(ready('مریم', 'رضایی', '۰۹۱۲۱۲۳۴'), true, 'Persian digits count')
  assert.equal(ready(' ', 'رضایی', '09121234567'), false)
  assert.equal(ready('مریم', '', '09121234567'), false)
  assert.equal(ready('مریم', 'رضایی', '0912 123'), false, 'fewer than 8 digits')
  assert.match(html({ cashDue: 100000, paid: 0 }), /بدون نام، نام خانوادگی و شماره تلفن بدهکار، فاکتور نسیه ثبت نمی‌شود\./)

  const posMsg = pos.match(/if \(saleDebt > 0 && !debtorReady\) \{\n\s+setBusy\(false\)\n\s+return setErr\('([^']+)'\)/)
  assert.ok(posMsg, 'the POS panel message')
  const save = page.slice(page.indexOf('  const save = useCallback(async'), page.indexOf('const MAX_STALE_RETRY'))
  const check = save.indexOf(`    if (saleDebt > 0 && !debtorReady)\n      return setErr('${posMsg[1]}')\n`)
  assert.ok(check > 0, 'the same check and message as the POS panel')
  assert.ok(check < save.indexOf('    setBusy(true)\n'), 'before anything else happens')
  assert.ok(save.indexOf('const base = {') < save.indexOf(spread) && save.indexOf(spread) > 0, 'the debtor goes in the payload the save sends')

  const sent = (p) => ui.view({ cashDue: 100000, paid: 30000, debtorFirst: ' مریم ', debtorLast: 'رضایی ', debtorPhoneTyped: ' 09121234567 ', debtorNationalId: '', ...p }).sent
  assert.deepEqual(sent({}), { debtor: { firstName: 'مریم', lastName: 'رضایی', phone: '09121234567', nationalId: null } })
  assert.deepEqual(sent({ debtorNationalId: '0012345678' }).debtor.nationalId, '0012345678')
  assert.deepEqual(sent({ paid: 100000 }), {}, 'fully paid ⇒ nothing extra is sent (as today)')
  assert.deepEqual(sent({ editId: 7 }), {}, 'an edit never sends a debtor')

  const at = page.indexOf('  const resetForm = useCallback(')
  const reset = page.slice(at, page.indexOf('searchRef.current?.clear()', at))
  for (const s of ["setDebtorFirst('')", "setDebtorLast('')", 'setDebtorPhoneTyped(null)', "setDebtorNationalId('')"])
    assert.ok(reset.includes(s), `the next invoice starts empty: ${s}`)
})
