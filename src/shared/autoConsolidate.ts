/**
 * ۴-۱۱۱ — ثابت‌های «تجمیع خودکار» بدون زنجیرهٔ پایگاه داده.
 *
 * `messengerEvents.ts` این‌ها را لازم دارد و نباید (به خاطر یک رشته) وارد
 * `AutoConsolidateService` شود: آن سرویس prisma را بالا می‌آورد و بار کردنِ
 * پیام‌رسان در آزمون‌های واحد (که HARNESS_DB ندارند) می‌شکست.
 */
import { faDigits } from './jalali'

/** یادداشت/برچسب تجمیعِ خودکار روی ردیف‌های AuditLog و ردیف‌های CONSOLIDATE. */
export const AUTO_CONSOLIDATE_NOTE = 'سیستم (تجمیع خودکار)'

/** متن هشدار شکست/ساعتِ نادرست برای ابزارها و آزمون‌ها (بدون واسط). */
export function autoFailureText(after: Record<string, unknown>): string {
  const why = after?.failReason ?? after?.reason
  if (why === 'clock') return 'ساعت رایانه عقب است؛ تجمیع خودکار انجام نشد'
  const days = Array.isArray(after?.days) ? (after.days as string[]) : []
  if (days.length) return `تجمیع خودکار روز ${days.map((d) => faDigits(d)).join('، ')} انجام نشد؛ نوبت بعد دوباره تلاش می‌شود`
  return 'تجمیع خودکار انجام نشد؛ نوبت بعد دوباره تلاش می‌شود'
}
