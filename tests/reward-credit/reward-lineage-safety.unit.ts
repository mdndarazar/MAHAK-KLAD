import assert from 'node:assert/strict'
import { assertRewardLineageReturnSafe } from '../../src/main/services/rewardReturnSafety.ts'
let calls = 0
const tx = { saleRewardGrant: { findFirst: async ({ where }: any) => { calls++; assert.equal(where.lineageId, 8); return null } } }
await assertRewardLineageReturnSafe(tx, { id: 7, lineageId: 8, source: 'EXCHANGE' })
assert.equal(calls, 0, 'اعتبارهای غیرپاداش هیچ پرس‌وجو یا محدودیت تازه‌ای ندارند')
await assertRewardLineageReturnSafe(tx, { id: 7, lineageId: 8, source: 'REWARD' })
assert.equal(calls, 1, 'پاداش ابطال‌نشده همچنان قابل برگشت است')
await assert.rejects(assertRewardLineageReturnSafe({ saleRewardGrant: { findFirst: async () => ({ clawbackAmount: 12n }) } }, { id: 7, lineageId: 8, source: 'REWARD' }), /برگشت ثبت نشد/)
await assertRewardLineageReturnSafe({ saleRewardGrant: { findFirst: async () => ({ clawbackAmount: 0n }) } }, { id: 7, lineageId: 8, source: 'REWARD' })
console.log('reward-lineage-safety.unit: PASS')
