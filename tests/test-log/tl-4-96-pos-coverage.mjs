/**
 * دفتر آزمون ۴-۹۶ (TL-D24) — پنل فروش: «اقلام قابل‌پوشش» فقط از پیش‌نمایشِ پذیرفته (`Pos.tsx`؛ فقط نمایش).
 *
 *  - یافتهٔ پیش‌موجود: سبدِ بی بارکد، یا کارتی که به دلیل دیگری (حداقل خرید، مشتری دیگر) رد شده، پیام «هیچ‌کدام از اقلام این سبد
 *    در دامنه‌ی مجاز این اعتبار نیست…» و علامت «خارج از دامنه‌ی اعتبار» روی همهٔ ردیف‌ها می‌گرفت، چون `posMultiCreditPlan` بی ردیف
 *    معتبر همهٔ اقلام را بیرون می‌شمارد. حالا همان نگهبان فاکتور عمده: تقسیم اقلام فقط وقتی دست‌کم یک پیش‌نمایش پذیرفته شده.
 *  - خودِ خط‌های پنل فروش (ردیف‌های بارکد، برنامهٔ چندبارکدی، تقسیم اقلام، علامت ردیف و پیام) از متن پرونده برداشته، با esbuild ساخته
 *    و روی پیش‌نمایش واقعی اجرا می‌شوند. پول، برنامهٔ سهم و منطق کارت همان.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-96-pos-coverage.mjs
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
const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-96-pos-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
const require = createRequire(import.meta.url)

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { posPreviewPayload } = await import('../../src/shared/creditUi.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const page = readFileSync(join(ROOT, 'src/renderer/src/pages/Pos.tsx'), 'utf8')
const userId = seed.user('فروشنده ۴-۹۶')
const shirts = seed.category('پیراهن پنل ۴-۹۶')
const mugs = seed.category('ماگ پنل ۴-۹۶')
const variantOf = (categoryId, name, price) => {
  const id = seed.variant(seed.product(name, categoryId), name)
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ? WHERE id = ?').run(price, id)
  return { id, price, categoryId }
}
const SHIRT = variantOf(shirts, 'پیراهن', 300000)
const MUG = variantOf(mugs, 'ماگ', 100000)
const issue = async (amount, extra = {}) => {
  const safe = await storeCreditService.issueManual({ amount, multiUse: false, carryRemainder: true, userId, managerPassword: DEFAULT_MANAGER_PASSWORD, ...extra })
  return seed.one('SELECT code FROM "StoreCredit" WHERE id=?', safe.id).code
}

const pick = (re, what) => {
  const m = page.match(re)
  assert.ok(m, `${what} not found`)
  return m[0]
}
const rowsMemo = pick(/  const creditRowsForPlan = useMemo\(\(\) => \[\n[\s\S]*?\n  \], \[[^\n]*\]\)\n/, 'creditRowsForPlan')
const planMemo = pick(/  const creditPlan = useMemo\(\(\) => posMultiCreditPlan\(\{\n[\s\S]*?\n  \}\), \[[^\n]*\]\)\n/, 'creditPlan')
const coverageMemo = pick(/  const creditCoverage = useMemo\(\n[\s\S]*?\n  \)\n/, 'creditCoverage')
const outLine = pick(/                const outOfCredit = [^\n]*\n/, 'outOfCredit')
const messageJsx = pick(/\{creditCoverage\.message && \(\n\s*<span[^\n]*\{creditCoverage\.message\}<\/span>\n\s*\)\}/, 'coverage message')

const entry = `
import { renderToStaticMarkup } from 'react-dom/server'
import { posMultiCreditPlan } from '@shared/posMultiCreditPlan'
import { creditCartCoverage, isLineExcluded } from '@shared/creditUi'
const useMemo = (f) => f()
export function panel({ creditCode = '', creditInfo = null, creditPreview = null, creditMore = [], creditLines, payable }) {
  const totals = { payable }, effectiveCreditRequested = null
${rowsMemo}${planMemo}${coverageMemo}
  const marked = creditLines.map((l) => {
${outLine}    return outOfCredit
  })
  return { plan: creditPlan, message: creditCoverage.message, marked, html: renderToStaticMarkup(<div>${messageJsx}</div>) }
}
`
const OUT = mkdtempSync(join(tmpdir(), 'mahak-tl-4-96-pos-build-'))
const bundle = join(OUT, 'bundle.cjs')
await build({
  stdin: { contents: entry, resolveDir: ROOT, loader: 'tsx', sourcefile: 'tl-4-96-pos-entry.tsx' }, outfile: bundle, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
  alias: { '@shared': join(ROOT, 'src/shared') }
})
const ui = require(bundle)

const creditLines = [SHIRT, MUG].map((v) => ({ variantId: v.id, qty: 1, categoryId: v.categoryId, lineTotal: v.price }))
const payable = 400000
/** «بررسی» و پیش‌نمایش همان کانال‌های پنل فروش */
const checked = async (code) => {
  const info = await storeCreditService.lookup({ code, userId })
  const preview = await storeCreditService.preview({ ...posPreviewPayload({ code, payable, requested: null, customerId: null, lines: creditLines }), userId })
  return { info, preview }
}
const NONE_IN_SCOPE = /هیچ‌کدام از اقلام این سبد در دامنه/

test('a basket without any barcode: no «none of the items» line and no row marked «outside the card»', () => {
  const p = ui.panel({ creditLines, payable })
  assert.equal(p.message, null)
  assert.doesNotMatch(p.html, NONE_IN_SCOPE)
  assert.deepEqual(p.marked, [false, false])
  assert.equal(p.plan.applied, 0)
})

test('a «shirt only» card the preview accepted: the coverage line and only the mug marked, as before', async () => {
  const code = await issue(500000, { restrictScope: 'VARIANTS', restrictVariantIds: [SHIRT.id] })
  const { info, preview } = await checked(code)
  assert.equal(preview.ok, true)
  const p = ui.panel({ creditCode: code, creditInfo: info, creditPreview: preview, creditLines, payable })
  assert.equal(p.plan.applied, 300000)
  assert.match(p.message, /این اعتبار فقط روی 1 قلم از سبد قابل استفاده است/)
  assert.deepEqual(p.marked, [false, true])
})

test('a card refused for another reason (minimum purchase): its own reason stays in the notes, and no row is marked', async () => {
  const code = await issue(100000, { minPurchase: 1000000 })
  const { info, preview } = await checked(code)
  assert.equal(preview.ok, false)
  const p = ui.panel({ creditCode: code, creditInfo: info, creditPreview: preview, creditLines, payable })
  assert.equal(p.plan.applied, 0)
  assert.ok(p.plan.notes.includes(preview.error), 'the card reason is shown as a note, as today')
  assert.equal(p.message, null)
  assert.deepEqual(p.marked, [false, false])
})

test('two barcodes: a valid restricted one marks the rows it does not cover even when the other is refused; a valid card for every item marks nothing', async () => {
  const shirtOnly = await issue(500000, { restrictScope: 'VARIANTS', restrictVariantIds: [SHIRT.id] })
  const refused = await issue(100000, { minPurchase: 1000000 })
  const a = await checked(shirtOnly)
  const b = await checked(refused)
  const extra = [{ id: 'x2', code: refused, checkedCode: refused, info: b.info, error: null, preview: b.preview, previewKey: null }]
  const p = ui.panel({ creditCode: shirtOnly, creditInfo: a.info, creditPreview: a.preview, creditMore: extra, creditLines, payable })
  assert.deepEqual(p.marked, [false, true])
  const swapped = [{ id: 'x2', code: shirtOnly, checkedCode: shirtOnly, info: a.info, error: null, preview: a.preview, previewKey: null }]
  const r = ui.panel({ creditCode: refused, creditInfo: b.info, creditPreview: b.preview, creditMore: swapped, creditLines, payable })
  assert.deepEqual(r.marked, [false, true], 'the refused barcode first and the valid one second: the same marks')
  const all = await issue(50000)
  const c = await checked(all)
  const q = ui.panel({ creditCode: all, creditInfo: c.info, creditPreview: c.preview, creditMore: extra, creditLines, payable })
  assert.equal(q.plan.applied, 50000)
  assert.equal(q.message, null)
  assert.deepEqual(q.marked, [false, false])
})
