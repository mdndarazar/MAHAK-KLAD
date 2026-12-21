# آزمون عمیق قابلیت‌های فروشگاه — دور ۴

**دامنه:** سناریوهای چندقلمی/اعتباری زنجیره‌ای، ترکیب‌های پرداخت، بازپرداخت و تعویض با چک/نسیه، محدودیت یک‌بار مصرف، گزارش فروش و مسیرهای مدیریت بدهی/چک. فقط تست‌های محلی و ایزوله؛ بدون تغییر کد محصول.

## نتایج

در مجموع **۲۰ اجرای معتبر PASS**؛ یک فراخوانی اولیهٔ تست زنجیرهٔ تخفیف با اعتبار به‌دلیل ندادن متغیر لازم اجرا نشد. این مورد خطای invocation خود تست بود، نه شکست محصول؛ با مقادیر درست جداگانه در هر دو حالت SINGLE و MULTI دوباره اجرا شد و هر دو PASS شدند.

| تست | نتیجه | پوشش/توضیح |
|---|---|---|
| `plan1405-one-time-codes.mjs` | PASS (exit 0) | قواعد کدهای یک‌بارمصرف در fixture این تست. |
| `deep-e2e-100-credit-exchange-chains.mjs` | PASS، ۱۰۰/۱۰۰ | ۱۰۰ مورد؛ ۷۹ مورد expected block (رد مورد انتظار) و ۰ finding. PASS به معنی مجازشدن همهٔ عملیات نیست. |
| `deep-e2e-return-exchange-20line-7credit-512-matrix.mjs` | PASS (exit 0) | ماتریس برگشت/تعویض چندقلمی و چند اعتبار. |
| `deep-e2e-followup-scenario13-no-method-auto-credit-and-independent-limit-gates.mjs` | PASS | بدون tender انتخاب‌شده، عملیات رد شد بی‌آنکه write رخ دهد؛ STORE_CREDIT با مجوز اختصاصی پذیرفته شد. |
| `deep-e2e-followup-scenario09-fully-consumed-credit-successor-chain.mjs` | PASS (exit 0) | زنجیرهٔ اعتبارِ کاملاً مصرف‌شده و جانشین. |
| `deep-e2e-followup-scenario10-positive-exchange-split-settlement-and-child-return.mjs` | PASS (exit 0) | تسویهٔ چندبخشی اختلاف مثبت و برگشت فاکتور فرزند. |
| `deep-e2e-discount-return-store-credit-chain.mjs` با `SINGLE` | PASS (exit 0) | فروش تخفیف‌دار، برگشت با اعتبار، خرید مجدد با کد و برگشت خرید دوم. |
| همان تست با `MULTI` | PASS (exit 0) | همان چرخه با چهار قلم اولیه و تخصیص تخفیف فاکتور. |
| `deep-e2e-discounted-invoice-credit-mixed-exchange-chain.mjs` | PASS، تطبیق ۹/۹ | زنجیرهٔ ترکیبی تخفیف/اعتبار و تعویض. |
| `deep-e2e-payment-mix-refund-exchange-15.mjs` | PASS، ۷۲/۷۲ | ۱۵ ترکیب tender و ۷۲ سناریوی برگشت/تعویض تک‌قلمی/چندقلمی؛ چک نیز در ترکیب‌هاست. |
| `deep-e2e-refund-decision-state-machine.mjs` | PASS (exit 0) | حالت‌های تصمیم برگشت. |
| `fix-exchange-credit-tender-reversal-and-cheque-first-only.mjs` | PASS (exit 0) | برگشت tender اعتبار و محدودیت چک در حالت بررسی‌شده. |
| `fix-s204-exchange-ledger-cash-once.mjs` | PASS (exit 0) | ثبت یک‌بارهٔ وجه در ledger تعویض. |
| `fix-s371-sales-reports-exchange-correction-lock.mjs` | PASS (exit 0) | قفل اصلاح گزارش فروش/تعویض. |
| `fix-s105-report-limits-filter-propagation.mjs` | PASS (exit 0) | انتقال فیلترها و محدودیت گزارش. |
| `fix-s194-prior-cheque-shift.mjs` | PASS (exit 0) | چکِ شیفت قبلی. |
| `fix-s196-debt-payment-receipt.mjs` | PASS (exit 0) | رسید پرداخت بدهی. |
| `fix-s198-debt-cheque-reminder.mjs` | PASS (exit 0) | یادآوری چک/بدهی. |
| `fix-s200-cheque-status-password.mjs` | PASS (exit 0) | گیت رمز تغییر وضعیت چک. |
| `fix-s223-item6b-exchange-d-by-cheque.mjs` | PASS (exit 0) | تسویهٔ اختلاف تعویض با چک در fixture مرتبط. |

## خطای اجرای اصلاح‌شده

اجرای نخست `deep-e2e-discount-return-store-credit-chain.mjs` بدون env لازم به assertion شروع خورد: `MAHAK_DISCOUNT_CREDIT_CHAIN must be SINGLE or MULTI`. با خواندن قرارداد تست، آن را به‌صورت دو اجرای جداگانه با `SINGLE` و `MULTI` اجرا کردم؛ هر دو exit 0. این خطا را finding محصول حساب نمی‌کنم.

## نتیجه‌گیری و محدودیت‌ها

در مسیرهای معتبر اجراشده باگ منطقیِ تأییدشده‌ای مشاهده نشد. ۷۹ expected block در تست ۱۰۰ اعتباری ردهای مورد انتظارند و شکست نیستند. بااین‌حال هیچ ادعایی دربارهٔ پوشش تمام جبر و احتمال‌های فروش، تمام سیاست‌های یک‌بار برگشت/تعویض برای گونه‌های نسیه/چک، یا تمام چرخه‌های اعتبار نداریم؛ باید از assertهای همان fixture فراتر نرفت.

در این دور الزام `official = MAIN + 7 + 8` برای تمام تست‌ها assert نشده است. تست‌های زنجیره‌ای گزارش‌شده عدد آبی/وجه/اعتبار یا دفتر خودشان را طبق assertionهایشان می‌سنجند؛ این جایگزین تطبیق جداگانهٔ MAIN+7+8 در سناریوهای صندوق‌محور نیست. هیچ نتیجهٔ سراسری برای عدد آبی یا صندوق‌های فرعی ادعا نمی‌شود.

هیچ پایگاه واقعی یا وجه واقعی استفاده نشد؛ نسیه/چک فقط در تست‌های نام‌برده و fixtureهایشان منظور شده است. کد محصول تغییر نکرد.
