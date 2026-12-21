# آیا تعویض C یا D پس از عملیات A هم رد می‌شود؟

**نتیجه:** 8/8 زنجیره کامل؛ 0 رد؛ 0 خطای harness.
**DB:** SQLite موقت و ایزوله (/tmp/mahak-prior-a-cd-exchange-slB4C7/isolated.db).
**فاکتور:** A=۲۰۰٬۰۰۰، B=۲۰۰٬۰۰۰، C=۳۰۰٬۰۰۰، D=۳۰۰٬۰۰۰؛ کل اعتبار ۲۰۰٬۰۰۰: B-only=۵۰٬۰۰۰، C-only=۱۰۰٬۰۰۰، D-only=۵۰٬۰۰۰؛ پرداخت نقدی=۸۰۰٬۰۰۰. هر اعتبار فقط به دستهٔ قلم خودش محدود است. A بیرون از scope همهٔ اعتبارهاست.
**عملیات هدف:** C→C1 و D→D1 هرکدام با اختلاف ۲۰٬۰۰۰؛ در هر مسیر A یا برگشت نقدی ۲۰۰٬۰۰۰ است یا تعویض A→A1 با اختلاف ۲۰٬۰۰۰. هر مسیر پایگاه و شیفت جدا دارد.

| ترتیب و مسیر | گام اول | گام دوم | نتیجه |
|---|---|---|---|
| A_FIRST-RETURN-C-EXCHANGE | PASS | PASS | ACCEPTED |
| TARGET_FIRST-RETURN-C-EXCHANGE | PASS | PASS | ACCEPTED |
| A_FIRST-EXCHANGE-C-EXCHANGE | PASS | PASS | ACCEPTED |
| TARGET_FIRST-EXCHANGE-C-EXCHANGE | PASS | PASS | ACCEPTED |
| A_FIRST-RETURN-D-EXCHANGE | PASS | PASS | ACCEPTED |
| TARGET_FIRST-RETURN-D-EXCHANGE | PASS | PASS | ACCEPTED |
| A_FIRST-EXCHANGE-D-EXCHANGE | PASS | PASS | ACCEPTED |
| TARGET_FIRST-EXCHANGE-D-EXCHANGE | PASS | PASS | ACCEPTED |

## جزئیات تطبیق
### A_FIRST-RETURN-C-EXCHANGE — ACCEPTED
- **A cash return 200,000**: پذیرفته شد; اعتبار صادرشده: []
- **C→C1 exchange**: پذیرفته شد; اعتبار صادرشده: [{"id":4,"code":"CRZUL9TH","amount":20000,"expiresAt":1800476999999,"expiresAtJalali":"1405/10/30","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[3]"}]; بررسی منبع: {"expectedDifference":-20000,"actualDifference":-20000,"expectedSuccessor":20000,"actualIssued":20000,"expectedSourceExpiry":1800476999999,"exactSourceExpiryAmount":20000,"oldSourceStillUsed":true}

### TARGET_FIRST-RETURN-C-EXCHANGE — ACCEPTED
- **C→C1 exchange**: پذیرفته شد; اعتبار صادرشده: [{"id":8,"code":"CRLRUPGX","amount":20000,"expiresAt":1800476999999,"expiresAtJalali":"1405/10/30","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[7]"}]; بررسی منبع: {"expectedDifference":-20000,"actualDifference":-20000,"expectedSuccessor":20000,"actualIssued":20000,"expectedSourceExpiry":1800476999999,"exactSourceExpiryAmount":20000,"oldSourceStillUsed":true}
- **A cash return 200,000**: پذیرفته شد; اعتبار صادرشده: []

### A_FIRST-EXCHANGE-C-EXCHANGE — ACCEPTED
- **A→A1 exchange 200,000→180,000**: پذیرفته شد; اعتبار صادرشده: [{"id":12,"code":"EK47BX","amount":20000,"expiresAt":null,"expiresAtJalali":null,"status":"ACTIVE","source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null}]
- **C→C1 exchange**: پذیرفته شد; اعتبار صادرشده: [{"id":13,"code":"CRMBXVQW","amount":20000,"expiresAt":1800476999999,"expiresAtJalali":"1405/10/30","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[11]"}]; بررسی منبع: {"expectedDifference":-20000,"actualDifference":-20000,"expectedSuccessor":20000,"actualIssued":20000,"expectedSourceExpiry":1800476999999,"exactSourceExpiryAmount":20000,"oldSourceStillUsed":true}

### TARGET_FIRST-EXCHANGE-C-EXCHANGE — ACCEPTED
- **C→C1 exchange**: پذیرفته شد; اعتبار صادرشده: [{"id":17,"code":"CRVNN6HZ","amount":20000,"expiresAt":1800476999999,"expiresAtJalali":"1405/10/30","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[15]"}]; بررسی منبع: {"expectedDifference":-20000,"actualDifference":-20000,"expectedSuccessor":20000,"actualIssued":20000,"expectedSourceExpiry":1800476999999,"exactSourceExpiryAmount":20000,"oldSourceStillUsed":true}
- **A→A1 exchange 200,000→180,000**: پذیرفته شد; اعتبار صادرشده: [{"id":18,"code":"EHRHJ9","amount":20000,"expiresAt":null,"expiresAtJalali":null,"status":"ACTIVE","source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null}]

### A_FIRST-RETURN-D-EXCHANGE — ACCEPTED
- **A cash return 200,000**: پذیرفته شد; اعتبار صادرشده: []
- **D→D1 exchange**: پذیرفته شد; اعتبار صادرشده: [{"id":22,"code":"CR3Q34EX","amount":20000,"expiresAt":1800476999999,"expiresAtJalali":"1405/10/30","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[20]"}]; بررسی منبع: {"expectedDifference":-20000,"actualDifference":-20000,"expectedSuccessor":20000,"actualIssued":20000,"expectedSourceExpiry":1800476999999,"exactSourceExpiryAmount":20000,"oldSourceStillUsed":true}

### TARGET_FIRST-RETURN-D-EXCHANGE — ACCEPTED
- **D→D1 exchange**: پذیرفته شد; اعتبار صادرشده: [{"id":26,"code":"CRQ3BKTJ","amount":20000,"expiresAt":1800476999999,"expiresAtJalali":"1405/10/30","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[24]"}]; بررسی منبع: {"expectedDifference":-20000,"actualDifference":-20000,"expectedSuccessor":20000,"actualIssued":20000,"expectedSourceExpiry":1800476999999,"exactSourceExpiryAmount":20000,"oldSourceStillUsed":true}
- **A cash return 200,000**: پذیرفته شد; اعتبار صادرشده: []

### A_FIRST-EXCHANGE-D-EXCHANGE — ACCEPTED
- **A→A1 exchange 200,000→180,000**: پذیرفته شد; اعتبار صادرشده: [{"id":30,"code":"EUXP86","amount":20000,"expiresAt":null,"expiresAtJalali":null,"status":"ACTIVE","source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null}]
- **D→D1 exchange**: پذیرفته شد; اعتبار صادرشده: [{"id":31,"code":"CRLXHCN4","amount":20000,"expiresAt":1800476999999,"expiresAtJalali":"1405/10/30","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[28]"}]; بررسی منبع: {"expectedDifference":-20000,"actualDifference":-20000,"expectedSuccessor":20000,"actualIssued":20000,"expectedSourceExpiry":1800476999999,"exactSourceExpiryAmount":20000,"oldSourceStillUsed":true}

### TARGET_FIRST-EXCHANGE-D-EXCHANGE — ACCEPTED
- **D→D1 exchange**: پذیرفته شد; اعتبار صادرشده: [{"id":35,"code":"CR4MFL9X","amount":20000,"expiresAt":1800476999999,"expiresAtJalali":"1405/10/30","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[32]"}]; بررسی منبع: {"expectedDifference":-20000,"actualDifference":-20000,"expectedSuccessor":20000,"actualIssued":20000,"expectedSourceExpiry":1800476999999,"exactSourceExpiryAmount":20000,"oldSourceStillUsed":true}
- **A→A1 exchange 200,000→180,000**: پذیرفته شد; اعتبار صادرشده: [{"id":36,"code":"EAV39K","amount":20000,"expiresAt":null,"expiresAtJalali":null,"status":"ACTIVE","source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null}]


## ایمنی
- فقط SQLite آزمایشی موقت؛ هیچ production code یا DB واقعی تغییر نکرد.
- هیچ چک یا عملیات نسیه/تسویهٔ نسیه اجرا نشد.
