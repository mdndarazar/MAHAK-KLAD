// منابع ریزبین از دفتر ساختگی: این آزمون مسیر تسویهٔ عملیاتی نیست.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-report-sources-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { financialInspectorService } = await import('../../src/main/services/financialInspectorService.ts')
const { readBridgeSources, resolveAccountingReadScope } = await import('../../src/main/services/accountingReport.ts')
const { SETTING_KEYS } = await import('../../src/shared/receipt.ts')
const { PANEL_KEYS } = await import('../../src/shared/panels.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const db = harnessClient(), seed = makeSeeder(db), now = Date.now(), day = toJalaliDate(new Date())
seed.setting(SETTING_KEYS.panelLocks, { [PANEL_KEYS.salesReports]: false })
const user = seed.user('report-clawback'), shift = seed.insert('Shift', { name: 's', number: 1, dayJalali: day, openedAt: now - 20000, userId: user })
const invoice = seed.invoice({ grandTotal: 1_000_000 })
const ret = seed.insert('SaleReturn', { invoiceId: invoice.id, kind: 'RETURN', total: 100_000, returnedAt: now - 10_000, returnedAtJalali: day, shiftId: shift })
const ex = seed.insert('SaleReturn', { invoiceId: invoice.id, kind: 'EXCHANGE', total: 0, returnedAt: now - 9000, returnedAtJalali: day, shiftId: shift })
const put = (grantId: number, returnId: number, amount: number, createdAt = now - 1000, customerPaidCash = 0, customerPaidCard = 0) => seed.insert('RewardClawbackPayment', { grantId, returnId, clawbackAmount: amount, customerPaidCash, customerPaidCard, method: 'OFFSET', idempotencyKey: `sources-${grantId}`, createdAt })
put(1, ret, 200_000, now - 1000, 30_000, 20_000); put(2, ret, 300_000, now - 1000, 40_000, 10_000); put(3, ex, 100_000, now - 1000, 999_000, 999_000)
put(4, ret, 900_000, now + 3 * 86400000)
const cashMethod = seed.insert('PaymentMethod', { key: 'SOURCES-CASH', label: 'نقد', kind: 'CASH', isActive: true })
seed.insert('Payment', { invoiceId: invoice.id, methodId: cashMethod, amount: 200_000, kind: 'CASH', destination: 'CASH', seq: 1, paidAt: now - 5000, createdShiftId: shift })
const scope = { fromJalali: day, toJalali: day, shiftId: shift }
const before = seed.count('RewardClawbackPayment')
const report = await salesService.reportRows(scope)
assert.equal(report.accounting!.bridge.rows.find((r: any) => r.key === 'rewardClawbackSettled')?.amount, 600_000)
const real = (await financialInspectorService.sources({ scope, key: 'realCash', take: 1, sort: 'AMOUNT_DESC' })).result!
assert.equal(real.totalAmount, 300_000)
assert.equal(real.sourceAmount, 300_000)
assert.equal(real.reconciles, true)
assert.equal(real.totalCount, 2)
assert.equal(real.sources[0].amount, 200_000)
const realSecond = (await financialInspectorService.sources({ scope, key: 'realCash', take: 1, skip: 1, sort: 'AMOUNT_DESC' })).result!
assert.equal(realSecond.sources[0].amount, 100_000)
assert.equal(realSecond.sources[0].effect, 'IN')
assert.equal(realSecond.sources[0].ref.subKind, 'REWARD_CUSTOMER_PAYMENT')
const resolved = await resolveAccountingReadScope(scope)
const directFirst = await readBridgeSources(resolved, 'realCash', 0, 1)
const directSecond = await readBridgeSources(resolved, 'realCash', 1, 1)
assert.equal(directFirst.page.totalCount, 2)
assert.equal(directSecond.page.totalCount, 2)
assert.deepEqual([directFirst.sources[0].amount, directSecond.sources[0].amount].sort((a, b) => a - b), [100_000, 200_000])

const receipt = await financialInspectorService.document({ scope, key: 'realCash', ref: realSecond.sources[0].ref })
assert.equal(receipt.detail?.sourceAmount, 100_000)
const cash = (await financialInspectorService.sources({ scope, key: 'drawerCashReceived' })).result!
assert.equal(cash.totalAmount, 270_000)
assert.equal(cash.sourceAmount, 270_000)
assert.equal(cash.reconciles, true)
const card = (await financialInspectorService.sources({ scope, key: 'posCardReceived' })).result!
assert.equal(card.totalAmount, 30_000)
assert.equal(card.sourceAmount, 30_000)
assert.equal(card.reconciles, true)
const result = (await financialInspectorService.sources({ scope, key: 'rewardClawbackSettled', take: 1, sort: 'AMOUNT_DESC' })).result!
assert.equal(result.totalAmount, 600_000)
assert.equal(result.sourceAmount, 600_000)
assert.equal(result.reconciles, true)
assert.equal(result.totalCount, 2, 'چند ردیف یک برگشت فقط یک مرجع سند دارند')
assert.equal(result.sources[0].ref.id, ret)
assert.equal(result.sources[0].amount, 500_000)
assert.equal(result.sources[0].effect, 'NON_CASH')
const page2 = (await financialInspectorService.sources({ scope, key: 'rewardClawbackSettled', take: 1, skip: 1, sort: 'AMOUNT_DESC' })).result!
assert.equal(page2.sources[0].ref.id, ex)
assert.equal(page2.sources[0].amount, 100_000)
const doc = await financialInspectorService.document({ scope, key: 'rewardClawbackSettled', ref: result.sources[0].ref })
assert.equal(doc.ok, true)
assert.equal(doc.detail?.sourceAmount, 500_000)
assert.equal(seed.count('RewardClawbackPayment'), before, 'ریزبین فقط خواندنی است')
db.$harness.db.prepare('UPDATE "SaleReturn" SET voidedAt=? WHERE id=?').run(now, ex)
const after = (await financialInspectorService.sources({ scope, key: 'rewardClawbackSettled' })).result!
assert.equal(after.totalAmount, 500_000)
assert.equal(after.sourceAmount, 500_000)
assert.equal(after.totalCount, 1)
console.log('reward-report-clawback-sources.db: PASS')
