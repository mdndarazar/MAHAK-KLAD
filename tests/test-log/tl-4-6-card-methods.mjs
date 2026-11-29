/**
 * دفتر آزمون ۴-۶ (کامیت ۱) — «سپه» و «ملی» = کارت‌خوان: دو روش تازهٔ پرداخت با نوع «کارت» در `seed.ts` (راه الف).
 *
 *  - نام‌ها و جای دکمه همان («سپه» ۳، «ملی» ۴)؛ نوع «کارت»، پس مقصد هر پرداخت تازه «کارت» است.
 *  - نمونهٔ مالک: صندوق با ۰، دو فروش ۳۶٬۰۰۰٬۰۰۰ ریالی با «سپه» ⇐ کادر «کارت‌خوان» F9 و گردش عدد مرجع صندوق ۷۲٬۰۰۰٬۰۰۰؛
 *    شمارش ۷۰٬۰۰۰٬۰۰۰ ⇐ ۲٬۰۰۰٬۰۰۰ ریال کسری — دقیقاً مثل «کارت». فروش با «سپه» قدیمی (نوع «سایر») همان امروز می‌ماند.
 *  - در «نقد + کارت» هم «سپه» و «ملی» روش کارت‌اند. منطق دسته‌بندی پرداخت و صندوق دست نخورده است.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-6-card-methods.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-6-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { seed: appSeed } = await import('../../src/main/db/seed.ts')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { physicalMovementForCustodyShift } = await import('../../src/main/services/CustodyAggregateService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
await appSeed()
const userId = seed.user('فروشنده ۴-۶')
const cat = seed.category('پوشاک ۴-۶')
const method = (key) => seed.one('SELECT id, key, label, kind, isActive, sortOrder FROM "PaymentMethod" WHERE key = ?', key)
let shiftNo = 0
const openShift = () => seed.insert('Shift', { name: `شیفت ۴-۶ ${++shiftNo}`, number: shiftNo, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const item = (price) => {
  const id = seed.variant(seed.product(`کالای ${price}`, cat), `کالای ${price}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ? WHERE id = ?').run(price, id)
  return { id, price }
}
const sell = (shiftId, v, payments, extra = {}) =>
  salesService.create({ userId, shiftId, lines: [{ variantId: v.id, qty: 1, unitPrice: v.price, discount: 0, tax: 0 }], payments, ...extra })
const destinations = (invoiceId) => seed.rows('SELECT destination FROM "Payment" WHERE invoiceId = ? ORDER BY id', invoiceId).map((r) => r.destination)

test('the seed adds «سپه» and «ملی» as card methods, with the same names and button places', async () => {
  for (const [key, label, order] of [['SEPAH_CARD', 'سپه', 3], ['MELLI_CARD', 'ملی', 4]]) {
    const m = method(key)
    assert.deepEqual([m.label, m.kind, Number(m.isActive), Number(m.sortOrder)], [label, 'CARD', 1, order], key)
  }
  assert.deepEqual([method('CARD').kind, method('SEPAH').kind, method('MELLI').kind], ['CARD', 'CUSTOM', 'CUSTOM'], 'the old two keep their kind and their past payments')
  // کامیت ۲: نصب تازه (و صفر کردن، که پایگاه تازه می‌سازد و seed را دوباره اجرا می‌کند) دو روش قدیمی را غیرفعال می‌سازد
  assert.deepEqual([Number(method('SEPAH').isActive), Number(method('MELLI').isActive)], [0, 0], 'a fresh install creates the old two inactive')
  assert.deepEqual(seed.rows('SELECT label, kind FROM "PaymentMethod" WHERE isActive = 1 ORDER BY sortOrder, id').map((m) => `${m.label}:${m.kind}`),
    ['نقدی:CASH', 'کارت:CARD', 'سپه:CARD', 'ملی:CARD', 'اعتباری:CREDIT'], 'one «سپه» and one «ملی» on the buttons')
  // ردیف تازهٔ «سپه»/«ملی» قدیمی، حتی وقتی گام یک‌باره دیگر اجرا نمی‌شود (نشانه هست)، غیرفعال ساخته می‌شود
  sql.prepare('DELETE FROM "PaymentMethod" WHERE key IN (?, ?)').run('SEPAH', 'MELLI')
  await appSeed()
  assert.deepEqual([Number(method('SEPAH').isActive), Number(method('MELLI').isActive), method('SEPAH').kind], [0, 0, 'CUSTOM'])
})

test('the owner sample: drawer opened with 0, two 36,000,000 sales with «سپه» ⇒ card box and drawer reference 72,000,000; a count of 70,000,000 is 2,000,000 short — exactly as «کارت» (owner device test)', async () => {
  const result = {}
  for (const key of ['SEPAH_CARD', 'CARD', 'SEPAH']) {
    const shiftId = openShift()
    for (let i = 0; i < 2; i++) {
      const inv = await sell(shiftId, item(36_000_000), [{ methodId: Number(method(key).id), amount: 36_000_000 }])
      if (i === 0) result[`${key}:destination`] = destinations(Number(inv.id))
    }
    const totals = (await salesService.reportRows({ shiftId })).totals
    const movement = await physicalMovementForCustodyShift(shiftId)
    result[key] = { card: Number(totals.cardTotal), movement, difference: 70_000_000 - (0 + movement) }
  }
  assert.deepEqual(result.SEPAH_CARD, { card: 72_000_000, movement: 72_000_000, difference: -2_000_000 })
  assert.deepEqual(result.SEPAH_CARD, result.CARD, '«سپه» is the card reader')
  assert.deepEqual(result['SEPAH_CARD:destination'], ['CARD'])
  assert.deepEqual(result.SEPAH, { card: 0, movement: 0, difference: 70_000_000 }, 'a sale with the old «سپه» (kind «other») stays as it is today')
})

test('«ملی» too, and both are the card leg of «cash + card»', async () => {
  const shiftId = openShift()
  const one = await sell(shiftId, item(10_000_000), [{ methodId: Number(method('MELLI_CARD').id), amount: 10_000_000 }])
  assert.deepEqual(destinations(Number(one.id)), ['CARD'])
  const cash = Number(method('CASH').id)
  for (const key of ['SEPAH_CARD', 'MELLI_CARD']) {
    const inv = await sell(shiftId, item(5_000_000), [
      { methodId: cash, amount: 2_000_000, destination: 'CASH' },
      { methodId: Number(method(key).id), amount: 3_000_000, destination: 'CARD' }
    ], { splitPayment: true })
    assert.deepEqual(destinations(Number(inv.id)), ['CASH', 'CARD'], key)
  }
  const totals = (await salesService.reportRows({ shiftId })).totals
  assert.deepEqual([Number(totals.cardTotal), Number(totals.cashTotal)], [16_000_000, 4_000_000])
})

test('the seed stays idempotent: a second start changes nothing', async () => {
  const before = seed.rows('SELECT key, label, kind, isActive, sortOrder FROM "PaymentMethod" ORDER BY key')
  await appSeed()
  assert.deepEqual(seed.rows('SELECT key, label, kind, isActive, sortOrder FROM "PaymentMethod" ORDER BY key'), before)
})
