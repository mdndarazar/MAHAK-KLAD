/**
 * طرح صندوق فرعی · معیار ۱۴ — صف چاپ Main → صندوق مبدأ.
 *
 *  • مدیر از ماژول اعتبار، چاپ مجدد اعتباری را می‌خواهد که صندوق فرعی صادر کرده است.
 *    Main یک کار `PENDING` برای **همان صندوق مبدأ** می‌سازد (نه چاپگر Main).
 *  • صندوق مبدأ کارهای خودش را می‌خواند (فقط کارهای همان شمارهٔ جفت‌شده) و سند را
 *    از چاپگر محلی خودش چاپ می‌کند؛ سپس با `ack` وضعیت را `DONE` می‌کند.
 *  • چاپ فقط داده‌ی سند قبلی را بازچاپ می‌کند؛ هیچ اعتبار، فروش یا اثر مالی تازه‌ای نمی‌سازد.
 *  • کار تا تأیید صندوق مبدأ `PENDING` می‌ماند؛ Restart یا قطع شبکه آن را گم نمی‌کند.
 */
import { prisma } from '../../db/client'
import { BusinessError } from '../../errors'
import { audit } from '../AuditService'
import { printService } from '../PrintService'

const table = () => (prisma as any).terminalPrintJob
const HEX64 = /^[0-9a-f]{64}$/i
const MAX_COPIES = 5
const PENDING_BATCH = 10

export interface EnqueueCreditPrintInput {
  creditId: unknown
  requestKey: unknown
  copies?: unknown
}

export async function enqueueCreditReprintToOrigin(input: EnqueueCreditPrintInput) {
  const creditId = Number(input.creditId)
  const requestKey = String(input.requestKey ?? '').trim().toLowerCase()
  const copies = input.copies == null ? 1 : Number(input.copies)
  if (!Number.isSafeInteger(creditId) || creditId < 1) throw new BusinessError('شناسهٔ اعتبار معتبر نیست.')
  if (!HEX64.test(requestKey)) throw new BusinessError('شناسهٔ درخواست چاپ معتبر نیست.')
  if (!Number.isSafeInteger(copies) || copies < 1 || copies > MAX_COPIES)
    throw new BusinessError(`تعداد نسخه باید بین ۱ تا ${MAX_COPIES} باشد.`)

  const credit = await prisma.storeCredit.findUnique({
    where: { id: creditId },
    select: { id: true, issuedTerminalNumber: true }
  })
  if (!credit) throw new BusinessError('اعتبار پیدا نشد.')
  const terminalNumber = credit.issuedTerminalNumber == null ? null : Number(credit.issuedTerminalNumber)
  if (!terminalNumber)
    throw new BusinessError('این اعتبار از صندوق فرعی صادر نشده است؛ چاپ از چاپگر همین رایانه انجام می‌شود.')

  const existing = await table().findFirst({ where: { terminalNumber, requestKey } })
  if (existing) {
    if (Number(existing.refId) !== creditId || Number(existing.copies) !== copies)
      throw new BusinessError('این شناسهٔ چاپ قبلاً برای سند دیگری ثبت شده؛ هیچ کار تازه‌ای ساخته نشد.')
    return jobView(existing)
  }

  let job: any = null
  try {
    job = await table().create({
      data: { terminalNumber, requestKey, kind: 'CREDIT_PRINT', refId: creditId, copies, status: 'PENDING' }
    })
  } catch (error: any) {
    if (error?.code !== 'P2002' && !/unique constraint/i.test(String(error?.message ?? ''))) throw error
    job = await table().findFirst({ where: { terminalNumber, requestKey } })
    if (!job) throw error
  }
  await audit(prisma, {
    action: 'CREDIT_PRINT_ROUTED',
    entity: 'StoreCredit',
    entityId: creditId,
    note: `چاپ مجدد برای صندوق مبدأ: ${terminalNumber} · نسخه: ${copies}`
  })
  return jobView(job)
}

/** کارهای `PENDING` همین صندوق، با HTML سند؛ هیچ کار صندوق دیگری دیده نمی‌شود. */
export async function listPendingPrintJobs(terminalNumber: number | null) {
  if (!terminalNumber) throw new BusinessError('این درخواست فقط از صندوق فرعی جفت‌شده مجاز است.')
  const rows = await table().findMany({
    where: { terminalNumber, status: 'PENDING' },
    orderBy: { id: 'asc' },
    take: PENDING_BATCH
  })
  const jobs: Array<{ jobId: number; creditId: number; copies: number; html: string | null; error: string | null }> = []
  for (const row of rows) {
    try {
      const html = await printService.creditHtml(Number(row.refId))
      jobs.push({ jobId: Number(row.id), creditId: Number(row.refId), copies: Number(row.copies), html, error: null })
    } catch (error: any) {
      // سند قابل ساخت نیست: کار بی‌صدا حذف نمی‌شود؛ صندوق خطا را می‌بیند و کار باز می‌ماند.
      jobs.push({ jobId: Number(row.id), creditId: Number(row.refId), copies: Number(row.copies), html: null, error: String(error?.message ?? error) })
    }
  }
  return { jobs }
}

/** تأیید چاپ توسط صندوق مبدأ. idempotent؛ کار صندوق دیگری را نمی‌بندد. */
export async function ackPrintJob(terminalNumber: number | null, jobId: unknown) {
  if (!terminalNumber) throw new BusinessError('این درخواست فقط از صندوق فرعی جفت‌شده مجاز است.')
  const id = Number(jobId)
  if (!Number.isSafeInteger(id) || id < 1) throw new BusinessError('شناسهٔ کار چاپ معتبر نیست.')
  const job = await table().findUnique({ where: { id } })
  if (!job || Number(job.terminalNumber) !== terminalNumber)
    throw new BusinessError('این کار چاپ متعلق به این صندوق نیست.')
  if (job.status === 'DONE') return { jobId: id, status: 'DONE' }
  await table().updateMany({
    where: { id, terminalNumber, status: 'PENDING' },
    data: { status: 'DONE', doneAt: new Date(), updatedAt: new Date() }
  })
  return { jobId: id, status: 'DONE' }
}

function jobView(row: any) {
  return {
    jobId: Number(row.id),
    terminalNumber: Number(row.terminalNumber),
    creditId: Number(row.refId),
    copies: Number(row.copies),
    status: String(row.status)
  }
}
