/**
 * دفتر آزمون ۴-۸۶ — «همهٔ بدهی‌های باز» با یک کلیک، خلاصهٔ سن بدهی و چک‌های پیش رو (فقط خواندنی).
 *
 *  - تب «نسیه»: «همهٔ بدهی‌های باز» همهٔ فاکتورهای باز از آغاز تا امروز را با همان پرسش گزارش نسیه می‌آورد (بی بازهٔ صفحه)؛
 *    خلاصهٔ سن بدهی (۰ تا ۳۰، ۳۱ تا ۶۰، ۶۱ تا ۹۰، بیش از ۹۰) با شمار فاکتور؛ کلیک ⇐ فقط همان گروه؛ چاپ و اکسل همان صفحه.
 *  - تب «چک‌ها»: «۷ روز آینده» و «۳۰ روز آینده» (سررسید از امروز)، با جمع.
 *  - کمک‌تابع‌های خود صفحه با esbuild ساخته و روی سرویس واقعی اجرا می‌شوند؛ سرور دست نخورده است.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-86-open-debts-aging.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { build } from 'esbuild'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const require = createRequire(import.meta.url)
const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-86-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate, jalaliToday, jalaliAddDays } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('فروشنده ۴-۸۶')
const shiftId = seed.insert('Shift', { name: 'شیفت ۴-۸۶', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now() - 200 * 86_400_000, userId })
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const cat = seed.category('پوشاک ۴-۸۶')
const DAY = 86_400_000
let seq = 0

/* ---------------- کمک‌تابع‌های خود صفحه، از متن پرونده ساخته و اجرا ---------------- */
const page = readFileSync(join(ROOT, 'src/renderer/src/pages/SalesReports.tsx'), 'utf8')
const block = (page.match(/export const CREDIT_AGE_BUCKETS = \[[\s\S]*?\n(?=\nconst creditTotalsFromRows = \()/) ?? [])[0]
assert.ok(block, 'the 4-86 helpers not found')
const OUT = mkdtempSync(join(tmpdir(), 'mahak-tl-4-86-build-'))
await build({
  stdin: { contents: `import { jalaliToday, jalaliAddDays } from '@shared/jalali'\n${block}`, resolveDir: ROOT, loader: 'tsx', sourcefile: 'tl-4-86-entry.tsx' },
  outfile: join(OUT, 'bundle.cjs'), bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent', alias: { '@shared': join(ROOT, 'src/shared') }
})
const ui = require(join(OUT, 'bundle.cjs'))

/** فروش نسیه با تاریخ صدورِ چند روز پیش */
const debt = async (price, daysAgo, paid = 0) => {
  const vid = seed.variant(seed.product(`کالای ۴-۸۶ ${++seq}`, cat), `کالای ۴-۸۶ ${seq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ? WHERE id = ?').run(price, vid)
  const inv = await salesService.create({
    userId, shiftId, debtor: { firstName: 'بدهکار', lastName: `شماره ${seq}`, phone: `0912000${String(seq).padStart(4, '0')}` },
    lines: [{ variantId: vid, qty: 1, unitPrice: price, discount: 0, tax: 0 }],
    payments: paid ? [{ methodId: cash, amount: paid, destination: 'CASH' }] : [], allowPartial: true, saleRequestIdempotencyKey: `tl-4-86-${seq}`
  })
  const at = Date.now() - daysAgo * DAY
  sql.prepare('UPDATE "SaleInvoice" SET issuedAt = ?, issuedAtJalali = ? WHERE id = ?').run(at, toJalaliDate(new Date(at)), Number(inv.id))
  return Number(inv.id)
}
const today = jalaliToday()
const allOpen = (extra = {}) => salesService.creditList({ fromJalali: ui.ALL_OPEN_DEBTS_FROM, toJalali: jalaliToday(), includeSettled: false, ...extra })

test('three debts (today, 45 and 100 days ago) ⇒ «all open debts» brings all three in the right age groups; today\'s range only one (owner device test)', async () => {
  const ids = [await debt(300000, 0), await debt(500000, 45), await debt(700000, 100)]
  const settledOld = await debt(200000, 80, 200000)
  const todayOnly = await salesService.creditList({ fromJalali: today, toJalali: today })
  assert.deepEqual(todayOnly.rows.map((r) => Number(r.id)), [ids[0]], 'the date range of today: one')
  const all = await allOpen()
  assert.deepEqual(all.rows.map((r) => Number(r.id)).sort((a, b) => a - b), ids, 'from the beginning to today, open ones only (the settled one is not there)')
  assert.ok(!all.rows.some((r) => Number(r.id) === settledOld))
  const buckets = ui.creditAgeBuckets(all.rows)
  assert.deepEqual(buckets.map((b) => [b.key, b.count, b.remaining]), [['a30', 1, 300000], ['a60', 1, 500000], ['a90', 0, 0], ['a90p', 1, 700000]])
  assert.deepEqual(buckets.map((b) => b.label), ['۰ تا ۳۰ روز', '۳۱ تا ۶۰', '۶۱ تا ۹۰', 'بیش از ۹۰'])
  assert.deepEqual(all.rows.filter((r) => ui.inCreditAge('a60', r)).map((r) => Number(r.id)), [ids[1]], 'a click on «31 to 60» shows only that group')
  assert.equal(all.rows.filter((r) => ui.inCreditAge(null, r)).length, 3, 'no group ⇒ all')
})

test('the age bounds: 30 is «0–30», 31 is «31–60», 90 is «61–90», 91 is «over 90»; a settled row is in no group', () => {
  const at = (ageDays, remaining = 1) => ({ ageDays, remaining })
  // هر سن دقیقاً در یک گروه (گروه‌ها هم‌پوشانی ندارند، پس هیچ فاکتوری دو بار شمرده نمی‌شود)
  assert.deepEqual([0, 30, 31, 60, 61, 90, 91, 500].map((d) => ui.CREDIT_AGE_BUCKETS.filter((b) => ui.inCreditAge(b.key, at(d))).map((b) => b.key)),
    [['a30'], ['a30'], ['a60'], ['a60'], ['a90'], ['a90'], ['a90p'], ['a90p']])
  assert.equal(ui.CREDIT_AGE_BUCKETS.some((b) => ui.inCreditAge(b.key, at(10, 0))), false)
})

test('cheques due in 3 and 20 days ⇒ «7 days ahead» one, «30 days ahead» both', async () => {
  const id = await debt(1000000, 0)
  for (const d of [3, 20]) await salesService.addPayment({ userId, invoiceId: id, kind: 'CHEQUE', amount: 100000 * d, chequeNo: `CHQ-86-${d}`, dueDateJalali: jalaliAddDays(today, d) })
  const ahead = async (days) => (await salesService.chequeList({ ...ui.chequesAheadRange(days), dateMode: 'due' })).map((r) => Number(r.amount)).sort((a, b) => a - b)
  assert.deepEqual(await ahead(7), [300000])
  assert.deepEqual(await ahead(30), [300000, 2000000])
  assert.deepEqual(ui.chequesAheadRange(null), {})
  assert.deepEqual(ui.chequesAheadRange(7), { fromJalali: today, toJalali: jalaliAddDays(today, 7) })
})

test('the page: the same credit query with the range replaced, the same filter on print and Excel, buttons and the age bar; the credit lock as today', () => {
  assert.match(page, /\.\.\.\(allOpenDebts \? \{ fromJalali: ALL_OPEN_DEBTS_FROM, toJalali: jalaliToday\(\) \} : \{\}\),\n\s+includeSettled: allOpenDebts \? false : includeSettled,/)
  assert.equal(page.match(/\.\.\.\(allOpenDebts \? \{ fromJalali: ALL_OPEN_DEBTS_FROM, toJalali: jalaliToday\(\) \} : \{\}\)/g)?.length, 3, 'the page load and both full-output reads')
  assert.equal(page.match(/\.\.\.chequesAheadRange\(chequesAheadDays\)[^\n]*dateMode: chequesAheadDays \? 'due' : chequeDateMode/g)?.length, 2, 'the cheque load and its full output')
  assert.match(page, /creditRows = all\.rows\.filter\(\(r\) => inCreditAge\(ageBucket, r\)\)/)
  assert.match(page, /creditRows: creditView\.rows,\n\s+priorSettlements: creditView\.priorSettlements,\n\s+creditTotals: creditView\.totals,/)
  assert.match(page, /<CreditTables\n\s+data=\{creditView\}/)
  assert.match(page, /useEffect\(\(\) => \{\n\s+if \(tab === 'credit' \|\| tab === 'cheques'\) void load\(\)\n[^\n]*\n\s+\}, \[allOpenDebts, chequesAheadDays\]\)/)
  assert.match(page, /\}, \[tab, creditOpen, includeSettled, includeExchanges, channelsKey, chequeDateMode\]\)/, 'the old reload list is untouched (fix-s340)')
  assert.match(page, /const rangeText = `از \$\{appliedFilters\.fromJalali\} تا \$\{appliedFilters\.toJalali\}`/, 'the snapshot range line is untouched (fix-s128)')
  assert.match(page, /const metaText = `\$\{modeText \?\? rangeText\} · نوع فروش/)
  for (const t of ['همهٔ بدهی‌های باز', 'بازهٔ تاریخ', 'روز آینده', 'چک در جریان:', '({faDigits(b.count)} فاکتور)']) assert.ok(page.includes(t), t)
  const creditGate = page.indexOf('panel={PANEL_KEYS.salesCredit}\n            title="نسیه (فهرست بدهکاران)"')
  assert.ok(creditGate > 0 && page.indexOf('همهٔ بدهی‌های باز', creditGate) > creditGate && page.indexOf('همهٔ بدهی‌های باز', creditGate) < page.indexOf('</ManagerGate>', creditGate), 'inside the «نسیه» lock')
  const ahead = page.indexOf("{tab === 'cheques' && creditOpen && (")
  assert.ok(ahead > 0 && page.indexOf('روز آینده', ahead) > ahead && page.indexOf('روز آینده', ahead) < page.indexOf("{tab === 'cheques' && (", ahead),
    'the cheque buttons show only when the «نسیه» lock is open, just above the cheques tab')
  assert.match(page, /title="چک‌ها" reason=\{CREDIT_CHEQUES_LOCK_HINT\} inline>\s*<ReportExtraTables/, 'the cheques gate itself is as before (tl-4-64)')
})
