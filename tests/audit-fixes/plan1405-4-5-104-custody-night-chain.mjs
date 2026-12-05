/**
 * ۴-۵ و ۴-۱۰۴ (دستهٔ ۶، گروه نخست؛ فهرست بخش ۱۵ معماری):
 *  - افتتاح پس از «شب باز» به پایه و گردشِ همان نشست زنجیر می‌شود (راه «ب»):
 *    نمونهٔ مشکل ۳: انتظار افتتاح = ۵٬۰۰۰٬۰۰۰ پایه + ۶۵٬۰۰۰٬۰۰۰ گردش شب ⇐ ۷۰٬۰۰۰٬۰۰۰
 *    و کسری ۵٬۰۰۰٬۰۰۰، نه اضافهٔ ۷۰٬۰۰۰٬۰۰۰. یک تشخیص، بستن خودکار، شبِ تعیین‌تکلیفِ
 *    مدیر، `EXPIRED_UNRESOLVED` و شبِ آرشیو را می‌پوشاند؛ مسیرهای دیگر (بستن نهایی)
 *    همان عدد امروز را می‌دهند.
 *  - «شمارش شاهد صبح» (۴-۱۰۴) مثل «بستن نهایی» سنجیده می‌شود: مجموع کشو و کارت‌خوان
 *    ⇐ انتظار = شمارش افتتاح همان نشست + گردش همان نشست؛ بی یادداشت ثبت می‌شود؛
 *    «نقد مورد انتظار» در فهرست پرونده‌ها همان عدد است؛ بدون قفل/رمز تازه.
 *
 * node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-5-104-custody-night-chain.mjs
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-night-chain-45104-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { custodyService } = await import('../../src/main/services/CustodyService.ts')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { SETTING_KEYS } = await import('@shared/receipt')

const db = harnessClient()
const seed = makeSeeder(db)
let ok = 0
let bad = 0
const eq = (label, got, want) => {
  if (got === want) { ok++; console.log(`  ✓ ${label}`) }
  else { bad++; console.log(`  ✗ ${label} — دریافت ${JSON.stringify(got)}، انتظار ${JSON.stringify(want)}`) }
}
const rejects = async (label, code, work) => {
  try { await work(); eq(label, true, false) }
  catch (error) { eq(label, error?.code ?? String(error?.message ?? '').slice(0, 40), code) }
}
const n = (value) => (value == null ? null : Number(value))

const manager = seed.user('مدیر ۴-۵/۴-۱۰۴')
const nightWorker = seed.user('مسئول شب ۴-۵')
const morningWorker = seed.user('شاهد/افتتاح صبح ۴-۵')
const receiver = seed.user('تحویل‌گیرنده ۴-۵')
const seller = seed.user('فروشنده ۴-۵')
for (const id of [nightWorker, morningWorker, receiver, seller]) db.$harness.db.prepare('UPDATE "User" SET role=? WHERE id=?').run('CASHIER', id)

await custodyService.setPin({ userId: manager, newPassword: 'Manager45!', currentPassword: '1111' })
await custodyService.setConfig({ config: { enabled: true }, managerUserId: manager, managerPassword: 'Manager45!' })
for (const [id, temporary, permanent] of [
  [nightWorker, 'Night45!', 'Night4545!'],
  [morningWorker, 'Morning45!', 'Morning4545!'],
  [receiver, 'Receiver45!', 'Receiver4545!'],
  [seller, 'Seller45!', 'Seller4545!']
]) {
  await custodyService.setPin({ userId: id, newPassword: temporary, managerUserId: manager, managerPassword: 'Manager45!', reason: 'راه‌اندازی آزمون زنجیره شب' })
  await custodyService.setPin({ userId: id, currentPassword: temporary, newPassword: permanent })
}

const category = seed.category('دسته ۴-۵')
const product = seed.product('کالای ۴-۵', category)
const variant = seed.variant(product, 'M')
// قیمت مرجع پایین‌تر از همهٔ گردش‌ها تا گیت «قیمت کمتر از قیمت مرجع» فروش‌ها را رد نکند.
db.$harness.db.prepare('UPDATE "ProductVariant" SET salePrice=?, stock=? WHERE id=?').run(1, 999, variant)
const cash = seed.insert('PaymentMethod', { key: 'B6-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })

async function cashSale(userId, password, amount) {
  const fence = await custodyService.actorForFinancialOperation()
  const { attachVerifiedCustodySaleOperator } = await import('../../src/main/services/SalesService.ts')
  const verified = await custodyService.verifySaleOperator(userId, password)
  return salesService.create(attachVerifiedCustodySaleOperator({
    userId: fence.expectedActorUserId,
    shiftId: fence.expectedShiftId,
    custodyFence: fence,
    deductInventory: false,
    lines: [{ variantId: variant, qty: 1, unitPrice: amount, discount: 0, tax: 0 }],
    payments: [{ methodId: cash, amount, destination: 'CASH' }]
  }, {
    custodyShiftId: fence.expectedShiftId,
    custodianUserId: fence.expectedActorUserId,
    operatorKind: 'OPERATOR_PIN',
    operatorUserId: verified.userId,
    authMethod: 'CUSTODY_PIN'
  }))
}

async function forceAutoClose(shiftId) {
  db.$harness.db.prepare('UPDATE "CustodyShiftMeta" SET rolloverAt=? WHERE shiftId=?').run(Date.now() - 60_000, shiftId)
  return custodyService.ensureRolledOver(new Date())
}

/** نشستِ بازِ داستان را با همان عددِ مرزِ پذیرفته‌شده می‌بندد تا داستانِ بعدی
 * با NO_SESSION شروع شود (بستن نهاییِ بی‌مغایرت؛ پروندهٔ تازه نمی‌سازد). */
async function closeActiveSession(password) {
  const state = await custodyService.status()
  if (state.state !== 'ACTIVE' || !state.activeShiftId) return
  const b = seed.one('SELECT operationalExpectedTotal FROM "CustodyAggregateBoundary" WHERE toShiftId=? ORDER BY id DESC LIMIT 1', state.activeShiftId)
  await custodyService.finalClose({ password, operationalTotal: b ? Number(b.operationalExpectedTotal) : 0 })
}

const latestOpeningBoundary = (shiftId) => seed.one(
  'SELECT boundaryKind, fromShiftId, baselineSource, operationalExpectedTotal, theoreticalExpectedTotal, observedOperationalTotal, newDifference, totalTheoreticalDifference FROM "CustodyAggregateBoundary" WHERE toShiftId=? ORDER BY id DESC LIMIT 1',
  shiftId
)
const boundaryCountFrom = (shiftId) => n(seed.one('SELECT COUNT(*) AS n FROM "CustodyAggregateBoundary" WHERE fromShiftId=?', shiftId)?.n ?? 0)

// ───────────────────────── داستان الف: مشکل ۳، بی شاهد ─────────────────────────
{
  const night = await custodyService.open({ userId: nightWorker, password: 'Night4545!', operationalTotal: 5_000_000 })
  await cashSale(nightWorker, 'Night4545!', 65_000_000)
  const rollover = await forceAutoClose(night.shiftId)
  eq('الف: بستن خودکار پروندهٔ شب باز می‌گذارد', rollover?.resolutionId > 0, true)
  eq('الف: endKind نشست شب UNRESOLVED است', seed.one('SELECT endKind FROM "CustodyShiftMeta" WHERE shiftId=?', night.shiftId)?.endKind, 'UNRESOLVED')
  const before = seed.one('SELECT nightExpectedCash FROM "CustodyResolution" WHERE id=?', rollover.resolutionId)
  eq('الف: «نقد مورد انتظار» = شمارش پایه + گردش شب (۵٬۰۰۰٬۰۰۰ + ۶۵٬۰۰۰٬۰۰۰)', n(before?.nightExpectedCash), 70_000_000)
  eq('الف: شب باز هیچ مرز پایانی ندارد', boundaryCountFrom(night.shiftId), 0)

  const morning = await custodyService.open({ userId: morningWorker, password: 'Morning4545!', operationalTotal: 65_000_000 })
  const b = latestOpeningBoundary(morning.shiftId)
  eq('الف: افتتاح با همان نشستِ بسته زنجیر می‌شود (SOURCE_SEGMENT)', b?.fromShiftId, night.shiftId)
  eq('الف: پایهٔ پذیرفته‌شده از نشست شب می‌آید (CHAINED)', b?.baselineSource, 'CHAINED')
  eq('الف: انتظار افتتاح = پایه + گردش شب (۷۰٬۰۰۰٬۰۰۰)', n(b?.operationalExpectedTotal), 70_000_000)
  eq('الف: شمردهٔ نمونهٔ مالک ۶۵٬۰۰۰٬۰۰۰ است', n(b?.observedOperationalTotal), 65_000_000)
  eq('الف: کسری ۵٬۰۰۰٬۰۰۰ است، نه اضافهٔ ۷۰٬۰۰۰٬۰۰۰', n(b?.newDifference), -5_000_000)
  eq('الف: عدد مرجع (نظری) هم همان کسری ۵٬۰۰۰٬۰۰۰ را می‌دهد', n(b?.totalTheoreticalDifference), -5_000_000)
  eq('الف: اختلاف، پروندهٔ اختلاف می‌سازد', n(seed.one('SELECT COUNT(*) AS n FROM "CustodyDiscrepancyCase" WHERE boundaryId=(SELECT id FROM "CustodyAggregateBoundary" WHERE toShiftId=? ORDER BY id DESC LIMIT 1)', morning.shiftId)?.n ?? 0), 1)
  await closeActiveSession('Morning4545!')
}

// ───────────── داستان ب: همان شب، با شمارش شاهد صبح (۴-۱۰۴) ─────────────
{
  const night = await custodyService.open({ userId: nightWorker, password: 'Night4545!', operationalTotal: 2_000_000 })
  await cashSale(nightWorker, 'Night4545!', 700_000)
  const rollover = await forceAutoClose(night.shiftId)
  const before = seed.one('SELECT nightExpectedCash FROM "CustodyResolution" WHERE id=?', rollover.resolutionId)
  eq('ب: «نقد مورد انتظار» شب = ۲٬۰۰۰٬۰۰۰ + ۷۰۰٬۰۰۰', n(before?.nightExpectedCash), 2_700_000)

  // شاهد با مجموع واقعی کشو و کارت‌خوان، بی یادداشت (ورودی تازهٔ فرم)
  const witness = await custodyService.recoverUnattended({
    resolutionId: rollover.resolutionId,
    userId: morningWorker,
    password: 'Morning4545!',
    operationalTotal: 2_700_000
  })
  eq('ب: شمارش شاهد بی یادداشت ثبت می‌شود (تطبیق کامل)', witness?.session?.id > 0, true)
  const resolution = seed.one('SELECT status, nightExpectedCash, provisionalDifference, evidence FROM "CustodyResolution" WHERE id=?', rollover.resolutionId)
  eq('ب: پروندهٔ شب بسته می‌شود', resolution?.status, 'RESOLVED')
  eq('ب: «نقد مورد انتظار» همان عدد شاهد/مرز است (۲٬۷۰۰٬۰۰۰)', n(resolution?.nightExpectedCash), 2_700_000)
  eq('ب: اختلاف موقت شاهد صفر است', n(resolution?.provisionalDifference), 0)
  const session = seed.one('SELECT expectedCash, countedTotal, cashDifference FROM "CashSession" WHERE id=(SELECT cashSessionId FROM "CustodyResolution" WHERE id=?)', rollover.resolutionId)
  eq('ب: «نقد مورد انتظار» CashSession هم همان عدد مرز است', n(session?.expectedCash), 2_700_000)
  eq('ب: شمارش شاهد همان مجموع است', n(session?.countedTotal), 2_700_000)
  eq('ب: اختلاف CashSession صفر است', n(session?.cashDifference), 0)
  const witnessBoundary = seed.one(
    'SELECT boundaryKind, fromShiftId, baselineSource, operationalExpectedTotal, newDifference FROM "CustodyAggregateBoundary" WHERE boundaryKind=? ORDER BY id DESC LIMIT 1',
    'MORNING_WITNESS'
  )
  eq('ب: مرز تجمیعی شاهد ثبت می‌شود', witnessBoundary?.boundaryKind, 'MORNING_WITNESS')
  eq('ب: مرز شاهد به نشست شب وصل است', witnessBoundary?.fromShiftId, night.shiftId)
  eq('ب: انتظار مرز شاهد = پایه + گردش نشست', n(witnessBoundary?.operationalExpectedTotal), 2_700_000)
  eq('ب: اختلاف مرز شاهد صفر است', n(witnessBoundary?.newDifference), 0)

  // افتتاح بعد از شاهد: با شمارش شاهد (مسیر امروز، بدون تغییر عدد)
  const morning = await custodyService.open({ userId: morningWorker, password: 'Morning4545!', operationalTotal: 2_700_000 })
  const b = latestOpeningBoundary(morning.shiftId)
  eq('ب: افتتاح بعد از شاهد، مرزِ ۴-۵ نمی‌گیرد (شبِ بسته‌شده مرز پایانی دارد)', b?.fromShiftId == null, true)
  eq('ب: انتظار افتتاح بعد از شاهد = شمارش شاهد (۲٬۷۰۰٬۰۰۰)', n(b?.operationalExpectedTotal), 2_700_000)
  eq('ب: افتتاح بعد از شاهد بی‌مغایرت است', n(b?.newDifference), 0)
  await closeActiveSession('Morning4545!')

  // شمارش نادرست شاهد بدون یادداشت همچنان رد می‌شود (سیاست آستانه دست‌نخورده)
  const night2 = await custodyService.open({ userId: nightWorker, password: 'Night4545!', operationalTotal: 1_000_000 })
  await cashSale(nightWorker, 'Night4545!', 500_000)
  const rollover2 = await forceAutoClose(night2.shiftId)
  let noteRequired = null
  try {
    await custodyService.recoverUnattended({ resolutionId: rollover2.resolutionId, userId: morningWorker, password: 'Morning4545!', countedCash: 1_300_000 })
    noteRequired = 'accepted'
  } catch (error) {
    noteRequired = String(error?.message ?? '').includes('مغایرت صندوق') ? 'note-required' : String(error?.message ?? '').slice(0, 40)
  }
  eq('ب: شاهد با اختلاف بالای آستانه بدون یادداشت رد می‌شود', noteRequired, 'note-required')
  const retried = await custodyService.recoverUnattended({
    resolutionId: rollover2.resolutionId,
    userId: morningWorker,
    password: 'Morning4545!',
    countedCash: 1_300_000,
    note: 'کسری واقعی شمارش صبح ثبت شد.'
  })
  eq('ب: قرارداد قدیمی countedCash (مجموع) هم پذیرفته می‌شود', retried?.session?.id > 0, true)
  const retrySession = seed.one('SELECT expectedCash, cashDifference FROM "CashSession" WHERE id=?', retried.session.id)
  eq('ب: اختلاف شاهدِ با یادداشت هم با انتظار تجمیعی سنجیده می‌شود (۱٬۵۰۰٬۰۰۰)', n(retrySession?.expectedCash), 1_500_000)
  eq('ب: کسری واقعی ۲۰۰٬۰۰۰ (بالای آستانه) ثبت می‌شود', n(retrySession?.cashDifference), -200_000)
}

// ───────── داستان ج: شبِ تعیین‌تکلیف‌شدهٔ مدیر (مرزی ثبت نمی‌شود) ─────────
{
  const night = await custodyService.open({ userId: nightWorker, password: 'Night4545!', operationalTotal: 5_000_000 })
  await cashSale(nightWorker, 'Night4545!', 10_000_000)
  const rollover = await forceAutoClose(night.shiftId)
  await custodyService.resolveUnresolved({
    resolutionId: rollover.resolutionId,
    managerUserId: manager,
    managerPassword: 'Manager45!',
    countedCash: 15_000_000,
    reason: 'شب بازِ داستان ج با مدیر تعیین تکلیف شد.'
  })
  eq('ج: تعیین تکلیف مدیر مرز تجمیعی ثبت نمی‌کند (تشخیص ۴-۵ همان را می‌پوشاند)', boundaryCountFrom(night.shiftId), 0)
  const morning = await custodyService.open({ userId: morningWorker, password: 'Morning4545!', operationalTotal: 15_000_000 })
  const b = latestOpeningBoundary(morning.shiftId)
  eq('ج: افتتاح بعد از شبِ تعیین‌تکلیف‌شده به همان نشست زنجیر می‌شود', b?.fromShiftId, night.shiftId)
  eq('ج: انتظار = پایه + گردش (۵٬۰۰۰٬۰۰۰ + ۱۰٬۰۰۰٬۰۰۰)', n(b?.operationalExpectedTotal), 15_000_000)
  eq('ج: با شمارشِ مدیر بی‌مغایرت است', n(b?.newDifference), 0)
  await closeActiveSession('Morning4545!')
}

// ───────── داستان د: EXPIRED_UNRESOLVED (تحویلِ تمام‌شده هنگام بستن خودکار) ─────────
{
  const night = await custodyService.open({ userId: nightWorker, password: 'Night4545!', operationalTotal: 8_000_000 })
  await cashSale(nightWorker, 'Night4545!', 2_000_000)
  await custodyService.handoverStart({ password: 'Night4545!', operationalTotal: 10_000_000, toUserId: receiver, idempotencyKey: 'b6-expired-handover' })
  const rollover = await forceAutoClose(night.shiftId)
  eq('د: تحویلِ باز هنگام بستن خودکار EXPIRED_UNRESOLVED می‌شود', seed.one('SELECT endKind FROM "CustodyShiftMeta" WHERE shiftId=?', night.shiftId)?.endKind, 'EXPIRED_UNRESOLVED')
  eq('د: تحویلِ نیمه‌کاره مرز پایانی ندارد', boundaryCountFrom(night.shiftId), 0)
  const morning = await custodyService.open({ userId: morningWorker, password: 'Morning4545!', operationalTotal: 10_000_000 })
  const b = latestOpeningBoundary(morning.shiftId)
  eq('د: افتتاح بعد از EXPIRED_UNRESOLVED به همان نشست زنجیر می‌شود', b?.fromShiftId, night.shiftId)
  eq('د: انتظار = پایه + گردش (۸٬۰۰۰٬۰۰۰ + ۲٬۰۰۰٬۰۰۰)', n(b?.operationalExpectedTotal), 10_000_000)
  eq('د: بی‌مغایرت', n(b?.newDifference), 0)
  await closeActiveSession('Morning4545!')
}

// ───────── داستان ه: شبِ آرشیو (CUSTODIAN_ARCHIVED_UNRESOLVED) ─────────
{
  const night = await custodyService.open({ userId: nightWorker, password: 'Night4545!', operationalTotal: 4_000_000 })
  await cashSale(nightWorker, 'Night4545!', 1_000_000)
  await custodyService.archiveActiveCustodian({
    userId: nightWorker,
    reason: 'آرشیو مسئول شب در آزمون زنجیره ۴-۵',
    archiveInTx: async () => true
  })
  eq('ه: آرشیو شب را CUSTODIAN_ARCHIVED_UNRESOLVED می‌بندد', seed.one('SELECT endKind FROM "CustodyShiftMeta" WHERE shiftId=?', night.shiftId)?.endKind, 'CUSTODIAN_ARCHIVED_UNRESOLVED')
  eq('ه: آرشیو مرز پایانی ثبت نمی‌کند', boundaryCountFrom(night.shiftId), 0)
  const morning = await custodyService.open({ userId: morningWorker, password: 'Morning4545!', operationalTotal: 5_000_000 })
  const b = latestOpeningBoundary(morning.shiftId)
  eq('ه: افتتاح بعد از شبِ آرشیو به همان نشست زنجیر می‌شود', b?.fromShiftId, night.shiftId)
  eq('ه: انتظار = پایه + گردش (۴٬۰۰۰٬۰۰۰ + ۱٬۰۰۰٬۰۰۰)', n(b?.operationalExpectedTotal), 5_000_000)
  eq('ه: بی‌مغایرت', n(b?.newDifference), 0)
  await closeActiveSession('Morning4545!')
}

// ───────── داستان و: مسیرهای دیگر عیناً همان عدد امروز (بستن نهایی) ─────────
{
  const night = await custodyService.open({ userId: nightWorker, password: 'Night4545!', operationalTotal: 2_000_000 })
  await cashSale(nightWorker, 'Night4545!', 1_000_000)
  await custodyService.finalClose({ password: 'Night4545!', operationalTotal: 3_000_000 })
  const closed = seed.one('SELECT id FROM "Shift" WHERE closedAt IS NOT NULL ORDER BY id DESC LIMIT 1')
  eq('و: بستن نهایی مرز پایانی خودش را دارد', boundaryCountFrom(closed.id), 1)
  const morning = await custodyService.open({ userId: morningWorker, password: 'Morning4545!', operationalTotal: 3_000_000 })
  const b = latestOpeningBoundary(morning.shiftId)
  eq('و: افتتاح بعد از بستن نهایی مسیر GLOBAL خودش را دارد (بدون fromShiftId)', b?.fromShiftId == null, true)
  eq('و: انتظار افتتاح = شمارشِ بستن نهایی (۳٬۰۰۰٬۰۰۰)', n(b?.operationalExpectedTotal), 3_000_000)
  eq('و: بی‌مغایرت', n(b?.newDifference), 0)
  // زنجیرهٔ نظریِ همان روز (کسری‌های انباشتهٔ داستان‌های قبلی همین «روز») دست
  // نمی‌خورد و صفر نمی‌شود؛ بازنشانی مرجع فقط با شروع روز تازه (۴-۱۵) رخ می‌دهد.
  eq('و: زنجیرهٔ نظریِ همان روز ادامه می‌یابد (ریست نمی‌شود)', n(b?.totalTheoreticalDifference) < 0, true)
}

console.log(`\n${bad === 0 ? '✓' : '✗'} ${ok} بررسی موفق · ${bad} ناموفق`)
process.exitCode = bad ? 1 : 0
