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
  const uses: Array<{ id: number; creditId: number; amount: unknown }> = await tx.storeCreditRedemption.findMany({
    where: { lineageId, reversedAt: null }, orderBy: { id: 'asc' }, select: { id: true, creditId: true, amount: true }
  })
  const ids = uses.map((use) => Number(use.id))
  if (new Set(ids).size !== ids.length || ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) fail()
  const creditsByUse = new Map(uses.map((use) => [Number(use.id), Number(use.creditId)]))
  const returned = new Map<number, bigint>()
  for (let offset = 0; offset < ids.length; offset += 500) {
    const rows: Array<{ redemptionId: number; sourceCreditId: number; amount: unknown }> = await tx.creditReturnAllocation.findMany({
      where: { redemptionId: { in: ids.slice(offset, offset + 500) }, creditRestored: true },
      select: { redemptionId: true, sourceCreditId: true, amount: true }
    })
    for (const row of rows) {
      if (row.amount == null) fail()
      const amount = toNumberRial(row.amount as number | bigint | string)
      if (amount < 0) fail()
      const id = Number(row.redemptionId)
      if (!creditsByUse.has(id) || creditsByUse.get(id) !== Number(row.sourceCreditId)) fail()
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

/**
 * Validate a persisted snapshot before future return-allocation work. Old rows
 * without a snapshot and damaged/unknown versions fail closed, never mean x=0.
 * This reader does not itself authorize a return or replace the lineage guard.
 */
export function parseRewardSettlementSlices(raw: unknown, expected: number): Array<{ id: number; amount: number }> {
  const fail = (): never => { throw new BusinessError('جزئیات سهم‌های تسویهٔ پاداش ناقص یا ناسازگار است؛ برگشت ثبت نشد.') }
  if (typeof raw !== 'string' || !Number.isSafeInteger(expected) || expected < 0) return fail()
  let data: any
  try { data = JSON.parse(raw) } catch { return fail() }
  if (!data || data.version !== 1 || !Array.isArray(data.slices)) return fail()
  let total = 0n
  let previousId = 0
  const result: Array<{ id: number; amount: number }> = []
  for (const slice of data.slices) {
    if (!slice || !Number.isSafeInteger(slice.id) || slice.id <= previousId ||
        !Number.isSafeInteger(slice.amount) || slice.amount < 0) return fail()
    previousId = slice.id
    total += BigInt(slice.amount)
    result.push({ id: slice.id, amount: slice.amount })
  }
  if (total !== BigInt(expected)) return fail()
  return result
}

/** Read a persisted settlement snapshot only if every redemption still belongs
 * to the expected lineage. The ledger's historical amount is not recalculated
 * from mutable usage; a missing row or mismatched lineage fails closed. */
export async function readRewardSettlementSnapshot(
  tx: any, raw: unknown, lineageId: number, expected: number
): Promise<Array<{ id: number; amount: number }>> {
  if (!Number.isSafeInteger(lineageId) || lineageId <= 0)
    throw new BusinessError('زنجیرهٔ سهم‌های تسویهٔ پاداش معتبر نیست؛ برگشت ثبت نشد.')
  const slices = parseRewardSettlementSlices(raw, expected)
  let found = 0
  for (let i = 0; i < slices.length; i += 500) {
    const ids = slices.slice(i, i + 500).map((slice) => slice.id)
    const rows: Array<{ id: number; lineageId: number | null; amount: unknown }> = await tx.storeCreditRedemption.findMany({
      where: { id: { in: ids } }, select: { id: true, lineageId: true, amount: true }
    })
    const amounts = new Map(slices.slice(i, i + 500).map((slice) => [slice.id, slice.amount]))
    if (rows.length !== ids.length || rows.some((row) => row.amount == null || Number(row.lineageId) !== lineageId ||
      toNumberRial(row.amount as number | bigint | string) < (amounts.get(Number(row.id)) ?? Number.MAX_SAFE_INTEGER)))
      throw new BusinessError('منشأ ریزمصرف تسویهٔ پاداش با زنجیره تطبیق ندارد؛ برگشت ثبت نشد.')
    found += rows.length
  }
  if (found !== slices.length)
    throw new BusinessError('منشأ ریزمصرف تسویهٔ پاداش ناقص است؛ برگشت ثبت نشد.')
  return slices
}
