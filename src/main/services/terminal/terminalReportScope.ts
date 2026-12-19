/**
 * طرح ۱۴۰۵ · بند ۴-۱۴۹ (بخش ۷-۶) — «گزارش صندوق‌ها».
 *
 * تفکیکِ فاکتورها از **خودِ برچسبِ AuditLog** (خط ثابت `صندوق: N` روی ردیف
 * `SALE_CREATE` همان فاکتور — گام ۱۰-۵ج) بدون هیچ ستونِ تازه و بدون مهاجرت:
 *  • `number` ⇒ فاکتورهای همان صندوق؛
 *  • `'MAIN'` ⇒ فاکتورهایی که **هیچ** برچسبِ صندوقی ندارند (صندوق اصلی)؛
 *  • نبودِ فیلد ⇒ بدون قید («همه کنار هم» = گزارشات فروش، ۷-۶).
 *
 * برچسبها با `contains`ِ «صندوق: » جمع می‌شوند و خطِ **دقیق** در JS سنجیده
 * می‌شود تا «صندوق: ۱» با «صندوق: ۱۲» قاطی نشود؛ بازهٔ `at` هم محدود می‌کند.
 */
import { prisma } from '../../db/client'

export interface TerminalScopeBounds {
  from?: Date
  to?: Date
}

async function labeledInvoiceIds(bounds: TerminalScopeBounds): Promise<Map<number, number[]>> {
  const rows = await prisma.auditLog.findMany({
    where: {
      action: 'SALE_CREATE',
      entity: 'SaleInvoice',
      entityId: { not: null },
      note: { contains: 'صندوق: ' },
      ...(bounds.from || bounds.to
        ? { at: { ...(bounds.from ? { gte: bounds.from } : {}), ...(bounds.to ? { lte: bounds.to } : {}) } }
        : {})
    },
    select: { entityId: true, note: true },
    orderBy: { id: 'asc' }
  })
  const map = new Map<number, number[]>()
  for (const r of rows) {
    if (r.entityId == null || !r.note) continue
    for (const line of r.note.split('\n')) {
      const m = /^صندوق: ?([۰-۹0-9]{1,6})$/.exec(line.trim())
      if (!m) continue
      const n = Number(m[1].replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))))
      const list = map.get(r.entityId) ?? []
      if (!list.includes(n)) list.push(n)
      map.set(r.entityId, list)
    }
  }
  return map
}

/**
 * قیدِ `id` برای `saleWhere`؛ `undefined` یعنی بدون تغییر.
 * خروجی: `{ in }` برای یک صندوق، `{ notIn }` برای MAIN.
 */
export async function terminalScopeIdFilter(
  scope: number | 'MAIN' | null | undefined,
  bounds: TerminalScopeBounds = {}
): Promise<{ in: number[] } | { notIn: number[] } | null> {
  if (scope === undefined || scope === null) return null
  const map = await labeledInvoiceIds(bounds)
  if (scope === 'MAIN') {
    return { notIn: [...map.keys()] }
  }
  const n = Number(scope)
  if (!Number.isSafeInteger(n) || n <= 0) return { in: [] }
  const ids: number[] = []
  for (const [invoiceId, numbers] of map) if (numbers.includes(n)) ids.push(invoiceId)
  return { in: ids }
}
