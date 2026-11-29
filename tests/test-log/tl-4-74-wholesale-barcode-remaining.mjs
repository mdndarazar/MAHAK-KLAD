/**
 * دفتر آزمون ۴-۷۴ — فاکتور فروش عمده: سهم بارکد از ماندهٔ واقعی بارکد (فقط `SalesInvoice.tsx`؛ سرور دست‌نخورده).
 *
 *  - خودِ خط‌های صفحه (بررسی کد، پیش‌نمایش، سهم بارکد، «مبلغ دریافتی»، بدهی، متن کادر بارکد، هشدار زیر «مبلغ دریافتی» و
 *    پیام پس از ثبت) از متن پرونده برداشته، با esbuild ساخته و روی هستهٔ واقعی اجرا می‌شوند: `lookup` و `preview` همان
 *    سرویس اعتبار، و ثبت با `salesService.create` و همان محمولهٔ صفحه.
 *  - بارکد ۱۰۰٬۰۰۰ که ۶۰٬۰۰۰ آن در پنل فروش خرج شده ⇐ سهم ۴۰٬۰۰۰، دریافتی ۶۰٬۰۰۰، ثبت (پیش از ۴-۷۴: سهم ۱۰۰٬۰۰۰، دریافتی ۰
 *    و رد با پیام بدهکار)؛ بارکد بزرگ‌تر از فاکتور ⇐ «… روی همین بارکد می‌ماند»؛ دریافتی دستیِ کامل ⇐ هشدار و «خرج نشد»؛
 *    بارکد مخصوص کالا مثل پنل فروش؛ کد نیمه‌کاره هرگز به پیش‌نمایش نمی‌رود (قفل ۱۰ دقیقه‌ای کد شمرده نمی‌شود).
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-74-wholesale-barcode-remaining.mjs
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
const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-74-'))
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

const userId = seed.user('آزمون ۴-۷۴')
const shiftId = seed.insert('Shift', { name: 'صبح', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now() - 3600_000, userId })
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const buyer = seed.insert('Customer', { code: 'W474', name: 'خریدار عمدهٔ ۴-۷۴', phone: '09121234567', isWholesale: 1 })
const other = seed.insert('Customer', { code: 'W474B', name: 'شرکت دیگر', phone: '09127654321', isWholesale: 1 })
const shirts = seed.category('پیراهن ۴-۷۴')
const mugs = seed.category('ماگ ۴-۷۴')
const variantOf = (categoryId, name, price) => {
  const id = seed.variant(seed.product(name, categoryId), name)
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ? WHERE id = ?').run(price, id)
  return { id, price, categoryId }
}
const V = variantOf(shirts, 'کالای ۱۰۰٬۰۰۰', 100000)
const SIXTY = variantOf(shirts, 'کالای ۶۰٬۰۰۰', 60000)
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
const codeGateFails = () => n(seed.one('SELECT COALESCE(MAX(failCount),0) f FROM "AuthLockout" WHERE gate=?', '__credit_code__')?.f)
const writes = () => ['SaleInvoice', 'Payment', 'StoreCreditRedemption'].map((t) => n(seed.count(t)))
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
const cashDueLine = pick(page, /  const cashDue = useMemo\(.+\n/, 'cashDue')
const debtLine = pick(page, /  const saleDebt = .+\n/, 'saleDebt')
const sentLinesSrc = pick(page, /        lines: lines\.map\(\(l\) => \{\n          const eff = effPrice\(l, percent\)\n[\s\S]*?\n        \}\),\n/, 'payload lines')
const boxStart = page.indexOf('                  <span className="text-emerald-800 font-bold">\n                    اعتبار معتبر:')
assert.ok(boxStart > 0, 'the green barcode line')
const box = page.slice(boxStart, page.indexOf('</span>', boxStart) + '</span>'.length)
const hintStart = page.indexOf('                {editId ? (\n                    <>\n                      تاریخچه‌ی پرداختی‌ها')
const hintEnd = page.indexOf('\n                  )}\n              </div>', hintStart)
assert.ok(hintStart > 0 && hintEnd > hintStart, 'the line under «مبلغ دریافتی»')
const hint = page.slice(hintStart, hintEnd + '\n                  )}'.length)
const outcomeConst = pick(page, /          const creditRow = inv\.storeCreditsApplied.+\n/, 'post-save consts')
const outcomeText = pick(page, /\(inv\.storeCreditApplied > 0\n[\s\S]*?: ''\)(?= \+\n              \/\/ مورد ۷)/, 'post-save barcode text')

const entry = `
import { renderToStaticMarkup } from 'react-dom/server'
import { money, faDigits } from '@shared/jalali'
import { posPreviewPayload } from '@shared/creditUi'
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
export async function share({ lines, percent = 0, payable, creditInfo, creditLooked, creditCode, editId = null, customer = null, callImpl, typedPaid = null, methodId = 1 }) {
  const totals = { payable }
  const CH = { creditPreview: 'credit:preview' }
  const sent = []
  const call = (ch, payload) => { const p = callImpl(ch, payload); sent.push({ ch, payload, p: p.catch(() => {}) }); return p }
  let creditPreview = 'never-set'
  const setCreditPreview = (v) => { creditPreview = v }
  const useEffect = (f) => { f() }
${linesLine}${effect}  await Promise.all(sent.map((s) => s.p))
  await new Promise((r) => setImmediate(r))
${planLines}${cashDueLine}  const paid = typedPaid ?? cashDue
${debtLine}  return { creditLines, creditPreview, creditPlan, creditApplied, cashDue, paid, saleDebt, sent: sent.map(({ ch, payload }) => ({ ch, payload })) }
}
export function sentLines({ lines, percent = 0 }) {
  return {
${sentLinesSrc}  }.lines
}
export function boxText({ creditApplied, creditInfo }) {
  return renderToStaticMarkup(${box})
}
export function hintText({ editId = null, paid, cashDue, creditApplied, payable }) {
  const totals = { payable }, setPaymentsFor = () => {}
  return renderToStaticMarkup(<div>
${hint}
  </div>)
}
export function outcome(inv) {
${outcomeConst}  return ${outcomeText}
}
`
const OUT = mkdtempSync(join(tmpdir(), 'mahak-tl-4-74-build-'))
const bundle = join(OUT, 'bundle.cjs')
await build({
  stdin: { contents: entry, resolveDir: ROOT, loader: 'tsx', sourcefile: 'tl-4-74-entry.tsx' }, outfile: bundle, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
  alias: { '@shared': join(ROOT, 'src/shared') }
})
const ui = require(bundle)

/** کانال‌های واقعی پشت `call` صفحه: «بررسی» = lookup و پیش‌نمایش = preview (همان سرویس، همان کاربر) */
const coreCall = async (ch, payload) => {
  if (ch === 'storeCredit:lookup') return storeCreditService.lookup({ ...payload, userId })
  if (ch === 'credit:preview') return storeCreditService.preview({ ...payload, userId })
  throw new Error(`unexpected channel ${ch}`)
}
const row = (v, qty = 1) => ({ variantId: v.id, qty, listPrice: v.price, manualPrice: null, categoryId: v.categoryId })
const payableOf = (lines, percent = 0) => lines.reduce((s, l) => s + Math.round(l.listPrice * (1 - percent / 100)) * l.qty, 0)
/** صفحه، گام به گام: کد را می‌زند، «بررسی» خودکار، پیش‌نمایش، سهم بارکد و «مبلغ دریافتی»؛ دو متن صفحه هم کشیده می‌شوند */
async function wholesalePage({ code, lines, percent = 0, customerId = buyer, typedPaid = null }) {
  const { lookupCredit, log } = ui.lookup({ call: coreCall })
  await lookupCredit(code)
  const creditInfo = log.filter(([k]) => k === 'info').at(-1)?.[1] ?? null
  const creditLooked = log.filter(([k]) => k === 'looked').at(-1)?.[1] ?? ''
  const payable = payableOf(lines, percent)
  const s = await ui.share({ lines, percent, payable, creditInfo, creditLooked, creditCode: code, customer: { id: customerId }, callImpl: coreCall, typedPaid })
  return {
    ...s, payable, creditInfo,
    box: plain(ui.boxText({ creditApplied: s.creditApplied, creditInfo })),
    hint: plain(ui.hintText({ paid: s.paid, cashDue: s.cashDue, creditApplied: s.creditApplied, payable }))
  }
}
/** همان محمولهٔ `save` صفحه برای فاکتور تازه (بدون نقد + کارت): یک ردیف پرداخت بی مقصد و یک کادر بارکد */
const save = ({ lines, percent = 0, code, paid, customerId = buyer }) => salesService.create({
  userId, shiftId, customerId,
  orderType: 'WHOLESALE',
  issuedAtJalali: toJalaliDate(new Date()),
  deductInventory: true,
  wholesaleDiscountPercent: percent || null,
  invoiceDiscount: 0, invoiceTax: 0, serviceCharge: 0,
  lines: ui.sentLines({ lines: lines.map((l) => ({ ...l, code: `K${l.variantId}`, barcode: null, name: 'کالا' })), percent }),
  remoteCustomer: false,
  autoCentralWithdraw: false,
  storeCreditCode: code,
  payments: paid > 0 ? [{ methodId: cash, amount: Math.round(paid) }] : []
})
const fa = (v) => money(v)

test('owner device test: a 100,000 barcode with 60,000 already spent in the POS panel ⇒ the wholesale page takes 40,000 from it, receives 60,000, and the 100,000 invoice is saved', async () => {
  const c = await issue(100000)
  const pos = await salesService.create({ userId, shiftId, lines: [{ variantId: SIXTY.id, qty: 1, unitPrice: 60000, discount: 0, tax: 0 }], payments: [], storeCredits: [{ code: c.code, requestedAmount: null }] })
  assert.equal(n(pos.storeCreditApplied), 60000, 'the POS panel spent 60,000 of it')
  assert.deepEqual(creditRow(c.id), { amount: 100000, used: 60000, status: 'PARTIALLY_USED' })

  const lines = [row(V)]
  const p = await wholesalePage({ code: c.code, lines })
  assert.equal(p.creditInfo.remaining, 40000)
  assert.equal(p.sent.length, 1, 'one server preview for the accepted code')
  assert.equal(p.sent[0].ch, 'credit:preview')
  assert.deepEqual({ ...p.sent[0].payload, code: '·' }, {
    code: '·', applicable: 100000, invoiceTotal: 100000, requested: null, customerId: buyer,
    lines: [{ variantId: V.id, qty: 1, categoryId: shirts, lineTotal: 100000 }]
  }, 'the same payload the POS panel sends (posPreviewPayload), with the invoice lines and buyer')
  assert.equal(p.creditApplied, 40000, 'the share is the real remaining, not the issued amount')
  assert.equal(p.cashDue, 60000)
  assert.equal(p.paid, 60000, '«مبلغ دریافتی» fills itself with 60,000')
  assert.equal(p.saleDebt, 0, 'no debtor boxes are needed')
  assert.match(p.box, new RegExp(`اعتبار معتبر: ${fa(40000)} ریال از این فاکتور کم شد`))
  assert.doesNotMatch(p.box, /می‌ماند|بارکد اعتبار جدید/, 'nothing stays on the barcode')
  assert.match(p.hint, new RegExp(`تسویه کامل \\(${fa(40000)} ریال با بارکد اعتبار \\+ ${fa(60000)} ریال دریافتی\\)`))

  // پیش از ۴-۷۴ صفحه «کمترِ مبلغ اولیه و قابل پرداخت» را می‌گرفت: ۱۰۰٬۰۰۰ ⇐ دریافتی ۰ ⇐ هستهٔ دست‌نخورده رد می‌کرد
  const oldShare = Math.min(p.creditInfo.amount, p.payable)
  assert.equal(oldShare, 100000)
  const before = writes()
  await assert.rejects(save({ lines, code: c.code, paid: p.payable - oldShare }), (e) => {
    assert.match(e.message, /بدهی می‌سازد/)
    return true
  })
  assert.deepEqual(writes(), before, 'the old page arithmetic wrote nothing')
  assert.deepEqual(creditRow(c.id), { amount: 100000, used: 60000, status: 'PARTIALLY_USED' })

  const inv = await save({ lines, code: c.code, paid: p.paid })
  assert.equal(n(inv.storeCreditApplied), 40000)
  assert.equal(n(inv.remaining), 0)
  assert.equal(inv.settled, true)
  assert.deepEqual(creditRow(c.id), { amount: 100000, used: 100000, status: 'USED' })
  assert.deepEqual(inv.storeCreditOutcomes.map((o) => [o.status, o.amount]), [['APPLIED', 40000]])
  assert.equal(ui.outcome(inv), ` · بارکد اعتبار ${fa(40000)} ریال مصرف شد و بارکد تمام شد`)
})

test('a barcode larger than the invoice ⇒ «… ریال روی همین بارکد می‌ماند؛ کاغذ را به مشتری برگردانید.», and after saving how much was spent and how much stayed', async () => {
  const c = await issue(150000)
  const lines = [row(V)]
  const p = await wholesalePage({ code: c.code, lines })
  assert.equal(p.creditApplied, 100000)
  assert.equal(p.paid, 0)
  assert.equal(p.saleDebt, 0)
  assert.match(p.box, new RegExp(`${fa(50000)} ریال روی همین بارکد می‌ماند؛ کاغذ را به مشتری برگردانید\\.`))
  assert.ok(!page.includes('بارکد اعتبار جدید برمی‌گردد'), 'the old «new barcode» text is gone from the page')

  const inv = await save({ lines, code: c.code, paid: p.paid })
  assert.equal(n(inv.storeCreditApplied), 100000)
  assert.equal(inv.settled, true)
  assert.equal(inv.storeCreditRemainder, null, 'no new barcode is made')
  assert.deepEqual(creditRow(c.id), { amount: 150000, used: 100000, status: 'PARTIALLY_USED' })
  assert.equal(ui.outcome(inv), ` · بارکد اعتبار ${fa(100000)} ریال مصرف شد و ${fa(50000)} ریال روی همین بارکد ماند؛ کاغذ را به مشتری برگردانید`)

  // همان کاغذ دوباره: مانده‌اش ۵۰٬۰۰۰ است و صفحه همان را می‌گیرد
  const again = await wholesalePage({ code: c.code, lines })
  assert.equal(again.creditApplied, 50000)
  assert.equal(again.paid, 50000)
})

test('the received amount typed by hand: more than the rest ⇒ a warning before saving that predicts the server; the full amount ⇒ «بارکد خرج نشد و سالم است»', async () => {
  const c = await issue(30000)
  const lines = [row(V)]
  const auto = await wholesalePage({ code: c.code, lines })
  assert.equal(auto.creditApplied, 30000)
  assert.equal(auto.paid, 70000)
  assert.doesNotMatch(auto.hint, /هشدار/)

  const part = await wholesalePage({ code: c.code, lines, typedPaid: 80000 })
  assert.equal(part.hint, `هشدار: دریافتی به‌اضافهٔ سهم بارکد ${fa(10000)} ریال از قابل پرداخت بیشتر است؛ از بارکد فقط ${fa(20000)} ریال خرج می‌شود.`)
  const full = await wholesalePage({ code: c.code, lines, typedPaid: 100000 })
  assert.equal(full.hint, `هشدار: دریافتی به‌اضافهٔ سهم بارکد ${fa(30000)} ریال از قابل پرداخت بیشتر است؛ بارکد خرج نمی‌شود و سالم می‌ماند.`)

  const inv = await save({ lines, code: c.code, paid: 100000 })
  assert.equal(n(inv.storeCreditApplied), 0)
  assert.deepEqual(inv.storeCreditOutcomes.map((o) => o.status), ['UNUSED'])
  assert.deepEqual(creditRow(c.id), { amount: 30000, used: 0, status: 'ACTIVE' }, 'the barcode is intact')
  assert.equal(ui.outcome(inv), ' · مبلغ دریافتی کل فاکتور را پوشاند؛ بارکد خرج نشد و سالم است')

  // همان بارکد، دریافتی ۸۰٬۰۰۰: هسته دقیقاً همان ۲۰٬۰۰۰ هشدار را از بارکد برمی‌دارد
  const inv2 = await save({ lines, code: c.code, paid: 80000 })
  assert.equal(n(inv2.storeCreditApplied), 20000)
  assert.deepEqual(creditRow(c.id), { amount: 30000, used: 20000, status: 'PARTIALLY_USED' })
  assert.equal(ui.outcome(inv2), ` · بارکد اعتبار ${fa(20000)} ریال مصرف شد و ${fa(10000)} ریال روی همین بارکد ماند؛ کاغذ را به مشتری برگردانید`)
})

test('a product-only barcode, like the POS panel: 500,000 «shirt only» on shirt 300,000 + mug 100,000 with 10% off ⇒ the share is the discounted shirt line, 230,000 stays on it', async () => {
  const c = await issue(500000, { restrictScope: 'VARIANTS', restrictVariantIds: [SHIRT.id] })
  const lines = [row(SHIRT), row(MUG)]
  const p = await wholesalePage({ code: c.code, lines, percent: 10 })
  assert.deepEqual(p.creditLines.map((l) => [l.variantId, l.lineTotal]), [[SHIRT.id, 270000], [MUG.id, 90000]], 'the discounted line amounts the core will store')
  assert.equal(p.payable, 360000)
  assert.equal(p.creditApplied, 270000)
  assert.equal(p.paid, 90000)
  assert.deepEqual(p.creditPlan.excludedVariantIds, [MUG.id], 'the mug is outside the barcode (for marking the table, as in the POS panel)')
  assert.match(p.box, new RegExp(`${fa(230000)} ریال روی همین بارکد می‌ماند`))
  const inv = await save({ lines, percent: 10, code: c.code, paid: p.paid })
  assert.equal(n(inv.storeCreditApplied), 270000, 'the core takes exactly the share the page showed')
  assert.equal(inv.settled, true)
  assert.deepEqual(creditRow(c.id), { amount: 500000, used: 270000, status: 'PARTIALLY_USED' })
})

test('a barcode locked to another company ⇒ no share and «مبلغ دریافتی» is the whole invoice; after saving the barcode is untouched', async () => {
  const c = await issue(50000, { customerId: other, customerLocked: true })
  const lines = [row(V)]
  const p = await wholesalePage({ code: c.code, lines })
  assert.equal(p.creditPreview.ok, false)
  assert.equal(p.creditApplied, 0)
  assert.equal(p.paid, 100000)
  assert.equal(p.saleDebt, 0)
  const inv = await save({ lines, code: c.code, paid: p.paid })
  assert.equal(n(inv.storeCreditApplied), 0)
  assert.deepEqual(creditRow(c.id), { amount: 50000, used: 0, status: 'ACTIVE' })
  assert.equal(ui.outcome(inv), ' · مبلغ دریافتی کل فاکتور را پوشاند؛ بارکد خرج نشد و سالم است')
  // همان کاغذ برای صاحبش سهم دارد
  assert.equal((await wholesalePage({ code: c.code, lines, customerId: other })).creditApplied, 50000)
})

test('a half-typed code never reaches the server preview, so the 10-minute code lock counts nothing extra', async () => {
  const c = await issue(40000)
  const lines = [row(V)]
  const info = await storeCreditService.lookup({ code: c.code, userId })
  const fails = codeGateFails()
  const calls = []
  const spy = (ch, payload) => { calls.push(payload.code); return coreCall(ch, payload) }
  const typing = await ui.share({ lines, payable: 100000, creditInfo: info, creditLooked: c.code, creditCode: c.code.slice(0, -1), customer: { id: buyer }, callImpl: spy })
  assert.deepEqual(calls, [], 'the code in the box is not the code «بررسی» accepted ⇒ no preview')
  assert.equal(typing.creditPreview, null)
  assert.equal(typing.creditApplied, 0)
  const editing = await ui.share({ lines, payable: 100000, creditInfo: info, creditLooked: c.code, creditCode: c.code, editId: 7, customer: { id: buyer }, callImpl: spy })
  assert.deepEqual(calls, [], 'editing an invoice never previews or spends a barcode')
  assert.equal(editing.creditApplied, 0)
  const ready = await ui.share({ lines, payable: 100000, creditInfo: info, creditLooked: c.code, creditCode: ` ${c.code} `, customer: { id: buyer }, callImpl: spy })
  assert.deepEqual(calls, [c.code], 'only the accepted code is previewed')
  assert.equal(ready.creditApplied, 40000)
  assert.equal(codeGateFails(), fails, 'a valid preview adds no failure')

  // چرا: پیش‌نمایشِ کد نیمه‌کاره یک شکست قفل کد می‌شمرد
  await assert.rejects(storeCreditService.preview({ code: c.code.slice(0, -1), applicable: 100000, lines: [], userId }))
  assert.equal(codeGateFails(), fails + 1)
  sql.prepare('DELETE FROM "AuthLockout" WHERE gate = ?').run('__credit_code__')

  // «بررسی» فقط کدِ پذیرفته را نگه می‌دارد
  const ok = ui.lookup({ call: coreCall })
  await ok.lookupCredit(` ${c.code} `)
  assert.deepEqual(ok.log.filter(([k]) => k === 'looked'), [['looked', ''], ['looked', c.code]], 'cleared while checking (4-75), then the accepted code')
  const bad = ui.lookup({ call: coreCall })
  await bad.lookupCredit('ZZZZZZZZ')
  assert.deepEqual(bad.log.filter(([k]) => k === 'looked'), [['looked', '']], 'a rejected code is never remembered')
  sql.prepare('DELETE FROM "AuthLockout" WHERE gate = ?').run('__credit_code__')
})

test('page texts: last allowed use of a multi-use barcode; a one-time coupon closed after saving; a rejected barcode without its code; edit mode', () => {
  const box = (creditInfo) => plain(ui.boxText({ creditApplied: 40000, creditInfo: { expiresAtJalali: null, multiUse: false, usesLeft: 1, ...creditInfo } }))
  assert.match(box({ remaining: 100000 }), new RegExp(`${fa(60000)} ریال روی همین بارکد می‌ماند`))
  assert.doesNotMatch(box({ remaining: 100000, multiUse: true, usesLeft: 1 }), /می‌ماند/, 'the last allowed use closes the barcode')
  assert.match(box({ remaining: 100000, multiUse: true, usesLeft: 2 }), new RegExp(`${fa(60000)} ریال روی همین بارکد می‌ماند`))
  assert.doesNotMatch(box({ remaining: 40000 }), /می‌ماند/)

  const closed = { storeCreditApplied: 30000, storeCreditsApplied: [{ credit: { status: 'USED', remaining: 20000 }, amount: 30000 }], storeCreditOutcomes: [{ status: 'APPLIED', amount: 30000 }] }
  assert.equal(ui.outcome(closed), ` · بارکد اعتبار ${fa(30000)} ریال مصرف شد و بارکد تمام شد`, 'a closed barcode (one-time coupon) keeps nothing usable')
  const rejected = ui.outcome({ storeCreditApplied: 0, storeCreditOutcomes: [{ status: 'REJECTED', code: 'ZX9K2M', amount: 0, message: 'این اعتبار (ZX9K2M) کامل مصرف شده است.' }] })
  assert.equal(rejected, ' · بارکد هنگام ثبت پذیرفته نشد و خرج نشد (دلیلش را با «بررسی» همان کد ببینید)')
  assert.ok(!rejected.includes('ZX9K2M'), 'the credential never enters the message')
  assert.equal(ui.outcome({ storeCreditApplied: 0, storeCreditOutcomes: [] }), '', 'no barcode ⇒ nothing about barcodes')
  assert.equal(ui.outcome({}), '', 'an edit response ⇒ nothing about barcodes')
  assert.match(plain(ui.hintText({ editId: 7, paid: 0, cashDue: 0, creditApplied: 0, payable: 0 })), /تاریخچه‌ی پرداختی‌ها با ویرایش عوض نمی‌شود/)
  assert.equal(plain(ui.hintText({ paid: 100000, cashDue: 100000, creditApplied: 0, payable: 100000 })), 'تسویه کامل', 'no barcode ⇒ the old text')
  assert.match(plain(ui.hintText({ paid: 30000, cashDue: 60000, creditApplied: 40000, payable: 100000 })), new RegExp(`نسیه · باقی‌مانده: ${fa(30000)} ریال`))
})
