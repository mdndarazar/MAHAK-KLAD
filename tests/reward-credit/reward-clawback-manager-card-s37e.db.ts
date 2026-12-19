// دفتر آزمون S37(ه) و S38 و N4 (بخش ۹، ۱۰ و ۱۵-۳/۴):
// - S37(ه): کارت‌به‌کارت مدیر برای تفاوت x رد می‌شود و هیچ ردیفی ثبت نمی‌شود.
// - S38: صدور گروهی و دستی source = REWARD رد می‌شود، حتی با رمز مدیر.
// - N4: تغییر تنظیم پاداش بعد از صدور، بارکد و فاکتور قبلی را تغییر نمی‌دهد.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-clawback-manager-card-s37e.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-s37e-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { bulkIssueCredits, issueStoreCredit } = await import('../../src/main/services/StoreCreditService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('@shared/receipt')
const { prisma } = await import('../../src/main/db/client.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-s37e')
const shiftId = seed.insert('Shift', { name: 'reward-s37e', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'M-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(
  JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
)
const categoryId = seed.category('reward-s37e-cat')
const productId = seed.product('reward-s37e-prod', categoryId)
let n = 0
const mk = (price: number) => {
  const id = seed.variant(productId, `e-${++n}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=50, salePrice=? WHERE id=?').run(price, id)
  return id
}
const lineOf = (invoiceId: number, variantId: number) =>
  Number((sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(invoiceId, variantId) as any).id)

// ---------- S37(ه) و N4: F = ۱۰۰ میلیون = ۳۰ + ۶۹٫۷ + ۰٫۳ ----------
const A = mk(30_000_000), B = mk(69_700_000), D = mk(300_000)
const F: any = await salesService.create({
  userId, shiftId,
  lines: [
    { variantId: A, qty: 1, unitPrice: 30_000_000, discount: 0, tax: 0 },
    { variantId: B, qty: 1, unitPrice: 69_700_000, discount: 0, tax: 0 },
    { variantId: D, qty: 1, unitPrice: 300_000, discount: 0, tax: 0 }
  ],
  payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }]
} as any)
const grant = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
assert.equal(grant.status, 'ISSUED', 'پاداش F صادر شده')
const bcId = Number(grant.storeCreditId)
const code = (sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(bcId) as any).code

// خرج کامل ۵۰۰ هزار تا x = ۵۰۰ هزار شود
const C = mk(5_000_000)
await salesService.create({
  userId, shiftId,
  lines: [{ variantId: C, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
  storeCredits: [{ code, requestedAmount: 500_000 }],
  payments: [{ methodId: cash, amount: 4_500_000, destination: 'CASH' }]
} as any)

const invoicesBefore = Number((sql.prepare('SELECT COUNT(*) AS n FROM "SaleReturn"').get() as any).n)
const payBefore = Number((sql.prepare('SELECT COUNT(*) AS n FROM "RewardClawbackPayment"').get() as any).n)
let err: any = null
try {
  await salesService.createReturn({
    userId, shiftId, invoiceId: F.id, full: false,
    lines: [{ saleItemId: lineOf(F.id, D), qty: 1 }], refundMethod: 'CARD_TO_CARD', refundAmount: 300_000
  } as any)
} catch (e) { err = e }
assert.ok(err, 'S37(ه): کارت‌به‌کارت مدیر برای تفاوت x باید رد شود')
assert.match(String(err.message), /کارت‌به‌کارت|بارکد اعتباری/, 'S37(ه): پیام رد باید روش را بگوید')
assert.equal(Number((sql.prepare('SELECT COUNT(*) AS n FROM "SaleReturn"').get() as any).n), invoicesBefore, 'S37(ه): برگشتی ثبت نشود')
assert.equal(Number((sql.prepare('SELECT COUNT(*) AS n FROM "RewardClawbackPayment"').get() as any).n), payBefore, 'S37(ه): پرداخت x ثبت نشود')
const g1 = sql.prepare('SELECT status, clawbackAmount FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)) as any
assert.equal(g1.status, 'ISSUED', 'S37(ه): پاداش دست‌نخورده')
assert.equal(Number(g1.clawbackAmount), 0, 'S37(ه): x هنوز صفر')

// N4: تغییر تنظیم بعد از صدور
sql.prepare("UPDATE \"Setting\" SET value=? WHERE key='credit.reward'").run(
  JSON.stringify({ enabled: true, thresholdX: 200_000_000, rewardY: 900_000 })
)
const g2 = sql.prepare('SELECT status, amount FROM "StoreCredit" WHERE id=?').get(bcId) as any
assert.equal(Number(g2.amount), 500_000, 'N4: مبلغ بارکد قبلی با تنظیم جدید عوض نشود')
const gr2 = sql.prepare('SELECT status FROM "SaleRewardGrant" WHERE id=?').get(Number(grant.id)) as any
assert.equal(gr2.status, 'ISSUED', 'N4: پاداش قبلی ISSUED بماند')
// فاکتور جدید ۱۵۰ میلیونی با X تازه = ۲۰۰ میلیون: بدون پاداش
const E = mk(150_000_000)
const H: any = await salesService.create({
  userId, shiftId,
  lines: [{ variantId: E, qty: 1, unitPrice: 150_000_000, discount: 0, tax: 0 }],
  payments: [{ methodId: cash, amount: 150_000_000, destination: 'CASH' }]
} as any)
assert.equal(Number(sql.prepare('SELECT COUNT(*) AS n FROM "SaleRewardGrant" WHERE invoiceId=?').get(H.id).n), 0, 'N4: فاکتور بعدی با آستانه‌ی جدید')

// ---------- S38: صدور گروهی و دستی REWARD رد ----------
{
  let e1: any = null
  try {
    await bulkIssueCredits({ count: 1, amountEach: 500_000, source: 'REWARD', managerPassword: DEFAULT_MANAGER_PASSWORD, userId } as any)
  } catch (e) { e1 = e }
  assert.ok(e1 && /پاداش/.test(String(e1.message)), 'S38: صدور گروهی REWARD رد شود')
  let e2: any = null
  try {
    await bulkIssueCredits({ count: 1, amountEach: 500_000, source: 'REWARD', managerPassword: DEFAULT_MANAGER_PASSWORD, overrideReason: 'تست', userId } as any)
  } catch (e) { e2 = e }
  assert.ok(e2 && /پاداش/.test(String(e2.message)), 'S38: با override هم رد شود')
  const cnt = Number((sql.prepare("SELECT COUNT(*) AS n FROM \"StoreCredit\" WHERE source='REWARD'").get() as any).n)
  assert.equal(cnt, 1, 'S38: فقط بارکد فاکتور منبع F وجود داشته باشد (H زیر آستانه‌ی جدید است)')
  let e3: any = null
  try {
    await issueStoreCredit(prisma, { source: 'REWARD', amount: 500_000, userId } as any)
  } catch (e) { e3 = e }
  assert.ok(e3 && /پاداش/.test(String(e3.message)), 'S38: صدور دستی REWARD بدون فاکتور منبع رد شود')
}

console.log('S37(ه) / S38 / N4 OK')
process.exit(0)
