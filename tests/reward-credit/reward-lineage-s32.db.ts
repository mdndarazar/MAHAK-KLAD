// S32 (پیش از ابطال): مصرف و برگشت واقعی، نه جمع خام redemptionها.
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
const { clawbackFor, rewardVoidedUnused } = await import('../../src/main/services/rewardChainVoid.ts')
const { rewardConsumptionSnapshot, parseRewardSettlementSlices } = await import('../../src/main/services/rewardConsumptionSnapshot.ts')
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
const snapshot = await db.$transaction((tx: any) => rewardConsumptionSnapshot(tx, Number(grant.lineageId), 350_000))
assert.deepEqual(snapshot.map((row: any) => row.amount), [300_000, 50_000], 'ماندهٔ مصرف نسل اول و دوم پس از برگشت قبلی')
const encoded = JSON.stringify({ version: 1, slices: snapshot })
assert.deepEqual(parseRewardSettlementSlices(encoded, 350_000), snapshot)
for (const invalid of [null, '', '{}', JSON.stringify({ version: 2, slices: snapshot }),
  JSON.stringify({ version: 1, slices: [snapshot[0], snapshot[0]] }),
  JSON.stringify({ version: 1, slices: [{ id: snapshot[0].id, amount: -1 }] })])
  assert.throws(() => parseRewardSettlementSlices(invalid, 350_000), /جزئیات سهم‌های تسویه/)
assert.throws(() => parseRewardSettlementSlices(encoded, 349_999), /جزئیات سهم‌های تسویه/)
// An append-only credit allocation cannot be counted as restored when its
// enclosing return has been voided or belongs to a different invoice.
await assert.rejects(db.$transaction(async (tx: any) => {
  await tx.saleReturn.update({ where: { id: ret.id }, data: { voidedAt: new Date() } })
  await rewardConsumptionSnapshot(tx, Number(grant.lineageId), 350_000)
}), /دفتر ریزمصرف پاداش/)
await assert.rejects(db.$transaction(async (tx: any) => {
  await tx.saleReturn.update({ where: { id: ret.id }, data: { invoiceId: f.id } })
  await rewardConsumptionSnapshot(tx, Number(grant.lineageId), 350_000)
}), /دفتر ریزمصرف پاداش/)
assert.deepEqual(await db.$transaction((tx: any) => rewardConsumptionSnapshot(tx, Number(grant.lineageId), 350_000)), snapshot)
for (const [returnId, invoiceId] of [[999999, g.id], [ret.id, f.id]]) {
  await assert.rejects(db.$transaction(async (tx: any) => {
    await tx.creditReturnAllocation.create({ data: { eventKey: `s32-missing-return-${returnId}`, invoiceId, returnId,
      redemptionId: snapshot[0].id, sourceCreditId: Number(grant.storeCreditId), amount: 0,
      creditRestored: true, settlementAdjusted: true, restrictScope: 'ALL', policyVersion: 1, createdAt: new Date() } })
    await rewardConsumptionSnapshot(tx, Number(grant.lineageId), 350_000)
  }), /دفتر ریزمصرف پاداش/)
}
await assert.rejects(db.$transaction(async (tx: any) => {
  await tx.creditReturnAllocation.create({ data: { eventKey: 's32-snapshot-wrong-source', invoiceId: g.id, returnId: ret.id,
    redemptionId: snapshot[0].id, sourceCreditId: Number(grant.storeCreditId) + 1000, amount: 1,
    creditRestored: true, settlementAdjusted: true, restrictScope: 'ALL', policyVersion: 1, createdAt: new Date() } })
  return rewardConsumptionSnapshot(tx, Number(grant.lineageId), 349_999)
}), /دفتر ریزمصرف پاداش/)
// An allocation that did not restore credit does not decrease lineage usage.
await assert.rejects(db.$transaction(async (tx: any) => {
  await tx.creditReturnAllocation.create({ data: { eventKey: 's32-snapshot-unrestored', invoiceId: g.id, returnId: ret.id,
    redemptionId: snapshot[0].id, sourceCreditId: Number(grant.storeCreditId), amount: 10_000,
    creditRestored: false, settlementAdjusted: true, restrictScope: 'ALL', policyVersion: 1, createdAt: new Date() } })
  assert.deepEqual((await rewardConsumptionSnapshot(tx, Number(grant.lineageId), 350_000)).map((row: any) => row.amount), [300_000, 50_000])
  throw new Error('ROLLBACK-SNAPSHOT-TEST')
}), /ROLLBACK-SNAPSHOT-TEST/)
await assert.rejects(db.$transaction((tx: any) => rewardConsumptionSnapshot(tx, Number(grant.lineageId), 349_999)), /دفتر ریزمصرف پاداش/)
// S34: مصرف نسل اول در x هست اما دیگر در بارکد زنده نیست؛ کسر x از
// مبلغ اسمی R2 به‌اشتباه صفر می‌دهد، در حالی که ماندهٔ قابل ابطال ۱۵۰ هزار است.
const liveCredits = await db.storeCredit.findMany({ where: { lineageId: Number(grant.lineageId), status: { in: ['DRAFT', 'ACTIVE', 'PARTIALLY_USED', 'SUSPENDED'] }, voidedAt: null, deletedAt: null } })
assert.equal(rewardVoidedUnused(liveCredits, grant.rewardAmount, 350_000), 150_000)
assert.equal(rewardVoidedUnused([{ amount: 500_000, usedAmount: 0 }, { amount: 200_000, usedAmount: 0 }], 500_000, 0), 500_000, 'سقف مشترک از ثبت دوبارهٔ مانده جلوگیری می‌کند')
assert.throws(() => rewardVoidedUnused([{ amount: 100, usedAmount: 101 }], 500_000, 350_000), /ناسازگار/)

const raw = seed.one('SELECT SUM(amount) AS n FROM "StoreCreditRedemption" WHERE lineageId=?', grant.lineageId)
assert.equal(Number(raw.n), 550_000, 'جمع خام مصرف‌ها معیار x نیست')
const fline = Number(seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?', f.id).id)
const preview: any = await salesService.previewReturnFunding({ invoiceId: f.id, lines: [{ saleItemId: fline, qty: 1 }] })
assert.equal(preview.ok, true, preview.error)
assert.equal(preview.reward.clawback, 350_000)
// A damaged issuance snapshot must not produce a trusted preview or mutate a return.
// The original transaction deliberately rolls back even the corruption itself.
const returnsBeforeMismatch = seed.count('SaleReturn')
await assert.rejects(db.$transaction(async (tx: any) => {
  await tx.storeCreditLineage.update({ where: { id: Number(grant.lineageId) }, data: { issuedAmount: 500_001 } })
  await clawbackFor(tx, grant)
}), /مبلغ صدور پاداش با دفتر زنجیره تطبیق ندارد/)
assert.equal(seed.count('SaleReturn'), returnsBeforeMismatch)
assert.equal(await value(), 350_000)
const partialReport: any = await salesService.reportRows({ shiftId })
const bridge = partialReport.accounting.bridge
assert.equal(bridge.rows.find((row: any) => row.key === 'storeCreditIssued')?.amount, 200_000, 'جانشین برگشت جزئی باید در پل بماند')
assert.equal(bridge.rows.find((row: any) => row.key === 'storeCreditUsed')?.amount, 550_000, 'مصرف‌های خام هر دو نسل تا قبل از برگشت کامل در پل هستند')
assert.equal(bridge.unexplained, 0, 'پل S32 قبل از ابطال با جانشین و مصرف نسل دوم تراز باشد')

// دفتر تخصیص ناسازگار نباید به claim مصرف یا صدور جانشین منجر شود.
const redemption = seed.one('SELECT id FROM "StoreCreditRedemption" WHERE invoiceId=?', g.id)
const beforeCorrupt = seed.count('StoreCredit')
await assert.rejects(db.$transaction(async (tx: any) => {
  await tx.creditReturnAllocation.create({ data: {
    eventKey: 's32-corrupt-test', invoiceId: g.id, returnId: ret.id,
    redemptionId: redemption.id, sourceCreditId: Number(grant.storeCreditId), amount: 600_000,
    creditRestored: true, settlementAdjusted: true, restrictScope: 'ALL', policyVersion: 1, createdAt: new Date()
  } })
  return reverseInvoiceRedemptions(tx, { invoiceId: g.id, userId })
}), /از مبلغ مصرف بیشتر است/)
assert.equal(await value(), 350_000)
assert.equal(seed.count('StoreCredit'), beforeCorrupt)
assert.equal(seed.one('SELECT reversedAt FROM "StoreCreditRedemption" WHERE id=?', redemption.id).reversedAt, null)
// برگشت کامل دفتر پس از برگشت جزئی نباید ۲۰۰ هزار قبلی را دوباره برگرداند.
const beforeCredits = seed.count('StoreCredit')
assert.equal(await db.$transaction((tx: any) => reverseInvoiceRedemptions(tx, { invoiceId: g.id, userId })), 1)
assert.equal(await value(), 50_000, 'فقط ۳۰۰ هزار باقی‌مانده بازگردد')

assert.equal(seed.count('StoreCredit'), beforeCredits + 1)
const latest = seed.one('SELECT * FROM "StoreCredit" WHERE lineageId=? ORDER BY id DESC LIMIT 1', grant.lineageId)
assert.equal(Number(latest.amount), 300_000)
assert.equal(await db.$transaction((tx: any) => reverseInvoiceRedemptions(tx, { invoiceId: g.id, userId })), 0, 'تکرار نباید اعتبار دوباره بسازد')
assert.equal(await value(), 50_000)
console.log('reward-lineage-s32.db: PASS (پیش از تسویه)')
