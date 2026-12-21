# برگشت کامل C/D پس از برگشت یا تعویض A

**نتیجه:** 4/4 برگشت پذیرفته شد؛ 0 رد؛ 0 خطای harness.
**DB:** SQLite موقت ایزوله (/tmp/mahak-prior-a-cd-return-naoIiT/isolated.db).
**منابع دقیق:** B-only=۵۰٬۰۰۰، C-only=۱۰۰٬۰۰۰، D-only=۵۰٬۰۰۰؛ پرداخت نقدی=۸۰۰٬۰۰۰. هر مبلغ اعتباری فقط به دستهٔ خودش محدود است.

| مسیر | برگشت/تعویض A | برگشت کامل C/D | نتیجه |
|---|---|---|---|
| A-RETURN-then-C-RETURN | PASS | PASS | ACCEPTED |
| A-EXCHANGE-then-C-RETURN | PASS | PASS | ACCEPTED |
| A-RETURN-then-D-RETURN | PASS | PASS | ACCEPTED |
| A-EXCHANGE-then-D-RETURN | PASS | PASS | ACCEPTED |

## جزئیات
### A-RETURN-then-C-RETURN — ACCEPTED
- **A cash return 200,000**: پذیرفته شد; اعتبارها: []; سهم اعتبار منبع: ۰
- **full C return as store credit**: پذیرفته شد; اعتبارها: [{"id":4,"code":"ELXBUK","amount":200000,"expiresAt":null,"expiresAtJalali":null,"status":"ACTIVE","source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null},{"id":5,"code":"CRVAXVNR","amount":100000,"expiresAt":1800476999999,"expiresAtJalali":"1405/10/30","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[3]"}]; سهم اعتبار منبع: ۱۰۰٬۰۰۰

### A-EXCHANGE-then-C-RETURN — ACCEPTED
- **A→A1 exchange 200,000→180,000**: پذیرفته شد; اعتبارها: [{"id":9,"code":"EJQ7RQ","amount":20000,"expiresAt":null,"expiresAtJalali":null,"status":"ACTIVE","source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null}]; سهم اعتبار منبع: ۰
- **full C return as store credit**: پذیرفته شد; اعتبارها: [{"id":10,"code":"E3CALR","amount":200000,"expiresAt":null,"expiresAtJalali":null,"status":"ACTIVE","source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null},{"id":11,"code":"CRVDKMBE","amount":100000,"expiresAt":1800476999999,"expiresAtJalali":"1405/10/30","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[7]"}]; سهم اعتبار منبع: ۱۰۰٬۰۰۰

### A-RETURN-then-D-RETURN — ACCEPTED
- **A cash return 200,000**: پذیرفته شد; اعتبارها: []; سهم اعتبار منبع: ۰
- **full D return as store credit**: پذیرفته شد; اعتبارها: [{"id":15,"code":"EUEV6M","amount":250000,"expiresAt":null,"expiresAtJalali":null,"status":"ACTIVE","source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null},{"id":16,"code":"CRUWQGR6","amount":50000,"expiresAt":1800476999999,"expiresAtJalali":"1405/10/30","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[12]"}]; سهم اعتبار منبع: ۵۰٬۰۰۰

### A-EXCHANGE-then-D-RETURN — ACCEPTED
- **A→A1 exchange 200,000→180,000**: پذیرفته شد; اعتبارها: [{"id":20,"code":"ECLYYQ","amount":20000,"expiresAt":null,"expiresAtJalali":null,"status":"ACTIVE","source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null}]; سهم اعتبار منبع: ۰
- **full D return as store credit**: پذیرفته شد; اعتبارها: [{"id":21,"code":"E2UKDM","amount":250000,"expiresAt":null,"expiresAtJalali":null,"status":"ACTIVE","source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null},{"id":22,"code":"CRDK3K2H","amount":50000,"expiresAt":1800476999999,"expiresAtJalali":"1405/10/30","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[16]"}]; سهم اعتبار منبع: ۵۰٬۰۰۰


## ایمنی
- فقط DB آزمایشی موقت؛ هیچ چک یا مسیر نسیه اجرا نشد.
- production source و DB واقعی تغییر نکردند.
