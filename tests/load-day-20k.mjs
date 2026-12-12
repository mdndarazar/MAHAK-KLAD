/**
 * ===========================================================================
 * بار · سطح ۳ — «یک روزِ شلوغِ فروشگاهِ بزرگ»: ۲۰٬۰۰۰ کالا · ۲٬۰۰۰ فاکتور
 *
 *  هیچ کدی تغییر نمیکند. هدف: دو قاتلِ فروشگاهِ شلوغ را اندازه بگیریم:
 *   ۱) کندیِ انباشته (O(n²)): میانگینِ زمانِ ۲۰۰ فاکتورِ اول در برابر ۲۰۰ فاکتورِ آخر
 *   ۲) بادشدنِ حافظه: نمونهبرداریِ RSS در طولِ روز
 *  به‌علاوه: گزارشِ فروش و گزارشِ سود روی دیتای بزرگ، و صفر خطای سیاست
 *  در یک روزِ کاریِ تمیز (نسیه/چک/برگشت/تعویض در همان نسبتهای واقعی).
 *
 *  حدِ صداقت: تک-پروسه، SQLite تک-نویسنده (همان مدلِ تولیدِ محلی)؛
 *  بارِ شبکه/سختافزارِ صندوق واقعی اینجا نیست.
 *
 *     node --import ./test/harness/register.mjs tests/load-day-20k.mjs
 * ===========================================================================
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-load-day-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../test/harness/seed.mjs')
const { salesService, saleWhere } = await import('../src/main/services/SalesService.ts')
const { buildStatements } = await import('../src/main/services/accountingReport.ts')
const { profitService } = await import('../src/main/services/management/ProfitService.ts')
const { BusinessError } = await import('../src/main/errors.ts')
const { toJalaliDate, jalaliStartOfDay, jalaliEndOfDay } = await import('../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (x) => Number(x ?? 0)
const today = toJalaliDate(new Date())

let ok = 0
let bad = 0
const eq = (label, got, want) => {
  if (got === want) { ok++; console.log(`  ✓ ${label}`) }
  else { bad++; console.log(`  ✗ ${label} — انتظار ${JSON.stringify(want)}، دریافت ${JSON.stringify(got)}`) }
}
const le = (label, got, max) => {
  if (got <= max) { ok++; console.log(`  ✓ ${label} (${got} ≤ ${max})`) }
  else { bad++; console.log(`  ✗ ${label} — ${got} > ${max}`) }
}
const phase = (t) => console.log(`\n━━ ${t} ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`)
const ms = (x) => `${x.toFixed(1)}ms`
const attempt = async (fn) => {
  try { return { ok: true, value: await fn() } }
  catch (e) {
    const who = String(e?.constructor?.name ?? typeof e)
    const isBiz = e instanceof BusinessError || e?.name === 'BusinessError' || /BusinessError/.test(who)
    return { ok: false, biz: !!isBiz, who, msg: String(e?.message ?? e) }
  }
}

const userId = seed.user('روزِ شلوغ')
const shiftId = seed.insert('Shift', {
  name: 'صبحِ بار', number: 9500, dayJalali: today,
  openedAt: Date.now() - 3600_000, userId, staffConfirmed: 1
})
const cash = seed.insert('PaymentMethod', { key: 'LD-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })

/* ═══════════ کاشتِ کاتالوگ: ۲۰۰ دسته · ۲۰٬۰۰۰ کالا · ۵۰۰ کالای ارزانِ جایگزین ═══════════ */
phase('کاشتِ کاتالوگ (۲۰٬۰۰۰ کالا)')
{
  const tSeed = performance.now()
  const cats = Array.from({ length: 200 }, (_, i) => seed.category(`دستهٔ ${i}`))
  const mainIds = []
  const mainPrice = []
  for (let i = 0; i < 20_000; i++) {
    const pid = seed.product(`کالای ${i}`, cats[i % 200])
    const vid = seed.variant(pid, `قلم ${i}`)
    const price = 100_000 + ((i * 7919) % 1_900_000)
    const stock = 50 + ((i * 104729) % 150)
    sql.prepare('UPDATE "ProductVariant" SET stock = ?, salePrice = ? WHERE id = ?').run(stock, price, vid)
    mainIds.push(vid); mainPrice.push(price)
    if ((i + 1) % 5_000 === 0) console.log(`  … ${i + 1} کالا`)
  }
  const cheapIds = []
  for (let i = 0; i < 500; i++) {
    const pid = seed.product(`ارزان ${i}`, cats[i % 200])
    const vid = seed.variant(pid, `ارزان ${i}`)
    const price = 10_000 + i * 60
    sql.prepare('UPDATE "ProductVariant" SET stock = 999, salePrice = ? WHERE id = ?').run(price, vid)
    cheapIds.push(vid)
  }
  console.log(`  ✓ کاشت تمام شد در ${ms(performance.now() - tSeed)} — ${seed.count('Product')} کالا · ${seed.count('ProductVariant')} قلم`)
  var mainIdsV = mainIds, cheapIdsV = cheapIds
  var priceById = new Map(mainIds.map((id, idx) => [id, mainPrice[idx]]))
  var cheapPriceById = new Map(cheapIds.map((id, idx) => [id, 10_000 + idx * 60]))
}

const line = (variantId, price, qty = 1) => ({ variantId, qty, unitPrice: price, discount: 0, tax: 0 })
const itemsOf = (invoiceId) => seed.rows('SELECT id, variantId, unitPrice FROM "SaleInvoiceItem" WHERE invoiceId = ? ORDER BY id', invoiceId)
const pick = (arr) => arr[(Math.random() * arr.length) | 0]

/* ═══════════ شبیهسازیِ روز: ۲٬۰۰۰ فاکتور ═══════════ */
phase('روزِ کاری · ۲٬۰۰۰ فاکتور (۷۰٪ نقدی · ۲۰٪ نسیه · ۱۰٪ چک + برگشت + تعویض)')
const stats = {
  sales: [], exchanges: [], returns: 0, returnsOk: 0, chequePay: 0, chequePayOk: 0,
  unexpected: [], biz: [], salesOk: 0, exchOk: 0, invoices: 0
}
{
  const tDay = performance.now()
  const rss0 = process.memoryUsage().rss
  const N = 2_000
  for (let i = 0; i < N; i++) {
    const kind = i % 10 < 7 ? 'cash' : i % 10 < 9 ? 'credit' : 'cheque'
    const lines = Array.from({ length: 1 + ((i * 31) % 4) }, () => {
      const vi = pick(mainIdsV)
      return line(vi, priceById.get(vi))
    })
    const total = lines.reduce((s, l) => s + l.qty * l.unitPrice, 0)
    const t0 = performance.now()
    let r
    if (kind === 'cash') {
      r = await attempt(() => salesService.create({
        userId, shiftId, lines,
        payments: [{ methodId: cash, amount: total, destination: 'CASH' }]
      }))
    } else if (kind === 'credit') {
      r = await attempt(() => salesService.create({
        debtor: { firstName: 'مشتری', lastName: `بار-${i}`, phone: '09120000000' },
        userId, shiftId, deductInventory: false, lines, payments: []
      }))
    } else {
      r = await attempt(async () => {
        const inv = await salesService.create({
          debtor: { firstName: 'مشتری', lastName: `چک-${i}`, phone: '09120000000' },
          userId, shiftId, deductInventory: false, lines, payments: []
        })
        stats.chequePay++
        const p = await attempt(() => salesService.addPayment({
          invoiceId: inv.id, kind: 'CHEQUE', amount: total, chequeNo: `CHQ-LD-${i}`,
          bankName: 'ملت', dueDateJalali: today, userId
        }))
        if (p.ok) stats.chequePayOk++
        else if (p.biz) stats.biz.push(`چک-${i}: ${p.msg.slice(0, 120)}`)
        else stats.unexpected.push(`چک-${i}: ${p.who} ${p.msg.slice(0, 120)}`)
        return inv
      })
    }
    stats.sales.push(performance.now() - t0)
    if (r.ok) { stats.invoices++; stats.salesOk++ }
    else if (r.biz) stats.biz.push(`فاکتور-${i}: ${r.msg.slice(0, 120)}`)
    else stats.unexpected.push(`فاکتور-${i}: ${r.who} ${r.msg.slice(0, 120)}`)

    /* برگشتِ جزئیِ فاکتورِ نقدی (هر ۱۵ام، وقتی نقدی است — همپوشانی با تعویض ندارد) */
    if (i % 15 === 14 && kind === 'cash' && r.ok) {
      stats.returns++
      const it = itemsOf(r.value.id)[0]
      const rr = await attempt(() => salesService.createReturn({
        invoiceId: r.value.id, full: false, lines: [{ saleItemId: it.id, qty: 1 }],
        refundMethod: 'CASH', refundAmount: it.unitPrice, confirmOverpay: true, userId
      }))
      if (rr.ok) stats.returnsOk++
      else if (rr.biz) stats.biz.push(`برگشت-${i}: ${rr.msg.slice(0, 120)}`)
      else stats.unexpected.push(`برگشت-${i}: ${rr.who} ${rr.msg.slice(0, 120)}`)
    }
    /* تعویضِ نقدی با کالای ارزانتر (هر ۴۰ام با remainder ۲۰ — همیشه نقدی و بدون همپوشانی) */
    if (i % 40 === 20 && r.ok) {
      const it = itemsOf(r.value.id)[0]
      const ex = await attempt(() => salesService.createExchange({
        invoiceId: r.value.id,
        lines: [{ saleItemId: it.id, qty: 1 }],
        replacements: [(() => { const cv = pick(cheapIdsV); return line(cv, cheapPriceById.get(cv)) })()],
        userId, shiftId, refundMode: 'CASH'
      }))
      stats.exchanges.push(performance.now() - t0)
      if (ex.ok) { stats.invoices++; stats.exchOk++ }
      else if (ex.biz) stats.biz.push(`تعویض-${i}: ${ex.msg.slice(0, 120)}`)
      else stats.unexpected.push(`تعویض-${i}: ${ex.who} ${ex.msg.slice(0, 120)}`)
    }
    if ((i + 1) % 500 === 0) {
      const rss = process.memoryUsage().rss
      console.log(`  … ${i + 1}/${N} فاکتور · RSS ${(rss / 1048576).toFixed(0)}MB · ${ms(performance.now() - tDay)}`)
    }
  }
  var rssAfterDay = process.memoryUsage().rss, dayMs = performance.now() - tDay, rss0V = rss0
  console.log(`  ✓ روز تمام شد در ${(dayMs / 1000).toFixed(1)}s`)
}

/* ═══════════ داوری: صحت + کندی + حافظه + گزارشها ═══════════ */
phase('داوریِ پایانی')
{
  eq('صفر خطای غیرمنتظره در کل روز', stats.unexpected.length, 0)
  if (stats.biz.length) {
    bad++
    console.log(`  ✗ ${stats.biz.length} خطای سیاست در روزِ تمیز — نمونه:`)
    for (const b of stats.biz.slice(0, 5)) console.log(`      · ${b}`)
  } else { ok++; console.log('  ✓ صفر خطای سیاست (نسیه/چک/برگشت/تعویض همه پذیرفته شدند)') }

  eq(`همهٔ ${stats.sales.length} فاکتورِ فروشِ روز ثبت شد`, stats.salesOk, stats.sales.length)
  eq('برندگانِ تعویض هم شمرده شدند (تعدادِ فاکتور = فروش + جایگزینها)', stats.invoices, stats.salesOk + stats.exchOk)
  eq('همهٔ برگشتها پذیرفته شدند', stats.returnsOk, stats.returns)
  eq('همهٔ وصولهای چک پذیرفته شدند', stats.chequePayOk, stats.chequePay)
  eq('تعداد سندِ فروشِ دیتابیس = فاکتورها + فاکتورهای جایگزینِ تعویض',
    seed.count('SaleInvoice'), stats.invoices)

  /* منحنیِ کندی */
  const first = stats.sales.slice(0, 200)
  const last = stats.sales.slice(-200)
  const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length
  const avgF = avg(first), avgL = avg(last)
  const ratio = avgL / Math.max(avgF, 0.001)
  console.log(`  · میانگینِ ۲۰۰ فاکتورِ اول: ${ms(avgF)} · آخر: ${ms(avgL)} · نسبت: ${ratio.toFixed(2)}×`)
  le('کندیِ انباشته نداریم (نسبت آخر/اول ≤ ۳)', Number(ratio.toFixed(2)), 3)
  le('هیچ عملیاتِ تکی بیش از ۱۰ ثانیه طول نکشید', Number(Math.max(...stats.sales).toFixed(0)), 10_000)

  /* حافظه */
  const mb = (x) => (x / 1048576).toFixed(0)
  const growth = (rssAfterDay - rss0V) / 1048576
  console.log(`  · RSS اولِ روز: ${mb(rss0V)}MB · آخرِ روز: ${mb(rssAfterDay)}MB`)
  le('بادشدنِ حافظه در کلِ روز کمتر از ۵۰۰MB', Number(growth.toFixed(0)), 500)

  /* گزارشها روی دیتای بزرگ */
  const tR1 = performance.now()
  const st = await buildStatements({
    where: saleWhere({ fromJalali: today, toJalali: today }),
    from: jalaliStartOfDay(today), to: jalaliEndOfDay(today),
    period: { fromJalali: today, toJalali: today, source: 'explicit' },
    filter: { fromJalali: today, toJalali: today }
  })
  const r1 = performance.now() - tR1
  console.log(`  · گزارشِ صورتحساب/فروش: ${ms(r1)} · ${st?.statements ? 'ساخته شد' : 'شکلِ نامعتبر'}`)
  le('گزارشِ فروش کمتر از ۱۰ ثانیه', Number(r1.toFixed(0)), 10_000)

  const tR2 = performance.now()
  await profitService.profit({ fromJalali: today, toJalali: today })
  const r2a = performance.now() - tR2
  const tR3 = performance.now()
  const prof = await profitService.profit({ fromJalali: today, toJalali: today })
  const r2b = performance.now() - tR3
  console.log(`  · گزارشِ سود (اجرا اول/warmup): ${ms(r2a)} · (اجرا دوم/پایدار): ${ms(r2b)} · ردیف=${Array.isArray(prof?.rows) ? prof.rows.length : typeof prof}`)
  le('گزارشِ سود در حالتِ پایدار کمتر از ۱۰ ثانیه', Number(r2b.toFixed(0)), 10_000)
}

console.log(`\n${bad === 0 ? '✓' : '✗'} ${ok} بررسی موفق · ${bad} ناموفق`)
process.exitCode = bad ? 1 : 0
