/**
 * ===========================================================================
 * بازیابیِ پس از خطا · «قلبِ بعد از حمله» — دو لایه:
 *
 *  A) خطای کنترلشدهٔ درونِ تراکنش (breakNext هارنس): نوشتنِ وسطِ فروش/برگشت
 *     باید کاملاً rollback شود و همان عملیات بلافاصله بعدش موفق شود.
 *  B) کشتارِ واقعیِ SIGKILL وسطِ کار (چند نوبت، تأخیرهای متفاوت، با فروشهای
 *     درشتِ ۳۰ قلمی برای پهنکردنِ پنجرهٔ تراکنش): بعد از هر کشتار —
 *       ۱) PRAGMA integrity_check = ok
 *       ۲) بدونِ سندِ یتیم (آیتم/پرداختِ بدونِ فاکتور)
 *       ۳) هر فاکتور کامل است: دقیقاً یک پرداختِ نقدیِ برابرِ grandTotal
 *       ۴) تعادلِ موجودی: stock هر قلم = اولیه − جمعِ فروختهشده (نوشتههای
 *          نیمهکاره نباید زنده مانده باشند)
 *       ۵) «تپشِ دوباره»: یک کارگرِ تازه باید بلافاصله ۳۰ فروشِ سالم بزند
 *
 *  حالتها (توسطِ والد تنظیم میشود): CRASH_MODE = seed | work | resume
 *  اجرای عادی (بدون CRASH_MODE) = والدِ هماهنگکننده.
 *
 *     node --import ./test/harness/register.mjs tests/crash-recovery-heart.mjs
 * ===========================================================================
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'

const MODE = process.env.CRASH_MODE ?? ''
const ROOT = process.cwd()
const REG = join(ROOT, 'test/harness/register.mjs')
const SELF = join(ROOT, 'tests/crash-recovery-heart.mjs')

/* ═══════════ حالتِ کارگر (فرزند) ═══════════ */
if (MODE === 'seed' || MODE === 'work' || MODE === 'resume') {
  /**
   * قلابِ `@prisma/client` را قبل از هر importِ سرویس ثبت میکنیم (سرویسها
   * `db/client.ts` را میسازند که وگرنه دیتابیسِ موجود را با `fresh` پاک میکند).
   * فقط همین حالتِ فرزند فعال میشود؛ والد و هیچ تستِ دیگری این قلاب را ندارند.
   */
  const { register } = await import('node:module')
  register('./support/prisma-client-hook.mjs', import.meta.url)
  const { makeSeeder } = await import('../test/harness/seed.mjs')
  const { salesService } = await import('../src/main/services/SalesService.ts')
  const { toJalaliDate } = await import('../src/shared/jalali.ts')
  /**
   * هارنس با `fresh` (پیشفرض) دیتابیس را از نو میسازد — برای «یک فرایند، یک
   * دیتابیسِ تازه». این تست عمداً فرزندِ دوم و سوم را روی همان فایل باز میکند،
   * پس باید مسیرِ `fresh:false` (باز کردنِ موجود، بدون بازنویسی) را برود —
   * همان مسیری که خودِ stub برای backup های MergeService استفاده میکند.
   * فقط کارگرِ «seed» (روی دیتابیسِ خالی) ساختِ اولیه را بر عهده دارد.
   */
  let db
  if (MODE === 'seed') {
    const { harnessClient } = await import('../test/harness/stubs/prismaClient.mjs')
    db = harnessClient()
  } else {
    const { PrismaClient } = await import('../test/harness/stubs/prismaClient.mjs')
    db = new PrismaClient({ datasources: { db: { url: 'file:' + process.env.HARNESS_DB } } })
  }
  const seed = makeSeeder(db)
  const sql = db.$harness.db
  const today = toJalaliDate(new Date())

  if (MODE === 'seed') {
    const userId = seed.user('کاشتِ بحران')
    const shiftId = seed.insert('Shift', {
      name: 'شیفتِ بحران', number: 9700, dayJalali: today,
      openedAt: Date.now() - 3600_000, userId, staffConfirmed: 1
    })
    const cash = seed.insert('PaymentMethod', { key: 'CR-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
    const cat = seed.category('دستهٔ بحران')
    for (let i = 0; i < 50; i++) {
      const pid = seed.product(`کالای بحران ${i}`, cat)
      const vid = seed.variant(pid, `قلم ${i}`)
      sql.prepare('UPDATE "ProductVariant" SET stock = 1000, salePrice = ? WHERE id = ?').run(50_000 + i * 1_000, vid)
    }
    /* اطلاعاتِ کارگرها را در جدولِ Setting میگذاریم تا کارگرِ work/resume پیدا کند */
    seed.insert('Setting', { key: 'CRASH_META', value: JSON.stringify({ userId, shiftId, cash }) })
    console.log('SEEDED')
    process.exit(0)
  }

  const metaRow = sql.prepare('SELECT value FROM "Setting" WHERE key = ?').get('CRASH_META')
  if (!metaRow) { console.log('FATAL CRASH_META missing'); process.exit(2) }
  const meta = JSON.parse(metaRow.value)
  const variants = sql.prepare('SELECT id, salePrice FROM "ProductVariant" ORDER BY id').all()
  // SQLite returns primary keys as BigInt in the BigInt harness mode; service input IDs are safe JS integers.
  const line = (v, qty) => ({ variantId: Number(v.id), qty, unitPrice: Number(v.salePrice), discount: 0, tax: 0 })
  const sellOne = async (big) => {
    const ls = big
      ? Array.from({ length: 30 }, (_, k) => line(variants[k % variants.length], 1))
      : [line(variants[(Math.random() * variants.length) | 0], 1)]
    const total = ls.reduce((s, l) => s + l.qty * l.unitPrice, 0)
    return salesService.create({
      userId: meta.userId, shiftId: meta.shiftId, lines: ls,
      payments: [{ methodId: meta.cash, amount: total, destination: 'CASH' }]
    })
  }

  if (MODE === 'work') {
    let first = true
    let n = 0
    for (;;) {
      try {
        await sellOne(n % 4 === 3) /* هر ۴ام درشت ⇒ پنجرهٔ تراکنش بلند */
        n++
        if (first) { first = false; console.log('READY') }
      } catch (e) {
        console.log(`FATAL ${String(e?.message ?? e).replace(/\s+/g, ' ').slice(0, 200)}`)
        process.exit(2)
      }
    }
  }
  /* MODE === 'resume': دقیقاً ۳۰ فروشِ سالم، بعد خروج */
  let done = 0
  try {
    for (let i = 0; i < 30; i++) { await sellOne(i % 7 === 6); done++ }
    console.log(`DONE ${done}`)
    process.exit(0)
  } catch (e) {
    console.log(`FATAL ${String(e?.message ?? e).replace(/\s+/g, ' ').slice(0, 200)}`)
    process.exit(2)
  }
}

/* ═══════════ والدِ هماهنگکننده ═══════════ */
const DIR = mkdtempSync(join(tmpdir(), 'mahak-crash-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../test/harness/seed.mjs')
const { salesService } = await import('../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../src/shared/jalali.ts')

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
const phase = (t) => console.log(`\n━━ ${t} ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/* ───── لایهٔ A: خطای کنترلشدهٔ درونِ تراکنش ───── */
phase('A · خطای کنترلشدهٔ درونِ تراکنش (rollback کامل + تپشِ فوری)')
{
  const userId = seed.user('واکنشِ بحران')
  const shiftId = seed.insert('Shift', {
    name: 'صبحِ واکنش', number: 9710, dayJalali: today,
    openedAt: Date.now() - 3600_000, userId, staffConfirmed: 1
  })
  const cash = seed.insert('PaymentMethod', { key: 'CR2-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
  const pid = seed.product('کالای واکنش', seed.category('دستهٔ واکنش'))
  const vid = seed.variant(pid, 'قلمِ واکنش')
  sql.prepare('UPDATE "ProductVariant" SET stock = 40, salePrice = 70000 WHERE id = ?').run(vid)
  const mkLine = () => ({ variantId: vid, qty: 2, unitPrice: 70_000, discount: 0, tax: 0 })
  const doSale = () => salesService.create({
    userId, shiftId, lines: [mkLine()],
    payments: [{ methodId: cash, amount: 140_000, destination: 'CASH' }]
  })
  const snap = () => ({
    inv: seed.count('SaleInvoice'), item: seed.count('SaleInvoiceItem'),
    pay: seed.count('Payment'), stock: n(sql.prepare('SELECT stock FROM "ProductVariant" WHERE id = ?').get(vid).stock)
  })

  const before = snap()
  db.$harness.breakNext('SaleInvoice', 'create')
  let msg = ''
  try { await doSale() } catch (e) { msg = String(e?.message ?? e) }
  eq('خطای تزریقی به caller رسید (عمداً شکست)', /عمداً شکست/.test(msg), true)
  eq('هیچ سندِ نیمهکارهای نماند — فاکتور', snap().inv, before.inv)
  eq('هیچ سندِ نیمهکارهای نماند — قلم', snap().item, before.item)
  eq('هیچ سندِ نیمهکارهای نماند — پرداخت', snap().pay, before.pay)
  eq('موجودی به حالتِ اول برگشت', snap().stock, before.stock)
  const again = await doSale()
  eq('همان فروش بلافاصله بعد از خطا موفق شد (قلب میتپد)', !!again?.id, true)
  eq('فروشِ سالم دقیقاً یک فاکتورِ کامل ساخت', snap().inv, before.inv + 1)

  /* همان سناریو برای برگشت */
  const item = seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId = ?', again.id)
  const beforeRet = seed.count('SaleReturn')
  db.$harness.breakNext('SaleReturn', 'create')
  let msg2 = ''
  try {
    await salesService.createReturn({
      invoiceId: again.id, full: false, lines: [{ saleItemId: item.id, qty: 1 }],
      refundMethod: 'NONE', userId, confirmOverpay: true
    })
  } catch (e) { msg2 = String(e?.message ?? e) }
  eq('خطای تزریقیِ برگشت رسید', /عمداً شکست/.test(msg2), true)
  eq('سندِ برگشتِ نیمهکاره نماند', seed.count('SaleReturn'), beforeRet)
  const ret2 = await salesService.createReturn({
    invoiceId: again.id, full: false, lines: [{ saleItemId: item.id, qty: 1 }],
    refundMethod: 'NONE', userId, confirmOverpay: true
  })
  eq('برگشتِ همان فاکتور بلافاصله بعد از خطا موفق شد', !!ret2?.id, true)
}

/* ───── لایهٔ B: کشتارِ واقعیِ SIGKILL ───── */
phase('B · کشتارِ واقعیِ وسطِ کار (SIGKILL) + سلامتِ دیتابیس + تپشِ دوباره')
const B_DIR = mkdtempSync(join(tmpdir(), 'mahak-crash-db-'))
const B_DB = join(B_DIR, 'shop.db')
const childEnv = { ...process.env, HARNESS_DIR: B_DIR, HARNESS_DB: B_DB }

const runChild = (mode, { waitFor = null, timeoutMs = 60_000 } = {}) => new Promise((resolve) => {
  const p = spawn(process.execPath, ['--import', REG, SELF], { env: { ...childEnv, CRASH_MODE: mode }, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  let ready = false
  const finish = (code, signal) => resolve({ code, signal, out, ready })
  const timer = setTimeout(() => { try { p.kill('SIGKILL') } catch {} }, timeoutMs)
  p.stdout.on('data', (d) => {
    out += d
    if (!ready && /READY|SEEDED|DONE|FATAL/.test(out)) {
      ready = true
      clearTimeout(timer)
      if (waitFor) setTimeout(() => { try { p.kill('SIGKILL') } catch {} }, waitFor)
      else if (mode === 'seed' || mode === 'resume') { /* منتظر خروج طبیعی */ }
    }
  })
  p.stderr.on('data', (d) => { out += d })
  p.on('exit', (code, signal) => { clearTimeout(timer); finish(code, signal) })
})

const checkDb = (tag) => {
  const raw = new DatabaseSync(B_DB)
  try {
    const integrity = raw.prepare('PRAGMA integrity_check').get()
    const ic = Object.values(integrity)[0]
    eq(`${tag}: integrity_check = ok`, ic, 'ok')
    const orphanItem = n(raw.prepare('SELECT COUNT(*) c FROM "SaleInvoiceItem" i WHERE NOT EXISTS (SELECT 1 FROM "SaleInvoice" s WHERE s.id = i.invoiceId)').get().c)
    eq(`${tag}: هیچ قلمِ یتیمی نمانده`, orphanItem, 0)
    const orphanPay = n(raw.prepare('SELECT COUNT(*) c FROM "Payment" p WHERE NOT EXISTS (SELECT 1 FROM "SaleInvoice" s WHERE s.id = p.invoiceId)').get().c)
    eq(`${tag}: هیچ پرداختِ یتیمی نمانده`, orphanPay, 0)
    const broken = n(raw.prepare(`SELECT COUNT(*) c FROM "SaleInvoice" s
      WHERE NOT EXISTS (SELECT 1 FROM "Payment" p WHERE p.invoiceId = s.id AND p.voidedAt IS NULL AND p.amount = s.grandTotal)`).get().c)
    eq(`${tag}: هر فاکتورِ زنده دقیقاً پرداختِ کاملِ نقدی دارد`, broken, 0)
    const drift = n(raw.prepare(`SELECT COUNT(*) c FROM "ProductVariant" v
      WHERE v.stock != 1000 - COALESCE((SELECT SUM(qty) FROM "SaleInvoiceItem" it WHERE it.variantId = v.id), 0)`).get().c)
    eq(`${tag}: تعادلِ موجودیِ هر قلم (اولیه − فروش) درست است`, drift, 0)
    const invoices = n(raw.prepare('SELECT COUNT(*) c FROM "SaleInvoice"').get().c)
    return invoices
  } finally { raw.close() }
}

{
  const seedRun = await runChild('seed', { timeoutMs: 60_000 })
  eq('کارگرِ کاشت بدون خطا تمام شد', seedRun.code, 0)
  eq('کارگرِ کاشت پیامِ SEEDED داد', /SEEDED/.test(seedRun.out), true)
  {
    const raw = new DatabaseSync(B_DB)
    eq('دیتای پایه ساخته شد (۵۰ قلم)', n(raw.prepare('SELECT COUNT(*) c FROM "ProductVariant"').get().c), 50)
    raw.close()
  }

  const delays = [70, 160, 95, 280, 50, 350, 130, 210]
  let round = 0
  for (const d of delays) {
    round++
    const run = await runChild('work', { waitFor: d, timeoutMs: 30_000 })
    const tag = `نوبت ${round} (کشتار بعد از ${d}ms)`
    if (run.out.includes('FATAL')) {
      bad++
      console.log(`  ✗ ${tag} — کارگر بدونِ کشتار مرد: ${run.out.match(/FATAL.*/)?.[0]?.slice(0, 200)}`)
      continue
    }
    eq(`${tag}: کارگرِ سالم بالا آمد (READY) و با SIGKILL کشته شد`, run.ready && run.signal === 'SIGKILL', true)
    const before = checkDb(tag)
    /* تپشِ دوباره: کارگرِ تازه باید بلافاصله کار کند */
    const res = await runChild('resume', { timeoutMs: 60_000 })
    if (res.out.includes('FATAL')) {
      bad++
      console.log(`  ✗ ${tag} — تپشِ دوباره شکست خورد: ${res.out.match(/FATAL.*/)?.[0]?.slice(0, 200)}`)
      continue
    }
    eq(`${tag}: کارگرِ تازه ۳۰ فروشِ سالم زد`, /DONE 30/.test(res.out), true)
    const after = checkDb(`${tag} · بعد از تپش`)
    truthyAfter(tag, after > before)
  }
}
function truthyAfter(tag, v) {
  if (v) { ok++; console.log(`  ✓ ${tag} — سندِ تازه ثبت شد (ادامهٔ حیات)`) }
  else { bad++; console.log(`  ✗ ${tag} — بعد از کشتار هیچ سندِ تازهای ثبت نشد`) }
}

console.log(`\n${bad === 0 ? '✓' : '✗'} ${ok} بررسی موفق · ${bad} ناموفق`)
process.exitCode = bad ? 1 : 0
