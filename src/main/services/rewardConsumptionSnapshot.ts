import { BusinessError } from '../errors'
import { toNumberRial } from '@shared/money'

/**
 * Read-only snapshot before settlement: only restored allocations reduce the
 * lineage usage. A reversed redemption is already fully closed. This checks
 * totals and preserves per-redemption residuals across every generation; it
 * does not persist slices or authorize returns after settlement.
 */
export async function rewardConsumptionSnapshot(tx: any, lineageId: number, expected: number): Promise<Array<{ id: number; amount: number }>> {
  const fail = () => { throw new BusinessError('دفتر ریزمصرف پاداش با مصرف خالص زنجیره تطبیق ندارد؛ تسویه ثبت نشد.') }
  if (!Number.isSafeInteger(lineageId) || lineageId <= 0 || !Number.isSafeInteger(expected) || expected < 0) fail()
  const uses: Array<{ id: number; amount: unknown }> = await tx.storeCreditRedemption.findMany({
    where: { lineageId, reversedAt: null }, orderBy: { id: 'asc' }, select: { id: true, amount: true }
  })
  const ids = uses.map((use) => Number(use.id))
  if (new Set(ids).size !== ids.length || ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) fail()
  const validIds = new Set(ids)
  const returned = new Map<number, bigint>()
  for (let offset = 0; offset < ids.length; offset += 500) {
    const rows: Array<{ redemptionId: number; amount: unknown }> = await tx.creditReturnAllocation.findMany({
      where: { redemptionId: { in: ids.slice(offset, offset + 500) }, creditRestored: true },
      select: { redemptionId: true, amount: true }
    })
    for (const row of rows) {
      if (row.amount == null) fail()
      const amount = toNumberRial(row.amount as number | bigint | string)
      if (amount < 0) fail()
      const id = Number(row.redemptionId)
      if (!validIds.has(id)) fail()
      returned.set(id, (returned.get(id) ?? 0n) + BigInt(amount))
    }
  }
  let total = 0n
  const result = uses.map((use) => {
    if (use.amount == null) fail()
    const value = toNumberRial(use.amount as number | bigint | string)
    const prior = returned.get(Number(use.id)) ?? 0n
    if (value < 0 || prior > BigInt(value)) fail()
    const amount = toNumberRial(BigInt(value) - prior)
    total += BigInt(amount)
    return { id: Number(use.id), amount }
  })
  if (total !== BigInt(expected)) fail()
  return result
}
