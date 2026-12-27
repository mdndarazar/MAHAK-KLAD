import { AuditAction, StoreCreditStatus } from '@shared/enums'
import type { Prisma } from '@prisma/client'
import { CreditSource, isExpiredAt, parseIdList } from '@shared/credit'
import { BusinessError } from '../errors'
import { toNumberRial } from '@shared/money'
import { settledSlices } from '@shared/rewardCredit'
import { audit } from './AuditService'
import { adjustStoreCreditLineageUsage, ensureStoreCreditLineage, issueStoreCredit } from './StoreCreditService'
import { categoryAncestryPath, categoryParentMap } from '@shared/categoryAncestry'
import { assertCreditScopeUnchangedSinceRedemption } from './creditScopeHistory'
import {
  planReturnCreditSources,
  type ReturnCreditPlan,
  type ReturnCreditLine,
  type ReturnCreditSource
} from '@shared/returnCreditPolicy'

type CreditReturnTx = Prisma.TransactionClient

export type PlannedCreditReturn = {
  plan: ReturnCreditPlan
  redemptionsById: Map<number, any>
  creditsById: Map<number, any>
  priorByRedemption: Map<number, number>
}

function fail(): never {
  throw new BusinessError('منشأ اعتبار برگشتی قابل تطبیق نیست؛ هیچ تسویه‌ای ثبت نشد. فاکتور و سابقه‌ی اعتبار را بررسی کنید.')
}

/** Load original invoice credit sources and call the single shared return policy. */
export async function planCreditReturn(
  tx: CreditReturnTx,
  input: {
    invoiceId: number
    lines: Array<{ saleItemId: number; variantId: number; value: number }>
    debtReduction: number
    activeReturnIds: number[]
  }
): Promise<PlannedCreditReturn> {
  const redemptions = await tx.storeCreditRedemption.findMany({
    where: { invoiceId: input.invoiceId }, orderBy: [{ id: 'asc' }]
  })
  const ids = [...new Set(redemptions.map((row: any) => Number(row.creditId)))]
  const credits = ids.length ? await tx.storeCredit.findMany({ where: { id: { in: ids } } }) : []
  const creditsById = new Map<number, any>()
  for (const rawCredit of credits as any[]) {
    const { credit, lineage } = await ensureStoreCreditLineage(tx as any, rawCredit)
    creditsById.set(Number(credit.id), { ...credit, __lineage: lineage })
    for (const redemption of redemptions as any[]) {
      if (Number(redemption.creditId) === Number(credit.id) && redemption.lineageId != null &&
          Number(redemption.lineageId) !== Number(lineage.id)) fail()
    }
  }
  const redemptionsById = new Map((redemptions as any[]).map((row) => [Number(row.id), row]))
  const openRedemptions = (redemptions as any[]).filter((row) => row.reversedAt == null)
  if (creditsById.size !== ids.length) fail()
  // The redemption table has no immutable scope snapshot. A later audited scope
  // edit makes the present StoreCredit row insufficient evidence for this return.
  for (const redemption of openRedemptions) {
    await assertCreditScopeUnchangedSinceRedemption(tx, {
      creditId: Number(redemption.creditId),
      redemptionAt: redemption.at
    })
  }

  const sourceRedemptionIds = openRedemptions.map((row: any) => Number(row.id))
  const priorRows = await tx.creditReturnAllocation.findMany({
    where: {
      OR: [
        { invoiceId: input.invoiceId },
        { redemptionId: { in: sourceRedemptionIds }, creditRestored: true }
      ]
    },
    orderBy: [{ id: 'asc' }]
  })
  const priorReturnIds = [...new Set((priorRows as any[]).map((row) => Number(row.returnId)))]
  const activePriorReturns = priorReturnIds.length
    ? await tx.saleReturn.findMany({ where: { id: { in: priorReturnIds }, voidedAt: null }, select: { id: true } })
    : []
  const activePriorReturnIds = new Set((activePriorReturns as any[]).map((row: any) => Number(row.id)))
  const priorByRedemption = new Map<number, number>()
  const localPriorByRedemption = new Map<number, number>()
  const restoredPriorByRedemption = new Map<number, number>()

  const scopedSources = openRedemptions.filter((row) => {
    const credit = creditsById.get(Number(row.creditId))
    return credit && String(credit.restrictScope ?? 'ALL').toUpperCase() !== 'ALL'
  })
  const variantIds = [...new Set(input.lines.map((line) => Number(line.variantId)))]
  const variants = scopedSources.length
    ? await tx.productVariant.findMany({
        where: { id: { in: variantIds } },
        select: { id: true, product: { select: { categoryId: true } } }
      })
    : []
  if (scopedSources.length && variants.length !== variantIds.length) fail()
  const variantMap = new Map((variants as any[]).map((variant) => [Number(variant.id), variant]))
  const needsCategoryAncestry = scopedSources.some((row) =>
    String(creditsById.get(Number(row.creditId))?.restrictScope ?? '').toUpperCase() === 'CATEGORY')
  const categories = needsCategoryAncestry
    ? await tx.category.findMany({ select: { id: true, parentId: true } })
    : []
  let parentById = new Map<number, number | null>()
  if (needsCategoryAncestry) {
    try {
      parentById = categoryParentMap(categories as Array<{ id: number; parentId: number | null }>)
    } catch (error) {
      throw new BusinessError(String((error as Error)?.message ?? 'زنجیرهٔ دسته‌ها معتبر نیست؛ محدودهٔ اعتبار قابل بررسی نیست.'))
    }
  }
  const categoryPath = (categoryId: number | null): number[] => {
    if (!needsCategoryAncestry) return []
    try {
      return categoryAncestryPath(categoryId, parentById)
    } catch (error) {
      throw new BusinessError(String((error as Error)?.message ?? 'زنجیرهٔ دسته‌ها معتبر نیست؛ محدودهٔ اعتبار قابل بررسی نیست.'))
    }
  }
  const lines: ReturnCreditLine[] = input.lines.map((line) => {
    const variant = variantMap.get(Number(line.variantId))
    return {
      saleItemId: Number(line.saleItemId),
      variantId: Number(line.variantId),
      value: Number(line.value),
      categoryPath: variant?.product?.categoryId == null
        ? [] : categoryPath(Number(variant.product.categoryId))
    }
  })
  const openRedemptionIds = new Set(openRedemptions.map((row: any) => Number(row.id)))
  for (const row of priorRows as any[]) {
    const redemptionId = Number(row.redemptionId)
    if (!activePriorReturnIds.has(Number(row.returnId)) || !openRedemptionIds.has(redemptionId)) continue
    const redemption = redemptionsById.get(redemptionId)
    if (!redemption || Number(row.sourceCreditId) !== Number(redemption.creditId)) continue
    let consumesEntitlement = row.creditRestored === true
    if (!consumesEntitlement && Number(row.invoiceId) === input.invoiceId && row.settlementAdjusted === true)
      consumesEntitlement = true
    if (!consumesEntitlement && Number(row.invoiceId) === input.invoiceId &&
        row.creditRestored !== true && row.settlementAdjusted !== true) {
      const credit = creditsById.get(Number(redemption.creditId))
      const sourceKind = String(credit?.source ?? '').toUpperCase()
      const scope = String(credit?.restrictScope ?? 'ALL').toUpperCase()
      if (sourceKind === 'REWARD') consumesEntitlement = lines.length > 0
      else if (scope === 'VARIANTS') {
        const allowed = new Set(parseIdList(credit?.restrictVariantIdsJson))
        consumesEntitlement = lines.some((line) => allowed.has(Number(line.variantId)))
      } else if (scope === 'CATEGORY') {
        const allowed = new Set(parseIdList(credit?.restrictCategoryIdsJson))
        consumesEntitlement = lines.some((line) => line.categoryPath.some((id) => allowed.has(Number(id))))
      }
    }
    if (!consumesEntitlement) continue
    const target = Number(row.invoiceId) === input.invoiceId ? localPriorByRedemption : restoredPriorByRedemption
    target.set(redemptionId, (target.get(redemptionId) ?? 0) + toNumberRial(row.amount))
  }
  for (const redemption of openRedemptions) {
    const id = Number(redemption.id)
    const restored = restoredPriorByRedemption.get(id) ?? 0
    const local = localPriorByRedemption.get(id) ?? 0
    const sourceRedemption = redemptionsById.get(id)
    const credit = creditsById.get(Number(sourceRedemption?.creditId))
    const sourceKind = String(credit?.source ?? '').toUpperCase()
    const sourceAmount = toNumberRial(redemptionsById.get(id)?.amount)
    // Local transferred allocations and restored descendant allocations are
    // independent evidence for this redemption. Prefer the larger watermark;
    // choosing only the restored side can reopen entitlement already transferred.
    const prior = Math.max(restored, local)
    // The lineage balance already reflects prior restorations; subtracting
    // the restored allocations again would count them twice.
    const rewardRestorable = sourceKind === 'REWARD'
      ? Math.max(0, toNumberRial(credit?.__lineage?.usedAmount))
      : 0
    priorByRedemption.set(id, sourceKind === 'REWARD'
      ? Math.max(prior, sourceAmount - rewardRestorable)
      : prior)
  }
  const sources: ReturnCreditSource[] = openRedemptions.map((redemption) => {
    const credit = creditsById.get(Number(redemption.creditId))
    return {
      redemptionId: Number(redemption.id),
      creditId: Number(redemption.creditId),
      amount: toNumberRial(redemption.amount),
      priorAmount: Math.min(toNumberRial(redemption.amount), priorByRedemption.get(Number(redemption.id)) ?? 0),
      expiresAt: credit?.expiresAt ?? null,
      restrictScope: credit?.restrictScope ?? 'ALL',
      restrictVariantIdsJson: credit?.restrictVariantIdsJson ?? null,
      restrictCategoryIdsJson: credit?.restrictCategoryIdsJson ?? null
    }
  })
  const plan = planReturnCreditSources({ lines, sources, debtReduction: input.debtReduction })
  for (const source of sources) {
    const prior = source.priorAmount ?? 0
    if (prior > source.amount) fail()
  }
  return { plan, redemptionsById, creditsById, priorByRedemption }
}

/**
 * Apply and persist a planned source return inside the caller's transaction.
 * The append-only allocation ledger is also the cumulative cap for future
 * partial returns; retries cannot restore the same source value twice.
 */
export async function restoreCreditReturnSources(
  tx: CreditReturnTx,
  input: {
    invoiceId: number
    returnId: number
    userId?: number | null
    at: Date
    planned: PlannedCreditReturn
  }
): Promise<{ amount: number; restoredAmount: number; closedExpiredAmount: number; successors: any[]; restoredSources: number }> {
  const shares = input.planned.plan.shares
  const successors: any[] = []
  let amountTotal = 0
  let restoredAmount = 0
  let closedExpiredAmount = 0
  let restoredSources = 0
  const effectiveAmountByShare = new Map<(typeof shares)[number], number>()
  const settledAmountByShare = new Map<(typeof shares)[number], number>()
  const settledRemainingByRedemption = new Map<number, number>()
  const settledLoadedLineages = new Set<number>()
  for (const share of shares) {
    const credit = input.planned.creditsById.get(share.creditId)
    if (!credit || String(credit.source ?? '') !== 'REWARD') {
      effectiveAmountByShare.set(share, share.amount)
      settledAmountByShare.set(share, 0)
      continue
    }
    const lineageId = Number(credit.lineageId ?? credit.id)
    if (!settledLoadedLineages.has(lineageId)) {
      settledLoadedLineages.add(lineageId)
      const grant = await (tx as any).saleRewardGrant.findFirst({ where: { lineageId }, select: { clawbackAmount: true } })
      const settled = grant ? toNumberRial(grant.clawbackAmount ?? 0) : 0
      const lineageUses: Array<{ id: number; amount: unknown }> = await tx.storeCreditRedemption.findMany({
        where: { lineageId, reversedAt: null }, orderBy: { id: 'asc' }, select: { id: true, amount: true }
      })
      const lineageUseIds = lineageUses.map((use) => Number(use.id))
      const priorAllocations = lineageUseIds.length ? await tx.creditReturnAllocation.findMany({
        where: { redemptionId: { in: lineageUseIds }, creditRestored: true },
        select: { returnId: true, redemptionId: true, amount: true }
      }) : []
      const priorReturnIds = [...new Set((priorAllocations as any[]).map((row) => Number(row.returnId)))]
      const activePriorReturns = priorReturnIds.length ? await tx.saleReturn.findMany({
        where: { id: { in: priorReturnIds }, voidedAt: null }, select: { id: true }
      }) : []
      const activeReturnIds = new Set((activePriorReturns as any[]).map((row) => Number(row.id)))
      const priorByLineageRedemption = new Map<number, number>()
      for (const allocation of priorAllocations as any[]) {
        if (!activeReturnIds.has(Number(allocation.returnId))) continue
        const redemptionId = Number(allocation.redemptionId)
        priorByLineageRedemption.set(redemptionId, (priorByLineageRedemption.get(redemptionId) ?? 0) + toNumberRial(allocation.amount))
      }
      const outstandingUses = lineageUses.map((use) => ({
        id: Number(use.id),
        amount: Math.max(0, toNumberRial(use.amount as any) - (priorByLineageRedemption.get(Number(use.id)) ?? 0))
      }))
      const slices = settledSlices(outstandingUses, settled)
      for (const use of outstandingUses) settledRemainingByRedemption.set(use.id, slices.get(use.id) ?? 0)
    }
    const settledForRedemption = settledRemainingByRedemption.get(share.redemptionId) ?? 0
    const settledHere = Math.min(share.amount, settledForRedemption)
    settledRemainingByRedemption.set(share.redemptionId, settledForRedemption - settledHere)
    settledAmountByShare.set(share, settledHere)
    effectiveAmountByShare.set(share, Math.max(0, share.amount - settledHere))
  }
  const sharesByCredit = new Map<number, typeof shares>()
  const sharesByRedemption = new Map<number, typeof shares>()
  for (const share of shares) {
    const redemption = input.planned.redemptionsById.get(share.redemptionId)
    const credit = input.planned.creditsById.get(share.creditId)
    if (!redemption || !credit || share.amount <= 0) fail()
    sharesByCredit.set(share.creditId, [...(sharesByCredit.get(share.creditId) ?? []), share])
    sharesByRedemption.set(share.redemptionId, [...(sharesByRedemption.get(share.redemptionId) ?? []), share])
    amountTotal += share.amount
  }

  // Apply every live-source mutation once per credit ID. One returned item can
  // split a restricted redemption over several eligible lines; applying those
  // shares independently would re-use the same optimistic snapshot and falsely
  // trip the real concurrent-use guard on the second share.
  const liveRestoredByCredit = new Set<number>()
  for (const [creditId, creditShares] of sharesByCredit) {
    const credit = input.planned.creditsById.get(creditId)
    if (!credit) fail()
    const expired = String(credit.status) === StoreCreditStatus.EXPIRED || isExpiredAt(credit, input.at)
    const status = String(credit.status)
    if (expired || status === StoreCreditStatus.USED || ['CANCELED', 'VOIDED', 'SUSPENDED'].includes(status)) continue

    const restoreAmount = creditShares.reduce((sum, share) => sum + (effectiveAmountByShare.get(share) ?? share.amount), 0)
    const previousUsed = toNumberRial(credit.usedAmount)
    if (previousUsed < restoreAmount) fail()
    const fullyRestoredRedemptions = [...new Set(creditShares.map((share) => share.redemptionId))]
      .filter((redemptionId) => {
        const redemption = input.planned.redemptionsById.get(redemptionId)
        if (!redemption) fail()
        const returnedInThisOperation = (sharesByRedemption.get(redemptionId) ?? [])
          .reduce((sum, share) => sum + share.amount, 0)
        const priorForRedemption = input.planned.priorByRedemption.get(redemptionId) ?? 0
        return priorForRedemption + returnedInThisOperation >= toNumberRial(redemption.amount)
      }).length
    const nextUsed = previousUsed - restoreAmount
    const nextCount = Math.max(0, Math.round(Number(credit.usedCount ?? 0)) - fullyRestoredRedemptions)
    const nextStatus = nextUsed === 0 ? StoreCreditStatus.ACTIVE : StoreCreditStatus.PARTIALLY_USED
    const changed = await tx.storeCredit.updateMany({
      where: {
        id: creditId,
        status: credit.status,
        usedAmount: credit.usedAmount,
        usedCount: credit.usedCount
      },
      data: { usedAmount: nextUsed, usedCount: nextCount, status: nextStatus }
    })
    if (changed.count !== 1) fail()
    liveRestoredByCredit.add(creditId)
  }

  const successorByShare = new Map<(typeof shares)[number], any>()
  const lineageUsageById = new Map<number, { amount: number; uses: number }>()
  for (const share of shares) {
    const redemption = input.planned.redemptionsById.get(share.redemptionId)
    const credit = input.planned.creditsById.get(share.creditId)
    if (!redemption || !credit) fail()
    const scope = String(credit.restrictScope ?? 'ALL').toUpperCase()
    const expired = String(credit.status) === StoreCreditStatus.EXPIRED || isExpiredAt(credit, input.at)
    const effectiveShareAmount = effectiveAmountByShare.get(share) ?? share.amount
    const settledShareAmount = settledAmountByShare.get(share) ?? 0
    let clawbackSuccessor: any = null
    if (settledShareAmount > 0 && !expired) {
      if (String(credit.source ?? '') !== CreditSource.REWARD)
        throw new BusinessError('مبلغ clawback به منبع پاداش متصل نیست؛ اعتبار جانشین صادر نشد.')
      const grant = await (tx as any).saleRewardGrant.findFirst({
        where: { lineageId: Number(credit.lineageId ?? credit.id) },
        orderBy: { id: 'asc' },
        select: { id: true, status: true, clawbackAmount: true, lineageId: true }
      })
      if (!grant || String(grant.status) !== 'VOIDED' ||
          Number(grant.lineageId) !== Number(credit.lineageId ?? credit.id) ||
          toNumberRial(grant.clawbackAmount ?? 0) <= 0)
        throw new BusinessError('تسویهٔ پاداش با lineage این مصرف تطبیق ندارد؛ هیچ اعتبار جانشینی صادر نشد.')
      clawbackSuccessor = await issueStoreCredit(tx, {
        amount: settledShareAmount,
        source: CreditSource.EXCHANGE,
        returnId: input.returnId,
        sourceInvoiceId: input.invoiceId,
        customerId: credit.customerId ?? null,
        customerName: credit.customerName ?? null,
        expiresAtExact: credit.expiresAt ?? null,
        length: Math.max(6, String(credit.code ?? '').length),
        maxUses: Math.max(1, Number(credit.maxUses ?? 1)),
        multiUse: credit.multiUse === true,
        carryRemainder: credit.carryRemainder !== false,
        restrictScope: scope,
        restrictCategoryIds: parseIdList(credit.restrictCategoryIdsJson),
        restrictVariantIds: parseIdList(credit.restrictVariantIdsJson),
        minPurchase: toNumberRial(credit.minPurchase ?? 0),
        maxPerTransaction: toNumberRial(credit.maxPerTransaction ?? 0),
        customerLocked: credit.customerLocked === true,
        holderCompany: credit.holderCompany ?? null,
        holderNationalId: credit.holderNationalId ?? null,
        holderPhone: credit.holderPhone ?? null,
        holderAddress: credit.holderAddress ?? null,
        holderAgent: credit.holderAgent ?? null,
        holderNote: credit.holderNote ?? null,
        note: `اعتبار برگشتیِ پاداش تسویه‌شده از فاکتور ${input.invoiceId} · ${settledShareAmount} ریال`,
        userId: input.userId ?? null,
        issuedAt: input.at
      })
      successors.push(clawbackSuccessor)
      restoredAmount += settledShareAmount
    }
    let outcome = expired ? 'EXPIRED_SHARE_CLOSED' : settledShareAmount > 0 ? 'REWARD_CLAWBACK_RETURNED' : 'SOURCE_RESTORED'

    if (!expired && effectiveShareAmount > 0 && String(credit.status) === StoreCreditStatus.USED) {
      // Keep one successor per source share, as agreed; never reactivate a USED code.
      const successor = await issueStoreCredit(tx, {
        amount: effectiveShareAmount,
        source: String(credit.source ?? 'EXCHANGE'),
        rewardIssueAuthorized: String(credit.source ?? '') === 'REWARD',
        lineageId: Number(credit.lineageId ?? credit.id),
        returnId: input.returnId,
        sourceInvoiceId: credit.sourceInvoiceId ?? input.invoiceId,
        customerId: credit.customerId ?? null,
        customerName: credit.customerName ?? null,
        expiresAtExact: credit.expiresAt ?? null,
        length: Math.max(6, String(credit.code ?? '').length),
        maxUses: Math.max(1, Number(credit.maxUses ?? 1)),
        multiUse: credit.multiUse === true,
        carryRemainder: credit.carryRemainder !== false,
        restrictScope: scope,
        restrictCategoryIds: parseIdList(credit.restrictCategoryIdsJson),
        restrictVariantIds: parseIdList(credit.restrictVariantIdsJson),
        minPurchase: toNumberRial(credit.minPurchase ?? 0),
        maxPerTransaction: toNumberRial(credit.maxPerTransaction ?? 0),
        customerLocked: credit.customerLocked === true,
        holderCompany: credit.holderCompany ?? null,
        holderNationalId: credit.holderNationalId ?? null,
        holderPhone: credit.holderPhone ?? null,
        holderAddress: credit.holderAddress ?? null,
        holderAgent: credit.holderAgent ?? null,
        holderNote: credit.holderNote ?? null,
        note: `جانشین سهم برگشتی از بارکد مصرف‌شده #${credit.id} · ${share.amount} ریال`,
        userId: input.userId ?? null,
        issuedAt: input.at
      })
      successors.push(successor)
      successorByShare.set(share, successor)
      outcome = 'USED_SOURCE_SUCCESSOR_ISSUED'
    } else if (!expired && !liveRestoredByCredit.has(share.creditId) && settledShareAmount === 0) {
      outcome = 'SOURCE_STATUS_PRESERVED'
    }

    const creditRestored = effectiveShareAmount > 0 && outcome !== 'EXPIRED_SHARE_CLOSED' && outcome !== 'SOURCE_STATUS_PRESERVED'
    if (creditRestored) restoredAmount += effectiveShareAmount
    if (expired) closedExpiredAmount += share.amount
    const eventKey = `return-credit:v${input.planned.plan.policyVersion}:r${input.returnId}:d${share.redemptionId}:i${share.saleItemId ?? 'POOL'}`
    await tx.creditReturnAllocation.create({ data: {
      eventKey,
      invoiceId: input.invoiceId,
      returnId: input.returnId,
      redemptionId: share.redemptionId,
      sourceCreditId: share.creditId,
      restoredCreditId: creditRestored
        ? Number(successorByShare.get(share)?.id ?? credit.id)
        : null,
      amount: effectiveShareAmount,
      creditRestored,
      settlementAdjusted: true,
      restrictScope: scope,
      saleItemId: share.saleItemId,
      policyVersion: input.planned.plan.policyVersion,
      createdAt: input.at
    } })
    if (clawbackSuccessor) {
      await tx.creditReturnAllocation.create({ data: {
        eventKey: `return-clawback-credit:v${input.planned.plan.policyVersion}:r${input.returnId}:d${share.redemptionId}:i${share.saleItemId ?? 'POOL'}`,
        invoiceId: input.invoiceId,
        returnId: input.returnId,
        redemptionId: share.redemptionId,
        sourceCreditId: share.creditId,
        restoredCreditId: Number(clawbackSuccessor.id),
        amount: settledShareAmount,
        creditRestored: true,
        settlementAdjusted: true,
        restrictScope: scope,
        saleItemId: share.saleItemId,
        policyVersion: input.planned.plan.policyVersion,
        createdAt: input.at
      } })
      restoredSources++
    }
    restoredSources++

    const redemptionShares = sharesByRedemption.get(share.redemptionId) ?? []
    const cumulative = (input.planned.priorByRedemption.get(share.redemptionId) ?? 0) +
      redemptionShares.reduce((sum, row) => sum + row.amount, 0)
    const fullyRestoredUse = cumulative >= toNumberRial(redemption.amount)
    let reversedNow = false
    if ((creditRestored || clawbackSuccessor != null) && fullyRestoredUse && !redemption.reversedAt) {
      // Multiple item shares can reference one redemption; reverse it exactly once.
      const changed = await tx.storeCreditRedemption.updateMany({
        where: { id: share.redemptionId, reversedAt: null },
        data: { reversedAt: input.at, reversedReason: `برگشت سهم مصرف‌شده در برگشت #${input.returnId}` }
      })
      if (changed.count !== 1) fail()
      redemption.reversedAt = input.at
      reversedNow = true
    }
    if (creditRestored) {
      const lineageId = Number(credit.lineageId ?? credit.id)
      const priorLineageUse = lineageUsageById.get(lineageId) ?? { amount: 0, uses: 0 }
      priorLineageUse.amount += effectiveShareAmount
      if (reversedNow) priorLineageUse.uses += 1
      lineageUsageById.set(lineageId, priorLineageUse)
    }

    await audit(tx, {
      action: AuditAction.CREDIT_REACTIVATE,
      entity: 'StoreCredit',
      entityId: share.creditId,
      userId: input.userId ?? null,
      after: JSON.stringify({
        returnId: input.returnId,
        redemptionId: share.redemptionId,
        restoredAmount: share.amount,
        expired,
        outcome,
        successorCreditId: successorByShare.get(share)?.id ?? clawbackSuccessor?.id ?? null,
        clawbackCreditId: clawbackSuccessor?.id ?? null,
        clawbackReturnedAmount: settledShareAmount,
        policyVersion: input.planned.plan.policyVersion,
        scope,
        saleItemId: share.saleItemId
      }),
      note: expired
        ? `سهم ${share.amount} ریالی اعتبار منقضی #${share.creditId} در برگشت #${input.returnId} ثبت شد؛ نه احیا شد و نه به پول تبدیل شد.`
        : clawbackSuccessor
          ? `${settledShareAmount} ریال از پاداشِ قبلاً تسویه‌شده به اعتبار عادی #${clawbackSuccessor.id} در برگشت #${input.returnId} تبدیل شد؛ بارکد پاداش احیا نشد.`
          : outcome === 'SOURCE_STATUS_PRESERVED'
            ? `سهم برگشتی #${share.creditId} ثبت شد اما وضعیت ${credit.status} طبق قاعده حفظ شد؛ سهم به پول تبدیل نشد.`
            : `سهم ${effectiveShareAmount} ریالی اعتبار #${share.creditId} طبق قانون بازگشت اعتبار در برگشت #${input.returnId} به منشأ خود بازگشت.`
    })
  }

  for (const [lineageId, usage] of lineageUsageById) {
    const lineage = await (tx as any).storeCreditLineage.findUnique({ where: { id: lineageId } })
    if (!lineage) fail()
    // A descendant may return a share whose ancestor already released part or
    // all of the shared allowance. Never underflow lineage usage on a repeated
    // branch; only reverse the allowance still recorded as consumed.
    const amountToRelease = Math.min(usage.amount, Math.max(0, toNumberRial(lineage.usedAmount ?? 0)))
    const usesToRelease = Math.min(usage.uses, Math.max(0, Math.round(Number(lineage.usedCount ?? 0))))
    if (amountToRelease === 0 && usesToRelease === 0) continue
    await adjustStoreCreditLineageUsage(tx as any, {
      lineageId,
      amountDelta: -amountToRelease,
      useDelta: -usesToRelease
    })
  }

  // A zero-share row is a positive fact: this return was evaluated against the
  // unchanged historical scope, but this redemption did not fund these goods.
  // It lets later returns consume the separate money source without mistaking
  // the unspent restricted credit for provenance that belonged to this item.
  for (const [redemptionId, redemption] of input.planned.redemptionsById) {
    if (sharesByRedemption.has(redemptionId)) continue
    const credit = input.planned.creditsById.get(Number(redemption.creditId))
    if (!credit) fail()
    await tx.creditReturnAllocation.create({ data: {
      eventKey: `return-credit:v${input.planned.plan.policyVersion}:r${input.returnId}:d${redemptionId}:iNO_SHARE`,
      invoiceId: input.invoiceId,
      returnId: input.returnId,
      redemptionId,
      sourceCreditId: Number(credit.id),
      amount: 0,
      creditRestored: false,
      settlementAdjusted: true,
      restrictScope: String(credit.restrictScope ?? 'ALL'),
      saleItemId: null,
      policyVersion: input.planned.plan.policyVersion,
      createdAt: input.at
    } })
  }
  return { amount: amountTotal, restoredAmount, closedExpiredAmount, successors, restoredSources }
}
