# آیا تعویض C یا D پس از عملیات A هم رد می‌شود؟

**نتیجه:** 8/8 زنجیره کامل؛ 0 رد؛ 0 خطای harness.
**DB:** SQLite موقت و ایزوله (/tmp/mahak-prior-a-cd-exchange-icOycN/isolated.db).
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
- **C→C1 exchange**: پذیرفته شد; اعتبار صادرشده: [{"id":4,"code":"CRNKGM4P","amount":20000,"expiresAt":1799958599999,"expiresAtJalali":"1405/10/24","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[3]"}]; بررسی منبع: {"expectedDifference":-20000,"actualDifference":-20000,"expectedSuccessor":20000,"actualIssued":20000,"expectedSourceExpiry":1799958599999,"exactSourceExpiryAmount":20000,"oldSourceStillUsed":true}

### TARGET_FIRST-RETURN-C-EXCHANGE — ACCEPTED
- **C→C1 exchange**: پذیرفته شد; اعتبار صادرشده: [{"id":8,"code":"CRUEMYC2","amount":20000,"expiresAt":1799958599999,"expiresAtJalali":"1405/10/24","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[7]"}]; بررسی منبع: {"expectedDifference":-20000,"actualDifference":-20000,"expectedSuccessor":20000,"actualIssued":20000,"expectedSourceExpiry":1799958599999,"exactSourceExpiryAmount":20000,"oldSourceStillUsed":true}
- **A cash return 200,000**: پذیرفته شد; اعتبار صادرشده: []

### A_FIRST-EXCHANGE-C-EXCHANGE — ACCEPTED
- **A→A1 exchange 200,000→180,000**: پذیرفته شد; اعتبار صادرشده: [{"id":12,"code":"ETVZ7M","amount":20000,"expiresAt":null,"expiresAtJalali":null,"status":"ACTIVE","source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null}]
- **C→C1 exchange**: پذیرفته شد; اعتبار صادرشده: [{"id":13,"code":"CRHZLQAG","amount":20000,"expiresAt":1799958599999,"expiresAtJalali":"1405/10/24","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[11]"}]; بررسی منبع: {"expectedDifference":-20000,"actualDifference":-20000,"expectedSuccessor":20000,"actualIssued":20000,"expectedSourceExpiry":1799958599999,"exactSourceExpiryAmount":20000,"oldSourceStillUsed":true}

### TARGET_FIRST-EXCHANGE-C-EXCHANGE — ACCEPTED
- **C→C1 exchange**: پذیرفته شد; اعتبار صادرشده: [{"id":17,"code":"CRALV9VK","amount":20000,"expiresAt":1799958599999,"expiresAtJalali":"1405/10/24","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[15]"}]; بررسی منبع: {"expectedDifference":-20000,"actualDifference":-20000,"expectedSuccessor":20000,"actualIssued":20000,"expectedSourceExpiry":1799958599999,"exactSourceExpiryAmount":20000,"oldSourceStillUsed":true}
- **A→A1 exchange 200,000→180,000**: پذیرفته شد; اعتبار صادرشده: [{"id":18,"code":"ERE6FW","amount":20000,"expiresAt":null,"expiresAtJalali":null,"status":"ACTIVE","source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null}]

### A_FIRST-RETURN-D-EXCHANGE — ACCEPTED
- **A cash return 200,000**: پذیرفته شد; اعتبار صادرشده: []
- **D→D1 exchange**: پذیرفته شد; اعتبار صادرشده: [{"id":22,"code":"CRA7KEEN","amount":20000,"expiresAt":1799958599999,"expiresAtJalali":"1405/10/24","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[20]"}]; بررسی منبع: {"expectedDifference":-20000,"actualDifference":-20000,"expectedSuccessor":20000,"actualIssued":20000,"expectedSourceExpiry":1799958599999,"exactSourceExpiryAmount":20000,"oldSourceStillUsed":true}

### TARGET_FIRST-RETURN-D-EXCHANGE — ACCEPTED
- **D→D1 exchange**: پذیرفته شد; اعتبار صادرشده: [{"id":26,"code":"CRQ8LFAY","amount":20000,"expiresAt":1799958599999,"expiresAtJalali":"1405/10/24","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[24]"}]; بررسی منبع: {"expectedDifference":-20000,"actualDifference":-20000,"expectedSuccessor":20000,"actualIssued":20000,"expectedSourceExpiry":1799958599999,"exactSourceExpiryAmount":20000,"oldSourceStillUsed":true}
- **A cash return 200,000**: پذیرفته شد; اعتبار صادرشده: []

### A_FIRST-EXCHANGE-D-EXCHANGE — ACCEPTED
- **A→A1 exchange 200,000→180,000**: پذیرفته شد; اعتبار صادرشده: [{"id":30,"code":"EX3EQC","amount":20000,"expiresAt":null,"expiresAtJalali":null,"status":"ACTIVE","source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null}]
- **D→D1 exchange**: پذیرفته شد; اعتبار صادرشده: [{"id":31,"code":"CRGJ3AWY","amount":20000,"expiresAt":1799958599999,"expiresAtJalali":"1405/10/24","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[28]"}]; بررسی منبع: {"expectedDifference":-20000,"actualDifference":-20000,"expectedSuccessor":20000,"actualIssued":20000,"expectedSourceExpiry":1799958599999,"exactSourceExpiryAmount":20000,"oldSourceStillUsed":true}

### TARGET_FIRST-EXCHANGE-D-EXCHANGE — ACCEPTED
- **D→D1 exchange**: پذیرفته شد; اعتبار صادرشده: [{"id":35,"code":"CRFY6AK7","amount":20000,"expiresAt":1799958599999,"expiresAtJalali":"1405/10/24","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[32]"}]; بررسی منبع: {"expectedDifference":-20000,"actualDifference":-20000,"expectedSuccessor":20000,"actualIssued":20000,"expectedSourceExpiry":1799958599999,"exactSourceExpiryAmount":20000,"oldSourceStillUsed":true}
- **A→A1 exchange 200,000→180,000**: پذیرفته شد; اعتبار صادرشده: [{"id":36,"code":"EX3866","amount":20000,"expiresAt":null,"expiresAtJalali":null,"status":"ACTIVE","source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null}]


## ایمنی
- فقط SQLite آزمایشی موقت؛ هیچ production code یا DB واقعی تغییر نکرد.
- هیچ چک یا عملیات نسیه/تسویهٔ نسیه اجرا نشد.
