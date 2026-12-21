# برگشت کامل B و فروش B1 از POS با حفظ اعتبارهای جانشین

**نتیجه:** 4/4 مسیر PASS؛ 0 مغایرت؛ 0 خطای harness.
**DB:** SQLite موقت ایزوله (/tmp/mahak-b-exchange-return-resell-xbBz5e/isolated.db).
**قاعدهٔ مورد انتظار:** برگشت کامل B باید دو کد تازه بسازد: ۵۰٬۰۰۰ successor منبع B با همان انقضا و کد قبلی `USED`؛ ۱۵۰٬۰۰۰ پشتوانهٔ پول واقعی به اعتبار جداگانهٔ بدون انقضا.

| سناریوی POS | وضعیت تعویض مستقیم | برگشت B | فروش B1 | successor باقی‌مانده؟ | ماندهٔ اعتبار پولی | نتیجه |
|---|---|---|---|---|---:|---|
| A-cash-return_B1-180_money150-plus-cash30_keep50 | در این fixture اجرا نشد (گارد S223 جداگانه آزموده می‌شود) | 150000+50000 | 180000؛ credit=150000؛ نقد=30000 | ACTIVE | 0 | PASS |
| A-cash-return_B1-180_use-both_keep20 | در این fixture اجرا نشد (گارد S223 جداگانه آزموده می‌شود) | 150000+50000 | 180000؛ credit=180000؛ نقد=0 | USED | 20000 | PASS |
| A-cash-return_B1-140_money140_keep50-plus10 | در این fixture اجرا نشد (گارد S223 جداگانه آزموده می‌شود) | 150000+50000 | 140000؛ credit=140000؛ نقد=0 | ACTIVE | 10000 | PASS |
| A-exchange_B1-180_money150-plus-cash30_keep50 | در این fixture اجرا نشد (گارد S223 جداگانه آزموده می‌شود) | 150000+50000 | 180000؛ credit=150000؛ نقد=30000 | ACTIVE | 0 | PASS |

## جزئیات
### A-cash-return_B1-180_money150-plus-cash30_keep50 — PASS
- **prior A cash return 200,000**: انجام شد
- **fallback: full B return to store credit**: انجام شد; کدها: [{"id":5,"code":"E292MP","amount":150000,"usedAmount":0,"status":"ACTIVE","expiresAt":null,"expiresAtJalali":null,"source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null,"returnId":2},{"id":6,"code":"CRTJYVQY","amount":50000,"usedAmount":0,"status":"ACTIVE","expiresAt":1800476999999,"expiresAtJalali":"1405/10/30","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[2]","returnId":2}]
- **POS sale B1=180000; use money-backed code only + cash 30000**: انجام شد; تطبیق: {"invoiceTotal":true,"creditApplied":true,"paidTotal":true,"source50KeptAsExpected":true,"moneyCodeRemainderCorrect":true,"oldOriginalSourceRemainsUsed":true,"stockAndInvoiceCommitted":true}; مصرف بارکدها: [{"creditId":5,"amount":150000,"remainderAfter":0}]

### A-cash-return_B1-180_use-both_keep20 — PASS
- **prior A cash return 200,000**: انجام شد
- **fallback: full B return to store credit**: انجام شد; کدها: [{"id":11,"code":"E7JZVR","amount":150000,"usedAmount":0,"status":"ACTIVE","expiresAt":null,"expiresAtJalali":null,"source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null,"returnId":4},{"id":12,"code":"CR3G6J9R","amount":50000,"usedAmount":0,"status":"ACTIVE","expiresAt":1800476999999,"expiresAtJalali":"1405/10/30","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[5]","returnId":4}]
- **POS sale B1=180000; use 50k+money code**: انجام شد; تطبیق: {"invoiceTotal":true,"creditApplied":true,"paidTotal":true,"source50KeptAsExpected":true,"moneyCodeRemainderCorrect":true,"oldOriginalSourceRemainsUsed":true,"stockAndInvoiceCommitted":true}; مصرف بارکدها: [{"creditId":12,"amount":50000,"remainderAfter":0},{"creditId":11,"amount":130000,"remainderAfter":20000}]

### A-cash-return_B1-140_money140_keep50-plus10 — PASS
- **prior A cash return 200,000**: انجام شد
- **fallback: full B return to store credit**: انجام شد; کدها: [{"id":17,"code":"ELKA8W","amount":150000,"usedAmount":0,"status":"ACTIVE","expiresAt":null,"expiresAtJalali":null,"source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null,"returnId":6},{"id":18,"code":"CRXFZ2X7","amount":50000,"usedAmount":0,"status":"ACTIVE","expiresAt":1800476999999,"expiresAtJalali":"1405/10/30","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[8]","returnId":6}]
- **POS sale B1=140000; use money-backed code only**: انجام شد; تطبیق: {"invoiceTotal":true,"creditApplied":true,"paidTotal":true,"source50KeptAsExpected":true,"moneyCodeRemainderCorrect":true,"oldOriginalSourceRemainsUsed":true,"stockAndInvoiceCommitted":true}; مصرف بارکدها: [{"creditId":17,"amount":140000,"remainderAfter":10000}]

### A-exchange_B1-180_money150-plus-cash30_keep50 — PASS
- **prior A→A1 exchange 200,000→180,000**: انجام شد; کدها: [{"id":23,"code":"EKP4F4","amount":20000,"usedAmount":0,"status":"ACTIVE","expiresAt":null,"expiresAtJalali":null,"source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null,"returnId":7}]
- **fallback: full B return to store credit**: انجام شد; کدها: [{"id":24,"code":"EM7GKA","amount":150000,"usedAmount":0,"status":"ACTIVE","expiresAt":null,"expiresAtJalali":null,"source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null,"returnId":8},{"id":25,"code":"CRUG4DAD","amount":50000,"usedAmount":0,"status":"ACTIVE","expiresAt":1800476999999,"expiresAtJalali":"1405/10/30","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[11]","returnId":8}]
- **POS sale B1=180000; use money-backed code only + cash 30000**: انجام شد; تطبیق: {"invoiceTotal":true,"creditApplied":true,"paidTotal":true,"source50KeptAsExpected":true,"moneyCodeRemainderCorrect":true,"oldOriginalSourceRemainsUsed":true,"stockAndInvoiceCommitted":true}; مصرف بارکدها: [{"creditId":24,"amount":150000,"remainderAfter":0}]


## محدوده
- فقط service-layer و SQLite موقت؛ فروش فقط به‌عنوان POS service-layer شبیه‌سازی شد، چاپ/تحویل فیزیکی اجرا نشد.
- هیچ چک، فروش نسیه، دریافت نسیه، تسویهٔ نسیه، production code یا DB واقعی استفاده/تغییر نشد.
