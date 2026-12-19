// دفتر آزمون R10، S11 و N8 (بخش ۶ و ۱۵-۲/۳/۴):
// - R10: فاکتور دوم G با بارکد پاداش F و N ≥ X ⇒ پاداش جدید از G (sourceInvoiceId = G).
// - S11: برگشت G که پاداش F را خرج کرده ⇒ پاداش G طبق N خودش؛ پاداش F دست‌نخورده.
// - N8: بارکد پاداش هیچ نقدی (CashMovement) تولید نمی‌کند.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-second-invoice-p10.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-r10-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-r10')
const shiftId = seed.insert('Shift', { name: 'reward-r10', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'M-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(
  JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
)
const categoryId = seed.category('reward-r10-cat')
const productId = seed.product('reward-r10-prod', categoryId)
let n = 0
const mk = (price: number) => {
  const id = seed.variant(productId, `r10-${++n}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=50, salePrice=? WHERE id=?').run(price, id)
  return id
}
const one = (sqlText: string, ...args: any[]) => sql.prepare(sqlText).get(...args) as any
const cnt = (sqlText: string, ...args: any[]) => Number(one(sqlText, ...args).n)

// F: ۱۰۰ میلیون نقد ⇒ پاداش ۵۰۰ هزار
const A = mk(30_000_000), B = mk(70_000_000)
const F: any = await salesService.create({
  userId, shiftId,
  lines: [
    { variantId: A, qty: 1, unitPrice: 30_000_000, discount: 0, tax: 0 },
    { variantId: B, qty: 1, unitPrice: 70_000_000, discount: 0, tax: 0 }
  ],
  payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }]
} as any)
const gF = one('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?', F.id)
assert.equal(gF.status, 'ISSUED', 'F: پاداش ISSUED')
const bcF = Number(gF.storeCreditId)
const codeF = one('SELECT code FROM "StoreCredit" WHERE id=?', bcF).code

// G: ۱۰۰ میلیون = ۵۰۰ هزار با بارکد F + ۹۹٫۵ میلیون نقد ⇒ N ≥ X ⇒ پاداش جدید از G
const C = mk(100_000_000)
const G: any = await salesService.create({
  userId, shiftId,
  lines: [{ variantId: C, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 }],
  storeCredits: [{ code: codeF, requestedAmount: 500_000 }],
  payments: [{ methodId: cash, amount: 99_500_000, destination: 'CASH' }]
} as any)

// ---------- R10 ----------
const gG = one('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?', G.id)
assert.ok(gG, 'R10: فاکتور دوم با بارکد پاداش و N ≥ X ⇒ پاداش جدید')
assert.equal(gG.status, 'ISSUED', 'R10: پاداش G ISSUED')
const bcG = one('SELECT * FROM "StoreCredit" WHERE id=?', Number(gG.storeCreditId))
assert.equal(Number(bcG.amount), 500_000, 'R10: مبلغ بارکد G = Y')
assert.equal(Number(bcG.sourceInvoiceId), G.id, 'R10: sourceInvoiceId = فاکتور دوم')
assert.equal(one('SELECT status FROM "StoreCredit" WHERE id=?', bcF).status, 'USED', 'R10: بارکد F مصرف شده')

// ---------- N8: بارکد نقد نمی‌شود ----------
const cashFromBarcodeMoves = cnt(
  "SELECT COUNT(*) AS n FROM \"CashMovement\" WHERE refType LIKE '%StoreCredit%' AND refId IN (?, ?)", bcF, Number(gG.storeCreditId)
)
assert.equal(cashFromBarcodeMoves, 0, 'N8: هیچ CashMovement از بارکد پاداش')
const barcodePayRows = sql.prepare('SELECT methodId FROM "Payment" WHERE invoiceId=? AND storeCreditId IS NOT NULL').all(G.id) as any[]
assert.ok(barcodePayRows.length >= 1, 'N8: پرداخت بارکد روی G ثبت شده')
for (const r of barcodePayRows) {
  const m = one('SELECT kind FROM "PaymentMethod" WHERE id=?', Number(r.methodId))
  assert.ok(!m || String(m.kind) !== 'CASH', 'N8: پرداخت بارکد نقدی نیست')
}

// ---------- S11: برگشت G که پاداش F را خرج کرده ----------
const linesG = sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?').all(G.id) as any[]
await salesService.createReturn({
  userId, shiftId, invoiceId: G.id, full: true,
  lines: linesG.map((l) => ({ saleItemId: Number(l.id), qty: 1 })),
  refundMethod: 'CASH', refundAmount: 99_500_000 // ۵۰۰ هزار با بارکد پرداخت شده و نقدی برنمی‌گردد
} as any)
const gG2 = one('SELECT status FROM "SaleRewardGrant" WHERE id=?', Number(gG.id))
assert.equal(gG2.status, 'VOIDED', 'S11: پاداش G طبق N خودش (برگشت کامل ⇒ باطل)')
const gF2 = one('SELECT status, clawbackAmount FROM "SaleRewardGrant" WHERE id=?', Number(gF.id))
assert.equal(gF2.status, 'ISSUED', 'S11: پاداش F دست‌نخورده (ISSUED)')
assert.equal(Number(gF2.clawbackAmount), 0, 'S11: x پاداش F صفر')
assert.equal(one('SELECT status FROM "StoreCredit" WHERE id=?', bcF).status, 'USED', 'S11: بارکد F همچنان USED')

console.log('R10 / S11 / N8 OK')
