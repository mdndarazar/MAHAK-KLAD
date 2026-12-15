# برگشت/تعویض A پیش از تعویض/برگشت B

**نتیجه:** 4 پذیرفته؛ 0 رد؛ 0 رد همراه mutation؛ 0 خطای harness.
**DB:** SQLite موقت ایزوله (/tmp/mahak-prior-a-b-operation-Se5XzH/isolated.db); هیچ DB واقعی یا stage استفاده نشد.
**فاکتور پایه:** A=۲۰۰٬۰۰۰، B=۲۰۰٬۰۰۰، C=۳۰۰٬۰۰۰، D=۳۰۰٬۰۰۰؛ اعتبار ۵۰٬۰۰۰ فقط برای B و سه اعتبار ۵۰٬۰۰۰ فقط برای C/D؛ نقد=۸۰۰٬۰۰۰. A پشتوانهٔ پول واقعی دارد و بیرون از scope اعتبارهاست.
**چهار مسیر مستقل:** A برگشت نقدی→B تعویض؛ A برگشت نقدی→B برگشت؛ A→A1 تعویض→B تعویض؛ A→A1 تعویض→B برگشت. هر مسیر DB/shift مستقل دارد.

| مسیر | مرحلهٔ A | مرحلهٔ B | نتیجهٔ B |
|---|---|---|---|
| A-cash-return_then_B-exchange | انجام شد | پذیرفته شد | ACCEPTED |
| A-cash-return_then_B-return | انجام شد | پذیرفته شد | ACCEPTED |
| A-exchange_then_B-exchange | انجام شد | پذیرفته شد | ACCEPTED |
| A-exchange_then_B-return | انجام شد | پذیرفته شد | ACCEPTED |

## جزئیات
### A-cash-return_then_B-exchange — ACCEPTED
- **A first: cash refund 200,000**: پذیرفته شد; اعتبارهای صادرشده: []; سهم اعتبار منبع برگشتی: ۰
- **B second: B→B1 exchange**: پذیرفته شد; اعتبارهای صادرشده: [{"id":5,"code":"CRQ7MZUB","amount":20000,"expiresAt":1799958599999,"expiresAtJalali":"1405/10/24","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[2]"}]; سهم اعتبار منبع برگشتی: ۲۰٬۰۰۰

### A-cash-return_then_B-return — ACCEPTED
- **A first: cash refund 200,000**: پذیرفته شد; اعتبارهای صادرشده: []; سهم اعتبار منبع برگشتی: ۰
- **B second: full B return**: پذیرفته شد; اعتبارهای صادرشده: [{"id":10,"code":"EPMJV8","amount":150000,"expiresAt":null,"expiresAtJalali":null,"status":"ACTIVE","source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null},{"id":11,"code":"CRE8YZE2","amount":50000,"expiresAt":1799958599999,"expiresAtJalali":"1405/10/24","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[5]"}]; سهم اعتبار منبع برگشتی: ۵۰٬۰۰۰

### A-exchange_then_B-exchange — ACCEPTED
- **A first: A→A1 (200,000→180,000)**: پذیرفته شد; اعتبارهای صادرشده: [{"id":16,"code":"EN7GCG","amount":20000,"expiresAt":null,"expiresAtJalali":null,"status":"ACTIVE","source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null}]; سهم اعتبار منبع برگشتی: ۰
- **B second: B→B1 exchange**: پذیرفته شد; اعتبارهای صادرشده: [{"id":17,"code":"CRDBVUCT","amount":20000,"expiresAt":1799958599999,"expiresAtJalali":"1405/10/24","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[8]"}]; سهم اعتبار منبع برگشتی: ۲۰٬۰۰۰

### A-exchange_then_B-return — ACCEPTED
- **A first: A→A1 (200,000→180,000)**: پذیرفته شد; اعتبارهای صادرشده: [{"id":22,"code":"E62PQ6","amount":20000,"expiresAt":null,"expiresAtJalali":null,"status":"ACTIVE","source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null}]; سهم اعتبار منبع برگشتی: ۰
- **B second: full B return**: پذیرفته شد; اعتبارهای صادرشده: [{"id":23,"code":"EZB3RC","amount":150000,"expiresAt":null,"expiresAtJalali":null,"status":"ACTIVE","source":"EXCHANGE","restrictScope":"ALL","restrictCategoryIdsJson":null},{"id":24,"code":"CRBUY9R6","amount":50000,"expiresAt":1799958599999,"expiresAtJalali":"1405/10/24","status":"ACTIVE","source":"MANUAL","restrictScope":"CATEGORY","restrictCategoryIdsJson":"[11]"}]; سهم اعتبار منبع برگشتی: ۵۰٬۰۰۰


## ایمنی
- فقط service-layer روی SQLite موقت؛ در هیچ سناریویی چک یا مسیر نسیه/تسویهٔ نسیه اجرا نشد.
- production source، DB واقعی و stage تغییر نکردند.
