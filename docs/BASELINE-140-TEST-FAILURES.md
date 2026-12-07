# ۱۴۰ شکستِ پایه — راهنمایِ الزامی برای ایجنتهای بعدی

> **تاریخِ ثبت:** ۲۰۲۶-۱۲-۰۷ · **شاخه:** `arena/f47fc824-mahak-klad` · **منبعِ بررسی:** رگرسیونِ کاملِ ۹۵۳ فایل با `tools/run-regression.sh` (خروجی: `/tmp/regression-fix158.txt` در همان نوبت)

## ⛔ دستورِ الزامیِ مالک — قبل از هر کاری بخوان

> **«به هیچ عنوان نمیخواهم کدی تغییر کند.»**
>
> برایِ **این ۱۴۰ مورد**، هیچ ایجنتی — حال یا آینده — **نباید کدِ محصول (`src/`) را تغییر دهد.**
> تنها راهِ برطرفکردنِ این شکستها **بهروزرسانیِ خودِ تستها** است (یا در دستهٔ A: هیچ کاری نکنند و در محیطِ مناسب اجرا شوند).
>
> **چرا؟** این شکستها پایهٔ محیط/تستهای کهنهاست — اثبات شده: **همین ۱۴۰ فایل بدونِ هیچ تغییری در کد هم شکست میخورند**
> (فهرستِ شکستها با اصلاحِ `returnCreditPolicy` و بدونِ آن **دقیقاً یکسان** بود؛ جزئیات در `DECISIONS.md` → TL-D66).
>
> **استثناء:** اگر در دستهٔ C/D معلوم شد واقعاً ایرادِ کد است، **اول گزارش کن و صبر کن تا مالک تصمیم بگیرد** — خودت دست به کد نزن.

## خلاصهٔ اعداد

| دسته | تعداد | یک خط معنی |
|---|---|---|
| **A — خطای محیطیِ Arena** | **29** | متغیرِ `MAHAK_*` ندارد / چاپگر نیست / remote ویندوز میخواهد / playwright نصب نیست / timeout — **کاری نکن، در محیطِ مناسب اجرا کن** |
| **B — تستِ قدیمی** | **63** | تست انتظارِ رفتارِ کهنه را دارد در حالی که گیتِ مصوبِ فعلی (بدهکار الزامی، انتخابِ صریح، ممنوعیتِ اضافهدریافت، مجموعِ کور، …) جلویش را میگیرد — **فقط تست را با قاعدهٔ فعلی هماهنگ کن** |
| **C — مربوط به کدِ فعلی** | **20** | تست به سورسِ فعلی نگاه میکند یا رفتارِ فعلیِ کد را میسنجد (گیتِ غایب، اوراکلِ مالی، مهاجرتِ BIGINT) — **نه کد را عوض کن، نه تست را؛ اول گزارش بده** |
| **D — مرزی/نیازمندِ بررسی** | **28** | پیامِ خطا به تنهایی کافی نیست که B باشد یا C — **اول بررسیِ انسانی، بعد تصمیمِ مالک** |
| **جمع** | **140** | |

## راهنمای اقدام برای هر دسته

- **A:** هیچ فایلی را عوض نکن. در محیطی با `MAHAK_*` تنظیمشده / چاپگر / ویندوز اجرا شود. (استثنا: `fix-s130` پلی‌رایت میخواهد.)
- **B:** **فقط فایلِ تست** را با قاعدهٔ فعلیِ مصوب هماهنگ کن — الگوی هر مورد در ستونِ «توضیح» آمده. **کد را به رفتارِ کهنه برنگردان.**
- **C:** دست نزن. اگر واقعاً کدِ فعلی ایراد دارد، در `DECISIONS.md` یا PR گزارش کن و **منتظر تأیید مالک بمان**.
- **D:** اول با اجرایِ مستقلِ تست و خواندنِ سورسِ تست، معلوم کن B است یا C؛ بعد مثلِ همان دسته عمل کن.

## جدولِ کامل (۱۴۰ فایل)

| # | فایل | دسته | پیامِ خطا (اولین) | توضیح / اقدام |
|---|---|---|---|---|
| 1 | `_run-all-s215.mjs` | **A** | ✗ [2/762] tests/audit-fixes/deep-e2e-100-credit-exchange-chains.mjs 90000ms | متایِ runner — به سقفِ 1200 ثانیه میخورد |
| 2 | `audit-s123-allocation-print-chunk-verify.mjs` | **A** | ✗ رسید فروش: قلم آخر نام کالا دارد (از chunk دوم) · دریافت false · انتظار true | نیازمندِ چاپگر/پنجرهٔ چاپ در محیطِ گرافیکی |
| 3 | `deep-e2e-discount-return-store-credit-chain.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_DISCOUNT_CREDIT_CHAIN must be SINGLE or MULTI | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 4 | `deep-e2e-discounted-cheaper-exchange-refund.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_CHEAPER_EXCHANGE_CASE must be one of: SINGLE-800-CASH, SINGLE-900-CASH, SINGLE-700-CASH, MULTI-800-CASH, MULTI-9 | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 5 | `deep-e2e-global-price-adjustment-exchange-behavior.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_GLOBAL_EXCHANGE_CASE must be one of: active-fixed-9m, active-fixed-10m, active-fixed-11m, reverted-fixed-8m, rev | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 6 | `deep-e2e-invoice-discount-partial-return-and-exchange.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_INVOICE_DISCOUNT_EXCHANGE_CASE must be one of DIRECT-RETURN, UI-EQUAL, AUTO-EQUAL, UI-LOW, AUTO-LOW, UI-HIGH, AU | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 7 | `deep-e2e-invoice-vs-item-discount-exchange.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_INVOICE_ITEM_DISCOUNT_CASE must be one of: PRICE-ADJUST-ALL-100, INVOICE-PERCENT-100-LINES, LINE-PERCENT-100-LIN | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 8 | `deep-e2e-n131-exchange-price-variants.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_N131_REPLACEMENT must be 90000 or 110000 | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 9 | `deep-e2e-n131-multi-item-exchange-discount.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_N131_REPLACEMENT must be 90000 or 110000 | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 10 | `deep-e2e-n131-product-scope-discount-exchange.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_N131_SCOPE must be INCLUDED or EXCLUDED | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 11 | `deep-e2e-next10-discount-exchange-credit.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_NEXT10_ID must be 131..140 | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 12 | `deep-e2e-next10-followup-141-150.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_NEXT10_FOLLOWUP_ID must be 141..150 | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 13 | `deep-e2e-next10-followup-151-160.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_NEXT10_FOLLOWUP_ID must be 151..160 | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 14 | `deep-e2e-next10-followup-161-170.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_NEXT10_FOLLOWUP_ID must be 161..170 | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 15 | `deep-e2e-next20-followup-171-190.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_NEXT20_FOLLOWUP_ID must be 171..190 | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 16 | `deep-e2e-next20-followup-191-210.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_NEXT20_FOLLOWUP_ID must be 191..210 | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 17 | `deep-e2e-retest-30-settlement-variants.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_RETEST30_CASE must be 1..30; got NaN | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 18 | `deep-e2e-seller-invoice-discount-exchange-policy.mjs` | **A** | AssertionError [ERR_ASSERTION]: Set MAHAK_SELLER_DISCOUNT_CASE to SINGLE-LOW, SINGLE-EQUAL, SINGLE-HIGH, or MULTI-EQUAL-CROSS-CATEGORY | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 19 | `fix-exchange-credit-tender-reversal-and-cheque-unreached-cases.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_MATRIX_CASE must be 7 or 8 | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 20 | `fix-s130-a4-layout.mjs` | **A** | (آخرین خط: Node.js v22.22.3) | playwright در محیط نصب نیست (ERR_MODULE_NOT_FOUND /opt/sd-artifact/...) |
| 21 | `fix-s222-print-phase4-testpage.mjs` | **A** | ✗ چاپ آزمایشی رسید ⇒ موفق و بدون خطا · دریافت [false,"پنجرهٔ درخواست معتبر نیست؛ عملیات انجام نشد."] · انتظار [true,null] | نیازمندِ چاپگر/پنجرهٔ چاپ در محیطِ گرافیکی |
| 22 | `fix-s222-print-phase5-raw.mjs` | **A** | ✗ شش مسیر رسید (با صورت‌حساب بدهکار ۴-۸۷ و سند اعتبار «مثل فاکتور»، ۴-۹۳) از router رد می‌شوند و دو مسیر فاز ۶ دست‌نخورده‌اند · دریافت [7,2] · انتظار  | نیازمندِ چاپگر/پنجرهٔ چاپ در محیطِ گرافیکی |
| 23 | `fix-s222-print-phase6-remaining-prints.mjs` | **A** | ✗ نام درخواستی معتبر ⇒ همان چاپگر (بر ذخیره‌شده مقدم است) · دریافت [false,0,null] · انتظار [true,1,"TSC TE200"] | نیازمندِ چاپگر/پنجرهٔ چاپ در محیطِ گرافیکی |
| 24 | `fix-s306-print-sample-invoice.mjs` | **A** | ✗ موفق، روی چاپگر ذخیره‌شده، موتور Chromium · دریافت [false,null,null,null] · انتظار [true,"Axiom","CHROMIUM","RETAIL"] | نیازمندِ چاپگر/پنجرهٔ چاپ در محیطِ گرافیکی |
| 25 | `remote-installer-runtime-loopback.mjs` | **A** | (آخرین خط: # duration_ms 8.044731) | نیازمندِ محیطِ remote/ویندوز/شبکه |
| 26 | `remote-packaged-child-loopback.mjs` | **A** | (آخرین خط: # duration_ms 19.241572) | نیازمندِ محیطِ remote/ویندوز/شبکه |
| 27 | `remote-redline-approved-financial-fix.mjs` | **A** | (آخرین خط: # duration_ms 157.371242) | نیازمندِ محیطِ remote/ویندوز/شبکه |
| 28 | `remote-redline-check.mjs` | **A** | (آخرین خط: # duration_ms 1986.121911) | نیازمندِ محیطِ remote/ویندوز/شبکه |
| 29 | `remote-windows-node24.mjs` | **A** | AssertionError [ERR_ASSERTION]: Node 24 required | نیازمندِ محیطِ remote/ویندوز/شبکه |
| 30 | `acceptance-db-session36.mjs` | **B** | BusinessError: بدهکار الزامی است. | گیتِ مصوبِ «بدهکار الزامی» — تست بدونِ بدهکار فروش میزند |
| 31 | `acceptance-db-session40.mjs` | **B** | BusinessError: ابطال برگشت از فروش تأیید مدیر لازم دارد. | گیتِ مصوبِ «تأییدِ مدیر برای ابطالِ برگشت» — تست باید رمزِ مدیر بدهد |
| 32 | `acceptance-db-session48.mjs` | **B** | BusinessError: برای دریافت مابهالتفاوت، روش پرداخت فعال را صریح انتخاب کنید. | گیتِ مصوبِ «انتخابِ صریحِ روشِ بازپرداخت» — تست روش نمیفرستد |
| 33 | `acceptance-session25.mjs` | **B** | ERR_MODULE_NOT_FOUND: Cannot find module /tmp/acc-s25-ui-.../money | فیکسچرِ تست خراب: ماژولِ money در /tmp پیدا نشد — خودِ تست اصلاح شود |
| 34 | `audit-a108-01-bridge-drill-sources.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 35 | `audit-a112-01-ledger-drawer-cash.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 36 | `audit-a72-01-shift-number-consistency.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 37 | `audit-a77-01-repeat-close-confirmable.mjs` | **B** | BusinessError: فقط کارمندِ ثبت‌شده برای همان نشست مجاز است. | گیتِ مصوبِ «فقط کارمندِ همان نشستِ باز» — تست با actorِ غلط بستن میزند |
| 38 | `audit-s122-invalid-invoice-scope.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 39 | `audit-s128-archive-gate-ipc-verify.mjs` | **B** | ✗ با رمز مدیر: اجرا شد · دریافت "پنجرهٔ درخواست معتبر نیست؛ عملیات انجام نشد." · انتظار true | قراردادِ جدیدِ IPC: درخواست باید از پنجرهٔ معتبر بیاید — تست باید موکِ پنجره را با قراردادِ جدید بدهد |
| 40 | `audit-s135-shift-purge-scope.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 41 | `audit-s140-session-actor-verify.mjs` | **B** | ✗ اولین نشست بی‌نشست قبلی باز شد · دریافت "پنجرهٔ درخواست معتبر نیست؛ عملیات انجام نشد." · انتظار true | قراردادِ جدیدِ IPC: درخواست باید از پنجرهٔ معتبر بیاید — تست باید موکِ پنجره را با قراردادِ جدید بدهد |
| 42 | `audit-s142-credit-method-gate.mjs` | **B** | BusinessError: ۲۰۰٬۰۰۰ ریال بیشتر است؛ اضافهپرداخت مجاز نیست. | گیتِ مصوبِ ممنوعیتِ اضافهدریافت (۲۰۰هزار) — مبلغِ ورودیِ تست از بدهی بیشتر است |
| 43 | `audit-s145-inventory-purge-verify.mjs` | **B** | BusinessError: برای کاهش دستی موجودی، علت را صریح انتخاب کنید. | گیتِ مصوبِ «علتِ صریحِ کاهشِ موجودی» — تست باید علت را صریح بفرستد |
| 44 | `deep-e2e-discount-policy-80-scenario-03-10-matrix.mjs` | **B** | AssertionError [ERR_ASSERTION]: case  not present in S03 | جدولِ cases/سناریوها با دادهٔ فعلیِ تست نمیخواند — جدول یا شناسهها بهروز شود |
| 45 | `deep-e2e-discount-policy-80-scenario-11-20-credit-matrix.mjs` | **B** | AssertionError [ERR_ASSERTION]: unknown S11 case | جدولِ cases/سناریوها با دادهٔ فعلیِ تست نمیخواند — جدول یا شناسهها بهروز شود |
| 46 | `deep-e2e-discount-policy-round10-200.mjs` | **B** | "detail": "BusinessError: برای دریافت مابه‌التفاوت، روش پرداخت فعال را صریح انتخاب کنید؛ هیچ روش پیش‌فرضی انتخاب نمی‌شود.\n    at file:///home/user/MA | گیتهای مصوبِ «انتخابِ صریح» (روشِ بازپرداخت/انتقالِ تخفیف/علتِ کاهش) — تست باید آن گزینه را صریح بفرستد |
| 47 | `deep-e2e-discount-policy-round4-20.mjs` | **B** | "detail": "BusinessError: برای دریافت مابه‌التفاوت، روش پرداخت فعال را صریح انتخاب کنید؛ هیچ روش پیش‌فرضی انتخاب نمی‌شود.\n    at file:///home/user/MA | گیتهای مصوبِ «انتخابِ صریح» (روشِ بازپرداخت/انتقالِ تخفیف/علتِ کاهش) — تست باید آن گزینه را صریح بفرستد |
| 48 | `deep-e2e-discount-policy-round5-20.mjs` | **B** | AssertionError [ERR_ASSERTION]: The input did not match the regular expression /فروشنده روش را انتخاب نکرده/. Input: | متنِ پیام/regex عوض شده — الگوی assert در تست به متنِ فعلی بهروز شود |
| 49 | `deep-e2e-discount-policy-round6-20.mjs` | **B** | AssertionError [ERR_ASSERTION]: The input did not match the regular expression /فروشنده روش را انتخاب نکرده/. Input: | متنِ پیام/regex عوض شده — الگوی assert در تست به متنِ فعلی بهروز شود |
| 50 | `deep-e2e-discount-policy-round7-20.mjs` | **B** | AssertionError [ERR_ASSERTION]: The input did not match the regular expression /فروشنده روش را انتخاب نکرده/. Input: | متنِ پیام/regex عوض شده — الگوی assert در تست به متنِ فعلی بهروز شود |
| 51 | `deep-e2e-discount-policy-round8-20.mjs` | **B** | AssertionError [ERR_ASSERTION]: The input did not match the regular expression /فروشنده روش را انتخاب نکرده/. Input: | متنِ پیام/regex عوض شده — الگوی assert در تست به متنِ فعلی بهروز شود |
| 52 | `deep-e2e-discount-policy-round9-40.mjs` | **B** | "detail": "BusinessError: برای دریافت مابه‌التفاوت، روش پرداخت فعال را صریح انتخاب کنید؛ هیچ روش پیش‌فرضی انتخاب نمی‌شود.\n    at file:///home/user/MA | گیتهای مصوبِ «انتخابِ صریح» (روشِ بازپرداخت/انتقالِ تخفیف/علتِ کاهش) — تست باید آن گزینه را صریح بفرستد |
| 53 | `deep-e2e-discounted-invoice-exchange-chain.mjs` | **B** | BusinessError: پیش از ثبت تعویض، گزینهٔ انتقال تخفیف تاریخی را صریح انتخاب کنید. | گیتِ مصوبِ «انتخابِ صریحِ انتقالِ تخفیفِ تاریخی» — تست باید آن گزینه را صریح بفرستد |
| 54 | `deep-e2e-scenario4-e100-030-invoice-discount.mjs` | **B** | (آخرین خط: Node.js v22.22.3) | گیتِ مصوبِ «انتخابِ صریحِ انتقالِ تخفیف» — تست باید گزینه را صریح بفرستد |
| 55 | `fix-s112-cash-effect-drawer-only.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 56 | `fix-s144-inventory-product-integer-validation.mjs` | **B** | ✗ اصلاح موجودی به ۵ — خطای نامنتظره: برای کاهش دستی موجودی، علت را صریح انتخاب کنید: «خرابی/کسری» (زیان موجودی) یا «اصلاح اشتباه» (بدون زیان). | گیتهای مصوبِ «انتخابِ صریح» (روشِ بازپرداخت/انتقالِ تخفیف/علتِ کاهش) — تست باید آن گزینه را صریح بفرستد |
| 57 | `fix-s145-product-stock-gate.mjs` | **B** | ✗ adjustStock بدون رمز — پیام نامنتظره: برای کاهش دستی موجودی، علت را صریح انتخاب کنید: «خرابی/کسری» (زیان موجودی) یا «اصلاح اشتباه» (بدون زیان). | گیتهای مصوبِ «انتخابِ صریح» (روشِ بازپرداخت/انتقالِ تخفیف/علتِ کاهش) — تست باید آن گزینه را صریح بفرستد |
| 58 | `fix-s147b-secondary-to-store-gate.mjs` | **B** | ✗ IPC.secondaryStockToStore بی‌رمز — پیام نامنتظره: پنجرهٔ درخواست معتبر نیست؛ عملیات انجام نشد. | قراردادِ جدیدِ IPC: درخواست باید از پنجرهٔ معتبر بیاید — تست باید موکِ پنجره را با قراردادِ جدید بدهد |
| 59 | `fix-s150-price-adjust-rule-gate.mjs` | **B** | ✗ IPC.priceAdjustApply بی‌رمز — پیام نامنتظره: پنجرهٔ درخواست معتبر نیست؛ عملیات انجام نشد. | قراردادِ جدیدِ IPC: درخواست باید از پنجرهٔ معتبر بیاید — تست باید موکِ پنجره را با قراردادِ جدید بدهد |
| 60 | `fix-s166-stocktake-dismiss-gate.mjs` | **B** | ✗ پیش‌شرط: امروز موعد انبارگردانی است — انتظار true، دریافت undefined | پیش‌شرطِ setup در تست برآورده نمیشود — setupِ تست اصلاح شود |
| 61 | `fix-s168-pos-stale-sale-toggles.mjs` | **B** | ✗ پیش‌شرط: تنظیمات مدیر ذخیره شد — انتظار true، دریافت false | پیش‌شرطِ setup در تست برآورده نمیشود — setupِ تست اصلاح شود |
| 62 | `fix-s168-settings-stale-pos-toggles.mjs` | **B** | ✗ POS: خاموش‌کردن چاپ با رمز پنل — پنجرهٔ درخواست معتبر نیست؛ عملیات انجام نشد. | قراردادِ جدیدِ IPC: درخواست باید از پنجرهٔ معتبر بیاید — تست باید موکِ پنجره را با قراردادِ جدید بدهد |
| 63 | `fix-s169-variant-code-keep.mjs` | **B** | ✗ ذخیره‌ی فرم — پنجرهٔ درخواست معتبر نیست؛ عملیات انجام نشد. | قراردادِ جدیدِ IPC: درخواست باید از پنجرهٔ معتبر بیاید — تست باید موکِ پنجره را با قراردادِ جدید بدهد |
| 64 | `fix-s171-cancelled-status-statements.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 65 | `fix-s173-ledger-prior-credit-count.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 66 | `fix-s173-payment-drill-in-chunk.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 67 | `fix-s179-fraud-actor-duplicate-cheque.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 68 | `fix-s189-return-overpay-flow.mjs` | **B** | ✗ فروش الف ۹۰۰k از ۱M — این فروش ۱۰۰٬۰۰۰ ریال بدهی می‌سازد؛ نام، نام خانوادگی و شماره تلفن بدهکار الزامی است. هیچ فاکتور، بدهی یا حرکتی ثبت نشد. | گیتِ مصوبِ «بدهکار الزامی» — تست باید فروشِ نسیه را با نام/نام_خانوادگی/تلفنِ بدهکار بسازد |
| 69 | `fix-s191-audit-report.mjs` | **B** | BusinessError: بدهکار الزامی است. هیچ فاکتور ثبت نشد. | گیتِ مصوبِ «بدهکار الزامی» — تست باید فروشِ نسیه را با بدهکار بسازد |
| 70 | `fix-s205-voided-payment-hides-overpay.mjs` | **B** | BusinessError: مبلغ دریافتی ۳۰۰ ریال بیشتر است؛ اضافهپرداخت مجاز نیست. | گیتِ مصوبِ ممنوعیتِ اضافهدریافت (۳۰۰ریال) — سناریوی تست ناخواسته اضافهدریافت میسازد |
| 71 | `fix-s331-credit-standard-command-redaction.mjs` | **B** | AssertionError [ERR_ASSERTION]: The input did not match the regular expression /async preview[\s\S]{0,1000}credit: shapeStoreCreditSafe/. Input: | متنِ پیام/regex عوض شده — الگوی assert در تست به متنِ فعلی بهروز شود |
| 72 | `fix-s337-split-credit-feature-flag.mjs` | **B** | AssertionError [ERR_ASSERTION]: The input did not match the regular expression /پرداخت ترکیبی اعتبار خرید.*خاموش/. Input: | متنِ پیام/regex عوض شده — الگوی assert در تست به متنِ فعلی بهروز شود |
| 73 | `fix-s346-custody-foundation.mjs` | **B** | BusinessError: برای تحویل جدید، مجموع کورِ کشو و کارت‌خوان الزامی است. | گیتِ مصوبِ «مجموعِ کورِ شمارش الزامی» — تست هنگامِ تحویل، مجموع نمیدهد |
| 74 | `fix-s363-pending-handover-recount.mjs` | **B** | BusinessError: برای تحویل جدید، مجموع کورِ کشو و کارت‌خوان الزامی است. | گیتِ مصوبِ «مجموعِ کورِ شمارش الزامی» — تست هنگامِ تحویل، مجموع نمیدهد |
| 75 | `fix-s364-shift-change-boundary-handover.mjs` | **B** | BusinessError: برای تحویل جدید، مجموع کورِ کشو و کارت‌خوان الزامی است. | گیتِ مصوبِ «مجموعِ کورِ شمارش الزامی» — تست هنگامِ تحویل، مجموع نمیدهد |
| 76 | `fix-s366-single-shift-canonical-assignment.mjs` | **B** | BusinessError: برای تحویل جدید، مجموع کورِ کشو و کارت‌خوان الزامی است. | گیتِ مصوبِ «مجموعِ کورِ شمارش الزامی» — تست هنگامِ تحویل، مجموع نمیدهد |
| 77 | `fix-s367-terminated-staff-custody-guard.mjs` | **B** | BusinessError: برای تحویل جدید، مجموع کورِ کشو و کارت‌خوان الزامی است. | گیتِ مصوبِ «مجموعِ کورِ شمارش الزامی» — تست هنگامِ تحویل، مجموع نمیدهد |
| 78 | `fix-s375-handover-discrepancy-accountability.mjs` | **B** | BusinessError: برای تحویل جدید، مجموع کورِ کشو و کارت‌خوان الزامی است. | گیتِ مصوبِ «مجموعِ کورِ شمارش الزامی» — تست هنگامِ تحویل، مجموع نمیدهد |
| 79 | `fix-s377-emergency-cover-accountability.mjs` | **B** | ✗ دلیل کوتاه حتی با PIN کارمند فعال رد می‌شود — دریافت "CUSTODY_AGGREGATE_COUNT_REQUIRED"، انتظار "EMERGENCY_REASON_REQUIRED" | گیتِ مصوبِ CUSTODY_AGGREGATE_COUNT_REQUIRED — تست مجموعِ کور نمیدهد |
| 80 | `fix-s378-master-override-accountability.mjs` | **B** | ✗ دلیل کوتاه Master Override پذیرفته نمی‌شود — دریافت "CUSTODY_AGGREGATE_COUNT_REQUIRED"، انتظار "MASTER_OVERRIDE_REASON_REQUIRED" | گیتِ مصوبِ CUSTODY_AGGREGATE_COUNT_REQUIRED — تست مجموعِ کور نمیدهد |
| 81 | `fix-s381-custody-no-implicit-owner-and-expected-gate.mjs` | **B** | ✗ expectedCash بدون مسئول فعال خوانده نمی‌شود — دریافت "CUSTODY_EXPECTED_HIDDEN"، انتظار "CUSTODY_EXPECTED_AUTH_REQUIRED" | گیتِ مصوبِ CUSTODY_EXPECTED_HIDDEN — بدونِ مسئولِ فعال، مبلغِ انتظار پنهان است؛ تست باید مسئول بدهد |
| 82 | `fix-s382-custody-segment-schedule-snapshot.mjs` | **B** | BusinessError: برای تحویل جدید، مجموع کورِ کشو و کارت‌خوان الزامی است. | گیتِ مصوبِ «مجموعِ کورِ شمارش الزامی» — تست هنگامِ تحویل، مجموع نمیدهد |
| 83 | `fix-s383-custody-boundary-snapshot.mjs` | **B** | BusinessError: برای تحویل جدید، مجموع کورِ کشو و کارت‌خوان الزامی است. | گیتِ مصوبِ «مجموعِ کورِ شمارش الزامی» — تست هنگامِ تحویل، مجموع نمیدهد |
| 84 | `fix-s58-remaining.mjs` | **B** | BusinessError: بدهکار الزامی است. | گیتِ مصوبِ «بدهکار الزامی» — تست بدونِ بدهکار فروش میزند |
| 85 | `fix-s59-bridge-exchange.mjs` | **B** | ✗ کاهش بدهی — خطای نامنتظره: این فروش ۱٬۰۰۰ ریال بدهی می‌سازد؛ نام، نام خانوادگی و شماره تلفن بدهکار الزامی است. هیچ فاکتور، بدهی یا حرکتی ثبت نشد. | گیتِ مصوبِ «بدهکار الزامی» — تست باید فروشِ نسیه را با نام/نام_خانوادگی/تلفنِ بدهکار بسازد |
| 86 | `fix-s71-event-owner.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 87 | `fix-s72-shift-number.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 88 | `fix-y13-settings-side-channels.mjs` | **B** | ✗ افست تازه بی‌رمز — پیام نامنتظره: پنجرهٔ درخواست معتبر نیست؛ عملیات انجام نشد. | قراردادِ جدیدِ IPC: درخواست باید از پنجرهٔ معتبر بیاید — تست باید موکِ پنجره را با قراردادِ جدید بدهد |
| 89 | `mgmt-cost-edit-before-run.mjs` | **B** | BusinessError: ۴٬۰۰۰٬۰۰۰ ریال اضافهدریافت بعد از ویرایش. | گیتِ مصوبِ ممنوعیتِ اضافهدریافت بعد از ویرایشِ قیمت — بعد از کاهشِ قیمت، پرداختهای تست بیش از کل میشود |
| 90 | `mgmt-cost-edit-window-lag.mjs` | **B** | BusinessError: ۲۰۰٬۰۰۰ ریال اضافهدریافت بعد از ویرایش. | گیتِ مصوبِ ممنوعیتِ اضافهدریافت بعد از ویرایشِ قیمت — همین الگو |
| 91 | `mgmt-cost-sale-edit.mjs` | **B** | BusinessError: ۲۰۰٬۰۰۰ ریال اضافهدریافت بعد از ویرایش. | گیتِ مصوبِ ممنوعیتِ اضافهدریافت بعد از ویرایشِ قیمت — همین الگو |
| 92 | `tl-4-6-old-methods-off.mjs` | **B** | BusinessError: این بکاپ ۱ فاکتور دارد که همین حالا در برنامه هست؛ ادغامش فروش را دوباره می‌شمارد (BackupService:803) | گیتِ مصوبِ حفاظتِ دوبارهشماریِ فروش هنگامِ ادغامِ بکاپ — تست باید از «جایگزینی کامل» استفاده کند یا سناریو را عوض کند |
| 93 | `acceptance-db-session47.mjs` | **C** | ✗ پنل فروش تکی بی تأیید مدیر برنامه نمی‌پذیرد (پیام جلسه ۵۲) → هیچ خطایی پرتاب نشد | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| 94 | `audit-s139-cash-input-handover-verify.mjs` | **C** | ✗ واریز بی‌نشست رد (پیام نشست باز) · دریافت false · انتظار true | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| 95 | `audit-s141-return-ipc-actor-verify.mjs` | **C** | ✗ بی‌نشست باز: برگشت رد با پیام «نشست باز» · دریافت false · انتظار true | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| 96 | `audit-s172-stale-observations-verify.mjs` | **C** | ✗ بی‌نشست باز: برگشت IPC با پیام فارسی «نشست باز» رد · دریافت false · انتظار true | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| 97 | `deep-e2e-discounted-invoice-credit-mixed-exchange-chain.mjs` | **C** | (آخرین خط: Discounted mixed-credit chain: FAIL_FINANCIAL_RECONCILIATION; reconciliation=3/9; legacy oracle mismatches=firstSurplusIsSourceCreditNotCas | اوراکلِ مالیِ تست با محاسبهٔ فعلیِ کد نمیخواند — بررسیِ انسانیِ ارقام |
| 98 | `deep-e2e-scenario2-return-resell-cd.mjs` | **C** | Error: Expected the direct negative C+D exchange to be rejected without mutation; error=; mutationFree=false | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| 99 | `deep-e2e-scenario3-e100-021-return-resell-b1.mjs` | **C** | AssertionError [ERR_ASSERTION]: The expected blocked direct exchange unexpectedly succeeded: {"returnId":2,"invoiceId":1,"receiptNo":1,"exchangeInvoic | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| 100 | `fix-s125-sales-product-variant-chunking.mjs` | **C** | ✗ lookup مستقیم با variantIds در SalesService باقی نمانده است · دریافت true · انتظار false | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| 101 | `fix-s181-merge-maintenance-bigint.mjs` | **C** | ✗ ternary بی‌اثر BigInt (src/main/services/cloud/messenger/messengerDb.ts:24) · دریافت 1 · انتظار 0 | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| 102 | `fix-s182-critical-three.mjs` | **C** | ✗ saleCreate از withSessionActor استفاده می‌کند · دریافت false · انتظار true | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| 103 | `fix-s182-high-priority.mjs` | **C** | ✗ کارت در ستون کارت می‌نشیند، نه کشو · دریافت false · انتظار true | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| 104 | `fix-s184-review-high.mjs` | **C** | ✗ و actor تجمیع از نشست main می‌آید · دریافت false · انتظار true | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| 105 | `fix-s186-review-high2.mjs` | **C** | ✗ نشستی که فروش دارد دوباره ساخته نمی‌شود · دریافت false · انتظار true | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| 106 | `fix-s188-review-186.mjs` | **C** | ✗ تعویض با بازپرداخت نقدی روی فاکتورِ اعتباری رد می‌شود — هیچ خطایی پرتاب نشد | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| 107 | `fix-s226-shell-modal-hotkeys.mjs` | **C** | ✗ هر handler ناوبری Shell قبل از nav وضعیت modal را در لحظه keydown چک می‌کند · دریافت [true,false,false] · انتظار [true,true,true] | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| 108 | `fix-s311-shift-overtime-continuity.mjs` | **C** | ✗ فروش دوباره SESSION_REQUIRED می‌شود — انتظار "SESSION_REQUIRED"، دریافت undefined | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| 109 | `fix-s316-return-credit-ux.mjs` | **C** | ✗ روش خالی در برگشت ساده، مسیر خودکارِ اعتبار و رمز مستقل سقف را می‌سازد · دریافت [false,false,true,true] · انتظار [true,true,true,true] | تست: مسیرِ خودکارِ اعتبار + رمزِ مستقلِ سقف باید ساخته شود؛ کدِ فعلی نمیسازد [false,false,true,true] |
| 110 | `fix-s79-cash-close-race.mjs` | **C** | ✗ گیت بستن دوباره داخل تراکنش قرار دارد · دریافت false · انتظار true | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| 111 | `fix-y12-sale-shift.mjs` | **C** | ✗ IPC.saleCreate با shiftId شیفت بسته ⇒ رد فارسی | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| 112 | `fix-y14-y16-exchange-pricing.mjs` | **C** | ✗ عوارض ۰ صریح برای کالای ۱۰٪ ⇒ رد — بدون رد پذیرفته شد | تست میخواهد «عوارضِ صفرِ صریح» رد شود؛ کدِ فعلی قبول میکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بررسیِ انسانی |
| 113 | `acceptance-db-session35.mjs` | **D** | ✗ متن سند صدور مبلغ و نوع را دارد → صدور اعتبار #1 (صادرشده توسط مدیریت) به مبلغ ۷٬۰۰۰٬۰۰۰ ریال · اعتبار تا ۱۴۰۵/۱۰/۱۶ · یک‌بارمصرف | اختلافِ رفتاری/مبلغی — B یا C بودنش بدونِ تاریخچهٔ تصمیمها قطعی نیست؛ بررسیِ انسانی |
| 114 | `acceptance-session14.mjs` | **D** | (آخرین خط: session 14 acceptance: 23 passed, 1 failed) | نیازمندِ بررسیِ انسانی — پیامِ خطا به تنهایی کافی نیست |
| 115 | `acceptance-session21.mjs` | **D** | (آخرین خط: Session 21: 24 PASS · 10 FAIL) | نیازمندِ بررسیِ انسانی — پیامِ خطا به تنهایی کافی نیست |
| 116 | `audit-a88-02-credit-payment-void.mjs` | **D** | ✗ اعتبار برگشت: usedAmount=۰، usedCount=۰، ACTIVE · دریافت [300000,1,"USED"] · انتظار [0,0,"ACTIVE"] | اختلافِ رفتاری/مبلغی — B یا C بودنش بدونِ تاریخچهٔ تصمیمها قطعی نیست؛ بررسیِ انسانی |
| 117 | `audit-s125-return-exchange-chunk-verify.mjs` | **D** | ✗ شناسه‌ی ناموجود: رد با پیام «کالاهای جایگزین» پیدا نشد · دریافت false · انتظار true | اختلافِ رفتاری/مبلغی — B یا C بودنش بدونِ تاریخچهٔ تصمیمها قطعی نیست؛ بررسیِ انسانی |
| 118 | `audit-s88-staff-report-e2e.mjs` | **D** | ✗ ریز تراکنش ب: یک مصرف اعتبار با کد SC88 · دریافت [[null,300000]] · انتظار [["SC88",300000]] | اختلافِ رفتاری/مبلغی — B یا C بودنش بدونِ تاریخچهٔ تصمیمها قطعی نیست؛ بررسیِ انسانی |
| 119 | `credit-reminder-quota.mjs` | **D** | ✗ کد اعتبار در متن پیام است · فروشگاه: مشتری عزیز، اعتبار خرید ۴٬۰۰۰٬۰۰۰ ریالی شما با کد [ · دریافت false · انتظار true | اختلافِ رفتاری/مبلغی — B یا C بودنش بدونِ تاریخچهٔ تصمیمها قطعی نیست؛ بررسیِ انسانی |
| 120 | `deep-e2e-discount-policy-round2-20.mjs` | **D** | AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value: | نیازمندِ بررسیِ انسانی — پیامِ خطا به تنهایی کافی نیست |
| 121 | `deep-e2e-exchange-reject-return-resell-b1.mjs` | **D** | (آخرین خط: reject -> return -> POS resale: PASS=0/4; MISMATCH=0; HARNESS_ERROR=4) | HARNESS_ERROR=4 بدون هیچ پیامِ خطا در لاگ — علت نامشخص؛ اجرای مستقل با debug لازم است |
| 122 | `deep-e2e-scenario4-e100-030-no-discount.mjs` | **D** | AssertionError [ERR_ASSERTION]: Expected values to be strictly equal: | اختلافِ رفتاری/مبلغی — B یا C بودنش بدونِ تاریخچهٔ تصمیمها قطعی نیست؛ بررسیِ انسانی |
| 123 | `deep-e2e-scenario4-e100-030-one-visit-consolidated.mjs` | **D** | AssertionError [ERR_ASSERTION]: one-visit consolidated checks: {"originalInvoiceNoDiscount1m":true,"oneExchangeReturnsAllFour1m":true,"replacementsB1C | نیازمندِ بررسیِ انسانی — پیامِ خطا به تنهایی کافی نیست |
| 124 | `deep-e2e-seller-invoice-discount-multi-item-higher-price-exchange.mjs` | **D** | (آخرین خط: (Use `node --trace-warnings ...` to show where the warning was created)) | نیازمندِ بررسیِ انسانی — پیامِ خطا به تنهایی کافی نیست |
| 125 | `fix-financial-exchange-chain-20-22-27-15.mjs` | **D** | AssertionError [ERR_ASSERTION]: 27M -> 15M: source/movement bridge closes without double counting | نیازمندِ بررسیِ انسانی — پیامِ خطا به تنهایی کافی نیست |
| 126 | `fix-s106-report-pagination-followups.mjs` | **D** | ✗ فاکتورهای دفتر count واقعی دارند | اختلافِ رفتاری/مبلغی — B یا C بودنش بدونِ تاریخچهٔ تصمیمها قطعی نیست؛ بررسیِ انسانی |
| 127 | `fix-s117-staff-card-transfer-canceled.mjs` | **D** | ✗ کارمند ۲: فقط لغوشده ⇒ تعهد صفر · دریافت undefined · انتظار 0 | اختلافِ رفتاری/مبلغی — B یا C بودنش بدونِ تاریخچهٔ تصمیمها قطعی نیست؛ بررسیِ انسانی |
| 128 | `fix-s128-report-output-filter-lock.mjs` | **D** | ✗ تغییر مبنای تاریخ چک گزارش را تازه می‌کند | اختلافِ رفتاری/مبلغی — B یا C بودنش بدونِ تاریخچهٔ تصمیمها قطعی نیست؛ بررسیِ انسانی |
| 129 | `fix-s150b-party-credit-integer-validation.mjs` | **D** | ✗ انقضا حدود ۳۰ روز بعد (30.11) | نیازمندِ بررسیِ انسانی — پیامِ خطا به تنهایی کافی نیست |
| 130 | `fix-s181-bigint-migration.mjs` | **D** | ✗ هر ۸۳ ستون پول به BIGINT رفته‌اند · دریافت 83 · انتظار 89 | تست: 89 ستونِ پول باید BIGINT شود · کدِ فعلی: 83 — یا 6 ستونِ جدید مهاجرت را ندیدهاند یا عددِ تست کهنه است |
| 131 | `fix-s332-sales-credit-response-redaction.mjs` | **D** | AssertionError [ERR_ASSERTION]: ثبت فروش اعتبار مصرفی و باقی‌مانده را امن shape می‌کند | نیازمندِ بررسیِ انسانی — پیامِ خطا به تنهایی کافی نیست |
| 132 | `fix-s359-legacy-shift-plan-review.mjs` | **D** | ✗ Shift Settings انتقال را فقط‌خواندنی و بدون تبدیل خودکار نشان می‌دهد — دریافت false، انتظار true | نیازمندِ بررسیِ انسانی — پیامِ خطا به تنهایی کافی نیست |
| 133 | `fix-s56-reports.mjs` | **D** | ✗ بازپرداخت نقدی تعویض — انتظار 600000، دریافت 0 | نیازمندِ بررسیِ انسانی — پیامِ خطا به تنهایی کافی نیست |
| 134 | `fix-s91-report-filter-propagation.mjs` | **D** | ✗ بعد: مشتری روی فاکتور وابسته اعمال می‌شود · دریافت false · انتظار true | اختلافِ رفتاری/مبلغی — B یا C بودنش بدونِ تاریخچهٔ تصمیمها قطعی نیست؛ بررسیِ انسانی |
| 135 | `fix-zip-audit-high-08-merge-financial-ledgers.mjs` | **D** | Error: به‌روزرسانی ساختار دیتابیس در مرحله‌ی «20271004100000_money_fields_to_bigint» ناموفق بود و ناتمام ماند. | مهاجرتِ money_fields_to_bigint در دیتابیسِ تست ناتمام ماند — باگِ مهاجرت یا وضعیتِ دیتابیس؟ بررسیِ انسانی |
| 136 | `mgmt-replacement-asof-lock.mjs` | **D** | ✗ سود واقعی ۱م و سود جایگزینی ۲م — هر دو با قفلِ روزِ خودشان — انتظار [1000000,2000000]، دریافت [3000000,4000000] | اختلافِ رفتاری/مبلغی — B یا C بودنش بدونِ تاریخچهٔ تصمیمها قطعی نیست؛ بررسیِ انسانی |
| 137 | `mgmt-sensitive-cost-read-gates.mjs` | **D** | ✗ فهرست عمومی کالا با قفل روشن همچنان قابل خواندن است — انتظار true، دریافت false | اختلافِ رفتاری/مبلغی — B یا C بودنش بدونِ تاریخچهٔ تصمیمها قطعی نیست؛ بررسیِ انسانی |
| 138 | `sms-wiring.mjs` | **D** | ✗ و هم نشست بازِ کارمند را (قرارداد نشست ۱۸۲ دست‌نخورده) | نیازمندِ بررسیِ انسانی — پیامِ خطا به تنهایی کافی نیست |
| 139 | `stock-source-display-session53.mjs` | **D** | ✗ قرارداد تازه در ReceiptData → پیدا نشد: stockSource?: ReceiptStockSource \| null | نیازمندِ بررسیِ انسانی — پیامِ خطا به تنهایی کافی نیست |
| 140 | `stock-source-pos-session52.mjs` | **D** | ✗ تأیید *بیرونِ* تراکنش است (الگوی جلسه ۴۰ · SQLite تک‌نویسنده) | نیازمندِ بررسیِ انسانی — پیامِ خطا به تنهایی کافی نیست |

## یادداشتهای ویژه (گروهی)

1. **۱۲ فایلِ `constraint failed: Payment.invoiceId, Payment.seq`** (دسته B): فیکسچرِ تست چند Payment روی یک فاکتور میزند و `seq` تکراری میخورد. **حل در تست/harness** — به `Payment.seq` در schema دست نزن.
2. **۱۱ فایلِ custody/تحویل** (دسته B): همه با «مجموعِ کورِ کشو و کارت‌خوان الزامی» میخورند — تستها قبلِ این گیتِ مصوب نوشته شدهاند.
3. **`fix-s181-bigint-migration` + `fix-zip-audit-…money_fields_to_bigint`** (دسته D): تست میگوید ۸۹ ستونِ پول باید BIGINT شود؛ الان ۸۳ است و مهاجرتِ `20271004100000` ناتمام میماند. **ممکن است واقعی باشد** — بررسیِ انسانیِ جداگانه بخواه؛ بدونِ تأیید دست نزن.
4. **`acceptance-session14`** (دسته D): meta-test است — خودش سبز است ولی چکِ ۲۴ («session-13 هنوز سبز است») شکسته؛ ریشه در `session-13`.
5. **`deep-e2e-exchange-reject-return-resell-b1`** (دسته D): `HARNESS_ERROR=4` بدونِ هیچ پیامِ خطا در لاگ — اجرای مستقل با debug لازم است.

## چگونه این سند بهروز میشود؟

- هر وقت یکی از این ۱۴۰ تست با **بهروزرسانیِ تست** سبز شد، ردیفش را از جدول حذف یا ✅ بزن و تاریخ را بنویس.
- این سند **خودش هرگز با کدِ محصول بهروز نمیشود** — فقط با تأیید مالک و فقط در بخشِ تستها.
- شواهدِ پایهبودن: `DECISIONS.md` → **TL-D66** · دفتر: `docs/OWNER-DEVICE-TESTS.md` → ردیف **۴-۱۵۸**.
