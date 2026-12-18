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
  const grant = await tx.saleRewardGrant.findFirst({
    where: { lineageId, status: 'VOIDED' },
    select: { clawbackAmount: true }
  })
  if (grant && toNumberRial(grant.clawbackAmount ?? 0) > 0)
    throw new BusinessError('پاداش این زنجیره قبلاً با تسویه باطل شده است؛ سهم تسویه‌شدهٔ این مصرف هنوز قابل تفکیک امن نیست. برگشت ثبت نشد؛ با مدیر تماس بگیرید.')
}
