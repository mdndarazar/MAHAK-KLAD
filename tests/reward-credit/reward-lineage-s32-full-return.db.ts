// S32 برگشت جزئی و سپس برگشت کامل G با جریان واقعی؛ هنوز بدون ابطال F و تسویهٔ x.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-s32-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { reverseInvoiceRedemptions } = await import('../../src/main/services/StoreCreditService.ts')
const { clawbackFor } = await import('../../src/main/services/rewardChainVoid.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const db = harnessClient(), seed = makeSeeder(db), sql = db.$harness.db
const userId = seed.user('s32'), shiftId = seed.insert('Shift', { name: 's32', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'S32-CASH', label: 'نقد', kind: 'CASH', isActive: 1 })
seed.setting('credit.reward', { enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
const product = seed.product('s32', seed.category('s32'))
const variant = (code: string, price: number) => { const id = seed.variant(product, code); sql.prepare('UPDATE "ProductVariant" SET stock=20, salePrice=? WHERE id=?').run(price, id); return id }
const fitem = variant('s32-f', 100_000_000), g1 = variant('s32-g1', 200_000), g2 = variant('s32-g2', 4_800_000), hitem = variant('s32-h', 50_000)
const f: any = await salesService.create({ userId, shiftId, lines: [{ variantId: fitem, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 }], payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }] } as any)
const grant = seed.one('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?', f.id)
const value = () => db.$transaction((tx: any) => clawbackFor(tx, { lineageId: Number(grant.lineageId) }))
const g: any = await salesService.create({ userId, shiftId, lines: [{ variantId: g1, qty: 1, unitPrice: 200_000, discount: 0, tax: 0 }, { variantId: g2, qty: 1, unitPrice: 4_800_000, discount: 0, tax: 0 }], payments: [{ methodId: cash, amount: 4_500_000, destination: 'CASH' }], storeCreditCode: f.rewardCredit.code, storeCreditIdempotencyKey: 's32-g' } as any)
assert.equal(await value(), 500_000)
const gline = Number(seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?', g.id, g1).id)
const ret: any = await salesService.createReturn({ invoiceId: g.id, userId, shiftId, lines: [{ saleItemId: gline, qty: 1 }], refundDecision: 'METHOD', refundMethod: 'CASH', refundAmount: 0 } as any)
assert.equal(await value(), 300_000)
const child = seed.one('SELECT * FROM "StoreCredit" WHERE returnId=? AND source=?', ret.id, 'REWARD')
assert.ok(child, 'جانشین پاداش باید صادر شود')
assert.equal(Number(child.amount), 200_000)
await salesService.create({ userId, shiftId, lines: [{ variantId: hitem, qty: 1, unitPrice: 50_000, discount: 0, tax: 0 }], payments: [], storeCreditCode: child.code, storeCreditIdempotencyKey: 's32-h' } as any)
assert.equal(await value(), 350_000, 'x باید مصرف خالص کل lineage باشد')
const raw = seed.one('SELECT SUM(amount) AS n FROM "StoreCreditRedemption" WHERE lineageId=?', grant.lineageId)
assert.equal(Number(raw.n), 550_000, 'جمع خام مصرف‌ها معیار x نیست')
const fline = Number(seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?', f.id).id)
const preview: any = await salesService.previewReturnFunding({ invoiceId: f.id, lines: [{ saleItemId: fline, qty: 1 }] })
assert.equal(preview.ok, true, preview.error)
assert.equal(preview.reward.clawback, 350_000)
const partialReport: any = await salesService.reportRows({ shiftId })
const bridge = partialReport.accounting.bridge
assert.equal(bridge.rows.find((row: any) => row.key === 'storeCreditIssued')?.amount, 200_000, 'جانشین برگشت جزئی باید در پل بماند')
assert.equal(bridge.rows.find((row: any) => row.key === 'storeCreditUsed')?.amount, 550_000, 'مصرف‌های خام هر دو نسل تا قبل از برگشت کامل در پل هستند')
assert.equal(bridge.unexplained, 0, 'پل S32 قبل از ابطال با جانشین و مصرف نسل دوم تراز باشد')

// برگشت واقعی بقیهٔ G باید فقط ماندهٔ ۳۰۰ هزار اعتبار را برگرداند، نه سهم ۲۰۰ هزار قبلی را.
const gline2 = Number(seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?', g.id, g2).id)
const lastReturn: any = await salesService.createReturn({ invoiceId: g.id, userId, shiftId, lines: [{ saleItemId: gline2, qty: 1 }], refundDecision: 'METHOD', refundMethod: 'CASH', refundAmount: 4_500_000 } as any)
assert.equal(await value(), 50_000)
assert.equal(lastReturn.returnCreditAmount, 300_000)
assert.equal(lastReturn.refundAmount, 4_500_000)
const paired = seed.one('SELECT * FROM "StoreCredit" WHERE returnId=? AND source=?', lastReturn.id, 'REWARD')
assert.ok(paired)
assert.equal(Number(paired.amount), 300_000)
const completed: any = await salesService.reportRows({ shiftId })
const finalBridge = completed.accounting.bridge
assert.equal(finalBridge.rows.find((row: any) => row.key === 'storeCreditUsed')?.amount, 50_000)
assert.equal(finalBridge.rows.find((row: any) => row.key === 'storeCreditIssued')?.amount, 0, 'جانشین‌های جفت‌شده نباید با حذف مصرف دوباره کسر شوند')
assert.equal(finalBridge.unexplained, 0, 'پس از برگشت کامل و جفت‌کردن پل تراز است')
console.log('reward-lineage-s32-full-return.db: PASS (قبل از تسویه F)')
