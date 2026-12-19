/**
 * ===========================================================================
 * نشست ۳۱۷ · طرح کلاد (برنده) — «مشخصات نهایی چاپ سند اعتبار» در یک نقطه.
 *
 * تا امروز `creditPaperSize(settings.paper, …)` در چهار سایت جدا صدا زده
 * می‌شد (تکی، گروهی، PDF و HTML) و هر تغییر باید چهار بار تکرار می‌شد. حالا
 * ابعاد کاغذ + layout (فونت/حاشیه/ضریبها) همین‌جا یک‌بار ساخته می‌شود و
 * PrintService و چاپ آزمایشی از همین استفاده می‌کنند تا هر سه مسیر (تکی،
 * گروهی، آزمایشی) همیشه یکسان ببینند.
 *
 * خالص و بدون Electron/Prisma — قابل import از هر سرویس main بدون چرخه.
 * ===========================================================================
 */
import { CreditPaper, creditPaperSize, type CreditSettings } from '@shared/credit'
import { receiptPageSpec, type ReceiptPageFields } from '@shared/printSpec'
import {
  creditBatchPerPage,
  creditEffectivePerPage,
  creditLayout,
  type CreditPrintLayout
} from '@shared/creditPrint'

export interface CreditRenderSpec {
  widthMm: number
  heightMm: number | null
  layout: CreditPrintLayout
  /** دفتر آزمون ۴-۹۳ — کاغذ «مثل فاکتور»: چاپ از راه رسید (چاپگر، روش چاپ و برش فاکتور) */
  likeInvoice?: boolean
}

/** کاغذ + layout در یک آبجکت — با تنظیمات پیش‌فرض، layout تاریخی است ⇒ CSS بایت‌به‌بایت قدیمی. */
export function creditRenderSpec(settings: CreditSettings): CreditRenderSpec {
  const paper = creditPaperSize(settings.paper, settings.customWidthMm, settings.customHeightMm)
  return { ...paper, layout: creditLayout(settings, paper) }
}

/**
 * دفتر آزمون ۴-۹۳ — کاغذ «مثل فاکتور»: عرض، حاشیه و قلم از قالب فاکتور فروش تکی (`receiptPageSpec(tpl, 'RETAIL')`)
 * و ارتفاع مثل فاکتور (خودکار ⇒ null و اندازه‌گیری هنگام چاپ). کاغذ دیگر ⇒ null تا همان `creditRenderSpec` به کار رود.
 * layout همیشه حساب‌شده است (box-sizing) تا حاشیه از عرض کاغذ بیرون نزند.
 */
export function creditLikeInvoiceSpec(settings: CreditSettings, tpl: ReceiptPageFields): CreditRenderSpec | null {
  if (settings.paper !== CreditPaper.LIKE_INVOICE) return null
  const r = receiptPageSpec(tpl, 'RETAIL')
  const paper = { widthMm: r.widthMm, heightMm: r.heightMm === 'AUTO' ? null : r.heightMm }
  const layout = creditLayout({ printFontPx: Math.round(r.fontPt / 0.75), printMarginXMm: r.marginXMm, printMarginYMm: r.marginYMm }, paper)
  return { ...paper, layout: { ...layout, isLegacy: false }, likeInvoice: true }
}

/**
 * «چند سند در هر صفحه» بعد از هوشمندسازی: با فونت درشت‌تر سندها بلندترند،
 * پس creditEffectivePerPage تعداد را کم می‌کند (هرگز بیشتر نمی‌کند).
 */
export function creditPerPageWith(spec: CreditRenderSpec, override?: unknown): number {
  return creditEffectivePerPage(creditBatchPerPage(spec, override), spec.layout)
}
