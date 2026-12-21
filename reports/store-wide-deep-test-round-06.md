# آزمون عمیق قابلیت‌های فروشگاه — دور ۶

**دامنه:** ابطال برگشت/تعویض/پرداخت، replay و idempotency، بستن صندوق هم‌زمان، اعتبار محدود و انقضا، correction وجه برگشتی، خطای زمان‌بندی قیمت؛ به‌علاوه تطبیق مرجع صندوق روی ماتریس ۳۰قلمی چندمرحله‌ای. اجرای محلی/ایزوله؛ کد محصول تغییر نکرد.

## نتیجهٔ کلی

۱۷ تست/فایل انتخاب‌شده اجرا شدند. ۱۶ مورد PASS شدند؛ تست ۳۰قلمی `deep-e2e-30line-stage4-multiline-stress.mjs` با runner موفق (exit 0) **همان ناسازگاری شناخته‌شدهٔ preview/commit** را در مرحلهٔ چهارم بازتولید کرد. پس آن را PASS محصول نمی‌شمارم و finding تازه هم نیست؛ در `reports/یادآوری‌های-مدیر.md` ثبت شده بود. اجرای تفصیلی دوم صرفاً برای استخراج مقادیر کامل‌تر بود.

## نتایج موارد دیگر

| تست | نتیجه | دامنه |
|---|---|---|
| `fix-s64-return-void.mjs` | PASS | ابطال برگشت. |
| `fix-s65-exchange-void.mjs` | PASS | ابطال تعویض. |
| `fix-s66-payment-void.mjs` | PASS | ابطال پرداخت. |
| `fix-credit-return-exchange-void-after-print.mjs` | PASS | void برگشت/تعویض پس از چاپ اعتبار. |
| `fix-s212-canceled-pay-and-credit-replay.mjs` | PASS | replay پرداخت/اعتبار پس از لغو. |
| `plan1405-4-147-terminal-idempotency.mjs` | PASS | idempotency ترمینال در fixture. |
| `fix-s79-cash-close-race.mjs` | PASS | race بستن صندوق؛ تست تصریح می‌کند expectedCash دوباره اعمال نشود. |
| `fix-s80-open-session-idempotency.mjs` | PASS | idempotency بازکردن نشست. |
| `fix-s201-return-update-password-outside-tx.mjs` | PASS | گیت رمز در ویرایش برگشت و مرز تراکنش. |
| `fix-zip-audit-high-04-payment-idempotency-seq.mjs` | PASS | توالی idempotency پرداخت. |
| `deep-e2e-restricted-credit-b-expiry.mjs` | PASS، ۳/۳ | انقضای اعتبار محدود B و زنجیرهٔ تعویض. |
| `fix-r1-b07-return-code-expiry.mjs` | PASS | انقضای کد برگشت. |
| `fix-s339-credit-expiry-settings-characterization.mjs` | PASS | مشخصه‌سازی تنظیم انقضای اعتبار. |
| `fix-cash-return-correction-blue.mjs` | PASS | «عدد آبی» در برابر refund/correction نقدی؛ وصول واقعی و عدم وصول کامل هر دو بررسی شدند. |
| `fix-s176-schedule-end-failure.mjs` | PASS | شکست انتهای زمان‌بندی تغییر قیمت. |
| `plan1405-4-152-cashbox-box-references.mjs` | PASS | تفکیک MAIN و صندوق‌های ۱،۲،۳ در fixture آن تست؛ این fixture خودش صندوق ۷/۸ نیست. |
| `deep-e2e-30line-stage4-multiline-stress.mjs` | FINDING شناخته‌شده بازتولید شد | شرح بعد. |

## Finding شناخته‌شده در fixture سی‌قلمی و تطبیق صندوق

در فاکتور ریشهٔ ۳۰قلمی با ۸ اعتبار و زنجیرهٔ چندمرحله‌ای، stage 4 پیش‌نمایش تعویض یک قلم را می‌پذیرد؛ ثبت به‌علت «مصرف تاریخی تعویض قبلاً معکوس شده است» رد می‌شود. Snapshot بعد از رد نشان می‌دهد هیچ mutation مالی/موجودی/اعتباری انجام نشده. این همان preview/commit mismatch ثبت‌شده در دفتر یادآوری است؛ دور ششم صرفاً آن را در fixture پاداش‌دار/چندقلمی نیز بازآزمایی می‌کند.

در checkpointهای این تست، تطبیق `official = MAIN + 7 + 8` برقرار بود:

| checkpoint | official | MAIN | صندوق ۷ | صندوق ۸ |
|---|---:|---:|---:|---:|
| فروش واجد پاداش | ۱۰٬۰۰۰٬۰۰۰ | ۰ | ۱۰٬۰۰۰٬۰۰۰ | ۰ |
| فروش ریشهٔ ۳۰قلمی، ۸ اعتبار، نقد+کارت | ۱۲٬۲۵۰٬۰۰۰ | ۰ | ۱۲٬۲۵۰٬۰۰۰ | ۰ |
| تعویض مرحلهٔ ۱، اختلاف +۳۰٬۰۰۰ کارت | ۱۲٬۲۸۰٬۰۰۰ | ۰ | ۱۲٬۲۵۰٬۰۰۰ | ۳۰٬۰۰۰ |
| تعویض مرحلهٔ ۳، اختلاف +۱۵٬۰۰۰ کارت | ۱۲٬۲۹۵٬۰۰۰ | ۰ | ۱۲٬۲۵۰٬۰۰۰ | ۴۵٬۰۰۰ |
| تعویض مرحلهٔ ۴ ردشده | ۱۲٬۲۹۵٬۰۰۰ | ۰ | ۱۲٬۲۵۰٬۰۰۰ | ۴۵٬۰۰۰ |

در همهٔ ردیف‌ها official برابر جمع سه ستون است. در مرحلهٔ ردشده اعداد پیش/پس ثابت ماندند. بنابراین این fixture هم مرجع کل و هم صندوق‌های فرعی ۷/۸ را در checkpointهای خود تطبیق می‌دهد؛ این را به تست‌های دیگر تعمیم نمی‌دهم.

## جمع‌بندی

به‌جز ناسازگاری شناخته‌شدهٔ preview/commit که دوباره بازتولید شد، در تست‌های این دور finding منطقی تازه‌ای مشاهده نشد. runner موفق در تست finding به این معناست که fixture با موفقیت رفتار مورد انتظارِ خودش را بازتولید و snapshot بی‌تغییری را assert کرد، نه اینکه عملیات تعویض مرحلهٔ چهارم موفق شده باشد. هیچ اصلاحی انجام نشد.
