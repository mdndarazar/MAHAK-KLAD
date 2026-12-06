/**
 * طرح ۱۴۰۵ · بند ۴-۱۴۸ (بخش ۷-۵) — «چاپ دوباره … فقط برای سندهای همان صندوق».
 *
 * مالکیت سند از روی **خودِ AuditLog** خوانده می‌شود: هر ثبتِ از مسیرِ دروازه خط
 * ثابت `صندوق: N` دارد (۴-۱۴۳ — برچسب صندوق، `withTerminalLabel`). این ماژول
 * فقط در مرزِ صندوق فرعی (دروازه) صدا زده می‌شود؛ چاپِ محلیِ صندوق اصلی را
 * نمی‌سنجد چون اصلی هیچ‌وقت وارد این بافت نمی‌شود.
 *
 * ردیفِ نبودِ برچسب یعنی سندِ اصلی (یا قدیمی) است ⇒ صندوق فرعی نمی‌تواند
 * چاپ دوباره بزند.
 */
import { prisma } from '../../db/client'
import { currentTerminalNumber } from '../locks/callContext'

/** یک خطِ دقیق `صندوق: N` در note (ارقامِ لاتین — همان‌طور که برچسب نوشته می‌شود). */
function hasTerminalLine(note: string | null, number: number): boolean {
  if (!note) return false
  return note.split('\n').some((line) => line.trim() === `صندوق: ${number}`)
}

async function auditHasLabel(entityId: number, number: number): Promise<boolean> {
  const rows = await prisma.auditLog.findMany({
    where: { entityId },
    select: { note: true },
    orderBy: { id: 'desc' },
    take: 50
  })
  return rows.some((r) => hasTerminalLine(r.note, number))
}

/**
 * کانالهایی که «سندِ همان صندوق» را می‌خواهند؛ خروجی `null` یعنی مجاز یا
 * بی‌ربط. خروجیِ رشته ⇒ کدِ رد (۴۰۳) با پیامِ فارسیِ کلاینت.
 */
export async function terminalDocumentOwnershipError(
  number: number,
  channel: string,
  payload: Record<string, unknown>
): Promise<string | null> {
  // print:invoiceHtml همان قاعدهٔ print:invoice (مورد ۸/۹ — رسیدِ چاپِ محلی).
  if (channel === 'print:invoice' || channel === 'print:invoiceHtml') {
    const invoiceId = Number(payload?.invoiceId)
    if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) return 'OWNERSHIP'
    if (!(await auditHasLabel(invoiceId, number))) return 'OWNERSHIP'
    return null
  }
  if (channel === 'credit:seller-reprint') {
    const creditId = Number(payload?.id)
    if (!Number.isSafeInteger(creditId) || creditId <= 0) return 'OWNERSHIP'
    if (!(await auditHasLabel(creditId, number))) return 'OWNERSHIP'
    return null
  }
  return null
}

/** فقط برای آزمونها: برچسبِ همین لحظه را می‌خواند. */
export function __currentTerminalNumberForTest(): number | null {
  return currentTerminalNumber()
}
