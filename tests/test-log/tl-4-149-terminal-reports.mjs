/**
 * دفتر آزمون ۴-۱۴۹ — «گزارش صندوق‌ها» (بخش ۷-۶ سند طرح).
 *
 * سه فاکتورِ امروز: دو تا برچسبِ صندوق (از طریق همان AuditLog که dispatch
 * می‌نویسد) و یکی بدون برچسب (صندوق اصلی).
 *  • بدون فیلد ⇒ «همه کنار هم» = گزارشات فروش (بدون هیچ تغییری)؛
 *  • `terminalScope: 1/2` ⇒ فقط همان صندوق؛  • `'MAIN'` ⇒ فقط بدون برچسب؛
 *  • جمعِ سه سبد = سبدِ «همه کنار هم» (قرارداد ۷-۶)؛
 *  • `summary` همراهِ ردیفهاست (از reportRows می‌آید).
 * دقت برچسب: سطر «صندوق: ۱۲» (به ترتیبِ یکان و دهگان) نباید به صندوق ۱ یا ۱۲
 * بیفتد؛ برچسبِ روی سندِ برگشت هم فاکتور نمی‌شمارد.
 *
 *     node --import ./test/harness/register.mjs tests/test-log/tl-4-149-terminal-reports.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.TZ = 'Asia/Tehran'
process.env.HARNESS_DIR = mkdtempSync(join(tmpdir(), 'mahak-tl4149-'))
process.env.HARNESS_DB = join(process.env.HARNESS_DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('@shared/jalali')

const db = harnessClient()
const seed = makeSeeder(db)
const now = Date.now()
const today = toJalaliDate(new Date())
const U = seed.user('فروشنده')
const S = seed.insert('Shift', {
  name: 'صبح',
  number: 1,
  dayJalali: today,
  openedAt: now - 3_600_000,
  userId: U
})
// «امروز»ِ گزارش = بازهٔ شمسیِ همین روز؛ نیمه‌شبِ تهران `now − ۳۰ دقیقه` ممکن
// است بیفتد دیروز ⇒ همیشه حداقل یک دقیقه بعد از آغاز همین روز.
const { jalaliStartOfDay } = await import('@shared/jalali')
const issuedInToday = Math.max(now - 1_800_000, jalaliStartOfDay(today).getTime() + 60_000)
const invoice = (receiptNo) =>
  seed.insert('SaleInvoice', {
    grandTotal: 100_000,
    goodsTotal: 100_000,
    paidTotal: 100_000,
    status: 'SETTLED',
    receiptNo,
    shiftId: S,
    userId: U,
    issuedAt: issuedInToday,
    issuedAtJalali: today
  })

const i1 = invoice(7101) // صندوق ۱
const i2 = invoice(7102) // صندوق ۲
const i3 = invoice(7103) // صندوق اصلی (بدون برچسب)
const label = (entity, entityId, note) =>
  seed.insert('AuditLog', {
    at: now - 1_700_000,
    userId: null,
    action: 'SALE_CREATE',
    entity,
    entityId,
    note
  })
label('SaleInvoice', i1, 'درج فاکتور\nصندوق: 1')
label('SaleInvoice', i2, 'درج فاکتور\nصندوق: 2')
// نویزها: سندِ برگشت (فاکتور نیست) و سطرِ دهگان/یکانِ قاطی‌شدنی.
label('SaleReturn', 900, 'برگشت\nصندوق: 1')
label('SaleInvoice', i2, 'یادداشتِ حاشیه‌ای: صندوق: 12 در متن آمده ولی خطِ ثابت نیست')
seed.insert('AuditLog', {
  at: now - 1_600_000,
  userId: null,
  action: 'SALE_CREATE',
  entity: 'SaleInvoice',
  entityId: null,
  note: 'بدون سند\nصندوق: 1'
})

const scopeRows = async (terminalScope) => {
  const rep = await salesService.reportRows({ fromJalali: today, toJalali: today, terminalScope })
  return (rep.rows ?? []).map((r) => r.receiptNo).sort((a, b) => a - b)
}

await test('۴-۱۴۹ · بدون فیلد = گزارشات فروش (همه کنار هم، بدون تغییر)', async () => {
  assert.deepEqual(await scopeRows(undefined), [7101, 7102, 7103])
  assert.deepEqual(await scopeRows(null), [7101, 7102, 7103])
})

await test('۴-۱۴۹ · هر صندوق و صندوق اصلی از خودشانند', async () => {
  assert.deepEqual(await scopeRows(1), [7101])
  assert.deepEqual(await scopeRows(2), [7102])
  assert.deepEqual(await scopeRows('MAIN'), [7103])
})

await test('۴-۱۴۹ · جمع سه سبد = «همه کنار هم» (۷-۶)', async () => {
  const all = await scopeRows(undefined)
  const parts = [...(await scopeRows(1)), ...(await scopeRows(2)), ...(await scopeRows('MAIN'))].sort(
    (a, b) => a - b
  )
  assert.deepEqual(parts, all)
  const sumAll = (await salesService.summary({ fromJalali: today, toJalali: today })).count
  const sumParts = (
    await Promise.all([
      salesService.summary({ fromJalali: today, toJalali: today, terminalScope: 1 }),
      salesService.summary({ fromJalali: today, toJalali: today, terminalScope: 2 }),
      salesService.summary({ fromJalali: today, toJalali: today, terminalScope: 'MAIN' })
    ])
  ).reduce((n, r) => n + r.count, 0)
  assert.equal(sumParts, sumAll, 'جمع «گزارش صندوق‌ها» برابرِ گزارشات فروش')
})

await test('۴-۱۴۹ · برچسبِ سندِ برگشت و سطرِ درون‌متنی فاکتور نمی‌شمارند', async () => {
  // i2 فقط یک بار می‌آید (سطر «صندوق: 12» اثری ندارد) و سندِ برگشت که
  // entityId=900 است در هیچ سبدی نیست — با تستهای بالا پوشیده میشود:
  const two = await scopeRows(2)
  assert.deepEqual(two, [7102])
  const one = await scopeRows(1)
  assert.deepEqual(one, [7101], 'سطر «صندوق: 12» به صندوق ۱ نیفتاد')
})
