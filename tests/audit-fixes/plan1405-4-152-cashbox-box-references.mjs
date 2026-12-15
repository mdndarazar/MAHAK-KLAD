/**
 * طرح صندوق فرعی — عدد مرجع هر صندوق با همان فرمول رسمی و فیلتر مبدأ (سرویس‌های واقعی).
 *
 *  الف) فروش نقد اصلی ۹۰۰، فروش نقد صندوق ۱ ۵۰۰، فروش نقد ۶۰۰ + کارت ۳۰۰ در صندوق ۲.
 *  ب) برگشت نقدی فروش اصلی ۹۰۰ در صندوق ۲ (برگشت متقاطع): از کشوی ۲ می‌رود، نه اصلی.
 *  ج) برگشت نقدی فروش صندوق ۱ (۵۰۰) در صندوق ۳: کشوی ۳ منفی می‌شود؛ ثبت و هشدار، بدون خطا.
 *  د) مرجع‌ها: اصلی ۹۰۰، ۱ = ۵۰۰، ۲ = ۰ (۶۰۰−۹۰۰+۳۰۰)، ۳ = −۵۰۰؛ جمع = ۹۰۰.
 *  هـ) جمع صندوق‌ها = مرجع رسمی کل (۹۰۰ = ۲٬۰۰۰ − ۱٬۴۰۰ + ۳۰۰ کارت − ۰)؛ balanced.
 *  و) عدد رسمی کل بدون box همان است که قبلاً بود.
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-152-cashbox-box-references.mjs
 */
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-152-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
process.env.HARNESS_SAFE_STORAGE = '1'
process.env.TZ = 'Asia/Tehran'

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { cashboxService } = await import('../../src/main/services/CashboxService.ts')
const { runWithTerminalNumber } = await import('../../src/main/services/locks/callContext.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const sql = db.$harness.db
const seed = makeSeeder(db)
const userId = seed.user('box refs')
const today = toJalaliDate(new Date())
const shiftId = seed.insert('Shift', { name: 'box', number: 1, dayJalali: today, openedAt: Date.now() - 3_600_000, userId })
const cash = seed.insert('PaymentMethod', { key: 'BOX-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'BOX-CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
const categoryId = seed.category('box refs')
let seq = 0
const prices = new Map()
function variant(price) {
  const name = `کالای صندوق ${++seq}`
  const productId = seed.product(name, categoryId)
  const id = seed.variant(productId, name)
  sql.prepare('UPDATE "ProductVariant" SET stock=30,salePrice=? WHERE id=?').run(price, id)
  prices.set(id, price)
  return id
}
const a = variant(900_000) // فروش اصلی
const c = variant(500_000) // فروش صندوق ۱
const d = variant(600_000) // فروش نقد صندوق ۲
const e = variant(300_000) // فروش کارت صندوق ۲

const sale = (terminal, lines, payments) => {
  const run = () => salesService.create({
    userId,
    shiftId,
    lines: lines.map((id) => ({ variantId: id, qty: 1, unitPrice: prices.get(id), discount: 0, tax: 0 })),
    payments
  })
  return terminal ? runWithTerminalNumber(terminal, run) : run()
}
const itemOf = (invoiceId) => sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE "invoiceId"=?').get(invoiceId)
const range = { fromJalali: today, toJalali: today }
const row = (rows, box) => rows.find((r) => r.box === box)

let invA, invC, boxRows

before(async () => {
  invA = await sale(null, [a], [{ methodId: cash, amount: 900_000, destination: 'CASH' }])
  invC = await sale(1, [c], [{ methodId: cash, amount: 500_000, destination: 'CASH' }])
  await sale(2, [d], [{ methodId: cash, amount: 600_000, destination: 'CASH' }])
  await sale(2, [e], [{ methodId: card, amount: 300_000, destination: 'CARD' }])
  // ب) برگشت نقدی متقاطع: فروش اصلی، در صندوق ۲
  await runWithTerminalNumber(2, () => salesService.createReturn({
    userId, shiftId, invoiceId: invA.id, full: true,
    lines: [{ saleItemId: Number(itemOf(invA.id).id), qty: 1 }],
    refundDecision: 'METHOD', refundMethod: 'CASH', refundAmount: 900_000
  }))
  // ج) برگشت نقدی فروش صندوق ۱، در صندوق ۳ (منفی)
  await runWithTerminalNumber(3, () => salesService.createReturn({
    userId, shiftId, invoiceId: invC.id, full: true,
    lines: [{ saleItemId: Number(itemOf(invC.id).id), qty: 1 }],
    refundDecision: 'METHOD', refundMethod: 'CASH', refundAmount: 500_000
  }))
  boxRows = await cashboxService.boxReferences(range)
})

test('د) مرجع هر صندوق با فیلتر مبدأ: اصلی ۹۰۰، ۱=۵۰۰، ۲=۰، ۳=−۵۰۰', () => {
  assert.equal(row(boxRows.rows, 'MAIN').total, 900_000)
  assert.equal(row(boxRows.rows, 1).total, 500_000)
  assert.equal(row(boxRows.rows, 2).total, 0, 'برگشت متقاطع از کشوی صندوق ۲ رفته، نه اصلی')
  assert.equal(row(boxRows.rows, 3).total, -500_000)
  assert.equal(row(boxRows.rows, 3).negative, true)
  assert.ok(row(boxRows.rows, 3).warning, 'عدد منفی هشدار دارد')
})

test('ب) برگشت متقاطع: کشوی صندوق ۲ نقد ۶۰۰ − ۹۰۰ = −۳۰۰ و کارت ۳۰۰', () => {
  const r2 = row(boxRows.rows, 2)
  assert.equal(r2.cash, -300_000)
  assert.equal(r2.card, 300_000)
  assert.equal(r2.cardRefunds, 0)
})

test('هـ) جمع صندوق‌ها = عدد رسمی کل و balanced', async () => {
  const official = await cashboxService.expectedPhysicalTotal(range)
  assert.equal(official.total, 900_000)
  assert.equal(boxRows.total, official.total)
  assert.equal(boxRows.attributed, official.total)
  assert.equal(boxRows.unattributed, 0)
  assert.equal(boxRows.balanced, true)
  assert.deepEqual(boxRows.warnings, [])
})

test('و) عدد کل بدون box همان مرجع رسمی است (بدون تغییر منطق)', async () => {
  const official = await cashboxService.expectedPhysicalTotal(range)
  assert.equal(official.cash, 600_000, 'نقد رسمی = ۲٬۰۰۰ − ۹۰۰ − ۵۰۰ = ۶۰۰')
  assert.equal(official.card, 300_000)
  assert.equal(official.cardRefunds, 0)
})
