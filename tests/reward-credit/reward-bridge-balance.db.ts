// دفتر آزمون S24 و S39 (بخش ۹-۳ و ۱۱): پل تطبیق بعد از هر سناریوی بازپرداخت x صفر-تراز است.
// هر سناریو روی همان روز ثبت می‌شود؛ بعد از هر یک، «بی‌توضیح» باید صفر بماند (تراکمی).
// S2: بازپرداخت ۲۹٫۵، x = ۵۰۰ هزار. S3: مشتری ۲۰۰ هزار نقد می‌دهد (ورودی صندوق). S4: فروشگاه ۱۰۰ هزار می‌دهد.
// S16: مشتری ۱۰۰ هزار نقد می‌دهد.
// S5 نیز داخل ماتریس است: برگشت جزئی با بارکد قبلی + وجه نقد، همراه با پاداش خرج‌شده.
// K1 کنترل مستقلِ همان جفت‌سازی بدون پاداش را حفظ می‌کند تا رگرسیون مالیِ عمومی جدا سنجیده شود.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-bridge-balance.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-bridge-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService, saleWhere } = await import('../../src/main/services/SalesService.ts')
const { issueStoreCredit } = await import('../../src/main/services/StoreCreditService.ts')
const { buildStatements, readBridgeSources } = await import('../../src/main/services/accountingReport.ts')
const { cashboxService } = await import('../../src/main/services/CashboxService.ts')
const { toJalaliDate, jalaliStartOfDay, jalaliEndOfDay } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-bridge')
const today = toJalaliDate(new Date())
const shiftId = seed.insert('Shift', { name: 'reward-bridge', number: 1, dayJalali: today, openedAt: Date.now() - 3600_000, userId })
const cash = seed.insert('PaymentMethod', { key: 'RB-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(
  JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
)
const cat = seed.category('reward-bridge-cat')
const prod = seed.product('reward-bridge-prod', cat)
let seq = 0
const mk = (price: number) => {
  const id = seed.variant(prod, `rb-${++seq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=500, salePrice=? WHERE id=?').run(price, id)
  return id
}
const lineOf = (inv: number, v: number) => Number((sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(inv, v) as any).id)
const bridgeSnapshot = async () => {
  const filter = { fromJalali: today, toJalali: today }
  const scope = { where: saleWhere(filter), from: jalaliStartOfDay(today), to: jalaliEndOfDay(today), period: { fromJalali: today, toJalali: today, source: 'explicit' }, filter } as any
  const { statements } = await buildStatements(scope, { withDrillDown: false })
  const rewardSources = await readBridgeSources(scope, 'storeCreditIssuedReward')
  const creditIssueSources = await readBridgeSources(scope, 'storeCreditIssued')
  return { ...(statements as any), rewardSources, creditIssueSources }
}
async function priorCode(amount: number) {
  const c: any = await issueStoreCredit(db as any, {
    amount, source: 'EXCHANGE', userId, issuedAt: new Date(), days: null,
    multiUse: false, maxUses: 1, carryRemainder: true, restrictScope: 'ALL', status: 'ACTIVE'
  } as any)
  return c.code as string
}
let expectedRewardIssued = 0
let expectedRewardConsumed = 0
let expectedRewardClawback = 0
let expectedPriorIssued = 0
let expectedShiftCash = 0
async function scenario(tag: string, opts: {
  a: number; b: number; prior?: number; cashPaid?: number; spend?: number;
  returnLine: 'A' | 'B'; refund: number; customerCash?: number; threshold: number
}) {
  const before = tag === 'K1' ? await bridgeSnapshot() : null
  // آستانه‌ی هر سناریو جدا (S2–S4 با ۱۰۰ میلیون، S5 و S16 با ۱۰ میلیون)
  sql.prepare("UPDATE \"Setting\" SET value=? WHERE key='credit.reward'").run(
    JSON.stringify({ enabled: true, thresholdX: opts.threshold, rewardY: 500_000 })
  )
  const A = mk(opts.a), B = mk(opts.b)
  const cashPaid = opts.cashPaid ?? (opts.a + opts.b - (opts.prior ?? 0))
  const storeCredits = opts.prior ? [{ code: await priorCode(opts.prior), requestedAmount: opts.prior }] : []
  const F: any = await salesService.create({
    userId, shiftId,
    lines: [
      { variantId: A, qty: 1, unitPrice: opts.a, discount: 0, tax: 0 },
      { variantId: B, qty: 1, unitPrice: opts.b, discount: 0, tax: 0 }
    ],
    storeCredits, payments: [{ methodId: cash, amount: cashPaid, destination: 'CASH' }]
  } as any)
  expectedShiftCash += cashPaid
  // آستانه‌ی بسیار بزرگ = بدون پاداش (کنترل: پل باید بدون x هم صفر-تراز باشد)
  const reward = opts.threshold < 1_000_000_000_000
  const grant = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
  if (reward) {
    assert.ok(grant, `${tag}: grant پاداش باید موجود باشد`)
    expectedRewardIssued += Number(grant.rewardAmount)
    assert.equal(grant.status, 'ISSUED', `${tag}: پاداش صادر شود`)
    const C = mk(5_000_000)
    const spend = opts.spend ?? 500_000
    expectedRewardConsumed += spend
    await salesService.create({
      userId, shiftId,
      lines: [{ variantId: C, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
      storeCredits: [{ code: (sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any).code, requestedAmount: spend }],
      payments: [{ methodId: cash, amount: 5_000_000 - spend, destination: 'CASH' }]
    } as any)
    expectedShiftCash += 5_000_000 - spend
  }
  const line = opts.returnLine === 'A' ? A : B
  const ret: any = await salesService.createReturn({
    userId, shiftId, invoiceId: F.id, full: false,
    lines: [{ saleItemId: lineOf(F.id, line), qty: 1 }], refundMethod: 'CASH', refundAmount: opts.refund,
    ...(opts.customerCash ? { rewardClawbackCash: opts.customerCash } : {})
  } as any)
  if (reward) {
    const postReturnGrant = sql.prepare('SELECT clawbackAmount FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)) as any
    expectedRewardClawback += Number(postReturnGrant.clawbackAmount)
  }
  if (opts.prior) expectedPriorIssued += opts.prior
  expectedShiftCash += Number(opts.customerCash ?? 0) - Number(ret.refundAmount ?? 0)
  const report = await bridgeSnapshot()
  const u = Number(report.bridge.unexplained)
  console.log(`${tag}: unexplained=${u}`)
  assert.equal(u, 0, `${tag}: پل صفر-تراز باشد`)
  if (tag === 'K1' && before) {
    const returnId = Number(ret.id ?? ret.returnId)
    const successor = sql.prepare('SELECT id, amount FROM "StoreCredit" WHERE returnId=?').get(returnId) as any
    assert.ok(successor, 'K-1: اعتبار جایگزین برگشت واقعاً ساخته شود')
    assert.equal(Number(successor.amount), 2_000_000, 'K-1: کل سهم ۲ میلیونی بارکد قبلی برگردد')
    assert.equal(Number(report.cash.netCashMovement) - Number(before.cash.netCashMovement), 1_000_000,
      'K-1: وجه واقعی خالص باید ۸ میلیون دریافت − ۷ میلیون بازپرداخت باشد؛ اصلاح پل نباید آن را تغییر دهد')
    const issuedRow = (snapshot: any) => Number(snapshot.bridge.rows.find((row: any) => row.key === 'storeCreditIssued')?.amount ?? 0)
    assert.equal(issuedRow(report), issuedRow(before), 'K-1: جفت‌سازی فقط پل را اصلاح کند و اعتبار خالص صادرشده را تغییر ندهد')
    const issuedSourcesTotal = (snapshot: any) => snapshot.creditIssueSources.sources.reduce((sum: number, source: any) => sum + Number(source.amount), 0)
    assert.equal(issuedSourcesTotal(report), issuedRow(report), 'K-1: جمع ریزمصدرها با ردیف پل هم‌خوان بماند')
    assert.equal(report.creditIssueSources.sources.some((source: any) => Number(source.id) === Number(successor.id)), false,
      'K-1: اعتبار جفت‌شده در ریزمصدرِ اعتبار صادرشده دوباره شمرده نشود')
  }
  if (reward) {
    assert.equal(Number(report.storeCredits.issuedLifecycleReward), expectedRewardIssued, `${tag}: صدورهای پاداش در سبد مستقل گزارش شوند`)
    assert.equal(report.rewardSources.sources.reduce((sum: number, source: any) => sum + Number(source.amount), 0), expectedRewardIssued, `${tag}: ریز گزارش N14 با جمع سبد پاداش برابر باشد`)
    assert.ok(report.rewardSources.sources.every((source: any) => !String(source.label).match(/[A-Z0-9]{6,}/)), `${tag}: ریز گزارش کد قابل‌خرج بارکد را افشا نکند`)
    assert.equal(Number(report.storeCredits.issuedUnbacked), expectedPriorIssued, `${tag}: فقط اعتبارهای قبلیِ بی‌سند در unbacked باشند، نه grantهای پاداش`)
    assert.equal(Number(report.storeCredits.issuedLifecycleOther), expectedPriorIssued, `${tag}: فقط اعتبارهای قبلی در other باشند، نه صدور پاداش`)
    assert.equal(Number(report.storeCredits.rewardIssued), expectedRewardIssued, `${tag}: REWARD_ISSUED`)
    assert.equal(Number(report.storeCredits.rewardConsumed), expectedRewardConsumed, `${tag}: REWARD_CONSUMED`)
    assert.equal(Number(report.storeCredits.rewardVoided), 0, `${tag}: REWARD_VOIDED فقط ماندهٔ استفاده‌نشده را بشمارد`)
    assert.equal(Number(report.storeCredits.rewardOutstanding), 0, `${tag}: REWARD_OUTSTANDING بعد از ابطال صفر شود`)
    assert.equal(Number(report.storeCredits.rewardClawback), expectedRewardClawback, `${tag}: REWARD_CLAWBACK`)
  }
}

await scenario('S2', { a: 30_000_000, b: 70_000_000, returnLine: 'A', refund: 30_000_000, threshold: 100_000_000 })
await scenario('S3', { a: 300_000, b: 99_700_000, returnLine: 'A', refund: 300_000, customerCash: 200_000, threshold: 100_000_000 })
await scenario('S4', { a: 600_000, b: 99_400_000, returnLine: 'A', refund: 600_000, threshold: 100_000_000 })
await scenario('S16', { a: 400_000, b: 9_600_000, returnLine: 'A', refund: 400_000, customerCash: 100_000, threshold: 10_000_000 })
// S5: اعتبار قبلی + وجه واقعی؛ اعتبار قبلی در برگشت جانشین می‌گیرد و باید در drill پل جفت شود.
await scenario('S5', { a: 9_000_000, b: 1_000_000, prior: 2_000_000, cashPaid: 8_000_000, returnLine: 'A', refund: 7_000_000, threshold: 10_000_000 })
// S33: برگشت کل مبلغ به بارکد قبلی و مشتری تفاوت ۵۰۰ هزاری x را نقد می‌پردازد.
await scenario('S33', { a: 1_000_000, b: 9_000_000, prior: 8_000_000, cashPaid: 2_000_000, returnLine: 'A', refund: 0, customerCash: 500_000, threshold: 10_000_000 })
// K-1 (کنترل پایه بدون پاداش): برگشتِ ۹ میلیون از فاکتور ۱۰ میلیونیِ ۲ اعتبار + ۸ نقد؛
// ۷ میلیون نقد پس داده و ۲ میلیون اعتبار جانشین می‌شود. پل باید صفر بماند و مرجع وجه فقط +۱ میلیون تغییر کند.
await scenario('K1', { a: 9_000_000, b: 1_000_000, prior: 2_000_000, cashPaid: 8_000_000, returnLine: 'A', refund: 7_000_000, threshold: 1_000_000_000_000 })
const cashPreview = await cashboxService.expectedPhysicalTotal({ shiftId })
assert.equal(Number(cashPreview.total), expectedShiftCash, 'S39/S24: پیش‌نمایش رسمی صندوق با جمع نقد مورد انتظار هم‌خوان باشد')
const cashClose = await cashboxService.close({ shiftId, explicitShift: true, userId, openingFloat: 0, countedCash: expectedShiftCash, closeShift: false } as any)
assert.equal(Number(cashClose.cashClose?.expectedCash ?? cashClose.expectedCash), expectedShiftCash,
  'S39/S24: بستن صندوق پس از ماتریس برگشت‌ها با جمع واقعی نقد هم‌خوان باشد')
assert.equal(Number(cashClose.cashClose?.cashDifference ?? cashClose.cashDifference ?? cashClose.difference), 0,
  'S39/S24: ماتریس روش‌های cash تفاوت صندوق نسازد')
console.log('S24 bridge (S2, S3, S4, S5, S16, S33) + K-1 (credit-return pairing) + S39 cashbox OK')
