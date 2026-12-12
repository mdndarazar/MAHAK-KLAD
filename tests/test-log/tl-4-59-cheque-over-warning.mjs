/**
 * دفتر آزمون ۴-۵۹ — ثبت چکِ بیشتر از مانده: فقط هشدار، با «بله، ثبت کن» و «اصلاح مبلغ».
 *
 *  - پیش از ثبت چک، اگر مبلغ از «ماندهٔ فاکتور منهای چک‌های در جریان» بیشتر است، هشدار می‌آید؛ بی رمز و بی جلوگیری.
 *  - «بله، ثبت کن» همان ثبت امروز است و «اصلاح مبلغ» هیچ ثبتی ندارد؛ نقد و کارت مثل امروز (سرور بیشتر از مانده را رد می‌کند).
 *  - همان پنجره در «گزارشات فروش» و «پرداختی‌ها / اقساط» فاکتور عمده.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-59-cheque-over-warning.mjs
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
const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-59-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('فروشنده ۴-۵۹')
const shiftId = seed.insert('Shift', { name: 'شیفت ۴-۵۹', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
const cat = seed.category('پوشاک ۴-۵۹')
let seq = 0

/* ---------------- همان تابع پنجره، از متن پرونده ساخته و اجرا ---------------- */
const modal = readFileSync(join(ROOT, 'src/renderer/src/components/InvoicePaymentsModal.tsx'), 'utf8')
const fn = (modal.match(/export function chequeOverText\(value: number, remaining: number, pending: number\): string \| null \{\n[\s\S]*?\n\}\n/) ?? [])[0]
assert.ok(fn, 'chequeOverText not found')
const OUT = mkdtempSync(join(tmpdir(), 'mahak-tl-4-59-build-'))
await build({
  stdin: { contents: `import { money } from '@shared/jalali'\n${fn}`, resolveDir: ROOT, loader: 'tsx', sourcefile: 'tl-4-59-entry.tsx' }, outfile: join(OUT, 'bundle.cjs'), bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
  alias: { '@shared': join(ROOT, 'src/shared') }
})
const { chequeOverText } = require(join(OUT, 'bundle.cjs'))

const invoice = async () => {
  const id = seed.variant(seed.product(`کالای ۴-۵۹ ${++seq}`, cat), `کالای ۴-۵۹ ${seq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = 100000 WHERE id = ?').run(id)
  const inv = await salesService.create({
    userId, shiftId, debtor: { firstName: 'علی', lastName: 'کاظمی', phone: '09120000059' },
    lines: [{ variantId: id, qty: 1, unitPrice: 100000, discount: 0, tax: 0 }],
    payments: [{ methodId: cash, amount: 30000, destination: 'CASH' }, { methodId: card, amount: 20000, destination: 'CARD' }],
    splitPayment: true, allowPartial: true, saleRequestIdempotencyKey: `tl-4-59-${seq}`
  })
  return Number(inv.id)
}
const cheque = (invoiceId, amount) => salesService.addPayment({ userId, invoiceId, kind: 'CHEQUE', amount, chequeNo: `CHQ-59-${++seq}`, dueDateJalali: '1405/10/04' })

test('remaining 50,000 and an 80,000 cheque ⇒ «30,000 more»; a 40,000 cheque ⇒ no warning; a second 40,000 next to one in progress ⇒ a warning that names it (owner device test)', () => {
  assert.equal(chequeOverText(80000, 50000, 0), 'مبلغ چک ۸۰٬۰۰۰ ریال، ۳۰٬۰۰۰ ریال از ماندهٔ ۵۰٬۰۰۰ بیشتر است.')
  assert.equal(chequeOverText(40000, 50000, 0), null)
  assert.equal(chequeOverText(50000, 50000, 0), null, 'exactly the remaining is fine')
  assert.equal(chequeOverText(40000, 50000, 40000),
    'مبلغ چک ۴۰٬۰۰۰ ریال، ۳۰٬۰۰۰ ریال بیشتر از ماندهٔ آزاد ۱۰٬۰۰۰ ریال است؛ از ماندهٔ ۵۰٬۰۰۰ ریال، ۴۰٬۰۰۰ ریال در چک‌های در جریان است.')
  assert.equal(chequeOverText(10000, 50000, 40000), null)
  assert.equal(chequeOverText(1, 50000, 60000)?.startsWith('مبلغ چک ۱ ریال، ۱ ریال بیشتر از ماندهٔ آزاد ۰ ریال'), true, 'pending cheques above the remaining leave nothing free')
})

test('«yes, save» is today\'s save: the server still takes the larger cheque; cash above the remaining is refused as today', async () => {
  const id = await invoice()
  const r = await cheque(id, 80000)
  assert.ok(r, 'the 80,000 cheque is saved as today (no block, no password)')
  assert.equal(Number(seed.one('SELECT COUNT(*) AS n FROM "Payment" WHERE invoiceId = ? AND kind = ?', id, 'CHEQUE').n), 1)
  const id2 = await invoice()
  await assert.rejects(salesService.addPayment({ userId, invoiceId: id2, kind: 'CASH', methodId: cash, destination: 'CASH', amount: 80000 }),
    (e) => /بیشتر|اضافه/.test(String(e?.message)) || assert.fail(String(e?.message)), 'cash above the remaining stays refused')
})

test('the window: the check runs before any save, the two buttons, and the warning goes away when the amount or kind changes; one modal for both pages', () => {
  assert.match(modal, /const addPayment = async \(req: OverpayRequest = \{\}, chequeOverOk = false\) => \{\n\s+if \(busy\) return\n\s+const value = [^\n]*\n\s+if \(value <= 0\)[^\n]*\n\s+\/\/ دفتر آزمون ۴-۵۹[^\n]*\n\s+const over = kind === 'CHEQUE' && !chequeOverOk \? chequeOverText\(value, view\?\.remaining \?\? 0, view\?\.pendingChequeTotal \?\? 0\) : null\n\s+setChequeOver\(over\)\n\s+if \(over\) return\n/)
  assert.match(modal, /onClick=\{\(\) => void addPayment\(\{\}, true\)\} disabled=\{busy\}>بله، ثبت کن<\/button>/)
  assert.match(modal, /onClick=\{\(\) => setChequeOver\(null\)\} disabled=\{busy\}>اصلاح مبلغ<\/button>/)
  assert.match(modal, /useEffect\(\(\) => setChequeOver\(null\), \[amount, kind\]\)/)
  assert.doesNotMatch(modal, /managerPassword[^\n]*chequeOver|chequeOver[^\n]*managerPassword/, 'no password')
  for (const page of ['src/renderer/src/pages/SalesReports.tsx', 'src/renderer/src/pages/SalesInvoice.tsx'])
    assert.match(readFileSync(join(ROOT, page), 'utf8'), /<InvoicePaymentsModal\b/, `${page} uses the same window`)
})
