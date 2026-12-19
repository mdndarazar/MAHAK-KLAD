/**
 * دفتر آزمون ۴-۹۸ — هشدار زرد «آخرین دفعهٔ مجاز» در پیش‌نمایش صندوق و عمده (TL-D24: یادداشت پیش‌نمایش در `decideRedeem`).
 *
 *  - وقتی همین خرید کارت را می‌بندد (چندباره در آخرین دفعه، یا یک‌بارمصرفِ «مانده روی همین بارکد بماند» خاموش)
 *    و مانده‌ای روی کارت می‌ماند: «این آخرین دفعهٔ مجاز این کارت است؛ ۱۵۰٬۰۰۰ ریال باقی‌مانده بعد از این خرید قابل استفاده نیست.»
 *  - فقط هشدار: مبلغ پیش‌نمایش، دفعات و ثبت فروش مثل امروز.
 *  - صفحه‌ها خط زرد را فقط برای بارکدی نشان می‌دهند که این خرید از آن خرج می‌کند؛ سهم کمتر از پیش‌نمایش ⇐ همان جمله بی مبلغ.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-98-last-use-warning.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-98-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { posPreviewPayload, creditLastUseLines } = await import('../../src/shared/creditUi.ts')
const { posMultiCreditPlan } = await import('../../src/shared/posMultiCreditPlan.ts')
const { decideRedeem, creditLastUseNote, isCreditLastUseNote } = await import('../../src/shared/credit.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (v) => Number(v ?? 0)
const userId = seed.user('فروشنده ۴-۹۸')
const shiftId = seed.insert('Shift', { name: 'شیفت ۴-۹۸', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'TL498-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const cat = seed.category('کالا ۴-۹۸')
const variantOf = (name, price) => {
  const id = seed.variant(seed.product(name, cat), name)
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ? WHERE id = ?').run(price, id)
  return { id, price, categoryId: cat }
}
const SMALL = variantOf('کالای ۵۰ هزاری', 50000)
const SHIRT = variantOf('پیراهن', 300000)

const issue = async (amount, extra = {}) => {
  const safe = await storeCreditService.issueManual({ amount, userId, managerPassword: DEFAULT_MANAGER_PASSWORD, ...extra })
  return { id: safe.id, code: seed.one('SELECT code FROM "StoreCredit" WHERE id=?', safe.id).code }
}
const pageLines = (vs) => vs.map((v) => ({ variantId: v.id, qty: 1, categoryId: v.categoryId, lineTotal: v.price }))
const preview = (code, vs) =>
  storeCreditService.preview({ ...posPreviewPayload({ code, payable: vs.reduce((s, v) => s + v.price, 0), requested: null, customerId: null, lines: pageLines(vs) }), userId })
/** همان مسیر صفحه: پیش‌نمایش ⇐ posMultiCreditPlan ⇐ خطوط زرد ⇐ ثبت فروش با سهم برنامه */
const pageSale = async (code, vs) => {
  const p = await preview(code, vs)
  const payable = vs.reduce((s, v) => s + v.price, 0)
  const plan = posMultiCreditPlan({ payable, rows: [{ id: 'p', code, expiresAt: null, restrictScope: 'ALL', preview: p }], lines: pageLines(vs), requestedInput: null })
  const yellow = creditLastUseLines([{ id: 'p', preview: p }], plan.appliedById)
  const sale = await salesService.create({
    userId, shiftId,
    lines: vs.map((v) => ({ variantId: v.id, qty: 1, unitPrice: v.price, discount: 0, tax: 0 })),
    payments: plan.cashDue > 0 ? [{ methodId: cash, amount: plan.cashDue }] : [],
    storeCredits: [{ code, requestedAmount: plan.appliedById.p }]
  })
  return { p, plan, yellow, sale }
}
const row = (id) => seed.one('SELECT status, usedAmount, usedCount FROM "StoreCredit" WHERE id=?', id)
const lastUse = (notes) => (notes ?? []).filter(isCreditLastUseNote)
const LINE_150K = 'این آخرین دفعهٔ مجاز این کارت است؛ ۱۵۰٬۰۰۰ ریال باقی‌مانده بعد از این خرید قابل استفاده نیست.'

test('a «3 uses» 300,000 card: two small buys without a warning, the yellow line on the third, and the sale is saved as today (owner device test)', async () => {
  const c = await issue(300000, { multiUse: true, maxUses: 3 })
  for (const k of [1, 2]) {
    const r = await pageSale(c.code, [SMALL])
    assert.deepEqual(lastUse(r.p.notes), [], `use ${k}: no warning`)
    assert.deepEqual(r.yellow, [], `use ${k}: no yellow line`)
    assert.equal(n(r.sale.storeCreditApplied), 50000)
  }
  const third = await pageSale(c.code, [SMALL])
  assert.deepEqual(lastUse(third.p.notes), [LINE_150K], 'the preview note names the 150,000 that burns')
  assert.deepEqual(third.yellow, [LINE_150K], 'the page shows it as the yellow line')
  assert.deepEqual(lastUse(third.plan.notes), [LINE_150K], 'the plan carries it like every preview note')
  assert.equal(third.p.ok, true)
  assert.equal(n(third.p.applied), 50000, 'only a warning: the preview amount is unchanged')
  assert.equal(n(third.sale.storeCreditApplied), 50000, 'and the sale is saved')
  const after = row(c.id)
  assert.equal(after.status, 'USED')
  assert.equal(n(after.usedCount), 3)
  await assert.rejects(preview(c.code, [SMALL]), (e) => /^دفعات مجاز استفاده از این اعتبار .* تمام شده است/.test(e.message) && !isCreditLastUseNote(e.message),
    'a fourth use is refused as today (the code guard, before any preview note)')
})

test('a single-use card with «remainder stays on this barcode» off: 300,000 of 500,000 ⇒ the yellow line names the 200,000 that burns; the sale is saved', async () => {
  const c = await issue(500000, { multiUse: false, carryRemainder: false })
  const r = await pageSale(c.code, [SHIRT])
  const line = 'این آخرین دفعهٔ مجاز این کارت است؛ ۲۰۰٬۰۰۰ ریال باقی‌مانده بعد از این خرید قابل استفاده نیست.'
  assert.deepEqual(lastUse(r.p.notes), [line])
  assert.deepEqual(r.yellow, [line])
  assert.equal(n(r.p.applied), 300000)
  assert.equal(n(r.sale.storeCreditApplied), 300000)
  assert.equal(row(c.id).status, 'USED', 'the card closes as today')
})

test('no warning when nothing burns: the default card that keeps its remainder, «until the amount is spent», and a last use that takes everything', async () => {
  const keep = await issue(500000, { multiUse: false, carryRemainder: true })
  const k = await pageSale(keep.code, [SHIRT])
  assert.deepEqual([lastUse(k.p.notes), k.yellow], [[], []], 'the default card keeps 200,000 on the same barcode')
  assert.equal(row(keep.id).status, 'PARTIALLY_USED')

  const untilAmount = await issue(400000, { multiUse: true, maxUses: 1 })
  const u = await pageSale(untilAmount.code, [SHIRT])
  assert.deepEqual([lastUse(u.p.notes), u.yellow], [[], []], '«until the amount is spent» has no use limit')

  const exact = await issue(150000, { multiUse: true, maxUses: 3 })
  await pageSale(exact.code, [SMALL])
  await pageSale(exact.code, [SMALL])
  const e = await pageSale(exact.code, [SMALL])
  assert.deepEqual([lastUse(e.p.notes), e.yellow], [[], []], 'the third use spends the last 50,000: nothing is left to burn')
  assert.equal(row(exact.id).status, 'USED')
})

test('decideRedeem: the same rule as statusAfterRedeem, the amount after the requested share, and nothing else changes', () => {
  const base = { amount: 300000, usedAmount: 150000, usedCount: 2, maxUses: 3, multiUse: true, status: 'PARTIALLY_USED' }
  const d = decideRedeem(base, { applicable: 500000, requested: 40000 })
  assert.deepEqual([d.ok, d.applied, d.error, d.remainingBefore, d.usesLeft], [true, 40000, null, 150000, 1])
  assert.deepEqual(d.notes, ['این آخرین دفعهٔ مجاز این کارت است؛ ۱۱۰٬۰۰۰ ریال باقی‌مانده بعد از این خرید قابل استفاده نیست.'])
  assert.deepEqual(decideRedeem({ ...base, usedCount: 1 }, { applicable: 500000, requested: 40000 }).notes, [], 'two uses left')
  assert.deepEqual(decideRedeem(base, { applicable: 500000, requested: 150000 }).notes, [], 'spends everything')
  assert.deepEqual(decideRedeem({ ...base, maxUses: 1000 }, { applicable: 40000 }).notes, [], 'until the amount is spent')
  const single = { amount: 500000, usedAmount: 0, usedCount: 0, maxUses: 1, multiUse: false, status: 'ACTIVE' }
  assert.deepEqual(decideRedeem({ ...single, carryRemainder: true }, { applicable: 300000 }).notes, [], 'keeps the remainder')
  assert.deepEqual(decideRedeem({ ...single, carryRemainder: null }, { applicable: 300000 }).notes, [], 'unset = keeps (as statusAfterRedeem)')
  assert.deepEqual(decideRedeem({ ...single, carryRemainder: false }, { applicable: 300000 }).notes, [creditLastUseNote(200000)])
  const refused = decideRedeem({ ...base, usedCount: 3 }, { applicable: 40000 })
  assert.deepEqual([refused.ok, lastUse(refused.notes)], [false, []], 'a refused card gets no warning')
  assert.equal(creditLastUseNote(null), 'این آخرین دفعهٔ مجاز این کارت است؛ باقی‌ماندهٔ آن بعد از این خرید قابل استفاده نیست.')
  assert.equal(isCreditLastUseNote(creditLastUseNote(5)), true)
  assert.equal(isCreditLastUseNote('سقف مصرف این اعتبار در هر تراکنش 150000 ریال است.'), false)
})

test('page lines: only a barcode this sale really spends; a smaller share than the preview ⇒ the sentence without an amount', () => {
  const last = { ok: true, applied: 50000, error: null, notes: [LINE_150K], eligibleVariantIds: [], excludedVariantIds: [] }
  const plain = { ok: true, applied: 80000, error: null, notes: [], eligibleVariantIds: [], excludedVariantIds: [] }
  assert.deepEqual(creditLastUseLines([{ id: 'a', preview: last }], { a: 50000 }), [LINE_150K])
  assert.deepEqual(creditLastUseLines([{ id: 'a', preview: last }], { a: 20000 }), [creditLastUseNote(null)])
  assert.deepEqual(creditLastUseLines([{ id: 'a', preview: last }], { a: 0 }), [])
  assert.deepEqual(creditLastUseLines([{ id: 'a', preview: last }], {}), [])
  assert.deepEqual(creditLastUseLines([{ id: 'a', preview: { ...last, ok: false } }], { a: 50000 }), [])
  assert.deepEqual(creditLastUseLines([{ id: 'a', preview: null }], { a: 50000 }), [])

  // دو بارکد روی یک سبد ۱۰۰٬۰۰۰: بارکد تاریخ‌دار زودتر اول خرج می‌شود و سهم کارتِ «آخرین دفعه» کم می‌شود یا صفر
  const rows = (payable) => [
    { id: 'early', code: 'EARLY1', expiresAt: '1400/01/01', restrictScope: 'ALL', preview: { ...plain, applied: Math.min(80000, payable) } },
    { id: 'last', code: 'LAST01', expiresAt: null, restrictScope: 'ALL', preview: { ...last, applied: Math.min(50000, payable) } }
  ]
  const plan = posMultiCreditPlan({ payable: 100000, rows: rows(100000), lines: [], requestedInput: null })
  assert.deepEqual([plan.appliedById.early, plan.appliedById.last], [80000, 20000])
  assert.deepEqual(creditLastUseLines(rows(100000), plan.appliedById), [creditLastUseNote(null)], 'the card keeps more than the preview said')
  const covered = posMultiCreditPlan({ payable: 70000, rows: rows(70000), lines: [], requestedInput: null })
  assert.equal(covered.appliedById.last, 0)
  assert.deepEqual(creditLastUseLines(rows(70000), covered.appliedById), [], 'not spent at all ⇒ no line')
})

test('both pages show the line in yellow and the POS grey list no longer repeats it; the sale payloads are untouched', () => {
  const pos = readFileSync(new URL('../../src/renderer/src/pages/Pos.tsx', import.meta.url), 'utf8')
  const wsale = readFileSync(new URL('../../src/renderer/src/pages/SalesInvoice.tsx', import.meta.url), 'utf8')
  assert.match(pos, /creditPlan\.notes\.filter\(\(t\) => !isCreditLastUseNote\(t\)\)\.map\(\(t\) => \(\n\s+<span className="kbd text-slate-700/)
  assert.match(pos, /creditLastUseLines\(creditRowsForPlan, creditPlan\.appliedById\)\.map\(\(t, i\) => \(\n\s+<span className="kbd text-amber-900 font-bold[^"]*" key=\{`lu\$\{i\}`\}>\{t\}<\/span>/)
  assert.match(wsale, /creditLastUseLines\(\[\{ id: 'w', preview: creditPreview \}\], creditPlan\.appliedById\)\.map\(\(t, i\) => <div className="kbd leading-6 text-amber-900 font-bold[^"]*" key=\{i\}>\{t\}<\/div>\)/)
  for (const src of [pos, wsale]) assert.doesNotMatch(src, /storeCredits:[^\n]*LastUse|requestedAmount:[^\n]*LastUse/, 'the warning never feeds the sale')
})
