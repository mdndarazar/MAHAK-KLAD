import assert from 'node:assert/strict'
import { assertRewardLineageReturnSafe } from '../../src/main/services/rewardReturnSafety.ts'
let calls = 0
const tx = { saleRewardGrant: { findMany: async ({ where }: any) => { calls++; assert.equal(where.lineageId, 8); return [] } } }
await assertRewardLineageReturnSafe(tx, { id: 7, lineageId: 8, source: 'EXCHANGE' })
assert.equal(calls, 0, 'اعتبارهای غیرپاداش هیچ پرس‌وجو یا محدودیت تازه‌ای ندارند')
await assertRewardLineageReturnSafe(tx, { id: 7, lineageId: 8, source: 'REWARD' })
assert.equal(calls, 1, 'پاداش ابطال‌نشده همچنان قابل برگشت است')
await assert.rejects(assertRewardLineageReturnSafe({ saleRewardGrant: { findMany: async () => [{ clawbackAmount: 12n }] } }, { id: 7, lineageId: 8, source: 'REWARD' }), /برگشت ثبت نشد/)
await assertRewardLineageReturnSafe({ saleRewardGrant: { findMany: async () => [{ clawbackAmount: 0n }] } }, { id: 7, lineageId: 8, source: 'REWARD' })

// The schema does not enforce a unique grant per lineage: no positive x may be hidden by an earlier zero.
const credit = { id: 7, lineageId: 8, source: 'REWARD' }
await assert.rejects(assertRewardLineageReturnSafe({ saleRewardGrant: { findMany: async () => [{ clawbackAmount: 0n }, { clawbackAmount: 12n }] } }, credit), /قبلاً با تسویه باطل شده/)
for (const clawbackAmount of [null, -1n])
  await assert.rejects(assertRewardLineageReturnSafe({ saleRewardGrant: { findMany: async () => [{ clawbackAmount }] } }, credit), /برگشت ثبت نشد/)
console.log('reward-lineage-safety.unit: PASS')
