# ۱۴۰ شکستِ پایه — راهنمایِ الزامی برای ایجنتهای بعدی

> **تاریخِ ثبت:** ۲۰۲۶-۱۲-۰۷ · **بهروزرسانیِ نهایی (قطعیِ B/C):** ۲۰۲۶-۱۲-۰۷ · **شاخه:** `arena/f47fc824-mahak-klad`
> **منبع:** رگرسیونِ کاملِ ۹۵۳ فایل با `tools/run-regression.sh` + بررسیِ تکتکِ سورس/لاگ/پروب (خروجیِ خام: `/tmp/regression-fix158.txt`)

## ⛔ دستورِ الزامیِ مالک — قبل از هر کاری بخوان

> **«به هیچ عنوان نمیخواهم کدی تغییر کند.»**
>
> برایِ **این ۱۴۰ مورد**، هیچ ایجنتی — حال یا آینده — **نباید کدِ محصول (`src/`) را تغییر دهد**،
> **مگر اینکه مالک صریحاً بگوید** (دستهٔ C زیر کاندیدِ تغییرِ کد است ولی بدونِ دستورِ صریح دست نمیزنی).
> تنها راهِ برطرفکردنِ عادیِ این شکستها **بهروزرسانیِ خودِ تستها** است.
>
> **چرا؟** همین ۱۴۰ فایل بدونِ هیچ تغییری در کد هم شکست میخورند — فهرستِ شکستها با اصلاحِ
> `returnCreditPolicy` و بدونِ آن **دقیقاً یکسان** بود (شواهد: `DECISIONS.md` → TL-D66).

## 🔖 شکستِ شناخته‌شدهٔ مالک — برگشت B1 در زنجیرهٔ تخفیف (تعلیقِ بررسی)

> **ثبت:** ۲۰۲۶-۱۲-۲۹ · **شاخه:** `arena/f47fc824-mahak-klad` · **پایهٔ کد:** `2938bb4`
> **وضعیت:** مالک از این شکست آگاه است. **فعلاً بررسی و تغییر کد متوقف است.** ایجنت‌های بعدی فقط باید در صورت لزوم به مالک یادآوری کنند؛ کدِ `src/` را برای این مورد تغییر ندهند و بررسی عمیق را از نو شروع نکنند.

- **آزمون:** `tests/audit-fixes/deep-e2e-discounted-invoice-credit-mixed-exchange-chain.mjs` (نتیجه: `FAIL_FINANCIAL_RECONCILIATION`، ۳ از ۹).
- **پدیده:** پس از تعویض A→A1 و برگشت A1، برگشت B1 (تعویض B→B1) با پیام «برگشت قبلی #1 به مصرف اعتبار #1 اشاره دارد که در زنجیرهٔ مالی فعلی پیدا نشد» رد می‌شود و هیچ تغییری ثبت نمی‌شود.
- **حالت‌های تست‌شده** (همه با گزینهٔ انتقال تخفیف «خیر»، فاکتور A و B هر کدام ۱۰٬۰۰۰٬۰۰۰، تخفیف ۲٬۰۰۰٬۰۰۰):
  - تعویض A، تعویض B، برگشت A1، برگشت B1 ← **B1 رد می‌شود**.
  - تعویض A، تعویض B، برگشت B1 (بدون برگشت A1) ← پذیرفته.
  - تعویض A، تعویض B، برگشت B1، برگشت A1 ← هر دو پذیرفته.
  - تعویض A، برگشت A1، **تعویض B** ← **خود تعویض B رد می‌شود** (همان پیام). این مهم‌ترین نکته است: اثر فقط روی برگشت نیست.
  - یک تعویض برای A+B به A1+B1، سپس یک برگشت ← پذیرفته (۱۸٬۰۰۰٬۰۰۰؛ نقد ۱۶٬۰۰۰٬۰۰۰؛ بارکد ۲٬۰۰۰٬۰۰۰ برگشت).
- **الگو:** شکست وقتی رخ می‌دهد که برگشت A1 قبل از یک عملیات بعدی روی همان فاکتور انجام شده باشد. تعداد مراحل علت نیست.
- **تشخیص احتمالی (تأییدنشده):** مبلغ ۱٬۵۰۰٬۰۰۰ که به A1 رفته، در بازسازی منابع مالی دو بار کم می‌شود.
- **یادآوری:** متن `reports/deep-e2e-discounted-invoice-credit-mixed-exchange-chain.md` هنوز می‌گوید «B1 پذیرفته شد» که نادرست است. اصلاح آن و هر تغییر دیگر در آزمون یا کد فقط با تصمیم مالک انجام شود.

## خلاصهٔ اعداد (نهایی)

| دسته | تعداد | یک خط معنی |
|---|---|---|
| **A — خطای محیطیِ Arena** | **29** | متغیرِ `MAHAK_*` ندارد / چاپگر نیست / remote ویندوز میخواهد / playwright نصب نیست / timeout — **کاری نکن** |
| **B — تستِ قدیمی** | **83** | تست با قاعدهٔ مصوبِ فعلی نمیخواند — **فقط تست را بهروز کن** (کد را به رفتارِ کهنه برنگردان) |
| **C — کدِ فعلی (کاندیدِ اصلاحِ کد — فقط با دستورِ مالک)** | **28** | شکاف/مغایرتِ واقعی در کد پیدا شد — **گزارش بده و صبر کن** |
| **D — مرزی** | **۰** | (در بهروزرسانیِ ۲۰۲۶-۱۲-۰۷ هر ۲۸ موردِ مرزی قطعی شد: **۲۰ تا B · ۸ تا C**) |
| **جمع** | **140** | |

## راهنمای اقدام

- **A:** هیچ فایلی را عوض نکن — در محیطِ دارایِ `MAHAK_*` / چاپگر / ویندوز اجرا شود.
- **B:** **فقط فایلِ تست** را با قاعدهٔ فعلی هماهنگ کن — الگوی هر مورد در ستونِ «توضیح/شاهد» آمده.
- **C:** دست نزن. اگر مالک اصلاحِ کد را خواست، اول `DECISIONS.md` ثبت کن، بعد اقدام کن. فهرستِ Cها در انتهای سند است.

## جدولِ کامل (۱۴۰ فایل — با شاهد)

| # | فایل | دسته | پیامِ خطا (اولین) | توضیح / شاهد / اقدام |
|---|---|---|---|---|
| 1 | `_run-all-s215.mjs` | **A** | ✗ [2/762] tests/audit-fixes/deep-e2e-100-credit-exchange-chains.mjs 90000ms | متایِ runner — به سقفِ 1200 ثانیه میخورد |
| 2 | `audit-s123-allocation-print-chunk-verify.mjs` | **A** | ✗ رسید فروش: قلم آخر نام کالا دارد (از chunk دوم) · دریافت false · انتظار true | نیازمندِ چاپگر/پنجرهٔ چاپ در محیطِ گرافیکی |
| 3 | `deep-e2e-discount-return-store-credit-chain.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_DISCOUNT_CREDIT_CHAIN must be SINGLE or MULTI | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 4 | `deep-e2e-discounted-cheaper-exchange-refund.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_CHEAPER_EXCHANGE_CASE must be one of: SINGLE-800-CASH, SINGLE-900-CASH, SINGLE-700-CASH, MULTI-800-CAS | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 5 | `deep-e2e-global-price-adjustment-exchange-behavior.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_GLOBAL_EXCHANGE_CASE must be one of: active-fixed-9m, active-fixed-10m, active-fixed-11m, reverted-fix | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 6 | `deep-e2e-invoice-discount-partial-return-and-exchange.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_INVOICE_DISCOUNT_EXCHANGE_CASE must be one of DIRECT-RETURN, UI-EQUAL, AUTO-EQUAL, UI-LOW, AUTO-LOW, U | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
| 7 | `deep-e2e-invoice-vs-item-discount-exchange.mjs` | **A** | AssertionError [ERR_ASSERTION]: MAHAK_INVOICE_ITEM_DISCOUNT_CASE must be one of: PRICE-ADJUST-ALL-100, INVOICE-PERCENT-100-LINES, LINE-PERCE | متغیرِ محیطیِ MAHAK_* در این محیط تنظیم نشده |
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
| 22 | `fix-s222-print-phase5-raw.mjs` | **A** | ✗ شش مسیر رسید (با صورت‌حساب بدهکار ۴-۸۷ و سند اعتبار «مثل فاکتور»، ۴-۹۳) از router رد می‌شوند و دو مسیر فاز ۶ دست‌نخورده‌اند · دریافت [7,2] | نیازمندِ چاپگر/پنجرهٔ چاپ در محیطِ گرافیکی |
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
| 33 | `acceptance-session14.mjs` | **B** | (آخرین خط: session 14 acceptance: 23 passed, 1 failed) | meta: ریشه در session13 — calculateReturnTotals به refundMethod/refundAmount نیاز دارد (نگاشتِ واحد)؛ ورودیِ تست کهنه (0 !== 2000000) |
| 34 | `acceptance-session25.mjs` | **B** | ERR_MODULE_NOT_FOUND: Cannot find module /tmp/acc-s25-ui-.../money | فیکسچرِ تست خراب: ماژولِ money در /tmp پیدا نشد — خودِ تست اصلاح شود |
| 35 | `audit-a108-01-bridge-drill-sources.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 36 | `audit-a112-01-ledger-drawer-cash.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 37 | `audit-a72-01-shift-number-consistency.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 38 | `audit-a77-01-repeat-close-confirmable.mjs` | **B** | BusinessError: فقط کارمندِ ثبت‌شده برای همان نشست مجاز است. | گیتِ مصوبِ «فقط کارمندِ همان نشستِ باز» — تست با actorِ غلط بستن میزند |
| 39 | `audit-a88-02-credit-payment-void.mjs` | **B** | ✗ اعتبار برگشت: usedAmount=۰، usedCount=۰، ACTIVE · دریافت [300000,1,"USED"] · انتظار [0,0,"ACTIVE"] | طراحیِ جدید: USED پایانی + بارکدِ جانشین (StoreCreditService:1749 کامنت USED is terminal)؛ تست انتظارِ احیایِ قدیمی [0,0,ACTIVE] دارد |
| 40 | `audit-s122-invalid-invoice-scope.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 41 | `audit-s125-return-exchange-chunk-verify.mjs` | **B** | ✗ شناسه‌ی ناموجود: رد با پیام «کالاهای جایگزین» پیدا نشد · دریافت false · انتظار true | cascade از گیتِ صریحِ روشِ بازپرداخت — پارامتر اضافه شود؛ بقیهٔ خطاها secondary |
| 42 | `audit-s128-archive-gate-ipc-verify.mjs` | **B** | ✗ با رمز مدیر: اجرا شد · دریافت "پنجرهٔ درخواست معتبر نیست؛ عملیات انجام نشد." · انتظار true | قراردادِ جدیدِ IPC: درخواست باید از پنجرهٔ معتبر بیاید — تست باید موکِ پنجره را با قراردادِ جدید بدهد |
| 43 | `audit-s135-shift-purge-scope.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 44 | `audit-s140-session-actor-verify.mjs` | **B** | ✗ اولین نشست بی‌نشست قبلی باز شد · دریافت "پنجرهٔ درخواست معتبر نیست؛ عملیات انجام نشد." · انتظار true | قراردادِ جدیدِ IPC: درخواست باید از پنجرهٔ معتبر بیاید — تست باید موکِ پنجره را با قراردادِ جدید بدهد |
| 45 | `audit-s142-credit-method-gate.mjs` | **B** | BusinessError: ۲۰۰٬۰۰۰ ریال بیشتر است؛ اضافهپرداخت مجاز نیست. | گیتِ مصوبِ ممنوعیتِ اضافهدریافت (۲۰۰هزار) — مبلغِ ورودیِ تست از بدهی بیشتر است |
| 46 | `audit-s145-inventory-purge-verify.mjs` | **B** | BusinessError: برای کاهش دستی موجودی، علت را صریح انتخاب کنید. | گیتِ مصوبِ «علتِ صریحِ کاهشِ موجودی» — تست باید علت را صریح بفرستد |
| 47 | `audit-s88-staff-report-e2e.mjs` | **B** | ✗ ریز تراکنش ب: یک مصرف اعتبار با کد SC88 · دریافت [[null,300000]] · انتظار [["SC88",300000]] | select عمداً code ندارد + کامنت: «شناسهٔ ردیف مصرف برای ردیابی است، نه بارکد اعتبار» — تست انتظارِ کد دارد |
| 48 | `credit-reminder-quota.mjs` | **B** | ✗ کد اعتبار در متن پیام است · فروشگاه: مشتری عزیز، اعتبار خرید ۴٬۰۰۰٬۰۰۰ ریالی شما با کد [ · دریافت false · انتظار true | پروب اثبات: متنِ واقعی «…با کد [کد اعتبار پنهان است]…» — redactCreditCodeText عمدی (StoreCreditService:2921) |
| 49 | `deep-e2e-discount-policy-80-scenario-03-10-matrix.mjs` | **B** | AssertionError [ERR_ASSERTION]: case  not present in S03 | جدولِ cases/سناریوها با دادهٔ فعلیِ تست نمیخواند — جدول یا شناسهها بهروز شود |
| 50 | `deep-e2e-discount-policy-80-scenario-11-20-credit-matrix.mjs` | **B** | AssertionError [ERR_ASSERTION]: unknown S11 case | جدولِ cases/سناریوها با دادهٔ فعلیِ تست نمیخواند — جدول یا شناسهها بهروز شود |
| 51 | `deep-e2e-discount-policy-round10-200.mjs` | **B** | "detail": "BusinessError: برای دریافت مابه‌التفاوت، روش پرداخت فعال را صریح انتخاب کنید؛ هیچ روش پیش‌فرضی انتخاب نمی‌شود.\n    at file:///ho | گیتهای مصوبِ «انتخابِ صریح» (روشِ بازپرداخت/انتقالِ تخفیف/علتِ کاهش) — تست باید آن گزینه را صریح بفرستد |
| 52 | `deep-e2e-discount-policy-round2-20.mjs` | **B** | AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value: | سناریو04: انتقال150هزار یعنی effectiveDiff=0 (800k−950k+150k) — صفر درست است؛ assert >0 کهنه است |
| 53 | `deep-e2e-discount-policy-round4-20.mjs` | **B** | "detail": "BusinessError: برای دریافت مابه‌التفاوت، روش پرداخت فعال را صریح انتخاب کنید؛ هیچ روش پیش‌فرضی انتخاب نمی‌شود.\n    at file:///ho | گیتهای مصوبِ «انتخابِ صریح» (روشِ بازپرداخت/انتقالِ تخفیف/علتِ کاهش) — تست باید آن گزینه را صریح بفرستد |
| 54 | `deep-e2e-discount-policy-round5-20.mjs` | **B** | AssertionError [ERR_ASSERTION]: The input did not match the regular expression /فروشنده روش را انتخاب نکرده/. Input: | متنِ پیام/regex عوض شده — الگوی assert در تست به متنِ فعلی بهروز شود |
| 55 | `deep-e2e-discount-policy-round6-20.mjs` | **B** | AssertionError [ERR_ASSERTION]: The input did not match the regular expression /فروشنده روش را انتخاب نکرده/. Input: | متنِ پیام/regex عوض شده — الگوی assert در تست به متنِ فعلی بهروز شود |
| 56 | `deep-e2e-discount-policy-round7-20.mjs` | **B** | AssertionError [ERR_ASSERTION]: The input did not match the regular expression /فروشنده روش را انتخاب نکرده/. Input: | متنِ پیام/regex عوض شده — الگوی assert در تست به متنِ فعلی بهروز شود |
| 57 | `deep-e2e-discount-policy-round8-20.mjs` | **B** | AssertionError [ERR_ASSERTION]: The input did not match the regular expression /فروشنده روش را انتخاب نکرده/. Input: | متنِ پیام/regex عوض شده — الگوی assert در تست به متنِ فعلی بهروز شود |
| 58 | `deep-e2e-discount-policy-round9-40.mjs` | **B** | "detail": "BusinessError: برای دریافت مابه‌التفاوت، روش پرداخت فعال را صریح انتخاب کنید؛ هیچ روش پیش‌فرضی انتخاب نمی‌شود.\n    at file:///ho | گیتهای مصوبِ «انتخابِ صریح» (روشِ بازپرداخت/انتقالِ تخفیف/علتِ کاهش) — تست باید آن گزینه را صریح بفرستد |
| 59 | `deep-e2e-discounted-invoice-exchange-chain.mjs` | **B** | BusinessError: پیش از ثبت تعویض، گزینهٔ انتقال تخفیف تاریخی را صریح انتخاب کنید. | گیتِ مصوبِ «انتخابِ صریحِ انتقالِ تخفیفِ تاریخی» — تست باید آن گزینه را صریح بفرستد |
| 60 | `deep-e2e-scenario4-e100-030-invoice-discount.mjs` | **B** | (آخرین خط: Node.js v22.22.3) | گیتِ مصوبِ «انتخابِ صریحِ انتقالِ تخفیف» — تست باید گزینه را صریح بفرستد |
| 61 | `deep-e2e-scenario4-e100-030-no-discount.mjs` | **B** | AssertionError [ERR_ASSERTION]: Expected values to be strictly equal: | ۲ ردیفِ CreditReturnAllocation از دفترِ مصرفِ سهم (exchange-consume-credit در SalesService:9669) — طراحیِ عمدی؛ تست انتظارِ صفر دارد |
| 62 | `deep-e2e-scenario4-e100-030-one-visit-consolidated.mjs` | **B** | AssertionError [ERR_ASSERTION]: one-visit consolidated checks: {"originalInvoiceNoDiscount1m":true,"oneExchangeReturnsAllFour1m":true,"repla | ردیفهای allocation روی فاکتورِ فرزند ثبت میشوند (SalesService:5908 با invoice=child)؛ تست ریشه را query میکند — sourceCreditRestored=200k درست است |
| 63 | `deep-e2e-seller-invoice-discount-multi-item-higher-price-exchange.mjs` | **B** | (آخرین خط: (Use `node --trace-warnings ...` to show where the warning was created)) | اجرای مستقل: BusinessError «گزینهٔ انتقال تخفیف تاریخی را صریح انتخاب کنید» — گیتِ مصوبِ فعلی |
| 64 | `fix-s106-report-pagination-followups.mjs` | **B** | ✗ فاکتورهای دفتر count واقعی دارند | count واقعی هست (SalesLedger.ts:232 saleInvoice.count({ where: saleInvoiceWhere }))؛ regex شکلِ shorthand میخواست |
| 65 | `fix-s112-cash-effect-drawer-only.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 66 | `fix-s117-staff-card-transfer-canceled.mjs` | **B** | ✗ کارمند ۲: فقط لغوشده ⇒ تعهد صفر · دریافت undefined · انتظار 0 | queryِ برگشت invoice: STAFF_INVOICE_STATUS_GATE دارد — برگشتهای بدونِ فاکتورِ فیکسچر رد میشوند؛ فیکسچر باید فاکتور بدهد |
| 67 | `fix-s128-report-output-filter-lock.mjs` | **B** | ✗ تغییر مبنای تاریخ چک گزارش را تازه می‌کند | deps واقعی [tab, filters, …, chequeDateMode, …] در SalesReports.tsx:870 هست؛ regex کهنه |
| 68 | `fix-s144-inventory-product-integer-validation.mjs` | **B** | ✗ اصلاح موجودی به ۵ — خطای نامنتظره: برای کاهش دستی موجودی، علت را صریح انتخاب کنید: «خرابی/کسری» (زیان موجودی) یا «اصلاح اشتباه» (بدون زیان | گیتهای مصوبِ «انتخابِ صریح» (روشِ بازپرداخت/انتقالِ تخفیف/علتِ کاهش) — تست باید آن گزینه را صریح بفرستد |
| 69 | `fix-s145-product-stock-gate.mjs` | **B** | ✗ adjustStock بدون رمز — پیام نامنتظره: برای کاهش دستی موجودی، علت را صریح انتخاب کنید: «خرابی/کسری» (زیان موجودی) یا «اصلاح اشتباه» (بدون ز | گیتهای مصوبِ «انتخابِ صریح» (روشِ بازپرداخت/انتقالِ تخفیف/علتِ کاهش) — تست باید آن گزینه را صریح بفرستد |
| 70 | `fix-s147b-secondary-to-store-gate.mjs` | **B** | ✗ IPC.secondaryStockToStore بی‌رمز — پیام نامنتظره: پنجرهٔ درخواست معتبر نیست؛ عملیات انجام نشد. | قراردادِ جدیدِ IPC: درخواست باید از پنجرهٔ معتبر بیاید — تست باید موکِ پنجره را با قراردادِ جدید بدهد |
| 71 | `fix-s150-price-adjust-rule-gate.mjs` | **B** | ✗ IPC.priceAdjustApply بی‌رمز — پیام نامنتظره: پنجرهٔ درخواست معتبر نیست؛ عملیات انجام نشد. | قراردادِ جدیدِ IPC: درخواست باید از پنجرهٔ معتبر بیاید — تست باید موکِ پنجره را با قراردادِ جدید بدهد |
| 72 | `fix-s150b-party-credit-integer-validation.mjs` | **B** | ✗ انقضا حدود ۳۰ روز بعد (30.11) | tehranEndOfDayAfter(now,30) عمدی — انقضا پایانِ روزِ تهران (30.11 روز)؛ tolerance کهنه |
| 73 | `fix-s166-stocktake-dismiss-gate.mjs` | **B** | ✗ پیش‌شرط: امروز موعد انبارگردانی است — انتظار true، دریافت undefined | پیش‌شرطِ setup در تست برآورده نمیشود — setupِ تست اصلاح شود |
| 74 | `fix-s168-pos-stale-sale-toggles.mjs` | **B** | ✗ پیش‌شرط: تنظیمات مدیر ذخیره شد — انتظار true، دریافت false | پیش‌شرطِ setup در تست برآورده نمیشود — setupِ تست اصلاح شود |
| 75 | `fix-s168-settings-stale-pos-toggles.mjs` | **B** | ✗ POS: خاموش‌کردن چاپ با رمز پنل — پنجرهٔ درخواست معتبر نیست؛ عملیات انجام نشد. | قراردادِ جدیدِ IPC: درخواست باید از پنجرهٔ معتبر بیاید — تست باید موکِ پنجره را با قراردادِ جدید بدهد |
| 76 | `fix-s169-variant-code-keep.mjs` | **B** | ✗ ذخیره‌ی فرم — پنجرهٔ درخواست معتبر نیست؛ عملیات انجام نشد. | قراردادِ جدیدِ IPC: درخواست باید از پنجرهٔ معتبر بیاید — تست باید موکِ پنجره را با قراردادِ جدید بدهد |
| 77 | `fix-s171-cancelled-status-statements.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 78 | `fix-s173-ledger-prior-credit-count.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 79 | `fix-s173-payment-drill-in-chunk.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 80 | `fix-s179-fraud-actor-duplicate-cheque.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 81 | `fix-s189-return-overpay-flow.mjs` | **B** | ✗ فروش الف ۹۰۰k از ۱M — این فروش ۱۰۰٬۰۰۰ ریال بدهی می‌سازد؛ نام، نام خانوادگی و شماره تلفن بدهکار الزامی است. هیچ فاکتور، بدهی یا حرکتی ثبت  | گیتِ مصوبِ «بدهکار الزامی» — تست باید فروشِ نسیه را با نام/نام_خانوادگی/تلفنِ بدهکار بسازد |
| 82 | `fix-s191-audit-report.mjs` | **B** | BusinessError: بدهکار الزامی است. هیچ فاکتور ثبت نشد. | گیتِ مصوبِ «بدهکار الزامی» — تست باید فروشِ نسیه را با بدهکار بسازد |
| 83 | `fix-s205-voided-payment-hides-overpay.mjs` | **B** | BusinessError: مبلغ دریافتی ۳۰۰ ریال بیشتر است؛ اضافهپرداخت مجاز نیست. | گیتِ مصوبِ ممنوعیتِ اضافهدریافت (۳۰۰ریال) — سناریوی تست ناخواسته اضافهدریافت میسازد |
| 84 | `fix-s331-credit-standard-command-redaction.mjs` | **B** | AssertionError [ERR_ASSERTION]: The input did not match the regular expression /async preview[\s\S]{0,1000}credit: shapeStoreCreditSafe/. In | متنِ پیام/regex عوض شده — الگوی assert در تست به متنِ فعلی بهروز شود |
| 85 | `fix-s332-sales-credit-response-redaction.mjs` | **B** | AssertionError [ERR_ASSERTION]: ثبت فروش اعتبار مصرفی و باقی‌مانده را امن shape می‌کند | shapeStoreCreditSafe در SalesService:6846 هست؛ regex شکلِ کهنه |
| 86 | `fix-s337-split-credit-feature-flag.mjs` | **B** | AssertionError [ERR_ASSERTION]: The input did not match the regular expression /پرداخت ترکیبی اعتبار خرید.*خاموش/. Input: | متنِ پیام/regex عوض شده — الگوی assert در تست به متنِ فعلی بهروز شود |
| 87 | `fix-s346-custody-foundation.mjs` | **B** | BusinessError: برای تحویل جدید، مجموع کورِ کشو و کارت‌خوان الزامی است. | گیتِ مصوبِ «مجموعِ کورِ شمارش الزامی» — تست هنگامِ تحویل، مجموع نمیدهد |
| 88 | `fix-s359-legacy-shift-plan-review.mjs` | **B** | ✗ Shift Settings انتقال را فقط‌خواندنی و بدون تبدیل خودکار نشان می‌دهد — دریافت false، انتظار true | قابلیت هست (Settings.tsx:4922 «فقط قابل بازبینی‌اند»)؛ برچسبهای exactِ تست عوض شده |
| 89 | `fix-s363-pending-handover-recount.mjs` | **B** | BusinessError: برای تحویل جدید، مجموع کورِ کشو و کارت‌خوان الزامی است. | گیتِ مصوبِ «مجموعِ کورِ شمارش الزامی» — تست هنگامِ تحویل، مجموع نمیدهد |
| 90 | `fix-s364-shift-change-boundary-handover.mjs` | **B** | BusinessError: برای تحویل جدید، مجموع کورِ کشو و کارت‌خوان الزامی است. | گیتِ مصوبِ «مجموعِ کورِ شمارش الزامی» — تست هنگامِ تحویل، مجموع نمیدهد |
| 91 | `fix-s366-single-shift-canonical-assignment.mjs` | **B** | BusinessError: برای تحویل جدید، مجموع کورِ کشو و کارت‌خوان الزامی است. | گیتِ مصوبِ «مجموعِ کورِ شمارش الزامی» — تست هنگامِ تحویل، مجموع نمیدهد |
| 92 | `fix-s367-terminated-staff-custody-guard.mjs` | **B** | BusinessError: برای تحویل جدید، مجموع کورِ کشو و کارت‌خوان الزامی است. | گیتِ مصوبِ «مجموعِ کورِ شمارش الزامی» — تست هنگامِ تحویل، مجموع نمیدهد |
| 93 | `fix-s375-handover-discrepancy-accountability.mjs` | **B** | BusinessError: برای تحویل جدید، مجموع کورِ کشو و کارت‌خوان الزامی است. | گیتِ مصوبِ «مجموعِ کورِ شمارش الزامی» — تست هنگامِ تحویل، مجموع نمیدهد |
| 94 | `fix-s377-emergency-cover-accountability.mjs` | **B** | ✗ دلیل کوتاه حتی با PIN کارمند فعال رد می‌شود — دریافت "CUSTODY_AGGREGATE_COUNT_REQUIRED"، انتظار "EMERGENCY_REASON_REQUIRED" | گیتِ مصوبِ CUSTODY_AGGREGATE_COUNT_REQUIRED — تست مجموعِ کور نمیدهد |
| 95 | `fix-s378-master-override-accountability.mjs` | **B** | ✗ دلیل کوتاه Master Override پذیرفته نمی‌شود — دریافت "CUSTODY_AGGREGATE_COUNT_REQUIRED"، انتظار "MASTER_OVERRIDE_REASON_REQUIRED" | گیتِ مصوبِ CUSTODY_AGGREGATE_COUNT_REQUIRED — تست مجموعِ کور نمیدهد |
| 96 | `fix-s381-custody-no-implicit-owner-and-expected-gate.mjs` | **B** | ✗ expectedCash بدون مسئول فعال خوانده نمی‌شود — دریافت "CUSTODY_EXPECTED_HIDDEN"، انتظار "CUSTODY_EXPECTED_AUTH_REQUIRED" | گیتِ مصوبِ CUSTODY_EXPECTED_HIDDEN — بدونِ مسئولِ فعال، مبلغِ انتظار پنهان است؛ تست باید مسئول بدهد |
| 97 | `fix-s382-custody-segment-schedule-snapshot.mjs` | **B** | BusinessError: برای تحویل جدید، مجموع کورِ کشو و کارت‌خوان الزامی است. | گیتِ مصوبِ «مجموعِ کورِ شمارش الزامی» — تست هنگامِ تحویل، مجموع نمیدهد |
| 98 | `fix-s383-custody-boundary-snapshot.mjs` | **B** | BusinessError: برای تحویل جدید، مجموع کورِ کشو و کارت‌خوان الزامی است. | گیتِ مصوبِ «مجموعِ کورِ شمارش الزامی» — تست هنگامِ تحویل، مجموع نمیدهد |
| 99 | `fix-s56-reports.mjs` | **B** | ✗ بازپرداخت نقدی تعویض — انتظار 600000، دریافت 0 | seed بدونِ refundAmount/refundMethod؛ normalizeSettlement و calculateReturnTotals از آنها میخواند (Math.min(refunded, refundAmount)=0) |
| 100 | `fix-s58-remaining.mjs` | **B** | BusinessError: بدهکار الزامی است. | گیتِ مصوبِ «بدهکار الزامی» — تست بدونِ بدهکار فروش میزند |
| 101 | `fix-s59-bridge-exchange.mjs` | **B** | ✗ کاهش بدهی — خطای نامنتظره: این فروش ۱٬۰۰۰ ریال بدهی می‌سازد؛ نام، نام خانوادگی و شماره تلفن بدهکار الزامی است. هیچ فاکتور، بدهی یا حرکتی ث | گیتِ مصوبِ «بدهکار الزامی» — تست باید فروشِ نسیه را با نام/نام_خانوادگی/تلفنِ بدهکار بسازد |
| 102 | `fix-s71-event-owner.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 103 | `fix-s72-shift-number.mjs` | **B** | Error: UNIQUE constraint failed: Payment.invoiceId, Payment.seq | فیکسچرِ تست چند Payment با یک invoiceId میزند و seq تکراری میخورد — دادهٔ تست/harness باید seq درست بدهد (قیدِ سمتِ schema است، دست نده) |
| 104 | `fix-s91-report-filter-propagation.mjs` | **B** | ✗ بعد: مشتری روی فاکتور وابسته اعمال می‌شود · دریافت false · انتظار true | reportInvoiceRelationWhere با customerOrDebtorSearch هست (SalesService:1400)؛ regex کهنه |
| 105 | `fix-y13-settings-side-channels.mjs` | **B** | ✗ افست تازه بی‌رمز — پیام نامنتظره: پنجرهٔ درخواست معتبر نیست؛ عملیات انجام نشد. | قراردادِ جدیدِ IPC: درخواست باید از پنجرهٔ معتبر بیاید — تست باید موکِ پنجره را با قراردادِ جدید بدهد |
| 106 | `fix-zip-audit-high-08-merge-financial-ledgers.mjs` | **B** | Error: به‌روزرسانی ساختار دیتابیس در مرحله‌ی «20271004100000_money_fields_to_bigint» ناموفق بود و ناتمام ماند. | فیکسچرِ دیتابیسِ تست جدولِ StoreCredit ندارد → trigger StoreCreditDelivery_valid_handoff میخورد |
| 107 | `mgmt-cost-edit-before-run.mjs` | **B** | BusinessError: ۴٬۰۰۰٬۰۰۰ ریال اضافهدریافت بعد از ویرایش. | گیتِ مصوبِ ممنوعیتِ اضافهدریافت بعد از ویرایشِ قیمت — بعد از کاهشِ قیمت، پرداختهای تست بیش از کل میشود |
| 108 | `mgmt-cost-edit-window-lag.mjs` | **B** | BusinessError: ۲۰۰٬۰۰۰ ریال اضافهدریافت بعد از ویرایش. | گیتِ مصوبِ ممنوعیتِ اضافهدریافت بعد از ویرایشِ قیمت — همین الگو |
| 109 | `mgmt-cost-sale-edit.mjs` | **B** | BusinessError: ۲۰۰٬۰۰۰ ریال اضافهدریافت بعد از ویرایش. | گیتِ مصوبِ ممنوعیتِ اضافهدریافت بعد از ویرایشِ قیمت — همین الگو |
| 110 | `mgmt-sensitive-cost-read-gates.mjs` | **B** | ✗ فهرست عمومی کالا با قفل روشن همچنان قابل خواندن است — انتظار true، دریافت false | قراردادِ IPC: handler با event بدون sender پنجره رد میکند (ipc/index.ts:120)؛ خودِ لیستِ کالا درست فیخرید را strip میکند |
| 111 | `sms-wiring.mjs` | **B** | ✗ و هم نشست بازِ کارمند را (قرارداد نشست ۱۸۲ دست‌نخورده) | handle(IPC.saleCreate) از withVerifiedSaleOperator میرود که داخلش withSessionActor(raw, ثبت فاکتور فروش) هست (ipc:340) |
| 112 | `tl-4-6-old-methods-off.mjs` | **B** | BusinessError: این بکاپ ۱ فاکتور دارد که همین حالا در برنامه هست؛ ادغامش فروش را دوباره می‌شمارد (BackupService:803) | گیتِ مصوبِ حفاظتِ دوبارهشماریِ فروش هنگامِ ادغامِ بکاپ — تست باید از «جایگزینی کامل» استفاده کند یا سناریو را عوض کند |
| 113 | `acceptance-db-session35.mjs` | **C** | ✗ متن سند صدور مبلغ و نوع را دارد → صدور اعتبار #1 (صادرشده توسط مدیریت) به مبلغ ۷٬۰۰۰٬۰۰۰ ریال · اعتبار تا ۱۴۰۵/۱۰/۱۶ · یک‌بارمصرف | «مصرف دوبارهی یکبارمصرف» واقعاً رد نشد (throwsWith بدون پیام) — شکافِ اجرا؛ ۳✗ دیگرش B (متنِ Audit = wording، احیا = طراحیِ جانشین) |
| 114 | `acceptance-db-session47.mjs` | **C** | ✗ پنل فروش تکی بی تأیید مدیر برنامه نمی‌پذیرد (پیام جلسه ۵۲) → هیچ خطایی پرتاب نشد | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| 115 | `acceptance-session21.mjs` | **C** | (آخرین خط: Session 21: 24 PASS · 10 FAIL) | ۹ چکِ STRUCTURAL سورسی (decideRedeem / audit(tx) / barcode فقط کد …) الگو در کد نیست؛ چک#34 هم runner بدونِ loader دارد (آن یکی B) |
| 116 | `audit-s139-cash-input-handover-verify.mjs` | **C** | ✗ واریز بی‌نشست رد (پیام نشست باز) · دریافت false · انتظار true | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| 117 | `audit-s141-return-ipc-actor-verify.mjs` | **C** | ✗ بی‌نشست باز: برگشت رد با پیام «نشست باز» · دریافت false · انتظار true | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| 118 | `audit-s172-stale-observations-verify.mjs` | **C** | ✗ بی‌نشست باز: برگشت IPC با پیام فارسی «نشست باز» رد · دریافت false · انتظار true | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| 119 | `deep-e2e-discounted-invoice-credit-mixed-exchange-chain.mjs` | **C** | (آخرین خط: Discounted mixed-credit chain: FAIL_FINANCIAL_RECONCILIATION; reconciliation=3/9; legacy oracle mismatches=firstSurplusIsSourceCr | اوراکلِ مالیِ تست با محاسبهٔ فعلیِ کد نمیخواند — بررسیِ انسانیِ ارقام |
| 120 | `deep-e2e-exchange-reject-return-resell-b1.mjs` | **C** | (آخرین خط: reject -> return -> POS resale: PASS=0/4; MISMATCH=0; HARNESS_ERROR=4) | تست میخواهد exchange مستقیمِ B به گیتِ prior-A بخورد؛ کدِ فعلی رد نمیکند (پروب: unexpectedly succeeded) |
| 121 | `deep-e2e-scenario2-return-resell-cd.mjs` | **C** | Error: Expected the direct negative C+D exchange to be rejected without mutation; error=; mutationFree=false | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| 122 | `deep-e2e-scenario3-e100-021-return-resell-b1.mjs` | **C** | AssertionError [ERR_ASSERTION]: The expected blocked direct exchange unexpectedly succeeded: {"returnId":2,"invoiceId":1,"receiptNo":1,"exch | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| 123 | `fix-financial-exchange-chain-20-22-27-15.mjs` | **C** | AssertionError [ERR_ASSERTION]: 27M -> 15M: source/movement bridge closes without double counting | report.accounting.bridge.unexplained ≠ 0 — پلِ منبع/حرکت واقعاً نمیبندد (عدم تطبیقِ مالی) |
| 124 | `fix-s125-sales-product-variant-chunking.mjs` | **C** | ✗ lookup مستقیم با variantIds در SalesService باقی نمانده است · دریافت true · انتظار false | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| 125 | `fix-s181-bigint-migration.mjs` | **C** | ✗ هر ۸۳ ستون پول به BIGINT رفته‌اند · دریافت 83 · انتظار 89 | ۶ ستونِ پول واقعاً BIGINT نشده: PurchaseLot.unitCost · SaleItemCost.fifoCost/replacementCost/revenue · CostConsumption.unitCost · MgmtTarget.amount |
| 126 | `fix-s181-merge-maintenance-bigint.mjs` | **C** | ✗ ternary بی‌اثر BigInt (src/main/services/cloud/messenger/messengerDb.ts:24) · دریافت 1 · انتظار 0 | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| 127 | `fix-s182-critical-three.mjs` | **C** | ✗ saleCreate از withSessionActor استفاده می‌کند · دریافت false · انتظار true | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| 128 | `fix-s182-high-priority.mjs` | **C** | ✗ کارت در ستون کارت می‌نشیند، نه کشو · دریافت false · انتظار true | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| 129 | `fix-s184-review-high.mjs` | **C** | ✗ و actor تجمیع از نشست main می‌آید · دریافت false · انتظار true | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| 130 | `fix-s186-review-high2.mjs` | **C** | ✗ نشستی که فروش دارد دوباره ساخته نمی‌شود · دریافت false · انتظار true | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| 131 | `fix-s188-review-186.mjs` | **C** | ✗ تعویض با بازپرداخت نقدی روی فاکتورِ اعتباری رد می‌شود — هیچ خطایی پرتاب نشد | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| 132 | `fix-s226-shell-modal-hotkeys.mjs` | **C** | ✗ هر handler ناوبری Shell قبل از nav وضعیت modal را در لحظه keydown چک می‌کند · دریافت [true,false,false] · انتظار [true,true,true] | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| 133 | `fix-s311-shift-overtime-continuity.mjs` | **C** | ✗ فروش دوباره SESSION_REQUIRED می‌شود — انتظار "SESSION_REQUIRED"، دریافت undefined | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| 134 | `fix-s316-return-credit-ux.mjs` | **C** | ✗ روش خالی در برگشت ساده، مسیر خودکارِ اعتبار و رمز مستقل سقف را می‌سازد · دریافت [false,false,true,true] · انتظار [true,true,true,true] | تست: مسیرِ خودکارِ اعتبار + رمزِ مستقلِ سقف باید ساخته شود؛ کدِ فعلی نمیسازد [false,false,true,true] |
| 135 | `fix-s79-cash-close-race.mjs` | **C** | ✗ گیت بستن دوباره داخل تراکنش قرار دارد · دریافت false · انتظار true | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| 136 | `fix-y12-sale-shift.mjs` | **C** | ✗ IPC.saleCreate با shiftId شیفت بسته ⇒ رد فارسی | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| 137 | `fix-y14-y16-exchange-pricing.mjs` | **C** | ✗ عوارض ۰ صریح برای کالای ۱۰٪ ⇒ رد — بدون رد پذیرفته شد | تست میخواهد «عوارضِ صفرِ صریح» رد شود؛ کدِ فعلی قبول میکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بررسیِ انسانی |
| 138 | `mgmt-replacement-asof-lock.mjs` | **C** | ✗ سود واقعی ۱م و سود جایگزینی ۲م — هر دو با قفلِ روزِ خودشان — انتظار [1000000,2000000]، دریافت [3000000,4000000] | ردیفهای SaleItemCost درستاند (قفل 1م ✓) ولی profitService.profit [3m,4m] میدهد نه [1m,2m] — جمعِ سود در سمتِ کد غلط است |
| 139 | `stock-source-display-session53.mjs` | **C** | ✗ قرارداد تازه در ReceiptData → پیدا نشد: stockSource?: ReceiptStockSource \| null | ReceiptStockSource / stockBlock هرگز در src نبوده (git -S فقط تستها را نشان میدهد) |
| 140 | `stock-source-pos-session52.mjs` | **C** | ✗ تأیید *بیرونِ* تراکنش است (الگوی جلسه ۴۰ · SQLite تک‌نویسنده) | الگوی passwordRequired && !password هرگز در src نبوده |

## ۸ موردِ دستهٔ C — کاندیدِ اصلاحِ کد (فقط با دستورِ مالک)

| فایل | شکافِ پیداشده |
|---|---|
| `deep-e2e-discounted-invoice-credit-mixed-exchange-chain.mjs` | اوراکلِ مالیِ تست با محاسبهٔ فعلیِ کد نمیخواند — بررسیِ انسانیِ ارقام |
| `deep-e2e-exchange-reject-return-resell-b1.mjs` | تست میخواهد exchange مستقیمِ B به گیتِ prior-A بخورد؛ کدِ فعلی رد نمیکند (پروب: unexpectedly succeeded) |
| `deep-e2e-scenario2-return-resell-cd.mjs` | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| `deep-e2e-scenario3-e100-021-return-resell-b1.mjs` | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| `fix-financial-exchange-chain-20-22-27-15.mjs` | report.accounting.bridge.unexplained ≠ 0 — پلِ منبع/حرکت واقعاً نمیبندد (عدم تطبیقِ مالی) |
| `fix-s125-sales-product-variant-chunking.mjs` | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| `fix-s181-bigint-migration.mjs` | ۶ ستونِ پول واقعاً BIGINT نشده: PurchaseLot.unitCost · SaleItemCost.fifoCost/replacementCost/revenue · CostConsumption.unitCost · MgmtTarget.amount |
| `fix-s181-merge-maintenance-bigint.mjs` | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| `fix-s182-critical-three.mjs` | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| `fix-s182-high-priority.mjs` | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| `fix-s184-review-high.mjs` | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| `fix-s186-review-high2.mjs` | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| `fix-s188-review-186.mjs` | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| `fix-s226-shell-modal-hotkeys.mjs` | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| `fix-s311-shift-overtime-continuity.mjs` | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| `fix-s316-return-credit-ux.mjs` | تست: مسیرِ خودکارِ اعتبار + رمزِ مستقلِ سقف باید ساخته شود؛ کدِ فعلی نمیسازد [false,false,true,true] |
| `fix-s79-cash-close-race.mjs` | تستِ بازبینیِ کد — به سورسِ فعلی نگاه میکند و ویژگیِ خواستهشده را پیدا نمیکند |
| `fix-y12-sale-shift.mjs` | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| `fix-y14-y16-exchange-pricing.mjs` | تست میخواهد «عوارضِ صفرِ صریح» رد شود؛ کدِ فعلی قبول میکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بررسیِ انسانی |
| `audit-s139-cash-input-handover-verify.mjs` | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| `audit-s141-return-ipc-actor-verify.mjs` | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| `audit-s172-stale-observations-verify.mjs` | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| `mgmt-replacement-asof-lock.mjs` | ردیفهای SaleItemCost درستاند (قفل 1م ✓) ولی profitService.profit [3m,4m] میدهد نه [1m,2m] — جمعِ سود در سمتِ کد غلط است |
| `acceptance-db-session35.mjs` | «مصرف دوبارهی یکبارمصرف» واقعاً رد نشد (throwsWith بدون پیام) — شکافِ اجرا؛ ۳✗ دیگرش B (متنِ Audit = wording، احیا = طراحیِ جانشین) |
| `acceptance-db-session47.mjs` | تست انتظارِ رد/گیت دارد؛ کدِ فعلی رد نمیکند — گیتِ غایب یا قاعدهٔ منسوخ؟ بدونِ تصمیمِ مالک نه کد عوض شود نه تست |
| `acceptance-session21.mjs` | ۹ چکِ STRUCTURAL سورسی (decideRedeem / audit(tx) / barcode فقط کد …) الگو در کد نیست؛ چک#34 هم runner بدونِ loader دارد (آن یکی B) |
| `stock-source-display-session53.mjs` | ReceiptStockSource / stockBlock هرگز در src نبوده (git -S فقط تستها را نشان میدهد) |
| `stock-source-pos-session52.mjs` | الگوی passwordRequired && !password هرگز در src نبوده |

## یادداشتهای ویژه (گروهی)

1. **۱۲ فایلِ `constraint failed: Payment.invoiceId, Payment.seq`** (B): فیکسچرِ تست چند Payment روی یک فاکتور میزند و seq تکراری میخورد — دادهٔ تست/harness. **به `Payment.seq` در schema دست نزن.**
2. **۱۱ فایلِ custody/تحویل** (B): همه با «مجموعِ کورِ کشو و کارت‌خوان الزامی» — گیتِ مصوبِ بعد از نوشتنِ تستها.
3. **۶ ستونِ BIGINT (C)**: `PurchaseLot.unitCost` · `SaleItemCost.fifoCost/replacementCost/revenue` · `CostConsumption.unitCost` · `MgmtTarget.amount` — در `prisma/migrations/20271004100000_money_fields_to_bigint` نیستند (شمارشِ تست: 83 از 89).
4. **`acceptance-session14`** (B): meta-test است — ریشه در `test/accounting-session13.ts` (نگاشتِ واحدِ `calculateReturnTotals` به `refundMethod/refundAmount` نیاز دارد).
5. **`deep-e2e-exchange-reject-return-resell-b1`** (C): خودِ تست میگوید «stop this workaround branch for review» — گیتِ prior-A غایب است.

## چگونه این سند بهروز میشود؟

- هر وقت یکی از این ۱۴۰ تست با **بهروزرسانیِ تست** سبز شد، ردیفش را ✅ بزن و تاریخ بنویس.
- دستهٔ C فقط با **دستورِ صریحِ مالک** و پس از ثبت در `DECISIONS.md` جابهجا میشود.
- شواهدِ پایهبودن: `DECISIONS.md` → **TL-D66** · دفتر: `docs/OWNER-DEVICE-TESTS.md` → ردیف **۴-۱۵۸**.
