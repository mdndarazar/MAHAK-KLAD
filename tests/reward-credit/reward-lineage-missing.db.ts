// دفتر مفقود/ناسازگار هرگز نباید به x=0 تبدیل و پاداش اشتباهاً باطل شود.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-ledger-missing-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { clawbackFor } = await import('../../src/main/services/rewardChainVoid.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const db = harnessClient(), seed = makeSeeder(db), sql = db.$harness.db
const userId = seed.user('ledger-corruption'), shiftId = seed.insert('Shift', { name: 'ledger', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'MISSING-LEDGER-CASH', label: 'نقد', kind: 'CASH', isActive: 1 })
seed.setting('credit.reward', { enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
const product = seed.product('p', seed.category('c')), variant = seed.variant(product, 'v')
sql.prepare('UPDATE "ProductVariant" SET stock=10 WHERE id=?').run(variant)
const sale: any = await salesService.create({ userId, shiftId, lines: [{ variantId: variant, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 }], payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }] } as any)
const grant = seed.one('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?', sale.id)
const id = Number(grant.lineageId), item = seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?', sale.id)
assert.equal(await clawbackFor(db, { lineageId: id }), 0)
sql.prepare('UPDATE "StoreCreditLineage" SET usedAmount=500001 WHERE id=?').run(id)
await assert.rejects(clawbackFor(db, { lineageId: id }), /ناسازگار/)
sql.prepare('DELETE FROM "StoreCreditLineage" WHERE id=?').run(id)
await assert.rejects(clawbackFor(db, { lineageId: id }), /دفتر مصرف پاداش/)
const count = seed.count('SaleReturn'), before = seed.one('SELECT stock FROM "ProductVariant" WHERE id=?', variant)
await assert.rejects(salesService.createReturn({ invoiceId: sale.id, userId, shiftId, full: true, lines: [{ saleItemId: Number(item.id), qty: 1 }], refundDecision: 'METHOD', refundMethod: 'CASH', refundAmount: 100_000_000 } as any), /دفتر مصرف پاداش/)
assert.equal(seed.count('SaleReturn'), count, 'برگشت باید rollback شود')
assert.equal(seed.one('SELECT status FROM "SaleRewardGrant" WHERE id=?', grant.id).status, 'ISSUED')
assert.equal(seed.one('SELECT status FROM "StoreCredit" WHERE id=?', grant.storeCreditId).status, 'ACTIVE')
assert.equal(seed.one('SELECT stock FROM "ProductVariant" WHERE id=?', variant).stock, before.stock)
console.log('reward-lineage-missing.db: PASS')
