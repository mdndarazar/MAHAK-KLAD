// N15: چرخهٔ پاداش بین شیفت‌ها؛ وصول cash/card بابت x دقیقاً یک‌بار به مرجع صندوق/کارتخوان می‌رسد.
// node --import ./test/harness/register.mjs tests/reward-credit/reward-clawback-cashbox-n15.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-n15-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { cashboxService } = await import('../../src/main/services/CashboxService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-n15')
const today = toJalaliDate(new Date())
const s1 = seed.insert('Shift', { name: 'صدور پاداش', number: 1, dayJalali: today, openedAt: Date.now() - 3000, userId })
let s2 = 0
let s3 = 0
const cash = seed.insert('PaymentMethod', { key: 'N15-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 }))
const category = seed.category('reward-n15')
const product = seed.product('reward-n15', category)
const variant = (code: string, price: number) => {
  const id = seed.variant(product, code)
  sql.prepare('UPDATE "ProductVariant" SET stock=100, salePrice=? WHERE id=?').run(price, id)
  return id
}
const A = variant('n15-a', 300_000)
const B = variant('n15-b', 99_700_000)
const F: any = await salesService.create({
  userId, shiftId: s1,
  lines: [
    { variantId: A, qty: 1, unitPrice: 300_000, discount: 0, tax: 0 },
    { variantId: B, qty: 1, unitPrice: 99_700_000, discount: 0, tax: 0 }
  ],
  payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }]
} as any)
const grant = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
assert.ok(grant, 'N15: در صندوق ۱ پاداش صادر شود')
sql.prepare('UPDATE "Shift" SET closedAt=? WHERE id=?').run(Date.now(), s1)
s2 = seed.insert('Shift', { name: 'خرج پاداش', number: 2, dayJalali: today, openedAt: Date.now(), userId })
const rewardCode = (sql.prepare('SELECT code FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any).code
const C = variant('n15-c', 5_000_000)
await salesService.create({
  userId, shiftId: s2,
  lines: [{ variantId: C, qty: 1, unitPrice: 5_000_000, discount: 0, tax: 0 }],
  storeCredits: [{ code: rewardCode, requestedAmount: 500_000 }],
  payments: [{ methodId: cash, amount: 4_500_000, destination: 'CASH' }]
} as any)
sql.prepare('UPDATE "Shift" SET closedAt=? WHERE id=?').run(Date.now(), s2)
s3 = seed.insert('Shift', { name: 'تسویه پاداش', number: 3, dayJalali: today, openedAt: Date.now(), userId })
const returnLine = sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(F.id, A) as any
const ret: any = await salesService.createReturn({
  userId, shiftId: s3, invoiceId: F.id, full: false,
  lines: [{ saleItemId: Number(returnLine.id), qty: 1 }],
  refundMethod: 'CASH', refundAmount: 300_000, rewardClawbackCash: 100_000, rewardClawbackCard: 100_000
} as any)
const clawbackCashIn = sql.prepare("SELECT amount,shiftId FROM \"CashMovement\" WHERE refType='RewardClawbackPayment' AND refId=? AND type='CASH_IN'").get(Number(ret.id)) as any
assert.equal(Number(clawbackCashIn.amount), 100_000, 'N15: فقط سهم نقدی تفاوت x در CashMovement ثبت شود')
const clawbackLedger: any = sql.prepare('SELECT customerPaidCash,customerPaidCard,originTerminalNumber FROM "RewardClawbackPayment" WHERE returnId=?').get(Number(ret.id))
assert.equal(Number(clawbackLedger.customerPaidCash), 100_000, 'N15: سهم نقدی در دفتر clawback ثبت باشد')
assert.equal(Number(clawbackLedger.customerPaidCard), 100_000, 'N15: سهم کارتی در دفتر clawback ثبت باشد')
assert.equal(clawbackLedger.originTerminalNumber, null, 'N15: main box به صورت null ثبت شود')
assert.equal(Number(clawbackCashIn.shiftId), s3, 'N15: وجه به صندوقِ شیفت برگشت نسبت داده شود')
assert.equal(Number(sql.prepare("SELECT COUNT(*) AS n FROM \"CashMovement\" WHERE refType='RewardClawbackPayment' AND refId=? AND shiftId=?").get(Number(ret.id), s1).n), 0, 'N15: صندوق صدور آلوده نشود')
assert.equal(Number(sql.prepare("SELECT COUNT(*) AS n FROM \"CashMovement\" WHERE refType='RewardClawbackPayment' AND refId=? AND shiftId=?").get(Number(ret.id), s2).n), 0, 'N15: صندوق خرج آلوده نشود')
const close = await cashboxService.close({ shiftId: s3, explicitShift: true, userId, openingFloat: 0, countedCash: 100_000, closeShift: false } as any)
assert.equal(Number(close.cashClose?.expectedCash ?? close.expectedCash), 100_000, 'N15: سهم نقدی x فقط در انتظار نقد بیاید')
assert.equal(Number(close.cashClose?.components?.cardExpected ?? 0), 100_000, 'N15: سهم کارتی x فقط در انتظار کارتخوان بیاید')
assert.equal(Number(close.cashClose?.cashDifference ?? close.cashDifference ?? close.difference), 0, 'N15: شمارش دقیق نقد مغایرت نسازد')
const physical = await cashboxService.expectedPhysicalTotal({ shiftId: s3 })
assert.equal(Number(physical.cash), 100_000)
assert.equal(Number(physical.card), 100_000)
assert.equal(Number(physical.total), 200_000, 'N15: official MAIN+7+8 شامل cash+card هرکدام یک‌بار باشد')
const report: any = await salesService.reportRows({ shiftId: s3 } as any)
assert.equal(Number(report.totals.cashTotal), 100_000, 'N15: گزارش کنترل باید clawback نقدی را به کاشی کشو اضافه کند')
assert.equal(Number(report.totals.cardTotal), 100_000, 'N15: گزارش کنترل باید clawback کارتی را به کاشی کارتخوان اضافه کند')
assert.equal(Number(report.totals.receivedTotal), 200_000, 'N15: عدد مرجع گزارش باید جمع نقد و کارت clawback را یک‌بار اضافه کند')
console.log('N15 three-shift reward cash/card reference PASS')
