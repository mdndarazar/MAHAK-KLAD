import { BusinessError } from '../errors'
import { toNumberRial } from '@shared/money'

/**
 * Until settlement slices are derived across the whole lineage, a USED ancestor
 * may look live even when its grant has been voided. Do not guess or issue a
 * successor for that consumption: abort the enclosing transaction explicitly.
 * Voided barcodes themselves are handled separately by the existing guard.
 */
export async function assertRewardLineageReturnSafe(tx: any, credit: any): Promise<void> {
  if (String(credit?.source ?? '') !== 'REWARD') return
  const lineageId = Number(credit.lineageId ?? credit.id)
  if (!Number.isSafeInteger(lineageId) || lineageId <= 0)
    throw new BusinessError('زنجیرهٔ بارکد پاداش برای برگشت قابل تطبیق نیست؛ هیچ تغییری ثبت نشد.')
  const grants = await tx.saleRewardGrant.findMany({
    where: { lineageId, status: 'VOIDED' },
    select: { clawbackAmount: true }
  })
  // lineageId is indexed, not unique. Inspect all voided grants rather than
  // trusting an arbitrary findFirst result if inconsistent data exists.
  for (const grant of grants) {
    if (grant.clawbackAmount == null)
      throw new BusinessError('مبلغ تسویهٔ پاداش این زنجیره ناقص است؛ برگشت ثبت نشد؛ با مدیر تماس بگیرید.')
    const settled = toNumberRial(grant.clawbackAmount)
    if (settled < 0)
      throw new BusinessError('مبلغ تسویهٔ پاداش این زنجیره ناسازگار است؛ برگشت ثبت نشد؛ با مدیر تماس بگیرید.')
    if (settled > 0)
      throw new BusinessError('پاداش این زنجیره قبلاً با تسویه باطل شده است؛ سهم تسویه‌شدهٔ این مصرف هنوز قابل تفکیک امن نیست. برگشت ثبت نشد؛ با مدیر تماس بگیرید.')
  }
}
