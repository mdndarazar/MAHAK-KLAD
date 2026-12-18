/**
 * ساخت ردیف دفتر تسویهٔ برگشت ساده داخل تراکنش ثبت‌کننده؛ فراخوان عملیاتی هنوز
 * متصل نیست و گارد x مثبت باید تا اتصال کامل، UI و آزمون سرتاسری باقی بماند.
 * ورودی refundDue باید از سیاست منبع/بازپرداخت همان تراکنش به دست آید، نه IPC.
 */
import type { Prisma } from '@prisma/client'
import { settleReturn } from '@shared/rewardCredit'
import { toNumberRial } from '@shared/money'
import { toClock, toJalaliDate } from '@shared/jalali'
import { StoreCreditStatus } from '@shared/enums'
import { BusinessError } from '../errors'
import { rootInvoiceIdOf } from './rewardChainVoid'
import { readRewardSettlementSnapshot, rewardConsumptionSnapshot } from './rewardConsumptionSnapshot'

export async function recordRewardReturnSettlement(
  tx: Prisma.TransactionClient,
  input: { grantId: number; returnId: number; refundDue: number; customerPaidCash: number; customerPaidCard: number }
): Promise<{ id: number; replayed: boolean }> {
  const validId = (n: number) => Number.isSafeInteger(n) && n > 0
  const validMoney = (n: number) => Number.isSafeInteger(n) && n >= 0
  if (!validId(input.grantId) || !validId(input.returnId) || !validMoney(input.refundDue) ||
      !validMoney(input.customerPaidCash) || !validMoney(input.customerPaidCard))
    throw new BusinessError('اطلاعات تسویهٔ پاداش معتبر نیست؛ هیچ تغییری ثبت نشد.')

  const [grant, ret] = await Promise.all([
    tx.saleRewardGrant.findUnique({ where: { id: input.grantId } }),
    tx.saleReturn.findUnique({ where: { id: input.returnId } })
  ])
  if (!grant || !ret || grant.status !== 'VOIDED' || grant.voidedAt == null || Number(grant.voidReturnId) !== input.returnId ||
      ret.voidedAt != null || (ret.kind ?? 'RETURN') !== 'RETURN')
    throw new BusinessError('سند برگشت و ابطال پاداش با هم تطبیق ندارند؛ تسویه ثبت نشد.')
  // این سازندهٔ مستقل هنوز تخصیص یک بازپرداخت به چند grant را انجام نمی‌دهد.
  // ردیف تکراریِ سهم پول/بارکد خطرناک است؛ تا اتصال چندgrant صریحاً رد شود.
  const grantsForReturn = await tx.saleRewardGrant.findMany({
    where: { rootInvoiceId: grant.rootInvoiceId, status: 'VOIDED', voidReturnId: input.returnId }, select: { id: true }
  })
  if (grantsForReturn.length !== 1 || Number(grantsForReturn[0].id) !== input.grantId)
    throw new BusinessError('تسویهٔ چند پاداش در یک برگشت هنوز قابل تخصیص امن نیست؛ هیچ تغییری ثبت نشد.')
  const rootId = await rootInvoiceIdOf(tx, Number(ret.invoiceId))
  if (rootId !== Number(grant.rootInvoiceId))
    throw new BusinessError('فاکتور برگشت متعلق به زنجیرهٔ این پاداش نیست؛ تسویه ثبت نشد.')
  const x = toNumberRial(grant.clawbackAmount)
  if (x <= 0) throw new BusinessError('مبلغ پاداش مصرف‌شده برای تسویه معتبر نیست.')
  // قبل از ثبت دفتر، صحت مصرف و بسته‌شدن همهٔ شاخه‌های زنده کنترل می‌شود.
  const [lineage, credits] = await Promise.all([
    tx.storeCreditLineage.findUnique({ where: { id: Number(grant.lineageId) }, select: { issuedAmount: true, usedAmount: true } }),
    tx.storeCredit.findMany({
      where: { OR: [{ lineageId: Number(grant.lineageId) }, { id: Number(grant.storeCreditId) }], deletedAt: null },
      select: { id: true, lineageId: true, source: true, status: true, amount: true }
    })
  ])
  const rootCredit = credits.find((row) => Number(row.id) === Number(grant.storeCreditId))
  if (!lineage || lineage.issuedAmount == null || lineage.usedAmount == null ||
      grant.rewardAmount == null || toNumberRial(lineage.issuedAmount) !== toNumberRial(grant.rewardAmount) ||
      toNumberRial(lineage.usedAmount) !== x || toNumberRial(lineage.issuedAmount) < x ||
      !rootCredit || Number(grant.storeCreditId) !== Number(grant.lineageId) ||
      rootCredit.amount == null || toNumberRial(rootCredit.amount) !== toNumberRial(lineage.issuedAmount) ||
      credits.some((row) => Number(row.lineageId) !== Number(grant.lineageId) || String(row.source) !== 'REWARD' ||
        ![StoreCreditStatus.USED, StoreCreditStatus.EXPIRED, StoreCreditStatus.CANCELED].includes(row.status as any)))
    throw new BusinessError('دفتر مصرف یا وضعیت بارکدهای زنجیرهٔ پاداش با ابطال تطبیق ندارد؛ تسویه ثبت نشد.')
  const plan = settleReturn({ refundDue: input.refundDue, x })
  const paid = BigInt(input.customerPaidCash) + BigInt(input.customerPaidCard)
  if (paid !== BigInt(plan.customerPays))
    throw new BusinessError('پرداخت نقدی و کارتی مشتری باید دقیقاً برابر کسری تسویهٔ پاداش باشد؛ سند ثبت نشد.')
  const method = String(ret.refundMethod ?? 'NONE').toUpperCase()
  if (!['NONE', 'CASH', 'CARD', 'STORE_CREDIT', 'CARD_TO_CARD'].includes(method) ||
      toNumberRial(ret.refundAmount ?? 0) !== plan.netRefund ||
      (plan.netRefund > 0 && method === 'NONE'))
    throw new BusinessError('بازپرداخت سند با تسویهٔ خالص پاداش تطبیق ندارد؛ سند ثبت نشد.')
  const allocations = await tx.creditReturnAllocation.findMany({
    where: { returnId: input.returnId, creditRestored: true }, select: { amount: true }
  })
  let barcode = 0n
  for (const row of allocations) {
    const amount = toNumberRial(row.amount)
    if (amount < 0) throw new BusinessError('سهم اعتبار برگشتی نامعتبر است؛ تسویه ثبت نشد.')
    barcode += BigInt(amount)
  }
  const previousBarcodeOffset = toNumberRial(barcode)
  if (BigInt(input.refundDue) + barcode > BigInt(toNumberRial(ret.total)))
    throw new BusinessError('سهم پول و اعتبار از ارزش برگشتی بیشتر است؛ تسویه ثبت نشد.')
  const refundCash = method === 'CASH' ? plan.netRefund : 0
  const refundCard = method === 'CARD' ? plan.netRefund : 0
  const ledgerMethod = input.customerPaidCash && input.customerPaidCard ? 'MIXED'
    : input.customerPaidCash ? 'CASH' : input.customerPaidCard ? 'CARD' : method
  const expected = {
    grantId: input.grantId, returnId: input.returnId, clawbackAmount: BigInt(x),
    offsetFromRefund: BigInt(Math.min(input.refundDue, x)), previousBarcodeOffset: BigInt(previousBarcodeOffset),
    customerPaidCash: BigInt(input.customerPaidCash), customerPaidCard: BigInt(input.customerPaidCard),
    storeRefundCash: BigInt(refundCash), storeRefundCard: BigInt(refundCard), method: ledgerMethod,
    userId: ret.userId ?? null, shiftId: ret.shiftId ?? null, originTerminalNumber: ret.originTerminalNumber ?? null
  }
  const existing = await tx.rewardClawbackPayment.findFirst({ where: { grantId: input.grantId, returnId: input.returnId } })
  if (existing) {
    for (const [key, value] of Object.entries(expected)) {
      const old = (existing as any)[key]
      if (typeof value === 'bigint' ? BigInt(old) !== value : old !== value)
        throw new BusinessError('تسویهٔ ثبت‌شده با درخواست تکراری یکسان نیست؛ هیچ تغییری ثبت نشد.')
    }
    // Replays must not silently bless a legacy, damaged or misattributed snapshot.
    await readRewardSettlementSnapshot(tx, existing.settledSlicesJson, Number(grant.lineageId), x)
    return { id: Number(existing.id), replayed: true }
  }
  const slices = await rewardConsumptionSnapshot(tx, Number(grant.lineageId), x)
  const settledSlicesJson = JSON.stringify({ version: 1, slices })
  // زمان ثبت دفتر، نه زمان کسب‌وکاری برگشت: گزارش asOf نباید گذشته را بازنویسی کند.
  const at = new Date()
  const row = await tx.rewardClawbackPayment.create({ data: {
    ...expected, settledSlicesJson, idempotencyKey: `reward-return:${input.returnId}:grant:${input.grantId}`,
    paidAtJalali: toJalaliDate(at), paidAtTime: toClock(at), createdAt: at
  } })
  return { id: Number(row.id), replayed: false }
}
