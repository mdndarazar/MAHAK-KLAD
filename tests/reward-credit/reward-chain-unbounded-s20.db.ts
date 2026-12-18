// S20: عمق و عرض بیش از ۵۰۰، با دیتابیس موقت؛ سقف فقط برای هر پرس‌وجو است.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-s20-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { rootInvoiceIdOf, chainInvoiceIds, chainNetValue } = await import('../../src/main/services/rewardChainVoid.ts')
const { assertRewardReturnUnlocked } = await import('../../src/main/services/SalesService.ts')
const db = harnessClient(), seed = makeSeeder(db), sql = db.$harness.db
const root = seed.invoice().id
let last = root
const setParent = sql.prepare('UPDATE "SaleInvoice" SET sourceInvoiceId=? WHERE id=?')
for (let i = 0; i < 510; i++) { const id = seed.invoice().id; setParent.run(last, id); last = id }
let sibling = 0
for (let i = 0; i < 510; i++) { const id = seed.invoice().id; setParent.run(root, id); if (i === 509) sibling = id }
const product = seed.product('s20', seed.category('s20')), variantId = seed.variant(product, 's20')
const rootItem = seed.insert('SaleInvoiceItem', { invoiceId: root, variantId, qty: 5, unitPrice: 20, lineTotal: 100 })
seed.insert('SaleInvoiceItem', { invoiceId: last, variantId, qty: 1, unitPrice: 60, lineTotal: 60 })
seed.insert('SaleInvoiceItem', { invoiceId: sibling, variantId, qty: 1, unitPrice: 50, lineTotal: 50 })
const ret = seed.insert('SaleReturn', { invoiceId: root, kind: 'RETURN', total: 20, returnedAt: Date.now() })
seed.insert('SaleReturnItem', { returnId: ret, saleItemId: rootItem, variantId, qty: 1, unitPrice: 20, lineTotal: 20 })
assert.equal(await rootInvoiceIdOf(db, last), root)
assert.equal((await chainInvoiceIds(db, root)).length, 1021)
assert.equal(await chainNetValue(db, root), 190, 'N شامل آخرین فاکتور، شاخهٔ عریض و برگشت فعال است')
const credit = seed.insert('StoreCredit', { code: 'S20-REWARD', source: 'REWARD', status: 'ACTIVE', amount: 500 })
seed.insert('StoreCreditLineage', { id: credit, issuedAmount: 500, usedAmount: 0, usedCount: 0 })
seed.insert('SaleRewardGrant', { invoiceId: root, rootInvoiceId: root, storeCreditId: credit, lineageId: credit, status: 'ISSUED', thresholdSnapshot: 1, rewardPerStepSnapshot: 1, basisAtIssue: 1, rewardAmount: 500, idempotencyKey: 's20-grant' })
const lastReturn = seed.insert('SaleReturn', { invoiceId: last, kind: 'RETURN', total: 1, returnedAt: Date.now() })
await assert.rejects(assertRewardReturnUnlocked(db, lastReturn, 'اصلاح'), /پاداش/)
sql.prepare('UPDATE "SaleInvoiceItem" SET unitPrice=?, lineTotal=? WHERE invoiceId=?').run(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, last)
await assert.rejects(chainNetValue(db, root), /محدودهٔ امن/)
setParent.run(last, root)
await assert.rejects(rootInvoiceIdOf(db, last), /زنجیره.*قابل‌تطبیق نیست/)
console.log('reward-chain-unbounded-s20.db: PASS')
