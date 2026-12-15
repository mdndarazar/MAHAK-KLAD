# موارد باز طرح صندوق فرعی و فهرست ۷۹ شکست قبلی

این سند برای پیگیری بعدی است. وضعیت هر معیار پذیرش در `OWNER-SECONDARY-CASHBOX-ACCEPTANCE-STATUS.md` است؛ این سند فقط **آنچه هنوز کامل نیست** و **فهرست ۷۹ شکست قبلی** را نگه می‌دارد.

## ۱. وضعیت کلی

طرح **کامل نیست**. بخشی از معیارها در کد و آزمون پیاده شده‌اند، ولی بسیاری فقط در محیط آزمایشی (هارنس و SQLite) تأیید شده‌اند. تأیید روی سخت‌افزار و پایلوت انجام نشده است.

| معیار | وضعیت خلاصه |
|---|---|
| ۱. گزارش کلی فروش با مبدأ | جزئی: جدول تفکیک کنار هم و ردیف جمع کل در گزارش فروش (وقتی صندوق فرعی جفت باشد). روی دستگاه واقعی دیده نشده. |
| ۲. گزارش هر صندوق با عدد مرجع | جزئی: عدد مرجع هر صندوق در جدول است؛ گزارش کامل فعالیت هر صندوق به‌صورت جدا ساخته نشده. |
| ۳. تحویل شیفت فقط یک جمع کل | باز/جزئی: رفتار صندوق اصلی دست‌نخورده است؛ آزمون مخصوص این معیار در همین شاخه اضافه نشده. |
| ۴. مسئول شیفت برای بررسی دستی | جزئی: عدد هر صندوق دیده می‌شود؛ قفل «بستن صندوق» و سؤال دید مسئول شیفت در حالت چند صندوق هنوز تصمیم داده نشده. |
| ۵. قواعد صندوق اصلی برای فرعی | کامل برای دامنهٔ کانال‌ها (چک، نسیه، عمده، تاریخ، انبار مرکزی رد می‌شوند). |
| ۶. فقط پنل فروش در دستگاه فرعی؛ چاپ محلی | جزئی: روی سخت‌افزار واقعی تأیید نشده. |
| ۷. ایمنی در برابر retry و Restart (C-02) | کامل در هارنس؛ Restart واقعی جدا از فرایند تست نشده. |
| ۸. یافتن فاکتور از هر صندوق؛ برگشت بین‌صندوقی یک‌بار | جزئی: جستجوی فاکتور و برگشت بین‌صندوقی آزموده شده؛ مسیر HTTP/Electron تست نشده. |
| ۹. فعال‌بودن و مسئولیت از Main | باز/جزئی: حالت‌های ادامهٔ مسئول، تحویل میان‌روزی، اضطراری و Master Override روی دستگاه واقعی آزموده نشده. |
| ۱۰. کارت‌به‌کارت مدیر؛ صندوق فرعی پرداخت نکند | جزئی: درخواست در حالت PENDING می‌ماند؛ جریان کامل روی Main واقعی آزموده نشده. |
| ۱۱. اعلان با برچسب مبدأ؛ بدون تکرار | جزئی: outbox و تکرارنشدن در هارنس؛ پیام واقعی به بات‌ها تأیید نشده؛ اعلان «تنظیم دستی» (ADJUSTMENT) اضافه شد. |
| ۱۲. سطح ۲ بدون ورود جدا | جزئی. |
| ۱۳. رسید/بارکد فقط بعد از commit | جزئی: ترتیب در کد رعایت شده؛ چاپ واقعی آزموده نشده. |
| ۱۴. اعتبار صندوق فرعی با برچسب مبدأ و چاپ مجدد | جزئی: ستون مبدأ و آزمون ۷/۷؛ مسیر کامل HTTP/Prisma واقعی اجرا نشده. |
| ۱۵. ممنوعیت اصلاح برگشت/تعویض از صندوق فرعی | کامل برای فهرست کانال‌ها (آزمون ۳/۳)؛ تأیید زنده نشده. |

**کارهای باقی‌مانده بزرگ:**
- تست fault injection روی سخت‌افزار (قطع کابل، Wi‑Fi، LAN، اینترنت) و Restart جداگانهٔ هر دستگاه.
- اندازه‌گیری زمان و بار (p50/p95/max) روی دستگاه هدف؛ سقف ۳۰ ثانیهٔ بلاتکلیفی.
- migration با Prisma واقعی (`prisma generate` و `migrate`) روی سیستم هدف.
- پایلوت یک صندوق فرعی واقعی، سپس چند صندوق. تا قبولی آزمون‌ها rollout عمومی اعلام نشود.

## ۲. تصمیم‌های باز

1. **دید مسئول شیفت در حالت چند صندوق — تصمیم مالک (ثبت‌شده):**
   - وقتی بیش از یک صندوق داریم: عدد مرجع هر صندوق (اصلی + فرعی) برای **مسئول شیفت همیشه باز** باشد، حتی با حضانت روشن. دلیل: مسئول شیفت مسئول همه صندوق‌ها و کسری‌هاست.
   - وقتی فقط یک صندوق داریم: سیاست فعلی بدون تغییر (فروشنده نمی‌بیند؛ عدد پشت قفل بستن صندوق).
   - فروشنده‌های صندوق فرعی در هر حالت عدد مرجع را **نمی‌بینند**.
   - **محدودیت فنی (حل‌شده با راه‌حل زیر):** سامانه نمی‌داند پشت صفحه چه کسی نشسته است. راه‌حل: مسئول شیفت با **رمز دوم بستن صندوق** (که برنامه برای سرشیفت تعریف کرده) یا رمز مدیر، یک بار قفل را باز می‌کند و تا پایان نشست پنجره باز می‌ماند. فروشنده بدون این رمز عدد را نمی‌بیند.
   - **وضعیت:** ✅ **تأیید شده توسط مالک.** پیاده‌سازی: بخش «عدد مرجع کشو+کارت‌خوان» در گزارش فروش داخل گیت قفل پنل «بستن صندوق» است؛ درخواست عدد قبل از باز شدن قفل فرستاده نمی‌شود. آزمون: plan1405-4-156 (۵/۵) و plan1405-4-155.
2. **موجودی منفی در فروش فروشگاه:** سیاست فعلی فروش با کمبود موجودی (با هشدار) را مجاز می‌داند. بند مربوط در طرح با این سیاست هنوز تعیین تکلیف نشده.
3. **مبدأ اعتبار (`StoreCredit`):** ✅ انجام شد. ستون `issuedTerminalNumber` در مدل داده ثبت شده و آزمون `plan1405-4-150-terminal-credit-origin-print` (۷/۷) سبز است. باقی‌مانده فقط تأیید روی دستگاه واقعی است.
4. **بنر «نشست دیروز شمرده نشد» برای فروشنده در حالت یک صندوق — تصمیم مالک (ثبت‌شده):** بنر نمایش داده شود، ولی **بدون مبلغ مورد انتظار** (فروشنده فقط می‌بیند که نشست دیروز شمرده نشده است). مبلغ فقط با قفل پنل «بستن صندوق» دیده می‌شود. وضعیت فعلی کد همین است؛ تغییری لازم نیست. به‌روزرسانی: بنر با علامت ❌ و رنگ قرمز نشان داده می‌شود، فروش را متوقف نمی‌کند و یادآوری می‌کند که تکلیف نشست با مدیر است. پیام تلگرام/بله بدون تغییر ماند.
5. **شمارش نشست دیروز که امروز انجام می‌شود — تصمیم و نتیجه آزمون (۴-۱۵۷):** شمارش با انتخاب خود نشست دیروز از فیلتر «نشست» ⇒ همان نشست دیروز ثبت می‌شود، خط زرد می‌افتد و شیفت امروز دست‌نخورده می‌ماند. شمارش با «بازه تاریخ دیروز» بدون انتخاب نشست، وقتی شیفت امروز باز است، قبلاً به شیفت امروز منسوب می‌شد؛ حالا با خطای «SHIFT_RANGE_MISMATCH» رد می‌شود و هیچ چیزی تغییر نمی‌کند. یادآوری بنر این مسیر درست را نشان می‌دهد. یادآوری هرگز مانع فروش امروز نیست.
6. **قاعدهٔ شمارش دیرهنگام — تصمیم مالک (ثبت‌شده، ۴-۱۵۸):** نشست بسته‌شده‌ای که شمرده نشده، دیگر از «بستن صندوق» شمرده نمی‌شود؛ نه با انتخاب نشست، نه با بازه تاریخ، و حتی برای مدیر (`SHIFT_CLOSED_UNCOUNTED`). تنها استثنا فرم شمارش نیمه‌شب است (۰۰:۰۰ تا ۰۰:۳۰). یادآوری تا وقتی باقی است که مدیر تکلیف را روشن کند. اگر فرم نیمه‌شب آن روز را شمرده باشد، آن روز «شمرده‌نشده» حساب نمی‌شود (۴-۱۵۸). **تصمیم مالک:** مسیر «بازشماری مدیر» (برای روزهای رد شده یا timeout) بماند؛ ضرری ندارد و مدیر آگاهانه انجام می‌دهد. این مسیر جدا از «بستن صندوق» است.
7. **بنر «نشست دیروز شمرده نشد» — ✕ (ثبت‌شده، ۴-۱۵۹):** بنر با ✕ بسته می‌شود تا مدیر مجبور به تعیین تکلیف نباشد. بستن فقط نمایش است و برای همان نشست ذخیره می‌شود. روی فروش و هیچ گیت مالی اثری ندارد. بنر صفحه بستن صندوق هم همین ✕ را دارد.

## ۳. فهرست ۷۹ شکست قبلی (بعداً بررسی شود)

این فایل‌ها هم **قبل از این کار** و هم بعد از آن شکست می‌خورند؛ یعنی تغییرهای این شاخه باعث آن‌ها نشده‌اند. دلیل هر شکست هنوز بررسی نشده است. بعضی از آن‌ها آزمون‌های مالی (cash-close، custody، عدد مرجع کل) هستند و **باید اول بررسی شوند**.

1. `tests/audit-fixes/deep-e2e-discount-return-store-credit-chain.mjs`
2. `tests/audit-fixes/deep-e2e-discounted-cheaper-exchange-refund.mjs`
3. `tests/audit-fixes/deep-e2e-discounted-invoice-credit-mixed-exchange-chain.mjs`
4. `tests/audit-fixes/deep-e2e-exchange-reject-return-resell-b1.mjs`
5. `tests/audit-fixes/deep-e2e-global-price-adjustment-exchange-behavior.mjs`
6. `tests/audit-fixes/deep-e2e-invoice-discount-partial-return-and-exchange.mjs`
7. `tests/audit-fixes/deep-e2e-invoice-vs-item-discount-exchange.mjs`
8. `tests/audit-fixes/deep-e2e-n131-exchange-price-variants.mjs`
9. `tests/audit-fixes/deep-e2e-n131-multi-item-exchange-discount.mjs`
10. `tests/audit-fixes/deep-e2e-n131-product-scope-discount-exchange.mjs`
11. `tests/audit-fixes/deep-e2e-next10-discount-exchange-credit.mjs`
12. `tests/audit-fixes/deep-e2e-next10-followup-141-150.mjs`
13. `tests/audit-fixes/deep-e2e-next10-followup-151-160.mjs`
14. `tests/audit-fixes/deep-e2e-next10-followup-161-170.mjs`
15. `tests/audit-fixes/deep-e2e-next20-followup-171-190.mjs`
16. `tests/audit-fixes/deep-e2e-next20-followup-191-210.mjs`
17. `tests/audit-fixes/deep-e2e-retest-30-settlement-variants.mjs`
18. `tests/audit-fixes/deep-e2e-scenario2-return-resell-cd.mjs`
19. `tests/audit-fixes/deep-e2e-scenario3-e100-021-return-resell-b1.mjs`
20. `tests/audit-fixes/deep-e2e-seller-invoice-discount-exchange-policy.mjs`
21. `tests/audit-fixes/fix-exchange-credit-tender-reversal-and-cheque-unreached-cases.mjs`
22. `tests/audit-fixes/fix-pur-002-purchase-total-integers.mjs`
23. `tests/audit-fixes/fix-s115-purchase-list-full-range.mjs`
24. `tests/audit-fixes/fix-s125-sales-product-variant-chunking.mjs`
25. `tests/audit-fixes/fix-s130-a4-layout.mjs`
26. `tests/audit-fixes/fix-s181-bigint-migration.mjs`
27. `tests/audit-fixes/fix-s181-merge-maintenance-bigint.mjs`
28. `tests/audit-fixes/fix-s182-critical-three.mjs`
29. `tests/audit-fixes/fix-s182-high-priority.mjs`
30. `tests/audit-fixes/fix-s184-review-high.mjs`
31. `tests/audit-fixes/fix-s186-review-high2.mjs`
32. `tests/audit-fixes/fix-s188-review-186.mjs`
33. `tests/audit-fixes/fix-s205-voided-payment-hides-overpay.mjs`
34. `tests/audit-fixes/fix-s222-print-phase4-testpage.mjs`
35. `tests/audit-fixes/fix-s222-print-phase5-raw.mjs`
36. `tests/audit-fixes/fix-s222-print-phase6-remaining-prints.mjs`
37. `tests/audit-fixes/fix-s226-shell-modal-hotkeys.mjs`
38. `tests/audit-fixes/fix-s306-print-sample-invoice.mjs`
39. `tests/audit-fixes/fix-s307-session-required-code.mjs`
40. `tests/audit-fixes/fix-s311-shift-overtime-continuity.mjs`
41. `tests/audit-fixes/fix-s316-return-credit-ux.mjs`
42. `tests/audit-fixes/fix-s346-custody-foundation.mjs`
43. `tests/audit-fixes/fix-s69-cash-close-atomic.mjs`
44. `tests/audit-fixes/fix-s69-consolidation-retry.mjs`
45. `tests/audit-fixes/fix-s75-shift-atomic.mjs`
46. `tests/audit-fixes/fix-s77-cash-close-repeat.mjs`
47. `tests/audit-fixes/fix-s80-open-session-idempotency.mjs`
48. `tests/audit-fixes/fix-s98-credit-filter-scale.mjs`
49. `tests/audit-fixes/fix-y12-sale-shift.mjs`
50. `tests/audit-fixes/fix-y14-y16-exchange-pricing.mjs`
51. `tests/audit-fixes/fix-y18-unknown-destination-outside-expected.mjs`
52. `tests/audit-fixes/plan1405-4-111-auto-consolidate.mjs`
53. `tests/audit-fixes/plan1405-4-145-terminal-gateway.mjs`
54. `tests/audit-fixes/plan1405-4-148-terminal-7-8-scenarios.mjs`
55. `tests/audit-fixes/plan1405-4-151-terminal-actor-from-main.mjs`
56. `tests/audit-fixes/plan1405-4-151-terminal-origin-outbox-report.mjs`
57. `tests/audit-fixes/plan1405-4-2-16-both-discrepancies.mjs`
58. `tests/audit-fixes/plan1405-4-20-manager-emergency-open.mjs`
59. `tests/audit-fixes/plan1405-factory-reset.mjs`
60. `tests/audit-fixes/plan1405-gate-callsite-scan.mjs`
61. `tests/audit-fixes/plan1405-golden-financial-scenario.mjs`
62. `tests/audit-fixes/plan1405-password-fields.mjs`
63. `tests/audit-fixes/plan1405-phone-reports.mjs`
64. `tests/audit-fixes/remote-cloud-reader.mjs`
65. `tests/audit-fixes/remote-historical-boundary-totals.mjs`
66. `tests/audit-fixes/remote-installer-runtime-loopback.mjs`
67. `tests/audit-fixes/remote-packaged-child-loopback.mjs`
68. `tests/audit-fixes/remote-redline-approved-financial-fix.mjs`
69. `tests/audit-fixes/remote-redline-check.mjs`
70. `tests/audit-fixes/remote-windows-node24.mjs`
71. `tests/audit/audit-a69-01-opening-float-override.mjs`
72. `tests/audit/audit-a71-01-cheque-cleared-owner.mjs`
73. `tests/audit/audit-a75-01-shift-audit-atomic.mjs`
74. `tests/audit/audit-a77-02-opening-float-window.mjs`
75. `tests/audit/audit-s123-allocation-print-chunk-verify.mjs`
76. `tests/audit/audit-s139-cash-input-handover-verify.mjs`
77. `tests/audit/audit-s141-return-ipc-actor-verify.mjs`
78. `tests/audit/audit-s172-stale-observations-verify.mjs`
79. `tests/audit/audit-s88-staff-report-e2e.mjs`

> برای بررسی: هر فایل را جداگانه با `node --import ./test/harness/register.mjs <فایل>` اجرا کنید و خطای نخستین را یادداشت کنید. بعضی از آن‌ها `MAHAK_*` می‌خواهند یا به سخت‌افزار و شبکه وابسته‌اند.
