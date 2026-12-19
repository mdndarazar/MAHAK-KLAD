// دفتر آزمون S24 و S39 (بخش ۹-۳ و ۱۱): پل تطبیق بعد از هر سناریوی بازپرداخت x صفر-تراز است.
// هر سناریو روی همان روز ثبت می‌شود؛ بعد از هر یک، «بی‌توضیح» باید صفر بماند (تراکمی).
// S2: بازپرداخت ۲۹٫۵، x = ۵۰۰ هزار. S3: مشتری ۲۰۰ هزار نقد می‌دهد (ورودی صندوق). S4: فروشگاه ۱۰۰ هزار می‌دهد.
// S16: مشتری ۱۰۰ هزار نقد می‌دهد.
// **خارج از این تست (نقص قدیمی، باز):** S5 (برگشت جزئی با بارکد قبلی ترکیبی) پل را ۲ میلیون باز می‌گذارد.
// این نقص روی پایه‌ی cc079c3 هم بدون هیچ پاداش رخ می‌دهد (کنترل بدون پاداش)، پس از کد پاداش نیست.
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
const { buildStatements } = await import('../../src/main/services/accountingReport.ts')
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
const bridgeUnexplained = async () => {
  const filter = { fromJalali: today, toJalali: today }
  const { statements } = await buildStatements(
    { where: saleWhere(filter), from: jalaliStartOfDay(today), to: jalaliEndOfDay(today), period: { fromJalali: today, toJalali: today, source: 'explicit' }, filter } as any,
    { withDrillDown: false }
  )
  return Number((statements as any).bridge.unexplained)
}
async function priorCode(amount: number) {
  const c: any = await issueStoreCredit(db as any, {
    amount, source: 'EXCHANGE', userId, issuedAt: new Date(), days: null,
    multiUse: false, maxUses: 1, carryRemainder: true, restrictScope: 'ALL', status: 'ACTIVE'
  } as any)
  return c.code as string
}
async function scenario(tag: string, opts: {
  a: number; b: number; prior?: number; cashPaid?: number; spend?: number;
  returnLine: 'A' | 'B'; refund: number; customerCash?: number; threshold: number
}) {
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
  // آستانه‌ی بسیار بزرگ = بدون پاداش (کنترل: پل باید بدون x هم صفر-تراز باشد)
  const reward = opts.threshold < 1_000_000_000_000
  const grant = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
  if (reward) {
    assert.equal(grant.status, 'ISSUED', `${tag}: پاداش صادر شود`)
    const C = mk(5_000_000)
    const spend = opts.spend ?? 500_000
    await salesService.create({
      userId, shiftId,
      lines: [{ variantId: C, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
      storeCredits: [{ code: (sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any).code, requestedAmount: spend }],
      payments: [{ methodId: cash, amount: 5_000_000 - spend, destination: 'CASH' }]
    } as any)
  }
  const line = opts.returnLine === 'A' ? A : B
  await salesService.createReturn({
    userId, shiftId, invoiceId: F.id, full: false,
    lines: [{ saleItemId: lineOf(F.id, line), qty: 1 }], refundMethod: 'CASH', refundAmount: opts.refund,
    ...(opts.customerCash ? { rewardClawbackCash: opts.customerCash } : {})
  } as any)
  const u = await bridgeUnexplained()
  console.log(`${tag}: unexplained=${u}`)
  assert.equal(u, 0, `${tag}: پل صفر-تراز باشد`)
}

await scenario('S2', { a: 30_000_000, b: 70_000_000, returnLine: 'A', refund: 30_000_000, threshold: 100_000_000 })
await scenario('S3', { a: 300_000, b: 99_700_000, returnLine: 'A', refund: 300_000, customerCash: 200_000, threshold: 100_000_000 })
await scenario('S4', { a: 600_000, b: 99_400_000, returnLine: 'A', refund: 600_000, threshold: 100_000_000 })
await scenario('S16', { a: 400_000, b: 9_600_000, returnLine: 'A', refund: 400_000, customerCash: 100_000, threshold: 10_000_000 })
console.log('S24 bridge (S2, S3, S4, S16) OK')
