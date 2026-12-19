/**
 * دفتر آزمون ۴-۹۶ — فاکتور فروش عمده: سهم کارت مثل صندوق فروش (فقط `SalesInvoice.tsx`؛ ثبت فروش و منطق کارت همان).
 *
 *  - خودِ خط‌های صفحه (بررسی کد، پیش‌نمایش با اقلام و مشتری، برنامهٔ سهم، اقلام بیرون از کارت، دلیل کارت، کادر بارکد و
 *    علامت ردیف جدول) از متن پرونده برداشته، با esbuild ساخته و روی `lookup` و `preview` واقعی اجرا می‌شوند؛ ثبت با
 *    `salesService.create` و همان محمولهٔ صفحه.
 *  - آزمون مالک: کارت «فقط پیراهن» ۵۰۰٬۰۰۰ روی پیراهن ۳۰۰٬۰۰۰ + ماگ ۱۰۰٬۰۰۰ ⇐ ۳۰۰٬۰۰۰ از کارت، ماگ علامت «خارج از دامنه» و
 *    ثبت؛ همان کارت روی ماگ تنها ⇐ «هیچ‌کدام از اقلام … نمی‌خواند» و «مبلغ دریافتی» کامل.
 *  - «هیچ‌کدام از اقلام این سبد در دامنه…» و علامت ردیف فقط از پیش‌نمایشِ پذیرفته؛ بی کد یا کارتِ ردشده به دلیل دیگر
 *    (حداقل خرید، مشتری دیگر) همهٔ ردیف‌ها را «خارج از دامنه» نشان نمی‌دهد.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-96-wholesale-card-preview.mjs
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
const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-96-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
const require = createRequire(import.meta.url)

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const { toJalaliDate, money } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (v) => Number(v ?? 0)
const page = readFileSync(join(ROOT, 'src/renderer/src/pages/SalesInvoice.tsx'), 'utf8')

const userId = seed.user('آزمون ۴-۹۶')
const shiftId = seed.insert('Shift', { name: 'صبح', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now() - 3600_000, userId })
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const buyer = seed.insert('Customer', { code: 'W496', name: 'خریدار عمدهٔ ۴-۹۶', phone: '09121234567', isWholesale: 1 })
const other = seed.insert('Customer', { code: 'W496B', name: 'شرکت آرکاجین', phone: '09127654321', isWholesale: 1 })
const shirts = seed.category('پیراهن ۴-۹۶')
const mugs = seed.category('ماگ ۴-۹۶')
const variantOf = (categoryId, name, price) => {
  const id = seed.variant(seed.product(name, categoryId), name)
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ? WHERE id = ?').run(price, id)
  return { id, price, categoryId }
}
const SHIRT = variantOf(shirts, 'پیراهن ۳۰۰٬۰۰۰', 300000)
const MUG = variantOf(mugs, 'ماگ ۱۰۰٬۰۰۰', 100000)

const issue = async (amount, extra = {}) => {
  const safe = await storeCreditService.issueManual({
    amount, multiUse: false, carryRemainder: true, userId, managerPassword: DEFAULT_MANAGER_PASSWORD, ...extra
  })
  return { id: safe.id, code: seed.one('SELECT code FROM "StoreCredit" WHERE id=?', safe.id).code }
}
const creditRow = (id) => {
  const row = seed.one('SELECT amount, usedAmount, status FROM "StoreCredit" WHERE id=?', id)
  return { amount: n(row.amount), used: n(row.usedAmount), status: row.status }
}
const plain = (html) => html.replace(/<[^>]+>/g, '')

/* ---------------- خودِ خط‌های صفحه، ساخته و اجرا ---------------- */
const pick = (src, re, what) => {
  const m = src.match(re)
  assert.ok(m, `${what} not found`)
  return m[0]
}
const effPriceSrc = pick(page, /const effPrice = \(l: WLine, percent: number\) =>\n.+\n/, 'effPrice')
const lookupFn = pick(page, /  const lookupCredit = useCallback\(async \(raw: string\) => \{\n[\s\S]*?\n  \}, \[\]\)\n/, 'lookupCredit')
const linesLine = pick(page, /  const creditLines = useMemo\(.+\n/, 'creditLines')
const effect = pick(page, /  useEffect\(\(\) => \{\n    const payload = creditInfo [\s\S]*?\n  \}, \[[^\n]*creditLines\]\)\n/, 'preview effect')
const planLines = pick(page, /  const creditPlan = useMemo\(.+\n  const creditApplied = creditPlan\.applied\n/, 'creditPlan / creditApplied')
const coverage = pick(page, /  const creditCoverage = useMemo\(.+\n/, 'creditCoverage')
const reason = pick(page, /  const creditReason = .+\n/, 'creditReason')
const outLine = pick(page, /                  const outOfCredit = .+\n/, 'outOfCredit')
const trOpen = pick(page, /<tr key=\{l\.key\} className=\{short \? 'bg-red-50' : [^\n]*\}>/, 'items table row')
const nameCell = pick(page, /<td>\{l\.name\}[^\n]*<\/td>/, 'name cell')
const boxStart = page.indexOf('              <div className="kbd leading-6">\n                {editId ? (\n                  \'در حالت ویرایش، اعتبار دوباره')
const boxEnd = page.indexOf('\n            </label>', boxStart)
assert.ok(boxStart > 0 && boxEnd > boxStart && boxEnd - boxStart < 2500, 'the barcode box and the lines under it, up to the end of its label')
const boxJsx = page.slice(boxStart, boxEnd)

const entry = `
import { renderToStaticMarkup } from 'react-dom/server'
import { money, faDigits } from '@shared/jalali'
import { creditCartCoverage, creditLastUseLines, isLineExcluded, posPreviewPayload } from '@shared/creditUi'
import { posMultiCreditPlan } from '@shared/posMultiCreditPlan'
const useMemo = (f) => f()
const useCallback = (f) => f
${effPriceSrc}
export function lookup({ call }) {
  const log = []
  const setCreditInfo = (v) => log.push(['info', v]), setCreditErr = (v) => log.push(['err', v])
  const setCreditBusy = () => {}, setCreditLooked = (v) => log.push(['looked', v])
  const CH = { storeCreditLookup: 'storeCredit:lookup' }
${lookupFn}  return { lookupCredit, log }
}
export async function pageState({ lines, percent = 0, payable, creditInfo, creditLooked, creditCode, creditErr = null, editId = null, customer = null, callImpl }) {
  const totals = { payable }
  const CH = { creditPreview: 'credit:preview' }
  const sent = []
  const call = (ch, payload) => { const p = callImpl(ch, payload); sent.push({ ch, payload, p: p.catch(() => {}) }); return p }
  let creditPreview = null
  const setCreditPreview = (v) => { creditPreview = v }
  const useEffect = (f) => { f() }
${linesLine}${effect}  await Promise.all(sent.map((s) => s.p))
  await new Promise((r) => setImmediate(r))
${planLines}${coverage}${reason}  const deductInventory = false
  const rows = lines.map((l) => {
    const short = false
${outLine}    return renderToStaticMarkup(${trOpen}${nameCell}</tr>)
  })
  const box = renderToStaticMarkup(<div>
${boxJsx}
  </div>)
  return { creditPreview, creditPlan, creditApplied, cashDue: Math.max(0, payable - creditApplied), creditCoverage, creditReason, rows, box, sent: sent.map(({ ch, payload }) => ({ ch, payload })) }
}
`
const OUT = mkdtempSync(join(tmpdir(), 'mahak-tl-4-96-build-'))
const bundle = join(OUT, 'bundle.cjs')
await build({
  stdin: { contents: entry, resolveDir: ROOT, loader: 'tsx', sourcefile: 'tl-4-96-entry.tsx' }, outfile: bundle, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
  alias: { '@shared': join(ROOT, 'src/shared') }
})
const ui = require(bundle)

/** کانال‌های واقعی پشت `call` صفحه: «بررسی» = lookup و پیش‌نمایش = preview */
const coreCall = async (ch, payload) => {
  if (ch === 'storeCredit:lookup') return storeCreditService.lookup({ ...payload, userId })
  if (ch === 'credit:preview') return storeCreditService.preview({ ...payload, userId })
  throw new Error(`unexpected channel ${ch}`)
}
const row = (v, qty = 1) => ({ variantId: v.id, qty, listPrice: v.price, manualPrice: null, categoryId: v.categoryId, name: v.id === SHIRT.id ? 'پیراهن' : 'ماگ' })
const payableOf = (lines) => lines.reduce((s, l) => s + l.listPrice * l.qty, 0)
/** صفحه، گام به گام: «بررسی» کد (Enter)، پیش‌نمایش با اقلام و مشتری، سهم، دلیل و علامت ردیف‌ها */
async function wholesalePage({ code, lines, customerId = buyer, editId = null }) {
  let creditInfo = null, creditLooked = '', creditErr = null
  if (code) {
    const { lookupCredit, log } = ui.lookup({ call: coreCall })
    await lookupCredit(code)
    creditInfo = log.filter(([k]) => k === 'info').at(-1)?.[1] ?? null
    creditLooked = log.filter(([k]) => k === 'looked').at(-1)?.[1] ?? ''
    creditErr = log.filter(([k]) => k === 'err').at(-1)?.[1] ?? null
  }
  const s = await ui.pageState({ lines, payable: payableOf(lines), creditInfo, creditLooked, creditCode: code ?? '', creditErr, editId, customer: { id: customerId }, callImpl: coreCall })
  return { ...s, payable: payableOf(lines), box: plain(s.box), marked: s.rows.map((r) => /bg-amber-50/.test(r) && /خارج از دامنه‌ی اعتبار/.test(r)) }
}
const save = ({ lines, code, paid, customerId = buyer }) => salesService.create({
  userId, shiftId, customerId, orderType: 'WHOLESALE', issuedAtJalali: toJalaliDate(new Date()), deductInventory: true,
  wholesaleDiscountPercent: null, invoiceDiscount: 0, invoiceTax: 0, serviceCharge: 0,
  lines: lines.map((l) => ({ variantId: l.variantId, qty: l.qty, unitPrice: l.listPrice, discount: 0, tax: 0 })),
  remoteCustomer: false, autoCentralWithdraw: false, storeCreditCode: code,
  payments: paid > 0 ? [{ methodId: cash, amount: Math.round(paid) }] : []
})
const NOT_FIT = /^هیچ‌کدام از اقلام این فاکتور با محدودیت این اعتبار \(کالا\/دسته‌بندی\) نمی‌خواند/
const NONE_IN_SCOPE = /هیچ‌کدام از اقلام این سبد در دامنه/

test('owner device test, part 1: a «shirt only» 500,000 card on shirt 300,000 + mug 100,000 ⇒ 300,000 from the card, the mug marked outside the card, and the invoice is saved', async () => {
  const c = await issue(500000, { restrictScope: 'VARIANTS', restrictVariantIds: [SHIRT.id] })
  const lines = [row(SHIRT), row(MUG)]
  const p = await wholesalePage({ code: c.code, lines })
  assert.equal(p.sent.length, 1)
  assert.deepEqual(p.sent[0].payload.lines.map((l) => [l.variantId, l.lineTotal]), [[SHIRT.id, 300000], [MUG.id, 100000]], 'the preview gets this invoice\'s items')
  assert.equal(p.sent[0].payload.customerId, buyer, 'and its buyer')
  assert.equal(p.creditApplied, 300000)
  assert.equal(p.cashDue, 100000, '«مبلغ دریافتی» = the mug')
  assert.equal(p.creditReason, null)
  assert.match(p.box, new RegExp(`اعتبار معتبر: ${money(300000)} ریال از این فاکتور کم شد`))
  assert.match(p.box, /این اعتبار فقط روی 1 قلم از سبد قابل استفاده است/, 'the covered items, as in the POS panel')
  assert.deepEqual(p.marked, [false, true], 'only the mug row is marked «خارج از دامنه‌ی اعتبار»')
  assert.ok(!p.box.includes(c.code), 'the barcode code is never shown')

  const inv = await save({ lines, code: c.code, paid: p.cashDue })
  assert.equal(n(inv.storeCreditApplied), 300000, 'the core takes exactly the share the page showed')
  assert.equal(inv.settled, true)
  assert.deepEqual(creditRow(c.id), { amount: 500000, used: 300000, status: 'PARTIALLY_USED' })
})

test('owner device test, part 2: the same card on the mug alone ⇒ «هیچ‌کدام از اقلام … نمی‌خواند», «مبلغ دریافتی» is the whole invoice, and the card is untouched after saving', async () => {
  const c = await issue(500000, { restrictScope: 'VARIANTS', restrictVariantIds: [SHIRT.id] })
  const lines = [row(MUG)]
  const p = await wholesalePage({ code: c.code, lines })
  assert.equal(p.creditPreview.ok, false)
  assert.equal(p.creditApplied, 0)
  assert.equal(p.cashDue, 100000)
  assert.match(p.creditReason, NOT_FIT, 'the card\'s own reason')
  assert.match(p.box, NOT_FIT)
  assert.doesNotMatch(p.box, /خالی بگذارید/, 'not the empty-box hint')
  assert.doesNotMatch(p.box, NONE_IN_SCOPE, 'one message, not two')
  assert.deepEqual(p.marked, [false])
  const inv = await save({ lines, code: c.code, paid: p.cashDue })
  assert.equal(n(inv.storeCreditApplied), 0)
  assert.deepEqual(creditRow(c.id), { amount: 500000, used: 0, status: 'ACTIVE' })

  // با تغییر اقلام پیش‌نمایش تازه می‌شود: پیراهن که بیاید، سهم ۳۰۰٬۰۰۰
  const again = await wholesalePage({ code: c.code, lines: [row(MUG), row(SHIRT)] })
  assert.equal(again.creditApplied, 300000)
  assert.equal(again.creditReason, null)
  assert.deepEqual(again.marked, [true, false])
})

test('«none of the items» and the row marks come only from an accepted preview: no code, a minimum purchase or another company never mark every row', async () => {
  const lines = [row(SHIRT), row(MUG)]
  const none = await wholesalePage({ code: null, lines })
  assert.equal(none.sent.length, 0)
  assert.equal(none.creditReason, null)
  assert.match(none.box, /^خالی بگذارید = بدون اعتبار/)
  assert.doesNotMatch(none.box, NONE_IN_SCOPE)
  assert.deepEqual(none.marked, [false, false])

  const minBuy = await issue(100000, { minPurchase: 1000000 })
  const p = await wholesalePage({ code: minBuy.code, lines })
  assert.equal(p.creditPreview.ok, false)
  assert.equal(p.creditApplied, 0)
  assert.ok(p.creditReason && p.box.includes(p.creditReason), 'the minimum-purchase reason itself')
  assert.match(p.creditReason, /حداقل/)
  assert.doesNotMatch(p.box, NONE_IN_SCOPE)
  assert.deepEqual(p.marked, [false, false])

  const locked = await issue(50000, { customerId: other, customerLocked: true })
  const q = await wholesalePage({ code: locked.code, lines })
  assert.equal(q.creditApplied, 0)
  assert.match(q.box, /فقط برای مشتری\/شرکتِ ثبت‌شده‌ی خودش قابل استفاده است/)
  assert.deepEqual(q.marked, [false, false])
  assert.equal((await wholesalePage({ code: locked.code, lines, customerId: other })).creditApplied, 50000, 'with its own company the preview is fresh and the card fits')

  const all = await issue(50000)
  const r = await wholesalePage({ code: all.code, lines })
  assert.equal(r.creditApplied, 50000)
  assert.equal(r.creditCoverage.restricted, false, 'a card for every item: no coverage line')
  assert.deepEqual(r.marked, [false, false])
})

test('edit mode and a code the check refused: no preview, no reason, no marks (the earlier texts stay)', async () => {
  const c = await issue(500000, { restrictScope: 'VARIANTS', restrictVariantIds: [SHIRT.id] })
  const lines = [row(MUG)]
  const edit = await wholesalePage({ code: c.code, lines, editId: 7 })
  assert.equal(edit.sent.length, 0)
  assert.equal(edit.creditReason, null)
  assert.match(edit.box, /^در حالت ویرایش، اعتبار دوباره مصرف نمی‌شود/)
  assert.deepEqual(edit.marked, [false])

  const spent = await issue(30000)
  await save({ lines: [row(MUG)], code: spent.code, paid: 70000 })
  const refused = await wholesalePage({ code: spent.code, lines })
  assert.equal(refused.sent.length, 0)
  assert.match(refused.box, /کامل مصرف شده/, 'the check\'s own message stays')
  assert.equal(refused.creditReason, null)
  assert.deepEqual(refused.marked, [false])
})
