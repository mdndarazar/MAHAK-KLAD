# آزمون عمیق قابلیت‌های فروشگاه — دور ۳

**دامنه:** پیام‌رسان/اعلان، صدور بارکد اعتبار، قواعد تغییر قیمت و زمان‌بندی، گزارش/خروجی، تحویل و حضانت صندوق. تست‌ها با هارنس محلی اجرا شدند؛ کد محصول تغییر نکرد.

## نتایج

| تست | نتیجه | نکته |
|---|---|---|
| `plan1405-messenger-units.mjs` | PASS (exit 0) | تست واحد پیام‌رسان؛ فقط adapter/fixture تست را پوشش می‌دهد. |
| `plan1405-messenger-loopback.mjs` | PASS (exit 0) | پیام‌رسان loopback محلی؛ ارسال واقعی به اپراتور پیامکی انجام نشده است. |
| `plan1405-messenger-custody-close.mjs` | PASS (exit 0) | پیوند پیام‌رسان با بستن/اعلان حضانت. |
| `plan1405-build-license-message.mjs` | PASS، ۱۱/۱۱ | ساخت پیام مجوز. |
| `fix-s143-credit-issue-integer-validation.mjs` | PASS (exit 0) | اعتبارسنجی مبلغ صحیح صدور اعتبار. |
| `fix-s150-price-adjust-rule-gate.mjs` | PASS (exit 0) | کنترل مجوز تغییر قیمت؛ پیام‌های رد مدیر/سقف در اجرای تست، probeهای منفی مورد انتظارند و exit موفق بوده است. |
| `fix-s176-price-adjust-in-chunk.mjs` | PASS (exit 0) | زمان‌بندی/اجرا در chunk و رفتار start/end. |
| `fix-s165-edit-qty-price-reference.mjs` | PASS (exit 0) | ویرایش مقدار و مرجع قیمت. |
| `fix-s133-report-export-full-range.mjs` | PASS (exit 0) | خروجی گزارش در بازهٔ کامل. |
| `fix-s121-report-export-page-warning.mjs` | PASS (exit 0) | هشدار صفحه در خروجی گزارش. |
| `fix-s94-dedicated-extra-report-export.mjs` | PASS (exit 0) | خروجی گزارش اختصاصی اضافه. |
| `fix-s87-report-export-columns.mjs` | PASS (exit 0) | ستون‌های خروجی گزارش. |
| `fix-s139-cash-session-input-and-handover.mjs` | PASS (exit 0) | ورودی جلسهٔ صندوق و تحویل. |
| `fix-s363-pending-handover-recount.mjs` | PASS (exit 0) | شمارش مجدد تحویل در انتظار. |
| `fix-s375-handover-discrepancy-accountability.mjs` | PASS (exit 0) | ثبت مسئولیت اختلاف تحویل. |
| `fix-s380-custody-scheduling-workflows.mjs` | PASS (exit 0) | گردش‌کار زمان‌بندی حضانت. |
| `fix-s395-custody-aggregate-final-and-emergency.mjs` | PASS (exit 0) | بستن نهایی و حالت اضطراری تجمیع حضانت. |

**خلاصه: ۱۷/۱۷ اجرا با exit موفق؛ ۰ شکست تست.** در این دور آمار assertions برای همهٔ فایل‌ها از خروجی استاندارد قابل استخراج نبود؛ exit 0 را فقط به‌عنوان موفقیت همان runner ثبت می‌کنیم، نه ادعای شمارش assertهای نامعلوم.

## مرز نتیجه‌گیری

- هیچ باگ منطقیِ تأییدشده‌ای در سناریوهای اجراشده پیدا نشد.
- پیامک واقعی به درگاه/اپراتور بیرونی تست نشد؛ loopback جانشین اثبات تحویل واقعی، خطاهای شبکه، rate-limit یا پاسخ اپراتور نیست.
- تست‌های مجوز/عدد سقف قیمت شامل ردهای موردانتظار هستند؛ رد منطقی در probe منفی، شکست محسوب نمی‌شود.
- تعدادی از تست‌های گزارش/صندوق صرفاً مسیرهای نقطه‌ای هستند؛ این دور همهٔ گزارش‌ها، فیلترها، نقش‌ها، زبان/فرمت خروجی یا اختلاف‌های واقعی صندوق را جامع پوشش نداده است.
- قاعدهٔ صندوق‌محور `official = MAIN + 7 + 8` در این فهرست برای هر تست assert نشده؛ فقط تست‌هایی که صریحاً این رابطه را دارند می‌توانند آن را تأیید کنند. هیچ نتیجه‌ای دربارهٔ «عدد آبی» مگر در تستی که صریحاً سنجیده، تعمیم داده نمی‌شود.
- نصب محلی `selfsigned` برای بازکردن تست مسدود دور دوم تغییری در package.json یا package-lock ایجاد نکرد؛ هیچ منطق production یا وابستگی ثبت‌شده تغییر نکرد.
