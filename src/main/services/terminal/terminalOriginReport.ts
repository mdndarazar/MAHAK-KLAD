/**
 * طرح صندوق فرعی §۶ — گزارش تفکیکی بر اساس صندوق مبدأ.
 *
 * اصول:
 *  - فقط برچسب ذخیره‌شدهٔ ستونی (`originTerminalNumber` / `issuedTerminalNumber`) خوانده می‌شود؛
 *    هیچ‌جا از متن یادداشت حدس زده نمی‌شود.
 *  - هر سند یک‌بار و زیر **یک** مبدأ شمرده می‌شود: صندوق اصلی (`main`) یا شمارهٔ صندوق فرعی.
 *    پس جمع همهٔ مبدأها همیشه برابر کل بازهٔ گزارش است (مجموع «همه با هم» تغییر نمی‌کند).
 *  - فروش اولیه زیر مبدأ فروش می‌ماند؛ برگشت/تعویض زیر مبدأ انجام‌دهنده ثبت شده است.
 *  - این گزارش شمارش/مغایرت مالی رسمی مستقل نیست؛ خلاصهٔ تفکیکی برای مرور است (§۱۱).
 */

export type OriginKey = 'main' | number

export interface OriginTotals {
  invoiceCount: number
  invoiceGrandTotal: number
  returnCount: number
  returnTotal: number
  cardTransferCount: number
  cardTransferAmount: number
  creditCount: number
  creditAmount: number
}

const empty = (): OriginTotals => ({
  invoiceCount: 0,
  invoiceGrandTotal: 0,
  returnCount: 0,
  returnTotal: 0,
  cardTransferCount: 0,
  cardTransferAmount: 0,
  creditCount: 0,
  creditAmount: 0
})

const keyOf = (n: unknown): OriginKey => {
  const v = typeof n === 'bigint' ? Number(n) : (n as number | null | undefined)
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : 'main'
}

const num = (v: unknown): number => (typeof v === 'bigint' ? Number(v) : Number(v ?? 0) || 0)

export interface OriginReport {
  byOrigin: Map<OriginKey, OriginTotals>
  all: OriginTotals
}

/** بازهٔ شمسی `yyyy/MM/dd` (مقایسهٔ رشته‌ای امن است چون قالب ثابت است). */
export async function originReport(client: any, range: { fromJalali: string; toJalali: string }): Promise<OriginReport> {
  const { fromJalali: from, toJalali: to } = range
  const byOrigin = new Map<OriginKey, OriginTotals>()
  const slot = (k: OriginKey) => {
    let t = byOrigin.get(k)
    if (!t) {
      t = empty()
      byOrigin.set(k, t)
    }
    return t
  }
  const invoices: any[] = await client.saleInvoice.findMany({
    where: { issuedAtJalali: { gte: from, lte: to } },
    select: { originTerminalNumber: true, grandTotal: true }
  })
  for (const r of invoices) {
    const t = slot(keyOf(r.originTerminalNumber))
    t.invoiceCount++
    t.invoiceGrandTotal += num(r.grandTotal)
  }
  const returns: any[] = await client.saleReturn.findMany({
    where: { returnedAtJalali: { gte: from, lte: to } },
    select: { originTerminalNumber: true, total: true }
  })
  for (const r of returns) {
    const t = slot(keyOf(r.originTerminalNumber))
    t.returnCount++
    t.returnTotal += num(r.total)
  }
  const transfers: any[] = await client.cardTransferRequest.findMany({
    where: { createdAtJalali: { gte: from, lte: to } },
    select: { originTerminalNumber: true, amount: true }
  })
  for (const r of transfers) {
    const t = slot(keyOf(r.originTerminalNumber))
    t.cardTransferCount++
    t.cardTransferAmount += num(r.amount)
  }
  const credits: any[] = await client.storeCredit.findMany({
    where: { issuedAtJalali: { gte: from, lte: to } },
    select: { issuedTerminalNumber: true, amount: true }
  })
  for (const r of credits) {
    const t = slot(keyOf(r.issuedTerminalNumber))
    t.creditCount++
    t.creditAmount += num(r.amount)
  }
  const all = empty()
  for (const t of byOrigin.values()) {
    for (const k of Object.keys(all) as (keyof OriginTotals)[]) all[k] += t[k]
  }
  return { byOrigin, all }
}

/** گزارش یک صندوق فرعی (یا `main`) از همان داده؛ صندوق ناشناخته ⇒ صفرها. */
export function originSlice(report: OriginReport, key: OriginKey): OriginTotals {
  return { ...(report.byOrigin.get(key) ?? empty()) }
}

/** نقطهٔ ورودی IPC (فقط مدیر): بازهٔ `yyyy/MM/dd` را اعتبارسنجی و خلاصهٔ هر مبدأ را برمی‌گرداند. */
export async function terminalOriginReportRows(
  client: any,
  input: { fromJalali?: unknown; toJalali?: unknown }
): Promise<{ range: { fromJalali: string; toJalali: string }; rows: Array<{ origin: OriginKey } & OriginTotals>; all: OriginTotals }> {
  const pattern = /^\d{4}\/\d{2}\/\d{2}$/
  const from = String(input.fromJalali ?? '').trim()
  const to = String(input.toJalali ?? '').trim()
  if (!pattern.test(from) || !pattern.test(to) || from > to) {
    throw new Error('بازهٔ تاریخ معتبر نیست؛ تاریخ شمسی به شکل ۱۴۰۵/۰۹/۰۸ و شروع ≤ پایان لازم است.')
  }
  const report = await originReport(client, { fromJalali: from, toJalali: to })
  const rows = [...report.byOrigin.entries()]
    .sort(([a], [b]) => (a === 'main' ? -1 : b === 'main' ? 1 : (a as number) - (b as number)))
    .map(([origin, totals]) => ({ origin, ...totals }))
  return { range: { fromJalali: from, toJalali: to }, rows, all: report.all }
}
