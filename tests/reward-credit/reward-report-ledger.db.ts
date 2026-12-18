// دادهٔ دفتری ساختگی؛ این آزمون مسیر ثبت تسویهٔ واقعی را اثبات نمی‌کند.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-report-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
process.env.HARNESS_SAFE_STORAGE = '1'
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { cashboxService } = await import('../../src/main/services/CashboxService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const db = harnessClient(), seed = makeSeeder(db), now = Date.now()
const day = toJalaliDate(new Date(now))
const user = seed.user('reward report')
const shift = seed.insert('Shift', { name: 'reward', number: 1, dayJalali: day, openedAt: now - 3600000, userId: user })
const otherShift = seed.insert('Shift', { name: 'other', number: 2, dayJalali: day, openedAt: now - 3600000, userId: user, closedAt: now - 1000 })
const inv = seed.invoice({ grandTotal: 100_000_000 })
const ret = seed.insert('SaleReturn', { invoiceId: inv.id, kind: 'RETURN', total: 300_000, refundMethod: 'NONE', returnedAt: now - 3000, shiftId: shift, userId: user, originTerminalNumber: 2 })
const range = { fromJalali: day, toJalali: day }
const read = async (filter: any = {}) => {
  const result = await salesService.reportRows({ ...range, ...filter })
  assert.ok(result.accounting, JSON.stringify(result.warnings))
  return result
}
const baseline = await read({ shiftId: shift, returnOrigin: 2 })
const baseCash = baseline.accounting!.cash.cashReceived, baseCard = baseline.accounting!.cash.cardReceived
seed.insert('RewardClawbackPayment', { grantId: 1, returnId: ret, clawbackAmount: 500_000, customerPaidCash: 120_000, customerPaidCard: 80_000, method: 'MIXED', idempotencyKey: 'report-mixed', createdAt: now - 2000 })
const report = await read({ shiftId: shift, returnOrigin: 2 })
assert.equal(report.accounting!.cash.cashReceived - baseCash, 120_000)
assert.equal(report.accounting!.cash.cardReceived - baseCard, 80_000)
assert.equal(report.accounting!.bridge.rows.find((r: any) => r.key === 'rewardClawbackSettled')?.amount, 500_000)
assert.equal((await read({ shiftId: shift, returnOrigin: 1 })).accounting!.cash.cashReceived, baseCash)
assert.equal((await read({ shiftId: otherShift, returnOrigin: 2 })).accounting!.cash.cashReceived, baseCash)
const box = await cashboxService.expectedPhysicalTotal({ ...range, box: 2 })
const wrongBox = await cashboxService.expectedPhysicalTotal({ ...range, box: 1 })
assert.equal(box.cash - wrongBox.cash, 120_000)
assert.equal(box.card - wrongBox.card, 80_000)
assert.equal(box.total - wrongBox.total, 200_000)
// ثبت پس از پایان بازه نباید گزارش تاریخی را تغییر دهد.
const lateRet = seed.insert('SaleReturn', { invoiceId: inv.id, kind: 'RETURN', total: 0, refundMethod: 'NONE', returnedAt: now - 3000, shiftId: shift, userId: user, originTerminalNumber: 2 })
seed.insert('RewardClawbackPayment', { grantId: 2, returnId: lateRet, clawbackAmount: 900_000, customerPaidCash: 900_000, method: 'CASH', idempotencyKey: 'report-future', createdAt: now + 3 * 86400000 })
const historical = await read({ shiftId: shift, returnOrigin: 2 })
assert.equal(historical.accounting!.cash.cashReceived - baseCash, 120_000)
assert.equal(historical.accounting!.bridge.rows.find((r: any) => r.key === 'rewardClawbackSettled')?.amount, 500_000)
// تعویض پول را در Payment ثبت می‌کند: دفتر نباید آن را برای بار دوم بشمارد.
const exch = seed.insert('SaleReturn', { invoiceId: inv.id, kind: 'EXCHANGE', total: 0, refundMethod: 'NONE', returnedAt: now - 3000, shiftId: shift, userId: user, originTerminalNumber: 2 })
seed.insert('RewardClawbackPayment', { grantId: 3, returnId: exch, clawbackAmount: 100_000, customerPaidCash: 100_000, method: 'CASH', idempotencyKey: 'report-exchange', createdAt: now - 1000 })
const withExchange = await read({ shiftId: shift, returnOrigin: 2 })
assert.equal(withExchange.accounting!.cash.cashReceived - baseCash, 120_000)
assert.equal(withExchange.accounting!.bridge.rows.find((r: any) => r.key === 'rewardClawbackSettled')?.amount, 600_000)
db.$harness.db.prepare('UPDATE "SaleReturn" SET voidedAt=? WHERE id IN (?, ?)').run(now, ret, exch)
const afterVoid = await read({ shiftId: shift, returnOrigin: 2 })
assert.equal(afterVoid.accounting!.cash.cashReceived, baseCash)
assert.equal(afterVoid.accounting!.bridge.rows.some((r: any) => r.key === 'rewardClawbackSettled'), false)
console.log('reward-report-ledger.db: PASS')
