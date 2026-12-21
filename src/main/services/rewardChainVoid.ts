/**
 * بخش ۸ گام ۴–۶ (مرحله‌ی ساخت ۲): N زنجیره، باطل‌سازی بارکد پاداش، تسویه‌ی x و جانشین.
 *
 * این ماژول فقط دیتابیس را می‌خواند و می‌نویسد؛ تصمیم‌ها در `@shared/rewardCredit`
 * هستند (`verdictFor`، `clawbackFromLineage`). هر تابع داخل تراکنش صدازننده اجرا
 * می‌شود؛ خطا ⇒ کل برگشت/تعویض rollback.
 */
import { audit } from './AuditService'
import { AuditAction, StoreCreditStatus } from '@shared/enums'
import { CreditSource } from '@shared/credit'
import { merchandiseLineNets, verdictFor, clawbackFromLineage } from '@shared/rewardCredit'
import { returnValueOf } from '@shared/returnValue'
import { toJalaliDate } from '@shared/jalali'
import { BusinessError } from '../errors'
import { issueStoreCredit } from './StoreCreditService'

const MAX_CHAIN_SIZE = 500

/** ریشه‌ی زنجیره: از فاکتور داده‌شده روی `sourceInvoiceId` بالا می‌رود. */
export async function rootInvoiceIdOf(tx: any, invoiceId: number): Promise<number> {
  let current = Number(invoiceId)
  const seen = new Set<number>()
  for (;;) {
    if (seen.has(current) || seen.size >= MAX_CHAIN_SIZE)
      throw new BusinessError('زنجیرهٔ فاکتور قابل‌تطبیق نیست؛ پاداش بررسی نشد.')
    seen.add(current)
    const row = await tx.saleInvoice.findUnique({ where: { id: current }, select: { sourceInvoiceId: true } })
    if (!row) throw new BusinessError('فاکتور مبدأ زنجیره پیدا نشد؛ پاداش بررسی نشد.')
    if (row.sourceInvoiceId == null) return current
    current = Number(row.sourceInvoiceId)
  }
}

/** همه‌ی فاکتورهای زنجیره‌ی ریشه (BFS روی `sourceInvoiceId`، با `visited`، بدون سقف عمق). */
export async function chainInvoiceIds(tx: any, rootInvoiceId: number): Promise<number[]> {
  const ids = new Set<number>([rootInvoiceId])
  let frontier = [rootInvoiceId]
  while (frontier.length > 0) {
    const kids: Array<{ id: number }> = await tx.saleInvoice.findMany({
      where: { sourceInvoiceId: { in: frontier } },
      select: { id: true }
    })
    frontier = []
    for (const kid of kids) {
      const id = Number(kid.id)
      if (ids.has(id)) continue
      ids.add(id)
      frontier.push(id)
    }
    if (ids.size > MAX_CHAIN_SIZE) throw new BusinessError('زنجیرهٔ فاکتور بیش از حد بزرگ است؛ پاداش بررسی نشد.')
  }
  return Array.from(ids)
}

/**
 * N زنجیره (۲-۱۰): مجموع خالص اقلام فاکتورهای فعال زنجیره، منهای خالص برگشت‌های فعال.
 * `extraReturnItems` برای پیش‌بینی N «بعد از» یک برگشت هنوز ثبت‌نشده است؛ همان شمارش را
 * با اقلام آن برگشت انجام می‌دهد و چیزی نمی‌نویسد. فاکتورهای `CANCELED` و برگشت‌های
 * `voidedAt` دارِ حذف‌شده نادیده‌اند. N از دیتابیس خوانده می‌شود، نه از ورودی کاربر.
 */
export async function netValueAfter(
  tx: any,
  rootInvoiceId: number,
  extraReturnItems: Array<{ saleItemId: number; qty: number }> = []
): Promise<number> {
  const ids = await chainInvoiceIds(tx, rootInvoiceId)
  const invoices: any[] = await tx.saleInvoice.findMany({
    where: { id: { in: ids }, status: { not: 'CANCELED' } },
    include: { items: true }
  })
  const returnItems: Array<{ saleItemId: number; qty: number }> = await tx.saleReturnItem.findMany({
    where: { saleItem: { invoiceId: { in: ids } }, return: { voidedAt: null } },
    select: { saleItemId: true, qty: true }
  })
  const returnedQty = new Map<number, number>()
  for (const row of [...returnItems, ...extraReturnItems]) {
    const id = Number(row.saleItemId)
    returnedQty.set(id, (returnedQty.get(id) ?? 0) + Math.max(0, Number(row.qty) || 0))
  }
  let total = 0
  for (const invoice of invoices) {
    const nets = merchandiseLineNets(invoice)
    for (const item of invoice.items ?? []) {
      const lineNet = nets.get(Number(item.id)) ?? 0
      const returned = returnValueOf(lineNet, Number(item.qty), 0, returnedQty.get(Number(item.id)) ?? 0)
      total += Math.max(0, lineNet - returned)
    }
  }
  return Math.trunc(total)
}

export async function chainNetValue(tx: any, rootInvoiceId: number): Promise<number> {
  return netValueAfter(tx, rootInvoiceId, [])
}

/** x = مصرف خالص فعال lineage بارکد پاداش (۲-۱۴). */
export async function clawbackFor(tx: any, grant: { lineageId: number }): Promise<number> {
  const lineage = await tx.storeCreditLineage.findUnique({
    where: { id: Number(grant.lineageId) },
    select: { usedAmount: true }
  })
  return clawbackFromLineage(Number(lineage?.usedAmount ?? 0))
}

/**
 * مانده‌ی واقعی زنجیره‌ی پاداش = issuedAmount − usedAmount روی lineage (allowance مشترک؛
 * جانشین‌ها issuedAmount را زیاد نمی‌کنند). `liveTotal − x` (یا جمع `StoreCredit.amount`) غلط است، چون ردیف‌های زنده
 * مبلغ اولیه‌ی خود را نگه می‌دارند و مصرف‌های قبلی را کم نمی‌کنند (مثال S32: مانده ۱۵۰، نه ۰).
 */
export async function lineageRemainder(tx: any, lineageId: number): Promise<number> {
  const lineage = await tx.storeCreditLineage.findUnique({
    where: { id: Number(lineageId) },
    select: { issuedAmount: true, usedAmount: true }
  })
  if (!lineage) return 0
  return Math.max(0, Number(lineage.issuedAmount ?? 0) - Number(lineage.usedAmount ?? 0))
}

/** ردیف‌های زنده‌ی lineage بارکد پاداش (ACTIVE، PARTIALLY_USED، DRAFT، SUSPENDED). */
async function liveRewardRows(tx: any, lineageId: number): Promise<Array<{ id: number; amount: number }>> {
  const rows: any[] = await tx.storeCredit.findMany({
    where: {
      lineageId: Number(lineageId),
      status: { in: [StoreCreditStatus.DRAFT, StoreCreditStatus.ACTIVE, StoreCreditStatus.PARTIALLY_USED, StoreCreditStatus.SUSPENDED] },
      voidedAt: null,
      deletedAt: null
    },
    select: { id: true, amount: true }
  })
  return rows.map((row) => ({ id: Number(row.id), amount: Number(row.amount ?? 0) }))
}

export interface RewardVoidPlan {
  grant: any
  /** x = مصرف خالص lineage (۲-۱۴) */
  x: number
  live: Array<{ id: number; amount: number }>
  liveTotal: number
}

/** برنامه‌ی باطل‌سازی‌ها برای N داده‌شده (بدون نوشتن). */
async function voidPlansFor(tx: any, root: number, basisN: number): Promise<RewardVoidPlan[]> {
  const grants: any[] = await tx.saleRewardGrant.findMany({
    where: { rootInvoiceId: root, status: 'ISSUED' },
    orderBy: { id: 'asc' }
  })
  const plans: RewardVoidPlan[] = []
  for (const grant of grants) {
    const verdict = verdictFor({
      basisNow: basisN,
      grant: { status: grant.status, thresholdSnapshot: Number(grant.thresholdSnapshot) }
    })
    if (verdict !== 'VOID') continue
    const x = await clawbackFor(tx, grant)
    const live = await liveRewardRows(tx, Number(grant.lineageId))
    const remainder = live.length > 0 ? await lineageRemainder(tx, Number(grant.lineageId)) : 0
    plans.push({ grant, x, live, liveTotal: remainder })
  }
  return plans
}

/**
 * پیش‌بینی بدون نوشتن (بخش ۸ گام ۵ و ۹-۱): N بعد از همین برگشت را با اقلام آن محاسبه
 * می‌کند و مجموع x بارکدهایی را برمی‌گرداند که باطل می‌شوند. `createReturn` از این عدد برای
 * کم‌کردن x از بازپرداخت استفاده می‌کند. بعد از ثبت برگشت، `applyRewardChainVerdicts` همان را
 * دوباره با DB می‌سنجد و اگر عدد عوض شده باشد تراکنش را رد می‌کند (fail-closed).
 */
export async function previewRewardClawback(
  tx: any,
  input: {
    invoiceId: number
    returnItems: Array<{ saleItemId: number; qty: number }>
    /** Merchandise net on a not-yet-created replacement invoice in an exchange preview. */
    additionalMerchandiseNet?: number
  }
): Promise<{ basisN: number; plans: RewardVoidPlan[]; clawback: number }> {
  const root = await rootInvoiceIdOf(tx, input.invoiceId)
  const hasGrant = await tx.saleRewardGrant.count({ where: { rootInvoiceId: root, status: 'ISSUED' } })
  if (!hasGrant) return { basisN: 0, plans: [], clawback: 0 }
  const basisN = Math.max(0, await netValueAfter(tx, root, input.returnItems) + Math.max(0, Math.trunc(Number(input.additionalMerchandiseNet ?? 0))))
  const plans = await voidPlansFor(tx, root, basisN)
  const clawback = plans.reduce((sum, plan) => sum + plan.x, 0)
  return { basisN, plans, clawback }
}

/** تسویه‌ی x که از سمت برگشت می‌آید (فقط برگشت ساده، نه تعویض). */
export interface RewardClawbackSettlement {
  /** x پیش‌بینی‌شده‌ی مرحله‌ی قبل؛ باید با x ثبت‌شده برابر باشد */
  expected: number
  /** بازپرداخت ناخالص قبل از کسر x */
  gross: number
  /** بازپرداخت خالصی که واقعاً پرداخت می‌شود */
  net: number
  /** تفاوتی که مشتری باید بدهد (= x − gross وقتی مثبت است) */
  owed: number
  paidCash: number
  paidCard: number
  method: string | null
}

export interface RewardChainVerdictResult {
  basisN: number
  voidedGrantIds: number[]
  /** مجموع x همه‌ی بارکدهای باطل‌شده‌ی این تراکنش. */
  clawback: number
  /** مجموع مانده‌های باطل‌شده‌ای که جانشین نگرفته‌اند. */
  voidedUnused: number
  /** جانشین‌های صادرشده برای مانده‌ی تسویه‌نشده (sourceInvoiceId = فاکتور اصلی). */
  successorCreditIds: number[]
  /** پول نقدی/کارتی که مشتری مستقیم برای تفاوت x داده (برای صندوق). */
  customerCash: number
  customerCard: number
}

/**
 * گام ۵ و ۶ بخش ۸ (با تصمیم مالک):
 * - KEEP: هیچ کاری.
 * - VOID با x = ۰: همه‌ی بارکدهای زنده `CANCELED` و کل مانده در `voidedUnusedAmount`.
 * - VOID با x > ۰ (بارکد خرج‌شده): همان `CANCELED`؛ x از بازپرداخت کم می‌شود و در
 *   `RewardClawbackPayment` ثبت می‌شود؛ مانده‌ی تسویه‌نشده (مانده‌ی خالص زنجیره) با **جانشین**
 *   بارکد پاداش (`sourceInvoiceId` = فاکتور اصلی) صادر می‌شود و `voidedUnusedAmount` صفر است.
 * - `allowClawback = false`: x > ۰ fail-closed رد می‌شود؛ caller باید تسویه‌ی کامل و تطبیق‌داده‌شده ارائه کند.
 */
export async function applyRewardChainVerdicts(
  tx: any,
  input: {
    invoiceId: number
    returnId: number | null
    userId: number | null
    reason: string
    now: Date
    /** x پیش‌بینی‌شده؛ اگر داده شود باید با x ثبت‌شده برابر باشد. */
    expectedClawback?: number
    /** Only true when caller supplies a transaction-verified settlement. */
    allowClawback?: boolean
    /** تسویه‌ی بازپرداخت (لازم وقتی x > ۰). */
    settlement?: RewardClawbackSettlement | null
    shiftId?: number | null
  }
): Promise<RewardChainVerdictResult> {
  const root = await rootInvoiceIdOf(tx, input.invoiceId)
  const out: RewardChainVerdictResult = {
    basisN: 0,
    voidedGrantIds: [],
    clawback: 0,
    voidedUnused: 0,
    successorCreditIds: [],
    customerCash: 0,
    customerCard: 0
  }
  const issuedCount = await tx.saleRewardGrant.count({ where: { rootInvoiceId: root, status: 'ISSUED' } })
  if (issuedCount === 0) {
    if ((input.expectedClawback ?? 0) > 0) throw new BusinessError('بارکد پاداش این فاکتور دیگر فعال نیست؛ برگشت ثبت نشد.')
    return out
  }
  out.basisN = await chainNetValue(tx, root)
  const plans = await voidPlansFor(tx, root, out.basisN)
  const totalX = plans.reduce((sum, plan) => sum + plan.x, 0)

  if (input.expectedClawback !== undefined && Number(input.expectedClawback) !== totalX)
    throw new BusinessError('محاسبه‌ی بارکد پاداش بین پیش‌نمایش و ثبت تغییر کرد؛ برگشت ثبت نشد. دوباره تلاش کنید.')
  if (totalX > 0 && input.allowClawback !== true)
    throw new BusinessError(
      'بارکد پاداش خرج شده و با این عملیات باطل می‌شود؛ تسویه‌ی x معتبر/تطبیق‌داده‌شده ارائه نشده است و هیچ سندی ثبت نشد.'
    )
  if (totalX > 0 && !input.settlement)
    throw new BusinessError('تسویه‌ی بارکد پاداش خرج‌شده ثبت نشد؛ برگشت انجام نشد.')

  // تخصیص بازپرداخت ناخالص و پول مستقیم مشتری بین بارکدهای باطل‌شده (به ترتیب شناسه)
  let grossLeft = input.settlement ? Math.min(Math.max(0, input.settlement.gross), totalX) : 0
  let cashLeft = input.settlement?.paidCash ?? 0
  let cardLeft = input.settlement?.paidCard ?? 0

  for (const plan of plans) {
    const { grant, x, live, liveTotal } = plan
    // liveTotal = مانده‌ی خالص زنجیره (issued − used) و x از همان مصرف کم شده است.
    const unusedAfterX = liveTotal
    const offset = Math.min(grossLeft, x)
    grossLeft -= offset
    const owe = x - offset
    const paidCash = Math.min(cashLeft, owe)
    cashLeft -= paidCash
    const paidCard = owe - paidCash
    cardLeft -= paidCard

    for (const row of live) {
      await tx.storeCredit.update({
        where: { id: row.id },
        data: { status: StoreCreditStatus.CANCELED, voidedAt: input.now, voidedReason: input.reason }
      })
      await tx.storeCreditDelivery.updateMany({
        where: { creditId: row.id },
        data: { status: 'CANCELED', note: input.reason }
      })
      await audit(tx, {
        action: AuditAction.CREDIT_VOID,
        entity: 'StoreCredit',
        entityId: Number(row.id),
        userId: input.userId,
        before: JSON.stringify({ status: 'LIVE', amount: row.amount }),
        after: JSON.stringify({ status: StoreCreditStatus.CANCELED }),
        note: input.reason
      })
    }

    let successorId: number | null = null
    if (x > 0 && unusedAfterX > 0) {
      const invoice = await tx.saleInvoice.findUnique({
        where: { id: Number(grant.invoiceId) },
        select: { customerId: true, receiptNo: true }
      })
      const successor: any = await issueStoreCredit(tx as any, {
        amount: unusedAfterX,
        source: CreditSource.REWARD,
        rewardIssueAuthorized: true,
        lineageId: Number(grant.lineageId),
        returnId: input.returnId,
        sourceInvoiceId: Number(grant.invoiceId),
        customerId: invoice?.customerId ?? null,
        userId: input.userId,
        issuedAt: input.now,
        days: null,
        multiUse: false,
        maxUses: 1,
        carryRemainder: true,
        restrictScope: 'ALL',
        note: `جانشین مانده‌ی پاداش؛ فاکتور ${invoice?.receiptNo ?? grant.invoiceId}`
      } as any)
      successorId = Number(successor.id)
      out.successorCreditIds.push(successorId)
    }
    // مانده‌ی جانشین‌دار دیگر «باطل‌شده» نیست؛ بی‌جانشین با x>۰ مانده‌ای ندارد.
    const unusedRecorded = successorId != null ? 0 : x > 0 ? 0 : liveTotal

    await tx.saleRewardGrant.update({
      where: { id: grant.id },
      data: {
        status: 'VOIDED',
        voidedAt: input.now,
        voidedByUserId: input.userId,
        voidReason: input.reason,
        voidReturnId: input.returnId,
        voidBasisN: BigInt(out.basisN),
        clawbackAmount: BigInt(x),
        voidedUnusedAmount: BigInt(unusedRecorded),
        voidedAtJalali: toJalaliDate(input.now)
      }
    })
    if (x > 0) {
      if (input.returnId == null) throw new BusinessError('تسویه‌ی بارکد پاداش بدون سند برگشت ممکن نیست.')
      await tx.rewardClawbackPayment.create({
        data: {
          grantId: Number(grant.id),
          returnId: Number(input.returnId),
          clawbackAmount: BigInt(x),
          offsetFromRefund: BigInt(offset),
          previousBarcodeOffset: BigInt(0),
          customerPaidCash: BigInt(paidCash),
          customerPaidCard: BigInt(paidCard),
          storeRefundCash: BigInt(0),
          storeRefundCard: BigInt(0),
          method: input.settlement?.method ?? 'NONE',
          userId: input.userId,
          shiftId: input.shiftId ?? null,
          paidAtJalali: toJalaliDate(input.now),
          idempotencyKey: `reward-clawback:${grant.id}:${input.returnId}`
        }
      })
      out.customerCash += paidCash
      out.customerCard += paidCard
    }
    await audit(tx, {
      action: AuditAction.CREDIT_VOID,
      entity: 'SaleRewardGrant',
      entityId: Number(grant.id),
      userId: input.userId,
      before: JSON.stringify({ status: 'ISSUED', thresholdSnapshot: Number(grant.thresholdSnapshot) }),
      after: JSON.stringify({ status: 'VOIDED', basisN: out.basisN, clawback: x, unused: unusedRecorded, successorId }),
      note: input.reason
    })

    out.voidedGrantIds.push(Number(grant.id))
    out.clawback += x
    out.voidedUnused += unusedRecorded
  }
  if (totalX > 0 && (grossLeft !== 0 || cashLeft !== 0 || cardLeft !== 0))
    throw new BusinessError('تخصیص تسویه‌ی بارکد پاداش با مبلغ‌ها نمی‌خواند؛ برگشت انجام نشد.')
  return out
}
