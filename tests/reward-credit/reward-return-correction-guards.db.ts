// گارد اصلاح برگشت روی فرزند زنجیره و فاکتور خرج؛ SQLite ایزوله.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-correction-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { assertRewardReturnUnlocked, salesService } = await import('../../src/main/services/SalesService.ts')
const db = harnessClient(), seed = makeSeeder(db), sql = db.$harness.db
const now = Date.now(), userId = seed.user('reward-correction')
const invoice = () => seed.invoice({ grandTotal: 1_000_000 }).id
const returnOf = (id: number) => seed.insert('SaleReturn', { invoiceId: id, kind: 'RETURN', total: 1, returnedAt: now, userId })
const root = invoice(), child = invoice(), grandchild = invoice(), other = invoice(), spent = invoice(), successorInvoice = invoice()
sql.prepare('UPDATE "SaleInvoice" SET sourceInvoiceId=? WHERE id=?').run(root, child)
sql.prepare('UPDATE "SaleInvoice" SET sourceInvoiceId=? WHERE id=?').run(child, grandchild)
const credit = seed.insert('StoreCredit', { code: 'GUARD-ROOT', source: 'REWARD', status: 'ACTIVE', amount: 500_000, sourceInvoiceId: root })
const lineage = seed.insert('StoreCreditLineage', { id: credit, issuedAmount: 500_000, usedAmount: 0, usedCount: 0 })
sql.prepare('UPDATE "StoreCredit" SET lineageId=? WHERE id=?').run(lineage, credit)
seed.insert('SaleRewardGrant', { invoiceId: root, rootInvoiceId: root, storeCreditId: credit, lineageId: lineage, status: 'ISSUED', thresholdSnapshot: 1, rewardPerStepSnapshot: 1, basisAtIssue: 1, rewardAmount: 500_000, idempotencyKey: 'correction-root' })
seed.insert('StoreCreditRedemption', { creditId: credit, lineageId: lineage, invoiceId: spent, amount: 50_000, at: now })
const retRoot = returnOf(root), retChild = returnOf(child), retGrand = returnOf(grandchild), retOther = returnOf(other), retSpent = returnOf(spent), retSuccessor = returnOf(successorInvoice)
seed.insert('StoreCredit', { code: 'GUARD-CHILD', source: 'REWARD', status: 'ACTIVE', amount: 1, lineageId: lineage, returnId: retSuccessor })
for (const id of [retRoot, retChild, retGrand, retSpent, retSuccessor])
  await assert.rejects(assertRewardReturnUnlocked(db, id, 'اصلاح'), /پاداش/)
for (const id of [retGrand, retSpent, retSuccessor]) {
  const before = seed.one('SELECT voidedAt, total FROM "SaleReturn" WHERE id=?', id)
  await assert.rejects(salesService.returnUpdate({ id, lines: [] } as any), /پاداش/)
  await assert.rejects(salesService.returnDelete({ id, userId, reason: 'آزمون' } as any), /پاداش/)
  await assert.rejects(salesService.returnReconcileVoid({ id, userId, reason: 'آزمون' } as any), /پاداش/)
  assert.deepEqual(seed.one('SELECT voidedAt, total FROM "SaleReturn" WHERE id=?', id), before)
}
await assertRewardReturnUnlocked(db, retOther, 'اصلاح')
const normal = seed.insert('StoreCredit', { code: 'GUARD-NORMAL', source: 'EXCHANGE', status: 'ACTIVE', amount: 1 })
seed.insert('StoreCreditRedemption', { creditId: normal, invoiceId: other, amount: 1, at: now })
await assertRewardReturnUnlocked(db, retOther, 'اصلاح')
// چرخه و تاریخچهٔ ناقص به‌جای دور زدن گارد به خطا منجر می‌شوند.
const cycle1 = invoice(), cycle2 = invoice(), retCycle = returnOf(cycle1)
sql.prepare('UPDATE "SaleInvoice" SET sourceInvoiceId=? WHERE id=?').run(cycle2, cycle1)
sql.prepare('UPDATE "SaleInvoice" SET sourceInvoiceId=? WHERE id=?').run(cycle1, cycle2)
await assert.rejects(assertRewardReturnUnlocked(db, retCycle, 'اصلاح'), /زنجیره.*قابل تطبیق نیست/)
console.log('reward-return-correction-guards.db: PASS')
