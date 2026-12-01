# مسیر جایگزین پس از رد تعویض B: برگشت B و فروش B1 از POS

**نتیجه:** 0/4 مسیر PASS؛ 0 مغایرت؛ 4 خطای harness.
**DB:** SQLite موقت ایزوله (/tmp/mahak-b-exchange-return-resell-XM5fiF/isolated.db).
**قاعدهٔ مورد انتظار:** برگشت کامل B باید دو کد تازه بسازد: ۵۰٬۰۰۰ successor منبع B با همان انقضا و کد قبلی `USED`؛ ۱۵۰٬۰۰۰ پشتوانهٔ پول واقعی به اعتبار جداگانهٔ بدون انقضا.

| سناریوی POS | رد تعویض مستقیم | برگشت B: 50k+150k | فروش B1 | 50k بارکد باقی‌ماند؟ | باقی‌مانده کد 150k | نتیجه |
|---|---|---|---|---|---:|---|
| A-cash-return_B1-180_money150-plus-cash30_keep50 | پذیرفته | ناموفق | ناموفق | — | — | HARNESS_ERROR |
| A-cash-return_B1-180_use-both_keep20 | پذیرفته | ناموفق | ناموفق | — | — | HARNESS_ERROR |
| A-cash-return_B1-140_money140_keep50-plus10 | پذیرفته | ناموفق | ناموفق | — | — | HARNESS_ERROR |
| A-exchange_B1-180_money150-plus-cash30_keep50 | پذیرفته | ناموفق | ناموفق | — | — | HARNESS_ERROR |

## جزئیات
### A-cash-return_B1-180_money150-plus-cash30_keep50 — HARNESS_ERROR
- **prior A cash return 200,000**: انجام شد
- **direct B→B1 exchange 180000**: انجام شد
- خطای harness: Expected the direct B exchange to hit the reproduced prior-A gate; it unexpectedly succeeded, so stop this workaround branch for review.
### A-cash-return_B1-180_use-both_keep20 — HARNESS_ERROR
- **prior A cash return 200,000**: انجام شد
- **direct B→B1 exchange 180000**: انجام شد
- خطای harness: Expected the direct B exchange to hit the reproduced prior-A gate; it unexpectedly succeeded, so stop this workaround branch for review.
### A-cash-return_B1-140_money140_keep50-plus10 — HARNESS_ERROR
- **prior A cash return 200,000**: انجام شد
- **direct B→B1 exchange 140000**: انجام شد
- خطای harness: Expected the direct B exchange to hit the reproduced prior-A gate; it unexpectedly succeeded, so stop this workaround branch for review.
### A-exchange_B1-180_money150-plus-cash30_keep50 — HARNESS_ERROR
- **prior A→A1 exchange 200,000→180,000**: انجام شد; کدها: [{"id":21,"code":"ENY2R7","amount":20000,"usedAmount":0,"status":"ACTIVE","expiresAt":null,"expiresAtJalali":null,"source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null,"returnId":7}]
- **direct B→B1 exchange 180000**: انجام شد
- خطای harness: Expected the direct B exchange to hit the reproduced prior-A gate; it unexpectedly succeeded, so stop this workaround branch for review.

## محدوده
- فقط service-layer و SQLite موقت؛ فروش فقط به‌عنوان POS service-layer شبیه‌سازی شد، چاپ/تحویل فیزیکی اجرا نشد.
- هیچ چک، فروش نسیه، دریافت نسیه، تسویهٔ نسیه، production code یا DB واقعی استفاده/تغییر نشد.
