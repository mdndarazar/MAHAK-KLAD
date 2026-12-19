/**
 * Regression for owner requirements §4/§14: unresolved night differences stay
 * attached to their historical case; a new opening is an independent snapshot
 * against the official Cashbox reference, never a continuation of that balance.
 *
 * node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-5-104-custody-night-chain.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-night-chain-45104-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { custodyService } = await import('../../src/main/services/CustodyService.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const manager = seed.user('مدیر مستقل‌بودن مرز')
const nightWorker = seed.user('مسئول شب مستقل‌بودن مرز')
const morningWorker = seed.user('مسئول روز مستقل‌بودن مرز')
await custodyService.setPin({ userId: manager, newPassword: 'Manager45!', currentPassword: '1111' })
await custodyService.setConfig({ config: { enabled: true }, managerUserId: manager, managerPassword: 'Manager45!' })
for (const [id, temporary, permanent] of [
  [nightWorker, 'Night45!', 'Night4545!'],
  [morningWorker, 'Morning45!', 'Morning4545!']
]) {
  await custodyService.setPin({ userId: id, newPassword: temporary, managerUserId: manager, managerPassword: 'Manager45!', reason: 'راه‌اندازی آزمون مرز مستقل' })
  await custodyService.setPin({ userId: id, currentPassword: temporary, newPassword: permanent })
}

const night = await custodyService.open({ userId: nightWorker, password: 'Night4545!', operationalTotal: 500_000 })
const nightBoundary = await db.custodyAggregateBoundary.findFirst({ where: { toShiftId: night.shiftId }, orderBy: { id: 'desc' } })
assert.ok(nightBoundary)
assert.equal(Number(nightBoundary.theoreticalExpectedTotal), 0, 'افتتاح شب با مرجع رسمی کنترل صندوق آغاز می‌شود')
assert.equal(Number(nightBoundary.newDifference), 500_000, 'مغایرت شب snapshot مستقل است')

// Simulate an unresolved close while preserving its original boundary/case.
const now = new Date()
await db.shift.update({ where: { id: night.shiftId }, data: { closedAt: now } })
await db.custodyShiftMeta.update({ where: { shiftId: night.shiftId }, data: { endKind: 'UNRESOLVED', endedAt: now } })
const resolution = await db.custodyResolution.create({ data: {
  shiftId: night.shiftId,
  status: 'OPEN',
  evidence: 'NONE',
  differenceAttribution: 'PENDING_DECISION',
  nightExpectedCash: BigInt(500_000)
} })
const state = await db.custodyState.findFirst()
await db.custodyState.update({ where: { key: state.key }, data: {
  state: 'NO_SESSION', activeShiftId: null, pendingHandoverId: null, epoch: Number(state.epoch) + 1
} })
const historicalCase = await db.custodyDiscrepancyCase.findUnique({ where: { boundaryId: Number(nightBoundary.id) } })
assert.ok(historicalCase)

const morning = await custodyService.open({ userId: morningWorker, password: 'Morning4545!', operationalTotal: 300_000 })
const opening = await db.custodyAggregateBoundary.findFirst({ where: { toShiftId: morning.shiftId }, orderBy: { id: 'desc' } })
assert.ok(opening)
assert.equal(opening.boundaryKind, 'OPENING')
assert.equal(opening.baselineSource, 'OFFICIAL_REFERENCE')
assert.equal(Number(opening.operationalExpectedTotal), 0, 'مغایرت شب به انتظار افتتاح روز منتقل نمی‌شود')
assert.equal(Number(opening.theoreticalExpectedTotal), 0, 'مرجع افتتاح همان مرجع رسمی مستقل است')
assert.equal(Number(opening.newDifference), 300_000, 'مغایرت تازه فقط شمارش جدید منهای مرجع رسمی است')
assert.notEqual(Number(opening.newDifference), Number(opening.observedOperationalTotal) - Number(nightBoundary.observedOperationalTotal))
assert.equal((await db.custodyResolution.findUnique({ where: { id: resolution.id } })).status, 'OPEN', 'افتتاح روز به‌تنهایی پروندهٔ شب را تعیین تکلیف نمی‌کند')
const oldCase = await db.custodyDiscrepancyCase.findUnique({ where: { boundaryId: Number(nightBoundary.id) } })
assert.equal(oldCase.status, 'OPEN', 'مدرک اختلاف تاریخی دست‌نخورده باقی می‌ماند')
assert.ok((await db.custodyDiscrepancyCase.findUnique({ where: { boundaryId: Number(opening.id) } })), 'اختلاف تازه پروندهٔ مستقل خودش را دارد')

await custodyService.recoverUnattended({ resolutionId: resolution.id, userId: morningWorker, password: 'Morning4545!', operationalTotal: 300_000, note: 'شمارش شاهد برای آزمون مرجع رسمی مستقل' })
const witness = await db.custodyAggregateBoundary.findFirst({ where: { boundaryKind: 'MORNING_WITNESS', fromShiftId: night.shiftId }, orderBy: { id: 'desc' } })
assert.ok(witness)
assert.equal(Number(witness.theoreticalExpectedTotal), 0, 'شمارش شاهد هم با مرجع رسمی جاری سنجیده می‌شود')
assert.equal(Number(witness.newDifference), 300_000, 'مغایرت شاهد مستقل از مغایرت افتتاح و شب است')
const resolved = await db.custodyResolution.findUnique({ where: { id: resolution.id } })
assert.equal(resolved.status, 'RESOLVED')
assert.equal(Number(resolved.nightExpectedCash), 500_000, 'انتظار تاریخی شب با شمارش شاهد بازنویسی نمی‌شود')
assert.equal((await db.custodyDiscrepancyCase.findUnique({ where: { boundaryId: Number(nightBoundary.id) } })).status, 'OPEN', 'پروندهٔ مغایرت قبلی خودکار خنثی/بسته نمی‌شود')
console.log('✓ افتتاح و شمارش شاهد با مرجع رسمی مستقل؛ اختلاف و انتظار تاریخی شب حفظ شدند')
