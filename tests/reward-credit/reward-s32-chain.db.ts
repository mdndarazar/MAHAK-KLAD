// دفتر آزمون S32 و S34 (بخش ۱۵-۳): زنجیرهٔ کامل؛ ماندهٔ reward پس از افت آستانه می‌سوزد.
// X = ۱۰۰ میلیون، Y = ۵۰۰ هزار. F = ۱۰۰ میلیون نقد (A = ۳۰، B = ۷۰)، پاداش ۵۰۰ هزار.
// G = ۵ میلیون (C1 = ۲۰۰ هزار، C2 = ۴٫۸ میلیون؛ ۵۰۰ هزار پاداش + ۴٫۵ میلیون نقد).
// برگشت C1 ⇒ جانشین REWARD ۲۰۰ هزار (usedAmount = ۳۰۰). H = ۵۰ هزار با همان جانشین ⇒ usedAmount = ۳۵۰.
// برگشت F ⇒ x = ۳۵۰ هزار؛ N = ۷۰ زیر آستانه؛ بازپرداخت خالص ۲۹٫۶۵ میلیون.
// مانده‌ی زنجیره = ۱۵۰ هزار ⇒ می‌سوزد؛ reward successor صادر نمی‌شود.
// پس از برگشت H، سهم clawback تسویه‌شده طبق قانون موجود اعتبار، به credit عادی برمی‌گردد.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-s32-chain.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-s32-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService, saleWhere } = await import('../../src/main/services/SalesService.ts')
const { cashboxService } = await import('../../src/main/services/CashboxService.ts')
const { buildStatements, readBridgeSources } = await import('../../src/main/services/accountingReport.ts')
const { toJalaliDate, jalaliStartOfDay, jalaliEndOfDay } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-s32')
const shiftId = seed.insert('Shift', { name: 'reward-s32', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cashMethodId = seed.insert('PaymentMethod', { key: 'S32-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(
  JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
)
const categoryId = seed.category('reward-s32-cat')
const productId = seed.product('reward-s32-prod', categoryId)
const mk = (code: string, price: number) => {
  const id = seed.variant(productId, code)
  sql.prepare('UPDATE "ProductVariant" SET stock=50, salePrice=? WHERE id=?').run(price, id)
  return id
}
const lineOf = (invoiceId: number, variantId: number) =>
  Number((sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(invoiceId, variantId) as any).id)

const A = mk('s32-A', 30_000_000)
const B = mk('s32-B', 70_000_000)
const F: any = await salesService.create({
  userId, shiftId,
  lines: [
    { variantId: A, qty: 1, unitPrice: 30_000_000, discount: 0, tax: 0 },
    { variantId: B, qty: 1, unitPrice: 70_000_000, discount: 0, tax: 0 }
  ],
  payments: [{ methodId: cashMethodId, amount: 100_000_000, destination: 'CASH' }]
} as any)
const grant = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
assert.equal(grant.status, 'ISSUED', 'پاداش F صادر شده باشد')
const rewardCode = (sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any).code

const C1 = mk('s32-C1', 200_000)
const C2 = mk('s32-C2', 4_800_000)
const G: any = await salesService.create({
  userId, shiftId,
  lines: [
    { variantId: C1, qty: 1, unitPrice: 200_000, discount: 0, tax: 0 },
    { variantId: C2, qty: 1, unitPrice: 4_800_000, discount: 0, tax: 0 }
  ],
  storeCredits: [{ code: rewardCode, requestedAmount: 500_000 }],
  payments: [{ methodId: cashMethodId, amount: 4_500_000, destination: 'CASH' }]
} as any)
assert.ok(G.id, 'G با خرج کامل پاداش ثبت شود')

// برگشت جزئی C1 از G ⇒ جانشین REWARD ۲۰۰ هزار با sourceInvoiceId = F
await salesService.createReturn({
  userId, shiftId, invoiceId: G.id, full: false,
  lines: [{ saleItemId: lineOf(G.id, C1), qty: 1 }], refundMethod: 'CASH', refundAmount: 0
} as any)
const r2 = sql.prepare("SELECT * FROM \"StoreCredit\" WHERE returnId IS NOT NULL AND source='REWARD'").get() as any
assert.ok(r2, 'جانشین ۲۰۰ هزاری صادر شود')
assert.equal(Number(r2.amount), 200_000)
assert.equal(Number(r2.sourceInvoiceId), F.id, 'جانشین sourceInvoiceId = فاکتور اصلی F')
let lineage = sql.prepare('SELECT * FROM "StoreCreditLineage" WHERE id=?').get(Number(r2.lineageId)) as any
assert.equal(Number(lineage.usedAmount), 300_000, 'پس از برگشت C1، مصرف خالص ۳۰۰ هزار')

// خرج ۵۰ هزار از جانشین روی H
const H1 = mk('s32-H', 50_000)
const H: any = await salesService.create({
  userId, shiftId,
  lines: [{ variantId: H1, qty: 1, unitPrice: 50_000, discount: 0, tax: 0 }],
  storeCredits: [{ code: r2.code, requestedAmount: 50_000 }],
  payments: []
} as any)
const hLineId = lineOf(H.id, H1)
lineage = sql.prepare('SELECT * FROM "StoreCreditLineage" WHERE id=?').get(Number(r2.lineageId)) as any
assert.equal(Number(lineage.usedAmount), 350_000, 'پس از خرج H، مصرف خالص ۳۵۰ هزار')

// برگشت F ⇒ x = ۳۵۰ هزار؛ بازپرداخت خالص ۲۹٫۶۵ میلیون
const ret: any = await salesService.createReturn({
  userId, shiftId, invoiceId: F.id, full: false,
  lines: [{ saleItemId: lineOf(F.id, A), qty: 1 }], refundMethod: 'CASH', refundAmount: 30_000_000
} as any)
const rid = Number(ret.id)
const g = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)) as any
assert.equal(g.status, 'VOIDED', 'N = ۷۰ < ۱۰۰ ⇒ باطل')
assert.equal(Number(g.clawbackAmount), 350_000, 'S32: x = ۳۵۰ هزار (نه ۵۵۰)')
const sr = sql.prepare('SELECT refundAmount FROM "SaleReturn" WHERE id=?').get(rid) as any
assert.equal(Number(sr.refundAmount), 29_650_000, 'S32: بازپرداخت خالص = ۳۰ − ۰٫۳۵')
const cm = sql.prepare("SELECT amount FROM \"CashMovement\" WHERE type='RETURN_REFUND' AND refId=?").get(rid) as any
assert.equal(Number(cm.amount), 29_650_000, 'از کشو فقط بازپرداخت خالص خارج شود')
const originalPayments = sql.prepare('SELECT overpayAmount FROM "Payment" WHERE invoiceId=? AND voidedAt IS NULL').all(F.id) as any[]
assert.equal(originalPayments.reduce((sum, row) => sum + Number(row.overpayAmount ?? 0), 0), 0,
  'S39/S43: زنجیرهٔ S32 بدون اضافه‌دریافت و هشدار overpay کاذب ثبت شود')

// مانده‌ی ۱۵۰ هزار باید بسوزد؛ R2 قبلی باطل و جانشین پاداش صادر نشود
const r2Now = sql.prepare('SELECT status, voidedAt FROM "StoreCredit" WHERE id=?').get(Number(r2.id)) as any
assert.equal(r2Now.status, 'CANCELED', 'S34: R2 باطل شد')
assert.ok(r2Now.voidedAt, 'R2 با voidedAt باطل شود')
const successors = sql.prepare("SELECT * FROM \"StoreCredit\" WHERE returnId=? AND source='REWARD'").all(rid) as any[]
assert.equal(successors.length, 0, 'برای ماندهٔ سوخته هیچ reward successor صادر نشود')
assert.equal(Number(sql.prepare('SELECT voidedUnusedAmount FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)).voidedUnusedAmount), 150_000)

// S34: R2 باطل‌شده قابل خرج نیست
const K1 = mk('s32-K', 150_000)
await assert.rejects(
  salesService.create({
    userId, shiftId,
    lines: [{ variantId: K1, qty: 1, unitPrice: 150_000, discount: 0, tax: 0 }],
    storeCredits: [{ code: r2.code, requestedAmount: 150_000 }],
    payments: []
  } as any),
  'S34: خرج از R2 باطل‌شده رد شود'
)

// S39: پیش از برگشت H، همان زنجیره از گزارش واقعی پل/اعتبار عبور کند؛ صدور جانشین
// و Redemption با دوباره‌شماری وارد مغایرت پل نشوند.
const today = toJalaliDate(new Date())
const filter = { fromJalali: today, toJalali: today }
const scope = {
  where: saleWhere(filter),
  from: jalaliStartOfDay(today),
  to: jalaliEndOfDay(today),
  period: { fromJalali: today, toJalali: today, source: 'explicit' },
  filter
} as any
const { statements } = await buildStatements(scope, { withDrillDown: false })
const report: any = statements
assert.equal(Number(report.bridge.unexplained), 0, 'S39: پل زنجیرهٔ S32 صفر-تراز باشد')
assert.equal(Number(report.storeCredits.rewardClawback), 350_000, 'S39: گزارش x را دقیقاً یک‌بار بشمارد')
assert.equal(Number(report.storeCredits.rewardOutstanding), 0, 'S39: ماندهٔ پاداش سوخته در اعتبارهای فعال شمرده نشود')
assert.equal(Number(report.storeCredits.rewardVoided), 150_000, 'S39: ماندهٔ ۱۵۰هزاری در مقدار باطل‌شده گزارش شود')
assert.equal(Number(report.bridge.rows.find((row: any) => row.key === 'storeCreditIssued')?.amount), 200_000,
  'S39: R2 برگشت مقصد وارد پل باشد اما R3 ماندهٔ جانشین برگشت ریشه دوباره‌شماری نشود')
const issuedDrill: any = await readBridgeSources(scope, 'storeCreditIssued')
const issuedIds = new Set((issuedDrill.sources ?? []).map((row: any) => Number(row.id)))
assert.equal(issuedIds.has(Number(r2.id)), true, 'S39: R2 مقصد در ریزمنبع پل باقی بماند')
assert.equal((issuedDrill.sources ?? []).reduce((sum: number, row: any) => sum + Number(row.amount), 0), 200_000,
  'S39: جمع ریزمنابع با ردیف پل برابر باشد')

// S42: پس از clawback، تعویض هم‌قیمت H باید با همان اعتبارِ قبلاً تسویه‌شده تأمین شود؛
// فروشنده نباید دوباره از مشتری ۵۰هزار ریال بگیرد یا عدد مرجع را بالا ببرد.
const replacement = mk('s32-H-replacement', 50_000)
const exchangePreview: any = await salesService.previewExchangeFunding({
  invoiceId: H.id, lines: [{ saleItemId: hLineId, qty: 1 }],
  replacements: [{ variantId: replacement, qty: 1, unitPrice: 50_000, discount: 0, tax: 0 }],
  discountTransferOption: 'NO'
} as any)
assert.equal(exchangePreview.ok, true, exchangePreview.error)
assert.equal(Number(exchangePreview.rewardClawback ?? 0), 0, 'S42: clawback قبلاً در فاکتور ریشه ثبت شده؛ دوباره تسویه نشود')
assert.equal(Number(exchangePreview.effectiveDiff), 0, 'S42: اعتبار ۵۰هزاریِ clawback‌شده، جایگزین هم‌قیمت را کامل تأمین کند')
assert.equal(Number(exchangePreview.exchangeCreditApplied), 50_000, 'S42: اعتبارِ قبلاً تسویه‌شده برای کالای جایگزین اعمال شود')
const cashBeforeHExchange = Number(sql.prepare("SELECT COALESCE(SUM(amount),0) n FROM \"CashMovement\" WHERE type IN ('EXCHANGE_CASH_IN','EXCHANGE_REFUND')").get().n)
const hExchange: any = await salesService.createExchange({
  userId, shiftId, invoiceId: H.id, lines: [{ saleItemId: hLineId, qty: 1 }],
  replacements: [{ variantId: replacement, qty: 1, unitPrice: 50_000, discount: 0, tax: 0 }],
  discountTransferOption: 'NO', expectedSettlementDiff: Number(exchangePreview.effectiveDiff),
  expectedRewardClawback: Number(exchangePreview.rewardClawback ?? 0)
} as any)
assert.equal(Number(hExchange.diff), 0, 'S42: مابه‌التفاوت ثبت‌شده صفر باشد')
assert.equal(Number(hExchange.sourceCreditRestoredAmount ?? 0), 0, 'سهم مصرف‌شده برای کالای جایگزین به کار رفت، پس credit جداگانه صادر نشود')
const hExchangeCredit: any = sql.prepare('SELECT amount,creditRestored FROM \"CreditReturnAllocation\" WHERE returnId=? AND sourceCreditId=?').get(Number(hExchange.returnId), Number(r2.id))
assert.equal(Number(hExchangeCredit.amount), 50_000)
assert.equal(Number(hExchangeCredit.creditRestored), 0, 'سهم منبع در همان تعویض مصرف شد، نه اینکه دوباره برگردد')
const exchangeTender: any = sql.prepare('SELECT COALESCE(SUM(p.amount),0) amount FROM \"Payment\" p JOIN \"PaymentMethod\" m ON m.id=p.methodId WHERE p.invoiceId=? AND m.kind=\'EXCHANGE_CREDIT\'').get(Number(hExchange.exchangeInvoiceId))
assert.equal(Number(exchangeTender.amount), 50_000, 'ارزش برگشتی به‌عنوان tender غیرنقدی تعویض ثبت شود')
const realTender: any = sql.prepare('SELECT COALESCE(SUM(p.amount),0) amount FROM "Payment" p JOIN "PaymentMethod" m ON m.id=p.methodId WHERE p.invoiceId=? AND m.kind IN (\'CASH\',\'CARD\')').get(Number(hExchange.exchangeInvoiceId))
assert.equal(Number(realTender.amount), 0, 'تعویض هم‌قیمت هیچ دریافت واقعی نقد/کارت ندارد')
const cashAfterHExchange = Number(sql.prepare("SELECT COALESCE(SUM(amount),0) n FROM \"CashMovement\" WHERE type IN ('EXCHANGE_CASH_IN','EXCHANGE_REFUND')").get().n)
assert.equal(cashAfterHExchange, cashBeforeHExchange, 'S42: تعویض هم‌قیمت نباید پول نقد تازه یا تغییر مرجع صندوق بسازد')
assert.equal(Number(sql.prepare("SELECT COUNT(*) n FROM \"StoreCredit\" WHERE returnId=? AND source='REWARD'").get(Number(hExchange.returnId)).n), 0, 'پاداش باطل‌شده احیا نشود')
// Stage 2: an exchange cheaper by 10,000 returns only the unused settled slice as ordinary credit.
const hExchangeLine: any = sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?').get(Number(hExchange.exchangeInvoiceId))
const cheaperReplacement = mk('s32-H-stage2-cheaper', 40_000)
const stage2Preview: any = await salesService.previewExchangeFunding({
  invoiceId: Number(hExchange.exchangeInvoiceId), lines: [{ saleItemId: Number(hExchangeLine.id), qty: 1 }],
  replacements: [{ variantId: cheaperReplacement, qty: 1, unitPrice: 40_000, discount: 0, tax: 0 }],
  discountTransferOption: 'NO'
} as any)
assert.equal(stage2Preview.ok, true, stage2Preview.error)
assert.equal(Number(stage2Preview.effectiveDiff), 0, 'تعویض ارزان‌تر با ۱۰هزار اعتبار برگشتی، پول تازه از مشتری نمی‌گیرد')
assert.equal(Number(stage2Preview.sourceCreditRestoration), 10_000, 'فقط سهم پرداخت‌شدهٔ باقی‌مانده بازگردد')
const stage2Exchange: any = await salesService.createExchange({
  userId, shiftId, invoiceId: Number(hExchange.exchangeInvoiceId),
  lines: [{ saleItemId: Number(hExchangeLine.id), qty: 1 }],
  replacements: [{ variantId: cheaperReplacement, qty: 1, unitPrice: 40_000, discount: 0, tax: 0 }],
  discountTransferOption: 'NO', refundMode: 'STORE_CREDIT',
  expectedSettlementDiff: Number(stage2Preview.effectiveDiff), expectedRewardClawback: 0
} as any)
const returnedStage2Credit: any = sql.prepare("SELECT amount,source FROM \"StoreCredit\" WHERE returnId=? AND source='EXCHANGE'").get(Number(stage2Exchange.returnId))
assert.ok(returnedStage2Credit, 'باقی‌ماندهٔ پرداخت‌شدهٔ تعویض ارزان‌تر به اعتبار عادی برگردد')
assert.equal(Number(returnedStage2Credit.amount), 10_000)
assert.equal(String(returnedStage2Credit.source), 'EXCHANGE')
const cashPreview = await cashboxService.expectedPhysicalTotal({ shiftId })
assert.equal(Number(cashPreview.total), 74_850_000, 'S39/S42: مرجع صندوق بعد از تعویض هم‌قیمت ثابت بماند')
const cashClose = await cashboxService.close({ shiftId, explicitShift: true, userId, openingFloat: 0, countedCash: 74_850_000, closeShift: false } as any)
assert.equal(Number(cashClose.cashClose?.expectedCash ?? cashClose.expectedCash), 74_850_000)
assert.equal(Number(cashClose.cashClose?.cashDifference ?? cashClose.cashDifference ?? cashClose.difference), 0)
console.log('S32/S34/S39/S42 post-clawback equal-price exchange PASS')
