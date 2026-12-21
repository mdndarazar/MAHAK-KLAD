# آزمون عمیق قابلیت‌های فروشگاه — دور ۷

**دامنه:** خرید/قیمت خرید، تغییر قیمت و زمان‌بندی، بهای تمام‌شده، انبارگردانی/دفتر موجودی و lookupهای فروش با تعداد واریانت بالا؛ همچنین بازآزمایی صندوق ۳۰قلمی. فقط تست ایزوله؛ کد محصول تغییر نکرد.

## نتیجهٔ کلی

در اجرای اولیه ۱۶ فایل تست داشتیم: **۱۴ مورد PASS، یک finding شناخته‌شدهٔ preview/commit دوباره بازتولید شد، و یک assertion ساختاری در تست chunking ناموفق شد**. برای اینکه failure ساختاری را با باگ واقعی اشتباه نگیریم، یک probe service-layer مستقل ۵۰۱قلمی اضافه و اجرا شد؛ آن probe خطای preview را در مسیر source-credit به‌طور واقعی بازتولید کرد. بنابراین مسیر مستقیم chunkنشده در preview تعویض اکنون باگ مقیاسِ تأییدشده است؛ از mismatch قدیمی lineage مستقل است. جمع‌بندی کل اجرای دور با probe افزوده: ۱۷ اجرای تست/فایل؛ ۱۴ PASS، یک بازتولید finding قدیمی، یک assertion شکست‌خورده که سرنخش درست بود، و یک بازتولید runtime مستقل از finding جدید.

## نتایج

| تست | نتیجه | جزئیات |
|---|---|---|
| `fix-pur-002-purchase-total-integers.mjs` | PASS | جمع‌های خرید و ورودی‌های ریالی صحیح. |
| `fix-s168-purchase-integer-lines.mjs` | PASS | تعداد/قیمت صحیح؛ پیام‌های خطای اعشار/قیمت منفی، probe منفی مورد انتظارند. |
| `fix-s115-purchase-list-full-range.mjs` | PASS | بازهٔ کامل فهرست خرید. |
| `fix-s223-item11b-purchase-target-closed.mjs` | PASS | هدف خرید در وضعیت بسته. |
| `plan1405-4-136-nightly-cost-ledger.mjs` | PASS | دفتر بهای تمام‌شده و اجرای شبانه در fixture. |
| `fix-s118-price-adjust-full-scope.mjs` | PASS | دامنهٔ تغییر قیمت. |
| `fix-s120-price-schedule-full-range.mjs` | PASS | بازهٔ زمان‌بندی تغییر قیمت. |
| `fix-s176-price-adjust-in-chunk.mjs` | PASS | اجرای chunkشدهٔ تغییر قیمت. |
| `fix-s150-price-adjust-rule-gate.mjs` | PASS | گیت مدیر/سقف عددی؛ ردهای داخل log probeهای منفی مورد انتظار هستند. |
| `fix-s143-stock-count-integer-validation.mjs` | PASS | اعتبارسنجی عدد صحیح انبارگردانی. |
| `fix-s166-stocktake-dismiss-gate.mjs` | PASS | گیت مدیر برای خواباندن یادآوری؛ رد رمز نادرست مورد انتظار است. |
| `fix-s169-inventory-apply-audit-tx.mjs` | PASS | اتمیک‌بودن ثبت/ممیزی تغییر موجودی. |
| `fix-s115-stock-movements-full-ledger.mjs` | PASS | دفتر کامل حرکات انبار. |
| `fix-s125-sales-product-variant-chunking.mjs` | ۵/۶ assertion PASS؛ assertion ساختاری fail | lookup برگشت خودش با ۵۰۱ قلم سالم بود؛ اما بررسی «هیچ lookup مستقیم variantIds باقی نمانده» درست به مسیر مستقیمِ preview تعویض اشاره کرد. اثبات runtime در تست مستقل زیر آمده است. |
| `plan1405-4-152-cashbox-box-references.mjs` | PASS | مرجع/تفکیک صندوق‌های fixture (۱ تا ۳) و هشدار منفی؛ این تست، ۷/۸ نیست. |
| `deep-e2e-30line-stage4-multiline-stress.mjs` | FINDING شناخته‌شده بازتولید شد | ناسازگاری preview/commit مرحلهٔ چهارم، بدون mutation بعد از رد. Finding تازه نیست و در دفتر یادآوری موجود است. |
| `deep-e2e-501-exchange-source-credit-variant-chunk-limit.mjs` | FINDING جدید، runtime بازتولید شد | فروش واقعی service-layer با ۵۰۱ قلم و ۵۰۱٬۰۰۰ اعتبار ALL؛ preview تعویض همهٔ ردیف‌ها با سقف IN=500 به `HARNESS_IN_LIMIT_500:501` خورد؛ snapshot بدون mutation. مستقل از finding lineage تاریخی. |

## تطبیق صندوق در زنجیرهٔ ۳۰قلمی

در fixture صندوق‌محور، در checkpointهای سنجیده‌شده `official = MAIN + 7 + 8` برقرار بود:

| مرحله | official | MAIN | ۷ | ۸ |
|---|---:|---:|---:|---:|
| فروش واجد پاداش | ۱۰٬۰۰۰٬۰۰۰ | ۰ | ۱۰٬۰۰۰٬۰۰۰ | ۰ |
| فروش ریشه | ۱۲٬۲۵۰٬۰۰۰ | ۰ | ۱۲٬۲۵۰٬۰۰۰ | ۰ |
| تعویض مرحلهٔ ۱ | ۱۲٬۲۸۰٬۰۰۰ | ۰ | ۱۲٬۲۵۰٬۰۰۰ | ۳۰٬۰۰۰ |
| تعویض مرحلهٔ ۳ | ۱۲٬۲۹۵٬۰۰۰ | ۰ | ۱۲٬۲۵۰٬۰۰۰ | ۴۵٬۰۰۰ |
| مرحلهٔ ۴ ردشده | ۱۲٬۲۹۵٬۰۰۰ | ۰ | ۱۲٬۲۵۰٬۰۰۰ | ۴۵٬۰۰۰ |

مرحلهٔ ۴ blocked شد؛ صندوق‌ها تغییری نکردند. عددهای این جدول از همان fixture و checkpointهای خودش‌اند، نه تعمیم کلی به بقیهٔ تست‌های این دور.

## پیگیری‌های باقی‌مانده

1. **ناسازگاری preview/commit:** همان مورد از قبل ثبت‌شده؛ هیچ اصلاحی نکردم.
2. **Chunking در preview تعویض:** مورد جدید، با فروش ۵۰۱قلمی و source-credit در `deep-e2e-501-exchange-source-credit-variant-chunk-limit.mjs` بازتولید شد. این مورد به دفتر یادآوری اضافه شد. ریسک دیگر call-siteهای مستقیم (مثلاً preview برگشت با scope محدود) هنوز باید جداگانه با fixture runtime سنجیده شود؛ نتیجهٔ تست فعلی را به آن‌ها تعمیم نمی‌دهم.
3. **صندوق:** رابطهٔ MAIN+7+8 در fixture ۳۰قلمی تأیید شد؛ fixture مستقل ۱ تا ۳ را جدا از آن نگه می‌داریم.

هیچ تغییری در منطق production انجام نشد.
