import { BusinessError } from '../errors'
import { toNumberRial } from '@shared/money'
import { rootInvoiceIdOf } from './rewardChainVoid'

/** A redemption's lineage field alone is not provenance: its actual credit
 * must exist, be a reward and belong to that very same lineage. */
async function assertRewardConsumptionSources(
  tx: any, lineageId: number, uses: Array<{ creditId: number }>
): Promise<void> {
  const fail = (): never => { throw new BusinessError('منشأ بارکد ریزمصرف پاداش با زنجیره تطبیق ندارد؛ هیچ تغییری ثبت نشد.') }
  const ids = [...new Set(uses.map((use) => Number(use.creditId)))]
  if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) fail()
  for (let offset = 0; offset < ids.length; offset += 500) {
    const chunk = ids.slice(offset, offset + 500)
    const credits: Array<{ id: number; lineageId: number | null; source: string }> = await tx.storeCredit.findMany({
      where: { id: { in: chunk } }, select: { id: true, lineageId: true, source: true }
    })
    if (credits.length !== chunk.length || credits.some((credit) =>
      Number(credit.lineageId) !== lineageId || credit.source !== 'REWARD')) fail()
  }
}

/**
 * Read-only snapshot before settlement: only restored allocations reduce the
 * lineage usage. A reversed redemption is already fully closed. This checks
 * totals and preserves per-redemption residuals across every generation; it
 * does not persist slices or authorize returns after settlement.
 */
export async function rewardConsumptionSnapshot(tx: any, lineageId: number, expected: number): Promise<Array<{ id: number; amount: number }>> {
  const fail = () => { throw new BusinessError('دفتر ریزمصرف پاداش با مصرف خالص زنجیره تطبیق ندارد؛ تسویه ثبت نشد.') }
  if (!Number.isSafeInteger(lineageId) || lineageId <= 0 || !Number.isSafeInteger(expected) || expected < 0) fail()
  const uses: Array<{ id: number; creditId: number; invoiceId: number; amount: unknown }> = await tx.storeCreditRedemption.findMany({
    where: { lineageId, reversedAt: null }, orderBy: { id: 'asc' }, select: { id: true, creditId: true, invoiceId: true, amount: true }
  })
  const ids = uses.map((use) => Number(use.id))
  if (new Set(ids).size !== ids.length || ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) fail()
  await assertRewardConsumptionSources(tx, lineageId, uses)
  const creditsByUse = new Map(uses.map((use) => [Number(use.id), Number(use.creditId)]))
  const invoicesByUse = new Map(uses.map((use) => [Number(use.id), Number(use.invoiceId)]))
  const returned = new Map<number, bigint>()
  for (let offset = 0; offset < ids.length; offset += 500) {
    const rows: Array<{ redemptionId: number; sourceCreditId: number; returnId: number; invoiceId: number; amount: unknown }> = await tx.creditReturnAllocation.findMany({
      where: { redemptionId: { in: ids.slice(offset, offset + 500) }, creditRestored: true },
      select: { redemptionId: true, sourceCreditId: true, returnId: true, invoiceId: true, amount: true }
    })
    // Allocations are append-only. A voided, missing or wrongly attributed
    // return is not evidence of a currently restored amount; guessing whether
    // a compensating event exists could undercharge x, so fail closed instead.
    const returnIds = [...new Set(rows.map((row) => Number(row.returnId)))]
    if (returnIds.some((id) => !Number.isSafeInteger(id) || id <= 0)) fail()
    const returnsById = new Map<number, { invoiceId: number; voidedAt: unknown }>()
    for (let i = 0; i < returnIds.length; i += 500) {
      const returns: Array<{ id: number; invoiceId: number; voidedAt: unknown }> = await tx.saleReturn.findMany({
        where: { id: { in: returnIds.slice(i, i + 500) } }, select: { id: true, invoiceId: true, voidedAt: true }
      })
      for (const ret of returns) returnsById.set(Number(ret.id), ret)
    }
    for (const row of rows) {
      const ret = returnsById.get(Number(row.returnId))
      if (!ret || ret.voidedAt != null || Number(ret.invoiceId) !== Number(row.invoiceId)) fail()
      if (row.amount == null) fail()
      const amount = toNumberRial(row.amount as number | bigint | string)
      if (amount < 0) fail()
      const id = Number(row.redemptionId)
      if (!creditsByUse.has(id) || creditsByUse.get(id) !== Number(row.sourceCreditId) ||
          invoicesByUse.get(id) !== Number(row.invoiceId)) fail()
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
    const rows: Array<{ id: number; creditId: number; lineageId: number | null; amount: unknown }> = await tx.storeCreditRedemption.findMany({
      where: { id: { in: ids } }, select: { id: true, creditId: true, lineageId: true, amount: true }
    })
    const amounts = new Map(slices.slice(i, i + 500).map((slice) => [slice.id, slice.amount]))
    if (rows.length !== ids.length || rows.some((row) => row.amount == null || Number(row.lineageId) !== lineageId ||
      toNumberRial(row.amount as number | bigint | string) < (amounts.get(Number(row.id)) ?? Number.MAX_SAFE_INTEGER)))
      throw new BusinessError('منشأ ریزمصرف تسویهٔ پاداش با زنجیره تطبیق ندارد؛ برگشت ثبت نشد.')
    await assertRewardConsumptionSources(tx, lineageId, rows)
    found += rows.length
  }
  if (found !== slices.length)
    throw new BusinessError('منشأ ریزمصرف تسویهٔ پاداش ناقص است؛ برگشت ثبت نشد.')
  return slices
}

/**
 * Resolve one voided grant's persisted settlement for future return allocation.
 * The caller must still decide and record how a returned share is allocated;
 * merely loading these slices does not authorize issuing credit or money.
 * Multiple voided grants per lineage are ambiguous and deliberately rejected.
 */
export async function loadVoidedRewardSettlementSlices(
  tx: any, lineageId: number
): Promise<{ grantId: number; returnId: number; clawback: number; slices: Array<{ id: number; amount: number }> } | null> {
  const fail = (): never => { throw new BusinessError('دفتر تسویهٔ پاداش با ابطال زنجیره تطبیق ندارد؛ برگشت ثبت نشد.') }
  if (!Number.isSafeInteger(lineageId) || lineageId <= 0) return fail()
  const grants: Array<{ id: number; rootInvoiceId: number; storeCreditId: number; clawbackAmount: unknown; voidReturnId: number | null; voidedAt: unknown }> =
    await tx.saleRewardGrant.findMany({ where: { lineageId, status: 'VOIDED' },
      select: { id: true, rootInvoiceId: true, storeCreditId: true, clawbackAmount: true, voidReturnId: true, voidedAt: true } })
  if (grants.length === 0) return null
  if (grants.length !== 1) return fail()
  const grant = grants[0]
  const grantId = Number(grant.id), returnId = Number(grant.voidReturnId)
  if (!Number.isSafeInteger(grantId) || grantId <= 0 || Number(grant.storeCreditId) !== lineageId ||
      !Number.isSafeInteger(returnId) || returnId <= 0 || grant.voidedAt == null || grant.clawbackAmount == null) return fail()
  const clawback = toNumberRial(grant.clawbackAmount as number | bigint | string)
  if (clawback < 0) return fail()
  const ret = await tx.saleReturn.findUnique({ where: { id: returnId }, select: { invoiceId: true, voidedAt: true } })
  if (!ret || ret.voidedAt != null || (await rootInvoiceIdOf(tx, Number(ret.invoiceId))) !== Number(grant.rootInvoiceId)) return fail()
  const rows: Array<{ returnId: number; clawbackAmount: unknown; settledSlicesJson: unknown }> =
    await tx.rewardClawbackPayment.findMany({ where: { grantId },
      select: { returnId: true, clawbackAmount: true, settledSlicesJson: true } })
  // A zero-x void has no settlement row; a legacy or contradictory row cannot
  // be assumed harmless. Positive x requires exactly one matching ledger row.
  if (clawback === 0) {
    if (rows.length) return fail()
    return { grantId, returnId, clawback, slices: [] }
  }
  if (rows.length !== 1 || Number(rows[0].returnId) !== returnId || rows[0].clawbackAmount == null ||
      toNumberRial(rows[0].clawbackAmount as number | bigint | string) !== clawback) return fail()
  const slices = await readRewardSettlementSnapshot(tx, rows[0].settledSlicesJson, lineageId, clawback)
  return { grantId, returnId, clawback, slices }
}
