/**
 * دفتر آزمون ۴-۱۰۰ — جدول «دسته‌ها»: مصرف هر دستهٔ تولید گروهی، و کلیک ⇐ فهرست کارت‌های همان دسته.
 *
 *  - `batches()` (اجازهٔ TL-D24) با یک پرسش فقط‌خواندنی روی کارت‌های همان دسته‌ها، از `creditBatchUsage` (`credit.ts`):
 *    کارت و مبلغ مصرف‌شده، مانده، منقضی و «۷ روز تا انقضا».
 *  - خروجی اکسل همان پنج ستون را در آخر دارد (جای ستون‌های قبلی عوض نمی‌شود).
 *  - کلیک روی عنوان دسته ⇐ فهرست با `batchId` و بی بازهٔ تاریخ؛ انتخاب و صفحه با عوض‌شدن دسته پاک می‌شوند.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-100-batch-usage.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-100-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const ui = await import('../../src/shared/creditUi.ts')
const { creditBatchUsage } = await import('../../src/shared/credit.ts')
const { DEFAULT_MANAGER_PASSWORD: PW } = await import('../../src/shared/receipt.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('مدیر ۴-۱۰۰')
const shiftId = seed.insert('Shift', { name: 'شیفت ۴-۱۰۰', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'TL4100-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const cat = seed.category('پوشاک ۴-۱۰۰')
const variantOf = (name, price) => {
  const id = seed.variant(seed.product(name, cat), name)
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ? WHERE id = ?').run(price, id)
  return { id, price }
}
const SHIRT = variantOf('پیراهن ۴-۱۰۰', 300000)
const COAT = variantOf('کت ۴-۱۰۰', 500000)
const DAY = 86_400_000

const bulk = async (count, amountEach, days) => {
  const r = await storeCreditService.bulkIssue({ count, amountEach, days, managerPassword: PW, userId })
  const batchId = Number(r.batchId ?? r.batch?.id)
  return { batchId, cards: seed.rows('SELECT id, code FROM "StoreCredit" WHERE batchId = ? ORDER BY id', batchId).map((x) => ({ id: Number(x.id), code: String(x.code) })) }
}
const spend = (code, v) =>
  salesService.create({ userId, shiftId, lines: [{ variantId: v.id, qty: 1, unitPrice: v.price, discount: 0, tax: 0 }], payments: [], storeCredits: [{ code, requestedAmount: v.price }] })
const usage = (row) => [row.usedCards, row.usedAmount, row.remainingAmount, row.expiredCards, row.expiringSoonCards]
const rowOf = async (batchId) => (await storeCreditService.batches({})).find((b) => b.id === batchId)

test('two purchases with two cards of one batch ⇒ «used: 2» with their amounts, and the remainder of the rest (owner device test)', async () => {
  const { batchId, cards } = await bulk(3, 500000, 60)
  assert.deepEqual(usage(await rowOf(batchId)), [0, 0, 1500000, 0, 0], 'a fresh batch')
  await spend(cards[0].code, SHIRT)
  await spend(cards[1].code, COAT)
  const row = await rowOf(batchId)
  assert.deepEqual(usage(row), [2, 800000, 700000, 0, 0], '200,000 left on the first card + the untouched third; the second is spent')
  assert.deepEqual([row.count, row.amountEach, row.totalAmount], [3, 500000, 1500000], 'the batch columns themselves are as before')
  // خروجی اکسل همان جدول: پنج ستون تازه در آخر و جای ستون‌های قبلی همان
  assert.deepEqual(ui.CREDIT_BATCH_HEADERS.slice(0, 10), ['شناسه دسته', 'عنوان', 'تعداد واقعی', 'مبلغ هر اعتبار', 'جمع مبلغ', 'تاریخ', 'ساعت', 'نوع', 'طول کد رشد کرد؟', 'توضیح'])
  assert.deepEqual(ui.CREDIT_BATCH_HEADERS.slice(10), ['کارت مصرف‌شده', 'مبلغ مصرف‌شده', 'مانده', 'منقضی', '۷ روز تا انقضا'])
  const out = ui.batchRow(row)
  assert.equal(out.length, ui.CREDIT_BATCH_HEADERS.length)
  assert.deepEqual(out.slice(10), [2, 800000, 700000, 0, 0])
  assert.deepEqual(ui.batchRow({ usedCards: 1, usedAmount: 2, remainingAmount: 3, expiredCards: 4, expiringSoonCards: 5 }).slice(10), [1, 2, 3, 4, 5], 'each value under its own header')
  assert.deepEqual(ui.batchRow({ id: 1 }).slice(10), [0, 0, 0, 0, 0], 'an old row without the fields exports zeros')
})

test('expired, about to expire, cancelled and archived cards are counted where they belong', async () => {
  const { batchId, cards } = await bulk(4, 100000, 5)
  assert.deepEqual(usage(await rowOf(batchId)), [0, 0, 400000, 0, 4], 'all four expire within 7 days')
  sql.prepare('UPDATE "StoreCredit" SET expiresAt = ? WHERE id = ?').run(Date.now() - 3 * DAY, cards[0].id)
  assert.deepEqual(usage(await rowOf(batchId)), [0, 0, 300000, 1, 3], 'one expired with its money')
  sql.prepare('UPDATE "StoreCredit" SET status = \'CANCELED\' WHERE id = ?').run(cards[1].id)
  assert.deepEqual(usage(await rowOf(batchId)), [0, 0, 200000, 1, 2], 'a cancelled card has no usable remainder')
  sql.prepare('UPDATE "StoreCredit" SET deletedAt = ? WHERE id = ?').run(Date.now(), cards[2].id)
  assert.deepEqual(usage(await rowOf(batchId)), [0, 0, 100000, 1, 1], 'an archived card is not counted as remaining or expiring')
})

test('creditBatchUsage: per batch, bigint amounts, the 7-day window and a batch without cards', () => {
  const now = Date.UTC(2026, 10, 29, 9, 0, 0)
  const at = (days) => new Date(now + days * DAY)
  const of = creditBatchUsage([
    { batchId: 1, amount: 500000n, usedAmount: 300000n, usedCount: 1, status: 'PARTIALLY_USED', expiresAt: at(30) },
    { batchId: 1, amount: 500000n, usedAmount: 500000n, usedCount: 1, status: 'USED', expiresAt: at(30) },
    { batchId: 2, amount: 100000, usedAmount: 0, usedCount: 0, status: 'ACTIVE', expiresAt: at(3) },
    { batchId: 2, amount: 100000, usedAmount: 0, usedCount: 0, status: 'ACTIVE', expiresAt: at(20) },
    { batchId: 2, amount: 100000, usedAmount: 40000, usedCount: 1, status: 'ACTIVE', expiresAt: at(-2) },
    { batchId: 2, amount: 100000, usedAmount: 0, usedCount: 0, status: 'ACTIVE', expiresAt: null },
    { batchId: 3, amount: 100000, usedAmount: 0, usedCount: 0, status: 'ACTIVE', expiresAt: at(7) },
    { batchId: 3, amount: 100000, usedAmount: 0, usedCount: 0, status: 'ACTIVE', expiresAt: new Date(now + 7 * DAY + 3_600_000) },
    { batchId: null, amount: 999, usedAmount: 999, usedCount: 1, status: 'USED' }
  ], now)
  assert.deepEqual(usage(of(1)), [2, 800000, 200000, 0, 0])
  assert.deepEqual(usage(of(2)), [1, 40000, 300000, 1, 1], 'three usable cards (3 days, 20 days, no expiry); no expiry is never «about to expire»; the expired card keeps its use in «used»')
  assert.deepEqual(usage(of(3)), [0, 0, 200000, 0, 1], 'the window is the list\'s «days left» ≤ 7: exactly 7 days counts, 7 days and an hour (8 days left) does not')
  assert.deepEqual(usage(of(99)), [0, 0, 0, 0, 0])
  const a = of(1); a.usedCards = 77
  assert.equal(of(1).usedCards, 2, 'each call returns a fresh object')
})

test('clicking a batch lists exactly its cards, without the date range; the selection and paging reset with the batch', async () => {
  const { batchId, cards } = await bulk(2, 70000, 60)
  await bulk(2, 70000, 60)
  sql.prepare('UPDATE "StoreCredit" SET issuedAt = ? WHERE batchId = ?').run(Date.now() - 30 * DAY, batchId)
  const today = toJalaliDate(new Date())
  const f = { fromJalali: today, toJalali: today, source: '', status: '', search: '' }
  const plain = ui.creditViewRequest('list', f).payload
  assert.deepEqual(Object.keys(plain).sort(), ['fromJalali', 'take', 'toJalali'], 'without a batch the payload is as before')
  const byBatch = ui.creditViewRequest('list', { ...f, batchId }).payload
  assert.deepEqual(Object.keys(byBatch).sort(), ['batchId', 'take'])
  assert.equal(byBatch.batchId, batchId)
  const listed = await storeCreditService.list(byBatch)
  assert.deepEqual(listed.map((r) => Number(r.id)).sort((x, y) => x - y), cards.map((c) => c.id), 'only this batch, although it was issued a month ago')
  assert.deepEqual((await storeCreditService.list(plain)).filter((r) => Number(r.batchId) === batchId), [], 'the date range alone hides it')
  for (const k of Object.keys(byBatch)) if (k !== 'take') assert.ok(ui.CREDIT_SELECTION_RESET_KEYS.includes(k), `selection resets with ${k}`)
  assert.notEqual(ui.creditSelectionResetSignature({ ...f, batchId }), ui.creditSelectionResetSignature(f))
  assert.notEqual(ui.creditSelectionResetSignature({ ...f, batchId }), ui.creditSelectionResetSignature({ ...f, batchId: batchId + 1 }))
  assert.equal(ui.creditViewRequest('batches', { ...f, batchId }).payload.batchId, undefined, 'the batch list itself ignores it')
})

test('the page: five cells per batch, the title opens its cards, a chip shows and clears the filter', () => {
  const page = readFileSync(new URL('../../src/renderer/src/pages/CreditManagement.tsx', import.meta.url), 'utf8')
  assert.match(page, /onClick=\{\(\) => \{ setBatchFilter\(\{ id: b\.id, title: b\.title \}\); setView\('list'\) \}\}>\n\s+\{b\.title\}/)
  assert.match(page, /<Cell>\{b\.note\}<\/Cell>\n\s+<Cell>\{faDigits\(b\.usedCards \?\? 0\)\}<\/Cell>\n\s+<Cell>\{money\(b\.usedAmount \?\? 0\)\}<\/Cell>\n\s+<Cell>\{money\(b\.remainingAmount \?\? 0\)\}<\/Cell>\n\s+<Cell>\{faDigits\(b\.expiredCards \?\? 0\)\}<\/Cell>\n\s+<Cell>\{faDigits\(b\.expiringSoonCards \?\? 0\)\}<\/Cell>/)
  assert.match(page, /\{batchFilter && \(\n\s+<span className="kbd[^"]*">\n\s+فقط کارت‌های دستهٔ #\{faDigits\(batchFilter\.id\)\}[^\n]*\n\s+<button className="[^"]*" onClick=\{\(\) => setBatchFilter\(null\)\}>/)
  assert.match(page, /const listSignature = creditSelectionResetSignature\(\{[^}]*batchId: batchFilter\?\.id \}\)/)
  assert.match(page, /const selectionKey = creditSelectionResetSignature\(\{[^}]*batchId: batchFilter\?\.id\n\s+\}\)/)
  assert.match(page, /batchId: batchFilter\?\.id \?\? null,\n\s+skip: view === 'batches'/)
  assert.match(page, /\}, \[view, from, to, search, source, status, onlyEligible, batchSkip, listSkip, batchFilter\]\)/)
})
