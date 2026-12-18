/**
 * بخش ۸ گام ۴–۵ (مرحله‌ی ساخت ۲): N زنجیره و باطل‌سازی بارکد پاداش.
 *
 * این ماژول فقط دیتابیس را می‌خواند و می‌نویسد؛ تصمیم‌ها در `@shared/rewardCredit`
 * هستند (`verdictFor`، `clawbackFromLineage`). هر تابع داخل تراکنش صدازننده اجرا
 * می‌شود؛ خطا ⇒ کل برگشت/تعویض rollback.
 */
import type { Prisma } from '@prisma/client'
import { audit } from './AuditService'
import { AuditAction, StoreCreditStatus } from '@shared/enums'
import { merchandiseLineNets, verdictFor, clawbackFromLineage } from '@shared/rewardCredit'
import { returnValueOf } from '@shared/returnValue'
import { toJalaliDate } from '@shared/jalali'
import { BusinessError } from '../errors'
import { toNumberRial } from '@shared/money'

// تنها اندازهٔ هر پرس‌وجو محدود است، نه طول یا تعداد فاکتورهای زنجیره.
const QUERY_CHUNK = 500

/** ریشه‌ی زنجیره: از فاکتور داده‌شده روی `sourceInvoiceId` بالا می‌رود. */
export async function rootInvoiceIdOf(tx: any, invoiceId: number): Promise<number> {
  let current = Number(invoiceId)
  const seen = new Set<number>()
  for (;;) {
    if (!Number.isSafeInteger(current) || current <= 0 || seen.has(current))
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
    const next: number[] = []
    for (let offset = 0; offset < frontier.length; offset += QUERY_CHUNK) {
      const kids: Array<{ id: number }> = await tx.saleInvoice.findMany({
        where: { sourceInvoiceId: { in: frontier.slice(offset, offset + QUERY_CHUNK) } },
        select: { id: true }
      })
      for (const kid of kids) {
        const id = Number(kid.id)
        if (ids.has(id)) continue
        ids.add(id)
        next.push(id)
      }
    }
    frontier = next
  }
  return Array.from(ids)
}

/**
 * N زنجیره (۲-۱۰): مجموع خالص اقلام فاکتورهای فعال زنجیره، منهای خالص برگشت‌های
 * فعال. فاکتورهای `CANCELED` و برگشت‌های `voidedAt` دارِ حذف‌شده نادیده‌اند.
 * N از دیتابیس خوانده می‌شود، نه از ورودی کاربر.
 */
export async function chainNetValue(tx: any, rootInvoiceId: number): Promise<number> {
  const ids = await chainInvoiceIds(tx, rootInvoiceId)
  const invoices: any[] = []
  const returnItems: Array<{ saleItemId: number; qty: number }> = []
  for (let offset = 0; offset < ids.length; offset += QUERY_CHUNK) {
    const part = ids.slice(offset, offset + QUERY_CHUNK)
    invoices.push(...await tx.saleInvoice.findMany({
      where: { id: { in: part }, status: { not: 'CANCELED' } },
      include: { items: true }
    }))
    returnItems.push(...await tx.saleReturnItem.findMany({
      where: { saleItem: { invoiceId: { in: part } }, return: { voidedAt: null } },
      select: { saleItemId: true, qty: true }
    }))
  }
  const returnedQty = new Map<number, number>()
  for (const row of returnItems) {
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
      if (!Number.isSafeInteger(total)) throw new BusinessError('مبنای زنجیرهٔ پاداش خارج از محدودهٔ امن است؛ هیچ تغییری ثبت نشد.')
    }
  }
  return Math.trunc(total)
}

/** x = مصرف خالص فعال lineage بارکد پاداش (۲-۱۴). */
export async function clawbackFor(tx: any, grant: { lineageId: number; rewardAmount?: unknown }): Promise<number> {
  const id = Number(grant.lineageId)
  if (!Number.isSafeInteger(id) || id <= 0)
    throw new BusinessError('زنجیرهٔ پاداش معتبر نیست؛ مبلغ مصرف قابل بررسی نیست و برگشت ثبت نشد.')
  const lineage = await tx.storeCreditLineage.findUnique({
    where: { id },
    select: { usedAmount: true, issuedAmount: true }
  })
  if (!lineage || lineage.usedAmount == null || lineage.issuedAmount == null)
    throw new BusinessError('دفتر مصرف پاداش پیدا نشد یا ناقص است؛ برای جلوگیری از تسویهٔ نادرست برگشت ثبت نشد.')
  const used = toNumberRial(lineage.usedAmount)
  const issued = toNumberRial(lineage.issuedAmount)
  if (used < 0 || issued < 0 || used > issued)
    throw new BusinessError('ماندهٔ دفتر مصرف پاداش ناسازگار است؛ برگشت ثبت نشد.')
  // grant snapshot and lineage are two independent records of the same issuance.
  // A mismatch could otherwise turn a damaged ledger into a false x=0 verdict.
  if ('rewardAmount' in grant && (grant.rewardAmount == null || toNumberRial(grant.rewardAmount as number | bigint | string) !== issued))
    throw new BusinessError('مبلغ صدور پاداش با دفتر زنجیره تطبیق ندارد؛ برگشت یا تعویض ثبت نشد.')
  return clawbackFromLineage(used)
}

/** Snapshot صدور از پایگاه است نه تنظیمات روز؛ خراب بودن آن نباید KEEP حدسی بسازد. */
function grantThreshold(value: unknown): number {
  try {
    if (value == null || value === '') throw new RangeError('missing threshold')
    const threshold = toNumberRial(value as number | bigint | string)
    if (threshold <= 0) throw new RangeError('nonpositive threshold')
    return threshold
  } catch {
    throw new BusinessError('آستانهٔ ثبت‌شدهٔ پاداش نامعتبر است؛ برای جلوگیری از تصمیم نادرست، برگشت یا تعویض ثبت نشد.')
  }
}

/**
 * مبلغ ماندهٔ قابل ابطال روی بارکدهای زنده؛ x مصرف تمام نسل‌هاست و نباید
 * یک‌بار دیگر از مبلغ اسمیِ صرفاً بارکدهای زنده کم شود (S32/S34).
 * سقف مشترک lineage جلوی شمردن دوبارهٔ اعتبار هم‌پوشان را می‌گیرد.
 */
export function rewardVoidedUnused(
  live: ReadonlyArray<{ amount: unknown; usedAmount: unknown }>, issuedAmount: unknown, clawback: number
): number {
  if (issuedAmount == null) throw new BusinessError('مبلغ صدور پاداش ثبت نشده است؛ ماندهٔ ابطال قابل محاسبه نیست.')
  const issued = toNumberRial(issuedAmount as number | bigint | string)
  if (issued < 0 || !Number.isSafeInteger(clawback) || clawback < 0 || clawback > issued)
    throw new BusinessError('مبلغ صادرشده یا مصرف‌شدهٔ پاداش نامعتبر است؛ ماندهٔ ابطال قابل محاسبه نیست.')
  let liveRemaining = 0n
  for (const credit of live) {
    if (credit.amount == null || credit.usedAmount == null)
      throw new BusinessError('ماندهٔ یکی از بارکدهای پاداش ناقص است؛ ابطال ثبت نشد.')
    const amount = toNumberRial(credit.amount as number | bigint | string)
    const used = toNumberRial(credit.usedAmount as number | bigint | string)
    if (amount < 0 || used < 0 || used > amount)
      throw new BusinessError('ماندهٔ یکی از بارکدهای پاداش ناسازگار است؛ ابطال ثبت نشد.')
    liveRemaining += BigInt(amount - used)
  }
  const sharedRemaining = BigInt(issued - clawback)
  return toNumberRial(liveRemaining < sharedRemaining ? liveRemaining : sharedRemaining)
}

/** پیش‌بینی فقط‌خواندنی؛ ارزش خالص جایگزین در تعویض به N افزوده می‌شود. */
export async function previewRewardReturn(tx: any, input: {
  invoice: any
  returnedByItem: Map<number, number>
  targets: Array<{ saleItemId: number; qty: number }>
  replacementMerchandise?: number
}): Promise<{ basisBefore: number; basisAfter: number; voidCount: number; clawback: number } | null> {
  const root = await rootInvoiceIdOf(tx, Number(input.invoice.id))
  const grants: any[] = await tx.saleRewardGrant.findMany({
    where: { rootInvoiceId: root, status: 'ISSUED' }, orderBy: { id: 'asc' }
  })
  if (!grants.length) return null
  const basisBefore = await chainNetValue(tx, root)
  const nets = merchandiseLineNets(input.invoice)
  let returnedMerchandise = 0
  for (const target of input.targets) {
    const item = input.invoice.items.find((row: any) => Number(row.id) === Number(target.saleItemId))
    if (!item) throw new BusinessError('قلم برگشتی برای پیش‌بینی پاداش پیدا نشد.')
    returnedMerchandise += returnValueOf(nets.get(Number(item.id)) ?? 0, Number(item.qty), input.returnedByItem.get(Number(item.id)) ?? 0, Number(target.qty))
    if (!Number.isSafeInteger(returnedMerchandise)) throw new BusinessError('مبنای پاداش خارج از محدودهٔ امن است.')
  }
  const replacement = input.replacementMerchandise ?? 0
  if (!Number.isSafeInteger(replacement) || replacement < 0) throw new BusinessError('مبنای کالای جایگزین برای پاداش معتبر نیست.')
  const basisAfter = Math.max(0, basisBefore - returnedMerchandise) + replacement
  if (!Number.isSafeInteger(basisAfter)) throw new BusinessError('مبنای پاداش خارج از محدودهٔ امن است.')
  let voidCount = 0, clawback = 0n
  for (const grant of grants) {
    if (verdictFor({ basisNow: basisAfter, grant: { status: grant.status, thresholdSnapshot: grantThreshold(grant.thresholdSnapshot) } }) !== 'VOID') continue
    voidCount++
    clawback += BigInt(await clawbackFor(tx, grant))
  }
  return { basisBefore, basisAfter, voidCount, clawback: toNumberRial(clawback) }
}

export interface RewardChainVerdictResult {
  basisN: number
  voidedGrantIds: number[]
  /** مجموع x همه‌ی بارکدهای باطل‌شده‌ی این تراکنش. */
  clawback: number
  /** مجموع مانده‌های باطل‌شده (کل مبلغ‌ها − x). */
  voidedUnused: number
}

/**
 * گام ۵ بخش ۸: برای هر grant ریشه‌ی زنجیره با `ISSUED`، طبق `verdictFor`.
 * - KEEP: هیچ کاری.
 * - VOID: همه‌ی بارکدهای زنده‌ی lineage `CANCELED` می‌شوند، ردیف تحویل هم‌زمان
 *   `CANCELED` می‌شود، و grant با `VOIDED`، `voidReturnId`، `voidBasisN`،
 *   `clawbackAmount` (= x) و `voidedUnusedAmount` ثبت می‌شود.
 *
 * ⚠️ x > ۰ فعلاً پشتیبانی نمی‌شود: تسویه‌ی x با بازپرداخت (گام ۶) هنوز متصل نیست.
 * برای جلوگیری از خروج پول بی‌صاحب، در این حالت تراکنش با خطا رد می‌شود.
 */
type RewardVerdictInput = { invoiceId: number; returnId: number | null; userId: number | null; reason: string; now: Date }
type InternalSettlement = { refundDue: number; customerPaidCash: number; customerPaidCard: number }

export async function applyRewardChainVerdicts(tx: any, input: RewardVerdictInput): Promise<RewardChainVerdictResult> {
  // Existing operational callers cannot opt out of the x guard.
  return applyRewardChainVerdictsInternal(tx, input)
}

/**
 * Internal building block for a future simple-return transaction. The caller
 * MUST provide an interactive transaction and derive refundDue from that same
 * transaction's existing return policy, never directly from IPC. This function
 * is not wired to createReturn/createExchange; their positive-x guard remains.
 * Exactly one positive-x void is allowed, and no result is returned unless
 * the settlement ledger has been written by the same transaction.
 */
export async function applyRewardReturnVerdictWithSettlement(
  tx: Prisma.TransactionClient, input: RewardVerdictInput & InternalSettlement
): Promise<RewardChainVerdictResult> {
  if (!Number.isSafeInteger(input.returnId) || Number(input.returnId) <= 0 ||
      ![input.refundDue, input.customerPaidCash, input.customerPaidCard].every((n) => Number.isSafeInteger(n) && n >= 0))
    throw new BusinessError('اطلاعات تراکنش تسویهٔ پاداش معتبر نیست؛ هیچ تغییری ثبت نشد.')
  // A shared root is not sufficient: the return that establishes the changed
  // basis must be the very document receiving this settlement, not another
  // (possibly older) return on a sibling invoice in the same lineage.
  const ret = await tx.saleReturn.findUnique({ where: { id: Number(input.returnId) },
    select: { invoiceId: true, kind: true, voidedAt: true } })
  if (!ret || Number(ret.invoiceId) !== Number(input.invoiceId) || ret.voidedAt != null ||
      (ret.kind ?? 'RETURN') !== 'RETURN')
    throw new BusinessError('سند برگشت با فاکتور تسویه تطبیق ندارد؛ هیچ تغییری ثبت نشد.')
  return applyRewardChainVerdictsInternal(tx, input, {
    refundDue: input.refundDue, customerPaidCash: input.customerPaidCash, customerPaidCard: input.customerPaidCard
  })
}

async function applyRewardChainVerdictsInternal(
  tx: any, input: RewardVerdictInput, settlement?: InternalSettlement
): Promise<RewardChainVerdictResult> {
  const root = await rootInvoiceIdOf(tx, input.invoiceId)
  const grants: any[] = await tx.saleRewardGrant.findMany({
    where: { rootInvoiceId: root, status: 'ISSUED' },
    orderBy: { id: 'asc' }
  })
  const out: RewardChainVerdictResult = { basisN: 0, voidedGrantIds: [], clawback: 0, voidedUnused: 0 }
  if (grants.length === 0) {
    if (settlement) throw new BusinessError('پاداش قابل ابطال برای این تسویه پیدا نشد؛ هیچ تغییری ثبت نشد.')
    return out
  }
  out.basisN = await chainNetValue(tx, root)
  if (settlement) {
    const toVoid = grants.filter((grant) => verdictFor({ basisNow: out.basisN,
      grant: { status: grant.status, thresholdSnapshot: grantThreshold(grant.thresholdSnapshot) } }) === 'VOID')
    if (toVoid.length !== 1 || await clawbackFor(tx, toVoid[0]) <= 0)
      throw new BusinessError('تسویهٔ تراکنشی فقط برای یک پاداش ابطالیِ مصرف‌شده قابل بررسی است؛ هیچ تغییری ثبت نشد.')
  }

  for (const grant of grants) {
    const verdict = verdictFor({
      basisNow: out.basisN,
      grant: { status: grant.status, thresholdSnapshot: grantThreshold(grant.thresholdSnapshot) }
    })
    if (verdict !== 'VOID') continue

    const x = await clawbackFor(tx, grant)
    if (x > 0 && !settlement) {
      throw new BusinessError(
        'بارکد پاداش این فاکتور خرج شده و با این برگشت/تعویض باطل می‌شود؛ تسویه‌ی آن هنوز در این مسیر فعال نیست و سند ثبت نشد.'
      )
    }

    const live: any[] = await tx.storeCredit.findMany({
      where: {
        lineageId: Number(grant.lineageId),
        status: { in: [StoreCreditStatus.DRAFT, StoreCreditStatus.ACTIVE, StoreCreditStatus.PARTIALLY_USED, StoreCreditStatus.SUSPENDED] },
        voidedAt: null,
        deletedAt: null
      },
      select: { id: true, amount: true, usedAmount: true }
    })
    const unused = rewardVoidedUnused(live, grant.rewardAmount, x)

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
        before: JSON.stringify({ status: 'LIVE', amount: Number(row.amount) }),
        after: JSON.stringify({ status: StoreCreditStatus.CANCELED }),
        note: input.reason
      })
    }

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
        voidedUnusedAmount: BigInt(unused),
        voidedAtJalali: toJalaliDate(input.now)
      }
    })
    await audit(tx, {
      action: AuditAction.CREDIT_VOID,
      entity: 'SaleRewardGrant',
      entityId: Number(grant.id),
      userId: input.userId,
      before: JSON.stringify({ status: 'ISSUED', thresholdSnapshot: grantThreshold(grant.thresholdSnapshot) }),
      after: JSON.stringify({ status: 'VOIDED', basisN: out.basisN, clawback: x, unused }),
      note: input.reason
    })

    if (x > 0 && settlement) {
      // Dynamic import avoids a module-initialization cycle; the ledger writer
      // validates the newly voided grant, return, x, money and lineage snapshot.
      const { recordRewardReturnSettlement } = await import('./rewardReturnSettlement')
      await recordRewardReturnSettlement(tx, { grantId: Number(grant.id), returnId: Number(input.returnId), ...settlement })
    }

    out.voidedGrantIds.push(Number(grant.id))
    out.clawback += x
    out.voidedUnused += unused
  }
  return out
}
