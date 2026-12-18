// S42: رد بازگردانی پاداش باطل‌شده در دو سرویس واقعی؛ دادهٔ دفتر ساختگی است.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-voided-s42-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { reverseInvoiceRedemptions } = await import('../../src/main/services/StoreCreditService.ts')
const { planCreditReturn, restoreCreditReturnSources } = await import('../../src/main/services/CreditReturnService.ts')
const db = harnessClient(), seed = makeSeeder(db), sql = db.$harness.db
const now = Date.now(), inv = seed.invoice({ grandTotal: 100_000 })
const user = seed.user('S42')
const creditId = seed.insert('StoreCredit', { code: 'S42-REWARD-PRIVATE', source: 'REWARD', status: 'CANCELED', amount: 50_000, usedAmount: 50_000, usedCount: 1, voidedAt: now - 2000, sourceInvoiceId: inv.id })
const lineId = seed.insert('StoreCreditLineage', { id: creditId, issuedAmount: 50_000, usedAmount: 50_000, usedCount: 1 })
sql.prepare('UPDATE "StoreCredit" SET lineageId=? WHERE id=?').run(lineId, creditId)
const redemption = seed.insert('StoreCreditRedemption', { creditId, lineageId: lineId, invoiceId: inv.id, amount: 50_000, at: now - 3000 })
const ret = seed.insert('SaleReturn', { invoiceId: inv.id, kind: 'RETURN', total: 50_000, returnedAt: now - 1000, userId: user })
const beforeCount = seed.count('StoreCredit')
const result = await db.$transaction(async (tx: any) => {
  const planned = await planCreditReturn(tx, { invoiceId: inv.id, lines: [{ saleItemId: 1, variantId: 1, value: 50_000 }], debtReduction: 0, activeReturnIds: [] })
  return restoreCreditReturnSources(tx, { invoiceId: inv.id, returnId: ret, userId: user, at: new Date(now), planned })
})
assert.equal(result.amount, 50_000, 'سهم غیرنقدی از وجه واقعی جدا می‌ماند')
assert.equal(result.restoredAmount, 0)
assert.equal(result.closedExpiredAmount, 0, 'ابطال نباید منقضی شمرده شود')
assert.equal(result.successors.length, 0)
assert.equal(seed.count('StoreCredit'), beforeCount)
const allocation = seed.one('SELECT * FROM "CreditReturnAllocation" WHERE returnId=?', ret)
assert.equal(Number(allocation.amount), 50_000)
assert.equal(Number(allocation.creditRestored), 0)
assert.equal(Number(allocation.settlementAdjusted), 1)
assert.equal(seed.one('SELECT reversedAt FROM "StoreCreditRedemption" WHERE id=?', redemption).reversedAt, null)
assert.equal(Number(seed.one('SELECT usedAmount FROM "StoreCreditLineage" WHERE id=?', lineId).usedAmount), 50_000)
assert.equal(await db.$transaction((tx: any) => reverseInvoiceRedemptions(tx, { invoiceId: inv.id, userId: user, returnId: ret })), 0)
assert.equal(seed.one('SELECT reversedAt FROM "StoreCreditRedemption" WHERE id=?', redemption).reversedAt, null)
assert.equal(seed.count('StoreCredit'), beforeCount)
// رکورد ناسازگار USED با voidedAt نیز نباید به مسیر صدور جانشین راه یابد.
sql.prepare('UPDATE "StoreCredit" SET status=? WHERE id=?').run('USED', creditId)
const ret2 = seed.insert('SaleReturn', { invoiceId: inv.id, kind: 'RETURN', total: 50_000, returnedAt: now, userId: user })
// از مصرف دیگری استفاده می‌کنیم تا محدودیت تجمعی تست نخست دست‌نخورده بماند.
const inv2 = seed.invoice({ grandTotal: 50_000 })
seed.insert('StoreCreditRedemption', { creditId, lineageId: lineId, invoiceId: inv2.id, amount: 50_000, at: now - 3000 })
const second = await db.$transaction(async (tx: any) => {
  const planned = await planCreditReturn(tx, { invoiceId: inv2.id, lines: [{ saleItemId: 2, variantId: 1, value: 50_000 }], debtReduction: 0, activeReturnIds: [] })
  return restoreCreditReturnSources(tx, { invoiceId: inv2.id, returnId: ret2, userId: user, at: new Date(now), planned })
})
assert.equal(second.restoredAmount, 0)
assert.equal(second.successors.length, 0)
assert.equal(seed.count('StoreCredit'), beforeCount)
console.log('reward-voided-return-s42.db: PASS')
