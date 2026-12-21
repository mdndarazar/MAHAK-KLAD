# آزمون عمیق قابلیت‌های فروشگاه — دور ۱۰

**دامنه:** مقیاس/صفحه‌بندی گزارش‌ها، بازه‌های کامل صندوق و انتقال کارت، فهرست فروش/اعتبار/مشتری، خروجی و ایمنی نوشتن، رد فاکتورهای نامعتبر، قفل گزارش‌های حساس و گزارش‌های حضانت با بازهٔ شمسی. همهٔ تست‌های این دور read/report focused و با هارنس محلی اجرا شدند؛ هیچ منطق محصولی تغییر نکرد.

## نتیجهٔ اجرا

**۱۸/۱۸ فایل با exit موفق**؛ در این دور شکست assertion یا finding منطقی تازه‌ای مشاهده نشد. این نتیجه دربارهٔ تست‌های نام‌برده است؛ نه همهٔ ترکیب‌های گزارش، همهٔ مجوزها، یا دقت مالی تمام صفحات.

| تست | نتیجه | دامنه/نکته |
|---|---|---|
| `fix-s104-report-scale-followups.mjs` | PASS (exit 0) | سناریوهای مقیاس/دنبالهٔ گزارش. |
| `fix-s106-report-pagination-followups.mjs` | PASS (exit 0) | صفحه‌بندی گزارش و مسیرهای follow-up. |
| `fix-s108-bridge-drilldown-pagination.mjs` | PASS (exit 0) | صفحه‌بندی drill-down پل. |
| `fix-s114-card-transfer-totals-full-range.mjs` | PASS (exit 0) | جمع انتقال کارت در بازهٔ کامل. |
| `fix-s114-cash-movement-totals-full-range.mjs` | PASS (exit 0) | جمع حرکات نقدی در بازهٔ کامل. |
| `fix-s115-customer-directory-full-range.mjs` | PASS (exit 0) | دفتر/فهرست کامل مشتریان. |
| `fix-s117-credit-list-full-range.mjs` | PASS (exit 0) | فهرست کامل اعتبارها. |
| `fix-s117-sale-list-full-range.mjs` | PASS (exit 0) | فهرست کامل فروش‌ها. |
| `fix-s119-credit-detail-batch-pagination.mjs` | PASS (exit 0) | صفحه‌بندی جزئیات batch اعتبار. |
| `fix-s122-report-excludes-invalid-invoices.mjs` | PASS (exit 0) | حذف فاکتورهای نامعتبر از گزارش در fixture. |
| `fix-s128-report-output-filter-lock.mjs` | PASS (exit 0) | انتقال فیلتر و قفل خروجی گزارش. |
| `fix-s129-export-write-safety.mjs` | PASS (exit 0) | ایمنی نوشتن فایل خروجی. |
| `fix-s133-report-export-full-range.mjs` | PASS (exit 0) | خروجی در بازهٔ کامل. |
| `fix-s325-credit-report-redaction.mjs` | PASS (exit 0) | پوشاندن اطلاعات حساس اعتبار در گزارش. |
| `fix-s352-sensitive-report-ipc-gates.mjs` | PASS (exit 0) | گیت IPC گزارش‌های حساس؛ ردهای قفل پنل در log probeهای منفی مورد انتظارند. |
| `fix-s387-custody-report-bounds.mjs` | PASS (exit 0) | حدود گزارش حضانت. |
| `fix-s388-custody-report-pagination.mjs` | PASS (exit 0) | صفحه‌بندی گزارش حضانت. |
| `fix-s390-custody-report-jalali-range.mjs` | PASS (exit 0) | بازهٔ شمسی گزارش حضانت. |

## صندوق و مرز محاسبه

این تست‌ها عمدتاً query/filter/export/read-only هستند و حرکت جدید صندوق ایجاد نمی‌کنند. به همین دلیل در fixtureهای این دور، عدد «آبی» یا `official=MAIN+7+8` برای هر report page دوباره ساخته و assert نشد. تطبیق چندقلمیِ وجه و صندوق در این مجموعه به اجرای جداگانهٔ `deep-e2e-30line-8barcode-stage2-childdoc.mjs` در دور ۹ متکی است؛ آن تست در هر checkpoint صریحاً `official=MAIN+7+8` را assert کرد. این را به ردیف‌های دور ۱۰ یا همهٔ گزارش‌ها تعمیم نمی‌دهیم.

## نتیجه و محدودیت‌ها

- هیچ خطای assertion یا finding منطقی جدید در ۱۸ اجرای گزارش‌محور مشاهده نشد.
- کد خروج ۰ را فقط برای همان تست می‌خوانیم؛ جایی که تست فقط یک export خاص یا یک بازه/role را لمس می‌کند، به همهٔ گزارش‌ها تعمیم ندارد.
- این اجراها از هارنس/SQLite ایزوله‌اند؛ فایل‌های export واقعی با spreadsheetهای بزرگِ فروشگاه، Excelهای مختلف، دیسک پر/قطع‌شده و printer/OS واقعی به‌طور end-to-end آزموده نشدند.
- همهٔ فیلترهای ترکیبی، همهٔ مرزهای تقویم شمسی و timezone، همهٔ نقش‌ها/قفل‌ها، و تعارض هم‌زمانی چند کاربر در گزارش‌ها تحت پوشش کامل نیستند.
- هیچ اطلاعات حساس واقعی، پایگاه واقعی یا وجه واقعی استفاده نشد.
