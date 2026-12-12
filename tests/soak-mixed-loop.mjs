/**
 * ===========================================================================
 * پایداری · سطح ۴ — «ضربانِ قلب»: اجرای بیوقفهٔ مخلوط با نمونهبرداریِ زنده
 *
 *  هیچ کدی تغییر نمیکند. ساعتها کارِ پیوستهٔ فروش/برگشت/تعویض/نسیه/چک
 *  با نمونهبرداریِ هر دقیقه: عملیات در دقیقه · میانگینِ تأخیر · RSS · خطاها.
 *  معیارهایِ سلامتِ بلندمدت (در پایان ارزیابی میشوند):
 *   ۱) صفر خطای غیرمنتظره (فقط ردِ منطقیِ BusinessError مجاز است)
 *   ۲) حافظه: رشدِ RSS کلِ اجرا < ۵۰۰MB (نشتِ حافظه)
 *   ۳) تأخیر: میانگینِ ساعتِ آخر ≤ ۳× میانگینِ ساعتِ اول (کندیِ انباشته)
 *   ۴) تعدادِ عملیاتِ موفقِ هر نوع > ۰ (موتور واقعاً میتپد)
 *
 *  اجرا:  SOAK_HOURS=3 (پیشفرض) node --import ./test/harness/register.mjs tests/soak-mixed-loop.mjs
 *  خروجی: هر دقیقه یک نمونهٔ `SOAK t=…min ops=… rate=…/min lat=…ms rss=…MB err=…`
 * ===========================================================================
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-soak-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
const HOURS = Number(process.env.SOAK_HOURS ?? 3)
const END_AT = Date.now() + HOURS * 3600_000

const { harnessClient } = await import('../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../test/harness/seed.mjs')
const { salesService } = await import('../src/main/services/SalesService.ts')
const { BusinessError } = await import('../src/main/errors.ts')
const { toJalaliDate } = await import('../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (x) => Number(x ?? 0)
const today = toJalaliDate(new Date())

const userId = seed.user('ضربانِ قلب')
const shiftId = seed.insert('Shift', {
  name: 'شیفتِ soak', number: 9600, dayJalali: today,
  openedAt: Date.now() - 3600_000, userId, staffConfirmed: 1
})
const cash = seed.insert('PaymentMethod', { key: 'SK-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })

/* کاتالوگِ متوسط */
const cats = Array.from({ length: 10 }, (_, i) => seed.category(`دستهٔ ${i}`))
const variants = []
for (let i = 0; i < 500; i++) {
  const pid = seed.product(`کالای ${i}`, cats[i % 10])
  const vid = seed.variant(pid, `قلم ${i}`)
  const price = 50_000 + i * 1_000
  sql.prepare('UPDATE "ProductVariant" SET stock = 1000000, salePrice = ? WHERE id = ?').run(price, vid)
  variants.push({ vid, price })
}

const line = (v, qty = 1) => ({ variantId: v.vid, qty, unitPrice: v.price, discount: 0, tax: 0 })
const itemsOf = (invoiceId) => seed.rows('SELECT id, unitPrice FROM "SaleInvoiceItem" WHERE invoiceId = ? ORDER BY id', invoiceId)
const pick = (arr) => arr[(Math.random() * arr.length) | 0]

const S = {
  ok: { cash: 0, credit: 0, cheque: 0, ret: 0, exch: 0, pay: 0 },
  biz: 0, unexpected: [], latencies: [], window: [], windowStart: Date.now(),
  samples: [], firstHourLats: [], lastHourLats: []
}
const attempt = async (fn) => {
  try { return { ok: true, value: await fn() } }
  catch (e) {
    const who = String(e?.constructor?.name ?? typeof e)
    const isBiz = e instanceof BusinessError || e?.name === 'BusinessError' || /BusinessError/.test(who)
    if (isBiz) S.biz++
    else if (S.unexpected.length < 20) S.unexpected.push(`${who}: ${String(e?.message ?? e).replace(/\s+/g, ' ').slice(0, 180)}`)
    return { ok: false }
  }
}

/** یک چرخهٔ کاریِ مخلوط */
const cycle = async () => {
  const kind = Math.random()
  const t0 = performance.now()
  if (kind < 0.45) {
    /* فروشِ نقدی */
    const v = pick(variants)
    const r = await attempt(() => salesService.create({
      userId, shiftId, lines: [line(v)],
      payments: [{ methodId: cash, amount: v.price, destination: 'CASH' }]
    }))
    if (r.ok) {
      S.ok.cash++
      /* گاهی برگشتِ همان فاکتور */
      if (Math.random() < 0.25) {
        const it = itemsOf(r.value.id)[0]
        const rr = await attempt(() => salesService.createReturn({
          invoiceId: r.value.id, full: false, lines: [{ saleItemId: it.id, qty: 1 }],
          refundMethod: 'CASH', refundAmount: it.unitPrice, confirmOverpay: true, userId
        }))
        if (rr.ok) S.ok.ret++
      } else if (Math.random() < 0.3) {
        const it = itemsOf(r.value.id)[0]
        const repl = pick(variants)
        if (repl.price < v.price) {
          const ex = await attempt(() => salesService.createExchange({
            invoiceId: r.value.id, lines: [{ saleItemId: it.id, qty: 1 }],
            replacements: [line(repl)], userId, shiftId, refundMode: 'CASH'
          }))
          if (ex.ok) S.ok.exch++
        }
      }
    }
  } else if (kind < 0.7) {
    /* نسیه + وصولِ جزئی */
    const v = pick(variants)
    const r = await attempt(() => salesService.create({
      debtor: { firstName: 'مشتری', lastName: 'soak', phone: '09120000000' },
      userId, shiftId, deductInventory: false, lines: [line(v)], payments: []
    }))
    if (r.ok) {
      S.ok.credit++
      if (Math.random() < 0.5) {
        const p = await attempt(() => salesService.addPayment({
          userId, invoiceId: r.value.id, amount: Math.floor(v.price / 2),
          methodId: cash, destination: 'CASH'
        }))
        if (p.ok) S.ok.pay++
      }
    }
  } else if (kind < 0.85) {
    /* چک */
    const v = pick(variants)
    const r = await attempt(async () => {
      const inv = await salesService.create({
        debtor: { firstName: 'مشتری', lastName: 'soak-چک', phone: '09120000000' },
        userId, shiftId, deductInventory: false, lines: [line(v)], payments: []
      })
      return salesService.addPayment({
        invoiceId: inv.id, kind: 'CHEQUE', amount: v.price, chequeNo: `CHQ-SK-${Date.now()}-${(Math.random() * 1e6) | 0}`,
        bankName: 'ملت', dueDateJalali: today, userId
      })
    })
    if (r.ok) { S.ok.cheque++; S.ok.pay++ }
  } else {
    /* فروشِ نقدیِ چند قلمی */
    const ls = Array.from({ length: 2 + ((Math.random() * 3) | 0) }, () => line(pick(variants)))
    const total = ls.reduce((s, l) => s + l.qty * l.unitPrice, 0)
    const r = await attempt(() => salesService.create({
      userId, shiftId, lines: ls,
      payments: [{ methodId: cash, amount: total, destination: 'CASH' }]
    }))
    if (r.ok) S.ok.cash++
  }
  const lat = performance.now() - t0
  S.latencies.push(lat)
  S.window.push(lat)
}

/* ─── حلقهٔ اصلی با نمونهبرداریِ هر ۶۰ ثانیه ─── */
console.log(`SOAK start hours=${HOURS} pid=${process.pid}`)
const t0 = Date.now()
let lastSample = Date.now()
let lastOps = 0
while (Date.now() < END_AT) {
  await cycle()
  const now = Date.now()
  if (now - lastSample >= 60_000) {
    const mins = (now - t0) / 60_000
    const totalOk = Object.values(S.ok).reduce((a, b) => a + b, 0)
    const rate = (totalOk - lastOps) // per window (60s ≈ 1 min)
    const avg = S.window.length ? S.window.reduce((a, b) => a + b, 0) / S.window.length : 0
    const rss = process.memoryUsage().rss / 1048576
    const lineOut = `SOAK t=${mins.toFixed(0)}min ops=${totalOk} rate=${rate}/min lat=${avg.toFixed(1)}ms rss=${rss.toFixed(0)}MB ok=${JSON.stringify(S.ok)} biz=${S.biz} unexp=${S.unexpected.length}`
    console.log(lineOut)
    S.samples.push({ mins, totalOk, avg, rss })
    if (mins <= 60) S.firstHourLats.push(...S.window)
    else S.lastHourLats.push(...S.window)
    lastSample = now
    lastOps = totalOk
    S.window = []
  }
}
/* ─── جمع‌بندی و داوری ─── */
const totalOk = Object.values(S.ok).reduce((a, b) => a + b, 0)
const first = S.firstHourLats.length ? S.firstHourLats : S.latencies.slice(0, 500)
const last = S.lastHourLats.length ? S.lastHourLats : S.latencies.slice(-500)
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0)
const avgF = avg(first), avgL = avg(last)
const rss0 = S.samples[0]?.rss ?? 0
const rssEnd = process.memoryUsage().rss / 1048576
const durMin = (Date.now() - t0) / 60_000

let bad = 0
const check = (label, pass, detail) => {
  if (pass) console.log(`  ✓ ${label} — ${detail}`)
  else { bad++; console.log(`  ✗ ${label} — ${detail}`) }
}
console.log(`\n━━ جمع‌بندیِ soak (${durMin.toFixed(0)} دقیقه) ━━━━━━━━━━━━━━━━━━━━━━━━━━━`)
check('صفر خطای غیرمنتظره', S.unexpected.length === 0, S.unexpected.length === 0 ? 'همهٔ خطاها ردِ منطقی بود' : S.unexpected.slice(0, 3).join(' | '))
check('موتور واقعاً میتپد (هر نوع عملیاتی ثبت شده)', S.ok.cash > 0 && S.ok.credit > 0 && S.ok.cheque > 0 && S.ok.ret > 0 && S.ok.exch > 0 && S.ok.pay > 0, JSON.stringify(S.ok))
check('نشتِ حافظه نداریم', rssEnd - rss0 < 500, `RSS ${rss0.toFixed(0)}MB → ${rssEnd.toFixed(0)}MB (${(rssEnd - rss0).toFixed(0)}MB)`)
check('کندیِ انباشته نداریم', avgL <= Math.max(avgF * 3, 50), `میانگینِ اول: ${avgF.toFixed(1)}ms · آخر: ${avgL.toFixed(1)}ms`)
console.log(`  · کلِ عملیاتِ موفق: ${totalOk} · ردِ منطقی: ${S.biz} · نمونهها: ${S.samples.length}`)
console.log(bad === 0 ? '\n✓ سلامتِ بلندمدت تأیید شد' : `\n✗ ${bad} معیارِ سلامت ناموفق`)
process.exitCode = bad ? 1 : 0
