/**
 * دفتر آزمون ۴-۱۰۱ — رسید فروش: ماندهٔ کارت و برچسب «بارکد اعتبار».
 *
 *  - رسید فروشی که با کارت پرداخت شده و کارت پس از همین خرید مانده دارد: «ماندهٔ کارت شما: ۲۰۰٬۰۰۰ ریال · معتبر تا ۵ بهمن ۱۴۰۵»؛ کد هرگز.
 *  - برچسب پرداخت روی رسید «بارکد اعتبار»؛ نام روش پرداخت در پایگاه داده («بارکد اعتبار خرید بعدی») همان.
 *  - مانده از snapshot همان مصرف می‌آید و با قاعدهٔ `statusAfterRedeem`: کارت سوخته یا آخرین دفعه ⇐ بی سطر؛ چاپ دوباره همان عدد.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-101-receipt-card-remaining.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-101-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
register('../audit-fixes/support/s129-hooks.mjs', import.meta.url)

await import('../audit-fixes/support/s129-electron-mock.mjs')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { printService } = await import('../../src/main/services/PrintService.ts')
const { DEFAULT_MANAGER_PASSWORD: PW } = await import('../../src/shared/receipt.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('فروشنده ۴-۱۰۱')
const shiftId = seed.insert('Shift', { name: 'شیفت ۴-۱۰۱', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'TL4101-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const cat = seed.category('پوشاک ۴-۱۰۱')
const variantOf = (name, price) => {
  const id = seed.variant(seed.product(name, cat), name)
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ? WHERE id = ?').run(price, id)
  return { id, price }
}
const SHIRT = variantOf('پیراهن ۴-۱۰۱', 300000)
const SMALL = variantOf('جوراب ۴-۱۰۱', 50000)
const MUG = variantOf('ماگ ۴-۱۰۱', 100000)

const issue = async (amount, extra = {}) => {
  const safe = await storeCreditService.issueManual({ amount, multiUse: false, carryRemainder: true, days: 60, userId, managerPassword: PW, ...extra })
  return { id: safe.id, code: String(seed.one('SELECT code FROM "StoreCredit" WHERE id=?', safe.id).code) }
}
const sell = async (code, v, credit = v.price) => {
  const sale = await salesService.create({
    userId, shiftId,
    lines: [{ variantId: v.id, qty: 1, unitPrice: v.price, discount: 0, tax: 0 }],
    payments: v.price - credit > 0 ? [{ methodId: cash, amount: v.price - credit }] : [],
    storeCredits: [{ code, requestedAmount: credit }]
  })
  return Number(sale.id)
}
/** همان استخراج سطرهای ابزار اعتبار خرید (`htmlLines`). */
const lines = (html) =>
  html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<br\s*\/?>/g, '\n').replace(/<\/(div|h1|tr|p|section)>/g, '\n')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').split('\n').map((x) => x.trim()).filter(Boolean)
const receipt = async (invoiceId) => { const html = await printService.invoiceHtml(invoiceId); return { html, lines: lines(html) } }
const rest = (ls) => ls.filter((l) => l.startsWith('ماندهٔ کارت شما'))
const MONTH = /^ماندهٔ کارت شما: ([۰-۹٬]+) ریال · معتبر تا [۰-۹]{1,2} (فروردین|اردیبهشت|خرداد|تیر|مرداد|شهریور|مهر|آبان|آذر|دی|بهمن|اسفند) [۰-۹]{4}$/

test('a 500,000 card spends 300,000: the receipt says «remaining on your card: 200,000 · valid until …», labels it «بارکد اعتبار», and never prints the code (owner device test)', async () => {
  const c = await issue(500000)
  const r = await receipt(await sell(c.code, SHIRT))
  assert.ok(r.lines.includes('نحوه پرداخت : بارکد اعتبار : ۳۰۰٬۰۰۰ ریال'), r.lines.filter((l) => l.includes('پرداخت')).join(' | '))
  const [line] = rest(r.lines)
  assert.match(line ?? '', MONTH)
  assert.equal(line.match(MONTH)[1], '۲۰۰٬۰۰۰')
  assert.ok(!r.html.includes(c.code), 'the live code is never on the receipt')
  assert.ok(!r.lines.some((l) => l.includes('بارکد اعتبار خرید بعدی')), 'the long method name no longer suggests a new barcode')
  assert.equal(seed.one('SELECT label FROM "PaymentMethod" WHERE key = ?', 'STORE_CREDIT').label, 'بارکد اعتبار خرید بعدی', 'the method name in the database is unchanged')
})

test('cash + a card that is spent to zero: both labels, no remaining line', async () => {
  const c = await issue(100000)
  const r = await receipt(await sell(c.code, SHIRT, 100000))
  const pay = r.lines.find((l) => l.startsWith('نحوه پرداخت'))
  assert.ok(pay.includes('نقدی : ۲۰۰٬۰۰۰ ریال') && pay.includes('بارکد اعتبار : ۱۰۰٬۰۰۰ ریال'), pay)
  assert.deepEqual(rest(r.lines), [])
})

test('nothing usable stays on the card ⇒ no line: «remainder burns» off, and the last of 3 uses; the first of 3 uses has one', async () => {
  const burn = await issue(500000, { carryRemainder: false })
  assert.deepEqual(rest((await receipt(await sell(burn.code, SHIRT))).lines), [], 'the 200,000 burned with the use')
  const three = await issue(300000, { multiUse: true, maxUses: 3 })
  const first = rest((await receipt(await sell(three.code, SMALL))).lines)
  assert.equal(first.length, 1)
  assert.equal(first[0].match(MONTH)?.[1], '۲۵۰٬۰۰۰')
  await sell(three.code, SMALL)
  assert.deepEqual(rest((await receipt(await sell(three.code, SMALL))).lines), [], 'the third use closes the card with 150,000 on it')
})

test('a reprint keeps the amount of its own sale; a card without expiry has no date; a reversed use has no line', async () => {
  const c = await issue(500000, { days: null })
  const first = await sell(c.code, SHIRT)
  const second = await sell(c.code, MUG)
  assert.deepEqual(rest((await receipt(first)).lines), ['ماندهٔ کارت شما: ۲۰۰٬۰۰۰ ریال'], 'the first receipt reprinted after the second sale')
  assert.deepEqual(rest((await receipt(second)).lines), ['ماندهٔ کارت شما: ۱۰۰٬۰۰۰ ریال'])
  sql.prepare('UPDATE "StoreCreditRedemption" SET reversedAt = ? WHERE invoiceId = ?').run(Date.now(), second)
  assert.deepEqual(rest((await receipt(second)).lines), [], 'a use that was reversed tells nothing about the card')
})
