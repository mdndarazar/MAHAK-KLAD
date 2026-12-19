/**
 * فقط برای تستِ crash-recovery (فرزندانش): قلابِ resolve تا `@prisma/client`
 * به wrapper هوشمند برود — رفتارِ هارنس دستنخورده میماند؛ فقط مسیرِ باز کردنِ
 * دیتابیسِ موجود (fresh:false) به فرزندِ دوم به بعد داده میشود.
 */
export async function resolve(specifier, context, next) {
  if (specifier === '@prisma/client') {
    return { url: new URL('./prisma-client-wrapper.mjs', import.meta.url).href, shortCircuit: true }
  }
  return next(specifier, context)
}
