/**
 * دفتر آزمون ۴-۱۴۹ — قیدِ «گزارش صندوق‌ها» روی تب «برگشت از فروش» و «تعویض کالا».
 *
 * پیش از این فقط تب سرجمع/جزئیات `terminalScope` را اعمال میکرد؛ تب برگشت/تعویض
 * دامنهٔ مشترکشان (`returnReportScopeWhere`) بیبهازهٔ قید بود و دکمههای بالای
 * صفحه روی آنها اثری نداشت. این تست قرارداد تازه را قفل میکند:
 *
 *   • بدون فیلد/null ⇐ مو‌به‌مو رفتار قبلی («همه کنار هم» — اعدادِ عدد آبی و
 *     عدد مرجعِ حالت پیشفرض دستنخورده میمانند)؛
 *   • هر صندوق و «صندوق اصلی» از فاکتورهای خودشانند (از روی برچسب AuditLog)؛
 *   • جمع سه سبد = «همه کنار هم»؛
 *   • **بیبازهٔ تاریخ**: برچسبِ فاکتورِ دیروز با برگشتِ امروز در سبدِ همان
 *     صندوق میماند (بازهٔ اینجا روی تاریخِ برگشت است؛ تحمیلِ آن فاکتورِ
 *     قدیمی را گم میکرد)؛
 *   • همین قرارداد برای `exchangeList` (تب تعویض).
 *
 *     node --import ./test/harness/register.mjs tests/test-log/tl-4-149-terminal-returns-scope.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.TZ = 'Asia/Tehran'
process.env.HARNESS_DIR = mkdtempSync(join(tmpdir(), 'mahak-tl4149r-'))
process.env.HARNESS_DB = join(process.env.HARNESS_DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('@shared/jalali')

const db = harnessClient()
const seed = makeSeeder(db)
const now = Date.now()
const today = toJalaliDate(new Date())
const yesterday = toJalaliDate(new Date(now - 86_400_000))
const U = seed.user('فروشنده')
const S = seed.insert('Shift', {
  name: 'صبح',
  number: 1,
  dayJalali: today,
  openedAt: now - 3_600_000,
  userId: U
})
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

const i1 = invoice(8101) // صندوق ۱
const i2 = invoice(8102) // صندوق ۲
const i3 = invoice(8103) // صندوق اصلی (بدون برچسب)

// برچسب i1 عمداً «دیروز» ثبت میشود تا ثابت شود قید صندوق به بازهٔ تاریخِ
// برگشت تحمیل نمیشود (فاکتورِ دیروز + برگشتِ امروز = در سبدِ صندوق ۱).
const label = (entityId, note, at) =>
  seed.insert('AuditLog', {
    at,
    userId: null,
    action: 'SALE_CREATE',
    entity: 'SaleInvoice',
    entityId,
    note
  })
label(i1, 'درج فاکتور\nصندوق: 1', now - 25 * 3600 * 1000)
label(i2, 'درج فاکتور\nصندوق: 2', now - 1_700_000)

// برگشتهای امروز (همه با بازهٔ پیشفرض «فقط امروز»)
const r1 = seed.insert('SaleReturn', { invoiceId: i1, kind: 'RETURN', total: 100_000, returnedAtJalali: today })
const r2 = seed.insert('SaleReturn', { invoiceId: i2, kind: 'RETURN', total: 200_000, returnedAtJalali: today })
const r3 = seed.insert('SaleReturn', { invoiceId: i3, kind: 'RETURN', total: 300_000, returnedAtJalali: today })
// تعویضهای امروز (تب تعویض همان دامنهٔ مشترک را دارد)
const x1 = seed.insert('SaleReturn', { invoiceId: i1, kind: 'EXCHANGE', total: 400_000, returnedAtJalali: today })
const x2 = seed.insert('SaleReturn', { invoiceId: i2, kind: 'EXCHANGE', total: 500_000, returnedAtJalali: today })

const scopeReturns = async (terminalScope) => {
  const rows = await salesService.returnList({ terminalScope })
  return [...rows].map((r) => r.id).sort((a, b) => a - b)
}
const scopeExchanges = async (terminalScope) => {
  const res = await salesService.exchangeList({ terminalScope })
  return (res.rows ?? []).map((r) => r.returnId).sort((a, b) => a - b)
}

await test('۴-۱۴۹/برگشت · بدون فیلد = رفتار قبلی (همه کنار هم، دستنخورده)', async () => {
  const all = [r1, r2, r3].sort((a, b) => a - b)
  assert.deepEqual(await scopeReturns(undefined), all)
  assert.deepEqual(await scopeReturns(null), all)
})

await test('۴-۱۴۹/برگشت · هر صندوق و صندوق اصلی از فاکتورهای خودشانند', async () => {
  assert.deepEqual(await scopeReturns(1), [r1])
  assert.deepEqual(await scopeReturns(2), [r2])
  assert.deepEqual(await scopeReturns('MAIN'), [r3])
})

await test('۴-۱۴۹/برگشت · جمع سه سبد = «همه کنار هم» (۷-۶)', async () => {
  const all = await scopeReturns(undefined)
  const parts = [...(await scopeReturns(1)), ...(await scopeReturns(2)), ...(await scopeReturns('MAIN'))].sort(
    (a, b) => a - b
  )
  assert.deepEqual(parts, all)
})

await test('۴-۱۴۹/برگشت · برچسبِ دیروز + برگشتِ امروز در سبدِ همان صندوق میماند (بیبازه)', async () => {
  // اگر بازهٔ گزارش (امروز) به جمعِ برچسبها تحمیل میشد، برچسبِ دیروزِ i1
  // دیده نمیشد و r1 از سبدِ صندوق ۱ میافتاد.
  assert.deepEqual(await scopeReturns(1), [r1], 'فاکتورِ برچسبِدیروزی نباید از سبدِ صندوق ۱ بیفتد')
  assert.deepEqual(await scopeReturns(2), [r2])
})

await test('۴-۱۴۹/تعویض · همان قرارداد روی تب تعویض', async () => {
  const all = [x1, x2].sort((a, b) => a - b)
  assert.deepEqual(await scopeExchanges(undefined), all)
  assert.deepEqual(await scopeExchanges(null), all)
  assert.deepEqual(await scopeExchanges(1), [x1])
  assert.deepEqual(await scopeExchanges(2), [x2])
  assert.deepEqual(await scopeExchanges('MAIN'), [], 'تعویضِ بدون برچسبی در کار نیست')
  const parts = [...(await scopeExchanges(1)), ...(await scopeExchanges(2)), ...(await scopeExchanges('MAIN'))].sort(
    (a, b) => a - b
  )
  assert.deepEqual(parts, all, 'جمع سه سبد = همه کنار هم')
})

await test('۴-۱۴۹/برگشت · برگشتِ ساده و تعویض با هم قاطی نمیشوند (kind پیشفرض)', async () => {
  // returnList پیشفرض فقط RETURN میآورد؛ با includeExchanges هر دو.
  const plain = await salesService.returnList({ terminalScope: 1 })
  assert.deepEqual([...plain].map((r) => r.id), [r1], 'پیشفرض: فقط برگشت ساده')
  const withEx = await salesService.returnList({ terminalScope: 1, includeExchanges: true })
  assert.deepEqual([...withEx].map((r) => r.id).sort((a, b) => a - b), [r1, x1].sort((a, b) => a - b))
})
