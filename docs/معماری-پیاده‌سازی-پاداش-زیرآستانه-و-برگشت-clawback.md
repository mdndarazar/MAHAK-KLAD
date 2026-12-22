# معماری اجرایی: پاداش زیر آستانه، تسویهٔ clawback و برگشت فاکتور مصرف‌کننده

**وضعیت: طراحی پیش از پیاده‌سازی؛ کد محصول دست‌نخورده بماند تا گیت‌های پایان سند بسته و مالک مجوز جداگانه بدهد.** این سند تصمیم‌های کسب‌وکاری تأییدشده، واقعیت فعلی کد/داده و تصمیم‌های واقعاً باز را جدا می‌کند. ماتریس آزمون تفصیلی در `docs/معماری-پیاده‌سازی-خواسته‌های-جدید-مالک.md` است.

## ۱. واژه‌نامهٔ قطعی: دو فاکتور متفاوت

1. **فاکتور صادرکننده (grant/source invoice):** فاکتوری که مبنای خرید آن موجب صدور پاداش شده است.
2. **فاکتور مصرف‌کننده (redemption invoice):** فاکتوری که مشتری هنگام خرید، بارکد پاداش را روی آن خرج کرده است.
3. **فاکتور/سند تسویهٔ clawback:** برگشت/تعویضی که پس از افت مبنا زیر حدنصاب، پاداش خرج‌شده را با کسر از refund یا دریافت نقد/کارت از مشتری تسویه می‌کند. این لزوماً همان فاکتور مصرف‌کننده نیست.
4. **پاداش سوخته:** فقط ماندهٔ استفاده‌نشدهٔ grant که بعد از void حق خرج ندارد؛ هرگز با برگشت بعدی احیا نمی‌شود.
5. **اعتبار بازگشت clawback:** ارزش clawback تسویه‌شده‌ای که به علت برگشت/تعویضِ فاکتور مصرف‌کننده دوباره به مشتری تعلق می‌گیرد؛ اعتبار غیرنقدی و دارای lineage مستقل/قابل‌ردیابی، نه reward grant تازه.

## ۲. قواعد کسب‌وکار تأییدشده

### ۲-الف: فاکتور صادرکننده زیر آستانه می‌رود
- در برگشت یا تعویض، اگر مبنای معتبر زنجیره از حدنصاب کمتر شود، grant/بارکدهای پاداش مربوط باطل شوند.
- clawback `x` برابر ارزش پاداش واقعاً مصرف‌شده و مشمولِ باطل‌سازی است؛ مبلغ پرداخت‌شده/offset باید دقیقاً `x` را پوشش دهد.
- باقیماندهٔ خرج‌نشده بسوزد و reward successor صادر نشود؛ مثلاً از پاداش ۵۰۰٬۰۰۰ با مصرف ۲۰۰٬۰۰۰، ۲۰۰٬۰۰۰ تسویه و ۳۰۰٬۰۰۰ باطل می‌شود.
- clawback ابتدا از refund واقعی همان عملیات کسر می‌شود؛ اگر refund کمتر باشد، مشتری مابه‌التفاوت را با روش مجاز می‌پردازد؛ اگر refund بیشتر باشد، باقی‌مانده با ترکیب منبع پرداخت اصلی و سیاست فعلی به مشتری برمی‌گردد. مثال‌ها: x=۵۰۰٬۰۰۰ و gross=۶۰۰٬۰۰۰ ⇒ net refund=۱۰۰٬۰۰۰؛ x=۵۰۰٬۰۰۰ و gross=۳۰۰٬۰۰۰ ⇒ دریافت از مشتری=۲۰۰٬۰۰۰.
- اعتبار source غیرپاداشی، مثل ۱۵۰٬۰۰۰، طبق قواعد خودش به شکل اعتبار برگردد؛ پول نقد/کارت نشود و با reward burn یا clawback restore ادغام نشود.
- پیش‌نمایش پیش از commit علت و هر مبلغ را جدا و قابل فهم اعلام کند؛ امکان انصراف وجود داشته باشد.

### ۲-ب: فاکتور مصرف‌کنندهٔ پاداش بعداً برگشت/تعویض می‌شود
- اگر فاکتور مصرف‌کنندهٔ همان پاداش بعداً برگشت/تعویض شود، از plan موجود `planReturnCreditSources` استفاده شود؛ هیچ درصد یا سیاست بازگشت عمومی تازه نسازیم. در return policy فعلی، ALL-scope اعتبار pool فاکتور است (نه per-item)، restricted credit به کالای واجد شرایط تخصیص می‌یابد، و prior `CreditReturnAllocation` سقف برگشت‌های چندمرحله‌ای را کنترل می‌کند.
- بخش از سهم REWARD که با clawback واقعاً از مشتری تسویه شده، حق مشتری است: اگر طبق plan موجود قرار است آن سهم در برگشت برگردد، جانشین **اعتبار عادی/غیرپاداشی** صادر شود؛ هرگز پاداش یا کد باطل‌شده احیا نشود و نقد/کارت نشود. بخش reward تسویه‌نشده و سایر منابع طبق رفتار فعلی بمانند.
- باقی‌ماندهٔ refund طبق منطق فعلی و روش تسویهٔ ثبت‌شده انجام شود. هیچ مبلغی هم‌زمان به عنوان اعتبار و cash/card دوباره‌شماری نشود.
- برگشت فاکتور صادرکنندهٔ پاداش، فاکتور clawback payment یا هر فاکتور نامرتبط به‌تنهایی اعتبار clawback مربوط به خرید مصرف‌کننده را آزاد نمی‌کند.
- مجموع clawback restore‌شده هرگز از clawback واقعاً تسویه‌شده و restore‌نشده بیشتر نشود؛ هر واحد حداکثر یک‌بار برگردد.

## ۳. رفتار فعلی مشاهده‌شده و شکاف

- `SaleRewardGrant` دارای `invoiceId` (فاکتور صادرکننده)، `rootInvoiceId`, مبلغ grant، `storeCreditId`, وضعیت، `clawbackAmount` و `voidedUnusedAmount` است.
- `StoreCredit` نگه‌دارندهٔ `sourceInvoiceId`, `usedInvoiceId`, `usedAmount` و `lineageId` است؛ `StoreCreditRedemption` رویدادهای مصرف و `invoiceId` مصرف را ثبت می‌کند. این مسیر باید برای اثبات اتصال فاکتور مصرف‌کننده به تسویهٔ clawback بررسی شود.
- `RewardClawbackPayment` مقدار clawback، offset از refund، cash/card دریافت‌شده و `previousBarcodeOffset` را دارد؛ ایجاد فعلی `previousBarcodeOffset=0` می‌نویسد.
- مسیر عادی برگشت اعتبار در `CreditReturnService.ts` از `planReturnCreditSources` و دفتر append-only `CreditReturnAllocation` استفاده می‌کند. قاعدهٔ فعلی: اعتبار ALL-scope یک pool سطح فاکتور است و به کالاها سهم‌بندی نمی‌شود؛ اعتبار manager-restricted به کالای واجد scope وصل می‌شود؛ prior allocations سقف برگشت‌های چندمرحله‌ای‌اند. این قانون موجود باید دست‌نخورده بماند.
- ولی در شاخهٔ reward، `restoreCreditReturnSources` مقدار clawback تسویه‌شده را با `settledSlices` از سهم برگشتی کم می‌کند و `REWARD_SETTLED_PRESERVED` ثبت می‌کند؛ پس سهمی که بابتش مشتری قبلاً تسویه کرده، فعلاً به او برنمی‌گردد. تست `reward-settled-lineage-s18.db.ts` همین رفتار قدیمی را صریحاً انتظار دارد. این با خواستهٔ جدید مالک برای برگشت اعتبار clawback در برگشت فاکتور مصرف‌کننده مغایر است؛ S18 باید پس از تصویب/پیاده‌سازی قاعدهٔ جدید بازنویسی شود، نه اینکه همچنان PASS قدیمی به‌عنوان قبول گزارش شود.
- `rewardChainVoid.ts` در مسیر `x>0` فعلاً ماندهٔ پاداش را reward successor می‌کند؛ این با تصمیم مالک مبنی بر burn مانده مغایر است.
- مسیرهای وابستهٔ واقعی: برگشت ساده در `SalesService.createReturn` از `CreditReturnService.planCreditReturn/restoreCreditReturnSources` استفاده می‌کند؛ تعویضِ فاکتور منبع مسیرهای `buildExchangeFunding` و restore source در `createExchange` دارد؛ برگشت/تعویض از فاکتور فرزندِ تعویضی از `restoreExchangeChildCreditShares` می‌گذرد. منطق reward clawback باید برای این مسیرهای واجدشرایط با helper مشترک یکسان باشد، وگرنه تفاوت مرحله/نوع سند موجب گم‌شدن یا دوباره‌دادن اعتبار می‌شود.
- وصول clawback نقدی در `SalesService.ts` یک `CashMovement(CASH_IN)` با ref به برگشت می‌سازد؛ بنابراین Cashbox نقد را از CashMovement می‌گیرد و نباید `customerPaidCash` را دوباره از RewardClawbackPayment جمع کند.
- وصول کارتی در کد فعلی Payment/حرکت کارت متناظر ندارد، در حالی که Cashbox کارت را از `cash.cardReceived + clearedToCard` محاسبه می‌کند؛ پس `RewardClawbackPayment.customerPaidCard` فعلاً در card reference وارد نمی‌شود. مدل فیلد `originTerminalNumber` دارد، اما نویسندهٔ فعلی آن را پر نمی‌کند.
- **طرح accounting دقیق:** RewardClawbackPayment مرجع auditِ tender clawback باقی بماند؛ CASH فقط از CashMovement وارد reference نقد شود؛ CARD فقط یک‌بار از customerPaidCard همان ردیف وارد cardExpected/گزارش کارت شود، با shift و terminal معتبر. نویسنده باید originTerminalNumber و shift صحیح را set کند. هیچ مسیر دوم/Payment duplicate نسازد. کنترل official همچنان MAIN + 7 + 8 باشد و منبع clawback restore credit اصلاً پول فیزیکی محسوب نشود.
- **نتیجه:** افزودن شرط UI کافی نیست. برای بازگشت clawback باید linkage و دفتر تخصیص/مصرفِ restore قابل اتکا و idempotent باشد؛ و برای burn باید پیش‌نمایش، commit، گزارش، صندوق و تسویه با هم تغییر کنند.

## ۴. جریان هدف و مرز تراکنش

### Preview (بدون mutation)
1. قفل/خواندن سازگار invoice root، grants، credit lineage، redemptionها، return allocations، refund/tenderها و صندوق/shift.
2. محاسبهٔ basis فعلی، آستانه، grants متأثر، x، ماندهٔ استفاده‌نشده، مبلغ clawback که با refund offset می‌شود، مبلغ قابل دریافت نقد/کارت، source credit قابل‌بازگشت، و در برگشت فاکتور مصرف‌کننده clawback قابل‌restore.
3. بازگرداندن breakdown و fingerprint/version از همهٔ ورودی‌های حساس؛ رابط فقط این نتیجه را نمایش می‌دهد.

### Commit (یک عملیات اتمیک سمت سرور)
4. با transaction و isolation/قفل مناسب، ورودی‌ها و fingerprint را دوباره اعتبارسنجی کند؛ تغییر پس از preview موجب رد و preview تازه شود.
5. برای grant زیرآستانه، با شرط وضعیت، grant و barcodeهای reward زنده را VOID/CANCELED کند؛ reward successor نسازد؛ `voidedUnusedAmount` دقیقاً ماندهٔ نسوخته‌نشده را ثبت کند؛ `clawbackAmount=x` ثبت شود.
6. به‌صورت idempotent، offset و cash/card clawback را ثبت و با payment/cashbox/card reference authoritative مرتبط کند. net refund و customer owed باید دقیقاً تراز باشند.
7. برگشت اعتبار را با همان plan و policy فعلی اجرا کند. برای هر share از منبع REWARD، سهم تسویه‌شدهٔ موجود در `settledSlices` از سهمِ واجد برگشت جدا شود؛ آن قسمت به‌جای کم/حذف‌شدن، یک اعتبار عادی `source=EXCHANGE` با lineage مستقل و پیوند audit به reward credit/redemption صادر کند (نه `REWARD`، نه revival همان grant/کد). قسمت غیرتسویه‌شده و همهٔ منابع دیگر عین رفتار جاری بمانند؛ اگر وضعیت grant/credit مبهم است fail-closed. نتیجه در `CreditReturnAllocation` با `restoredCreditId` و `eventKey` قابل‌ردیابی و idempotent ثبت شود؛ جدول جدید فقط اگر شکاف schema پس از trace اثبات شد.
8. همهٔ audit، رابطهٔ فاکتور/return/credit، گزارش و delivery state در همان عملیات ثبت شوند؛ هر خطا کل تغییرات را rollback کند.
9. پس از commit، چاپ/تحویل retry همان credit باشد؛ failure چاپ نباید عملیات مالی را دوباره اجرا یا بارکد دیگری صادر کند.

## ۵. مدل داده/طراحی لازم پیش از کدنویسی

طراحی باید یک مرجع authoritative برای «تعهد clawback» و ماندهٔ قابل‌بازگشت تعریف کند. حداقل اطلاعات لازم برای هر بخش clawback:
- grant/root و reward credit مبدأ؛ فاکتور صادرکننده؛ فاکتور/فاکتورهای مصرف‌کننده از `StoreCreditRedemption`؛ سند تسویهٔ clawback؛
- مبلغ تعهد، مقدار offset از refund، مقدار نقد/کارت واقعاً وصول‌شده، روش/ترمینال/شیفت و تاریخ؛
- linkage کافی برای تشخیص فاکتور مصرف‌کننده و عملیات clawback، با استفاده از مدل فعلی تا جایی که قابل اتکا باشد؛ هر تغییر schema فقط اگر inventory ثابت کند linkage فعلی کافی نیست؛
- مقدار clawbackی که طبق منطق فعلی واقعاً به اعتبار برگشته، return ID، successor credit ID و idempotency key یکتا؛
- audit قابل پیگیری برای هر transition: assessed → settled/offset → partially restored → fully restored.

**تصمیم کم‌ریسک بر اساس مدل فعلی:** برای idempotency و سابقهٔ برگشت از `CreditReturnAllocation` موجود استفاده شود: `redemptionId` → `sourceCreditId` → `returnId` → `restoredCreditId`, به‌علاوهٔ `amount`, `creditRestored`, `policyVersion` و `eventKey @unique`. `StoreCreditRedemption` فاکتور مصرف‌کننده را می‌دهد؛ `SaleRewardGrant.storeCreditId` منبع reward را به grant/clawback وصل می‌کند؛ `CreditReturnAllocation` مقدارهای برگشتی تجمعی را محدود می‌کند. بنابراین بر مبنای inventory فعلی، جدول یا migration تازه لازم به نظر نمی‌رسد. `previousBarcodeOffset` writer فعال/reader گزارش ندارد و این اصلاح نباید آن را با معنای جدید فعال کند؛ معیار restore از allocation ledger موجود محاسبه شود. پیش از اجرا، قیدهای همزمانی و مسیرهای void/correction که ممکن است allocation جبرانی بنویسند بازبینی و تست شوند.

### قانون برگشت جزئی/چندمرحله‌ای
برای مقدار و روش برگشت جزئی، **همان سازوکار فعلی محصول** ملاک است؛ هیچ درصد، FIFO یا قاعدهٔ سهم‌بندی تازه برای اعتبار/clawback تعریف نمی‌شود. پیش از پیاده‌سازی باید مسیر فعلی و دادهٔ ثبت‌شده را trace و در regression tests تثبیت کرد. اگر همان مسیر فعلی نتواند مورد مشخص را پوشش دهد، این یک مسئلهٔ جداگانه برای تصمیم مالک است و نباید پنهانی در اصلاح زیرآستانه حل شود.

## ۶. قواعد حسابی و invariants

- برای هر grant: `issued reward = redeemed + remaining before void`; پس از void زیر آستانه، `reward successor = 0` و `voidedUnused = remaining unused`; clawback فقط بخش مشمول و واقعاً مصرف‌شده.
- `gross refund = clawback offset + net refund` وقتی gross کافی است؛ در غیر این صورت `customer owed = clawback - gross refund` و net refund صفر است. Cash/card tender باید برابر مبلغ owed و سهم‌های ثبت‌شده باشد.
- برای برگشت مصرف‌کننده: `restored clawback <= settled clawback - previous restores`; مقدار successor برابر تخصیص clawback واجدشرایط است؛ cash/card refund در همان ارزش دوباره پرداخت نشود.
- هر منبع اعتبار (source-return, clawback restoration, reward) در ledger و UI جدا بماند؛ بارکد اعتبار هرگز وجه فیزیکی صندوق نیست.
- دو عملیات concurrent/retry نباید grant دوبار void، clawback دوبار دریافت، restore دوبار صادر، یا cash/card دوبار جمع کنند.
- عدم قطعیت در وضعیت مصرف/تسویه باید fail-closed باشد: هیچ ارزش تازه‌ای صادر نشود و هیچ commit مالی مبهمی انجام نشود تا reconciliation.

## ۷. زبان رابط فروشنده (معیار پذیرش)

Preview باید زبان ساده داشته باشد و هر قلم را از دید اقدام فروشنده بنویسد:
- «از مشتری دریافت می‌شود: … ریال نقد / … ریال کارت، بابت پاداشی که قبلاً خرج شده.»
- «از مبلغ بازپرداخت کم می‌شود: … ریال بابت پاداش خرج‌شده.»
- «به‌صورت بارکد اعتباری برمی‌گردد (پول نقد نیست): … ریال بابت اعتباری که مشتری قبلاً تسویه کرده.»
- «اعتبار خریدِ برگشتی: … ریال، به شکل بارکد اعتباری.»
- «پاداش استفاده‌نشده: … ریال؛ باطل می‌شود و بارکد جانشین نمی‌گیرد.»
- «بازپرداخت نقد/کارت: … ریال» با تفکیک روش و همراه توضیح منشأ.

نمونهٔ ۲۰۰٬۰۰۰ clawback وصول‌شده، ۱۵۰٬۰۰۰ source credit، ۸۰۰٬۰۰۰ reward burn باید سه ردیف جدا داشته باشد؛ در حالت gross refund ۶۰۰٬۰۰۰ در برابر x=۵۰۰٬۰۰۰ باید ۱۰۰٬۰۰۰ خالص refund نیز جدا دیده شود. از اصطلاحات «x»، «lineage»، «offset» و «basis» بدون ترجمهٔ ساده استفاده نشود. پیش/پس از commit، رسید و گزارش باید با ردیف‌های مالی واقعی یکی باشند.

## ۸. ترتیب پیاده‌سازی پیشنهادی پس از مجوز

1. Inventory و تثبیت قواعد reward basis، grant، redemption، returns/exchanges و report/cashbox؛ snapshot golden فعلی.
2. طراحی/مهاجرت ledger clawback allocation + constraints؛ migration forward-only، rollback plan و تست نسخهٔ قدیمی/دادهٔ legacy.
3. Pure functions برای threshold, clawback, burn و refund netting؛ منطق فعلی برگشت اعتبار را جداگانه به‌عنوان رفتار baseline تثبیت و regression-test کن، بدون تعریف قانون سهم‌بندی تازه.
4. سرویس تراکنشی مشترک برای return و exchange؛ preview/commit parity، idempotency، concurrency و failure injection.
5. نگاشت CashMovement/card transaction/RewardClawbackPayment به منبع authoritative؛ reconciliation تست‌شده برای main/subcashboxes.
6. UI preview/disclosure و handoff/print delivery؛ فقط نمایش نتیجهٔ سرور، جلوگیری از mutation با انصراف.
7. گزارش‌ها، رسید، audit، دادهٔ قدیمی و migration verification.
8. اجرای ماتریس پذیرش این سند و ۳۸ مورد سند معماری؛ سپس regression کامل متصل‌ها، golden diff و مالک‌گردانی.

هر مرحله gate دارد: اگر تست همان مرحله شکست خورد، مرحلهٔ بعد آغاز نشود. تغییر خارج از scope (price, inventory, base tender/settlement semantics, unrelated return documents) رد شود.

## ۹. یافته‌های فنی تثبیت‌شده برای شروع کار

هیچ تصمیم مالی تازه‌ای دربارهٔ سهم‌بندی اعتبار ساخته نمی‌شود. بازبینی خواندنی پیش از شروع انجام شد و baseline/مرز تغییر چنین است:
1. مسیر `redemption → usedInvoiceId/StoreCreditRedemption → createReturn/createExchange → current return policy → successor credit` و child-exchange return شناسایی شد؛ baseline را تست‌های فعلی و golden fixtures ثبت می‌کنند و باید regression شوند.
2. writer/readerهای `previousBarcodeOffset` inventory شدند: writer تسویه فعلی صفر می‌نویسد و reader اجرایی در سرویس/گزارش پیدا نشد؛ در این طرح به آن اتکا یا معنای جدید داده نمی‌شود.
3. `CreditReturnAllocation` دارای linkage redemption/source/return/restored credit، amount، policyVersion و eventKey یکتا است؛ در وضعیت فعلی migration تازه لازم به نظر نمی‌رسد. قبل از ایجاد هر migration، حتماً insufficiency همین دفتر اثبات شود.
4. مرجع‌های tender تثبیت شدند: نقد clawback از CashMovement؛ کارت از customerPaidCard در RewardClawbackPayment با shift/terminal؛ از جمع دوبارهٔ یک منبع پرهیز شود. originTerminalNumber writer فعلی خالی است و باید در implementation اصلاح و با صندوق اصلی/فرعی آزموده شود.
5. دادهٔ legacy که linkage اثبات‌پذیر ندارد fail-closed بماند و خودکار successor clawback نگیرد؛ فقط مسیر reconcile مستند و auditشده قابل‌طرح است.

## ۱۰. نتیجهٔ بازبینی آمادگی معماری

**آمادگی طرح برای شروع پیاده‌سازی: تکمیل شد؛ اجرای محصول هنوز مجاز/انجام‌شده نیست.** این ارزیابی پس از trace خواندنی کد، schema و تست‌های موجود ثبت شد:
- مسیر برگشت عادی: `SalesService.createReturn` → `planCreditReturn` → `restoreCreditReturnSources`؛ منبع policy همان `shared/returnCreditPolicy.ts` و ledger همان `CreditReturnAllocation` است.
- مسیر تعویض فاکتور منبع و برگشت فاکتور فرزند تعویضی helperهای جدا دارند و باید در همان اصلاح پوشش یابند (`restoreExchangeCreditSource`, `restoreExchangeChildCreditShares`).
- رفتار فعلیِ ماندهٔ پاداش زیر آستانه در `rewardChainVoid.ts` reward successor می‌سازد؛ باید مانده بسوزد.
- رفتار فعلی برگشت clawback-settled در `CreditReturnService` با `settledSlices` سهم را حذف می‌کند؛ S18 همین رفتار قدیمی را انتظار دارد. نیاز جدید محدود و روشن است: سهم واجد برگشت که واقعاً clawback شده، با سیاست موجود اعتبار به‌صورت اعتبار عادی EXCHANGE برگردد؛ نه پاداش و نه وجه نقد. S18 و همتایان exchange باید با این معیار جایگزین شوند.
- برای return allocation، مسیرهای idempotency و ثبت credit successor، مدل `CreditReturnAllocation` موجود کافی به نظر می‌رسد؛ طرح migration جدیدی تجویز نمی‌کند. هر نیاز schema در حین اجرا باید با شاهد و توقف/بازبینی جداگانه مطرح شود.
- تسویهٔ صندوق روشن است: cash از CashMovement؛ card از `RewardClawbackPayment.customerPaidCard` فقط یک‌بار با shift/terminal attribution؛ هرگز هر دو منبع برای یک tender جمع نشوند. `originTerminalNumber` باید در writer پر شود؛ جمع رسمی همچنان MAIN+7+8.
- هیچ تصمیم مالی باز برای مالک باقی نمانده: قانون عام برگشت اعتبار حفظ می‌شود؛ سیاست per-item/درصدی تازه ایجاد نمی‌شود. تمام edge cases لازم در ماتریس پذیرش تعریف شده‌اند.

**محدودیت اطمینان:** این نتیجه «آمادگی طراحی» است، نه اثبات صحت پیاده‌سازی. تست‌های ماتریس باید پس از هر مرحلهٔ کدنویسی اجرا شوند؛ PASS تست‌های فعلی (از جمله S18) معیار جدید را ثابت نمی‌کند. هیچ کد محصولی در این بازبینی تغییر نکرده و تستی اجرا نشده است.

## ۱۱. گیت انتشار

پیش از انتشار باید همهٔ این‌ها برقرار باشند: گیت‌های فنی بخش ۹ بسته؛ هر migration و rollback لازم آزموده؛ ماتریس A–F و تست‌های واحد/integration/E2E سبز؛ concurrency/retry/failure-injection سبز؛ جمع‌های ledger/cashbox/report reconcile؛ golden regression بدون تغییر ناخواسته در قانون فعلی اعتبار؛ توضیحات UI توسط مالک تأیید؛ و تست روی دادهٔ کپی/آزمایشی، نه دفتر زنده. تا آن زمان سند طراحی است و هیچ مجوزی برای تغییر محصول نمی‌دهد.
