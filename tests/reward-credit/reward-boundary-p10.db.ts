// دفتر آزمون مرزها (R2، R7، S35، S36): آستانه‌ی X = ۱۰۰ میلیون، Y = ۵۰۰ هزار.
// R2: N = ۹۹٫۹ میلیون ⇒ بدون پاداش. R7: N = X ⇒ صادر. S35: برگشت N را یک ریال زیر X می‌برد ⇒ باطل.
// S36: برگشت N را دقیقاً X نگه می‌دارد ⇒ معتبر، بارکد جدید نیست.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-boundary-p10.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-boundary-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-boundary')
const shiftId = seed.insert('Shift', { name: 'reward-boundary', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'M-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(
  JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
)
const categoryId = seed.category('reward-boundary-cat')
const productId = seed.product('reward-boundary-prod', categoryId)
let n = 0
const mk = (price: number) => {
  const id = seed.variant(productId, `b-${++n}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=50, salePrice=? WHERE id=?').run(price, id)
  return id
}
const lineOf = (invoiceId: number, variantId: number) =>
  Number((sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(invoiceId, variantId) as any).id)
const grantOf = (invoiceId: number) => sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(invoiceId) as any
const countGrants = () => Number((sql.prepare('SELECT COUNT(*) AS n FROM "SaleRewardGrant"').get() as any).n)

async function invoiceWith(total: number) {
  // دو قلم: یکی ۳۰ میلیون و باقی‌مانده با قلم دوم، تا جمع دقیقاً total شود
  const A = mk(30_000_000), B = mk(total - 30_000_000)
  const F: any = await salesService.create({
    userId, shiftId,
    lines: [
      { variantId: A, qty: 1, unitPrice: 30_000_000, discount: 0, tax: 0 },
      { variantId: B, qty: 1, unitPrice: total - 30_000_000, discount: 0, tax: 0 }
    ],
    payments: [{ methodId: cash, amount: total, destination: 'CASH' }]
  } as any)
  return { F, A, B }
}

// ---------- R2: ۹۹٫۹ میلیون ⇒ بدون پاداش ----------
{
  const before = countGrants()
  const { F } = await invoiceWith(99_900_000)
  assert.equal(grantOf(F.id), undefined, 'R2: بدون بارکد پاداش')
  assert.equal(countGrants(), before, 'R2: هیچ SaleRewardGrant جدیدی')
}

// ---------- R7: N دقیقاً X ⇒ صادر ----------
const r7 = await invoiceWith(100_000_000)
{
  const g = grantOf(r7.F.id)
  assert.ok(g, 'R7: N = X باید پاداش صادر کند')
  assert.equal(g.status, 'ISSUED', 'R7: ISSUED')
}

// ---------- S35: برگشت N را یک ریال زیر X می‌برد ⇒ پاداش باطل ----------
{
  // N قبل از برگشت = X + ۱۰ ریال (۳۰ + (۷۰ − ۱) + ۱۱ میلیون)؛ برگشت قلم ۱۱ ریالی ⇒ N = X − ۱ ⇒ باطل
  const extra = mk(11)
  const inv: any = await salesService.create({
    userId, shiftId,
    lines: [
      { variantId: mk(30_000_000), qty: 1, unitPrice: 30_000_000, discount: 0, tax: 0 },
      { variantId: mk(69_999_999), qty: 1, unitPrice: 69_999_999, discount: 0, tax: 0 },
      { variantId: extra, qty: 1, unitPrice: 11, discount: 0, tax: 0 }
    ],
    payments: [{ methodId: cash, amount: 100_000_010, destination: 'CASH' }]
  } as any)
  const g0 = grantOf(inv.id)
  assert.ok(g0, 'S35: N = X + ۱۰ ریال باید پاداش داشته باشد')
  await salesService.createReturn({
    userId, shiftId, invoiceId: inv.id, full: false,
    lines: [{ saleItemId: lineOf(inv.id, extra), qty: 1 }], refundMethod: 'CASH', refundAmount: 11
  } as any)
  const g = sql.prepare('SELECT status FROM "SaleRewardGrant" WHERE id=?').get(Number(g0.id)) as any
  assert.equal(g.status, 'VOIDED', 'S35: N = X − ۱ ⇒ پاداش VOIDED')
  const live = sql.prepare("SELECT COUNT(*) AS n FROM \"StoreCredit\" WHERE sourceInvoiceId=? AND source='REWARD' AND status IN ('ACTIVE','PARTIALLY_USED','DRAFT')").get(inv.id) as any
  assert.equal(Number(live.n), 0, 'S35: هیچ بارکد زنده‌ی پاداش نماند')
}

// ---------- S36: برگشت N را دقیقاً X نگه می‌دارد ⇒ معتبر، بارکد جدید نیست ----------
{
  const extra = mk(10)
  const inv: any = await salesService.create({
    userId, shiftId,
    lines: [
      { variantId: mk(30_000_000), qty: 1, unitPrice: 30_000_000, discount: 0, tax: 0 },
      { variantId: mk(70_000_000), qty: 1, unitPrice: 70_000_000, discount: 0, tax: 0 },
      { variantId: extra, qty: 1, unitPrice: 10, discount: 0, tax: 0 }
    ],
    payments: [{ methodId: cash, amount: 100_000_010, destination: 'CASH' }]
  } as any)
  const g0 = grantOf(inv.id)
  assert.ok(g0, 'S36: N = X + ۱۰ ریال باید پاداش داشته باشد')
  const before = countGrants()
  await salesService.createReturn({
    userId, shiftId, invoiceId: inv.id, full: false,
    lines: [{ saleItemId: lineOf(inv.id, extra), qty: 1 }], refundMethod: 'CASH', refundAmount: 10
  } as any)
  const g = sql.prepare('SELECT status FROM "SaleRewardGrant" WHERE id=?').get(Number(g0.id)) as any
  assert.notEqual(g.status, 'VOIDED', 'S36: N = X ⇒ پاداش معتبر (نه باطل)')
  assert.equal(countGrants(), before, 'S36: بارکد پاداش جدیدی صادر نشود')
}

console.log('reward boundaries OK')
