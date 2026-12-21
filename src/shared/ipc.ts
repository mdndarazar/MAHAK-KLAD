/** تنها منبع نام کانال‌های IPC. main و renderer هر دو از همین فایل می‌خوانند. */
export const IPC = {
  // کالا / انبار
  productList: 'product:list',
  productUpsert: 'product:upsert',
  productDelete: 'product:delete',
  variantByBarcode: 'variant:byBarcode',
  variantSearch: 'variant:search',
  categoryTree: 'category:tree',
  categoryUpsert: 'category:upsert',
  stockAdjust: 'stock:adjust',
  stockMovements: 'stock:movements',
  /** WooCommerce stock sync — فقط موجودی انبار، نه قیمت/سفارش/مشتری. */
  wooStatus: 'woo:status',
  wooSettingsSave: 'woo:settings:save',
  wooTest: 'woo:test',
  wooCatalog: 'woo:catalog',
  wooLinks: 'woo:links',
  wooLinkCreate: 'woo:links:create',
  wooLinksPause: 'woo:links:pause',
  wooLinksResumePreview: 'woo:links:resumePreview',
  wooLinksResumeApply: 'woo:links:resumeApply',
  wooLinksUnlink: 'woo:links:unlink',
  wooSyncNow: 'woo:sync:now',
  wooParkedRetry: 'woo:parked:retry',
  wooApprovals: 'woo:approvals',
  wooApprovalResolve: 'woo:approvals:resolve',
  wooLinksPauseProduct: 'woo:links:pauseProduct',
  wooLinksResumeProductMahak: 'woo:links:resumeProductMahak',
  wooLogs: 'woo:logs',

  // فروش
  saleCreate: 'sale:create',
  saleUpdate: 'sale:update',
  saleList: 'sale:list',
  saleGet: 'sale:get',
  saleReturn: 'sale:return',
  /** پیدا کردن فاکتور فروش تکی با «کد فاکتور» (تایپ یا اسکن بارکد) */
  saleByReturnCode: 'sale:byReturnCode',
  /** فهرست برگشت‌های ثبت‌شده (تب برگشت از فروش در گزارشات) */
  saleReturnList: 'sale:return:list',
  /** یک برگشت ثبت‌شده با اقلامش (برای فرم ویرایش در پنل برگشت از فروش) */
  saleReturnGet: 'sale:return:get',
  /** ویرایش تعداد/اقلام یک برگشت ثبت‌شده؛ اختلاف روی موجودی انبار اعمال می‌شود */
  saleReturnUpdate: 'sale:return:update',
  /** حذف یک برگشت ثبت‌شده؛ اثر آن روی موجودی انبار برگردانده (reverse) می‌شود */
  saleReturnDelete: 'sale:return:delete',
  /** دفتر جبرانیِ مستقل برای برگشتِ تسویه‌شده؛ هرگز سند اصلی را پاک نمی‌کند. */
  saleReturnCorrection: 'sale:return:correction',
  saleReturnCorrectionList: 'sale:return:correction:list',
  /**
   * پیش‌نمایش حذف گزارشات فروش (بدون هیچ تغییری در داده).
   * با `invoiceIds` = فقط همان فاکتورهای تیک‌خورده (حذف تکی/چندتایی — مورد ۱).
   */
  salePurgePreview: 'sale:purge:preview',
  /** حذف گزارشات فروش یک بازه، با انتخاب بازگشت یا نبازگشتِ موجودی به انبار */
  salePurge: 'sale:purge',
  /**
   * ---------------------------------------------------------------------
   * فروش نسیه (اقساطی): پرداختی چندمرحله‌ای و چک روی یک فاکتور.
   * ---------------------------------------------------------------------
   */
  /** تاریخچه‌ی کامل پرداختی‌های یک فاکتور + باقی‌مانده و وضعیت تسویه */
  salePayments: 'sale:payments',
  /** زنجیرهٔ read-only اعتبارهای مصرف‌شده از کلیک «تسویه با اعتبار» گزارش فروش (بدون کد/PII دارنده) */
  saleCreditSettlementLineage: 'sale:credit:settlement:lineage',
  /** ثبت یک پرداختی جدید (پرداختی دوم، سوم، ...) — نقدی یا چک */
  salePaymentAdd: 'sale:payment:add',
  /** ویرایش یک پرداختی/چک ثبت‌شده */
  salePaymentUpdate: 'sale:payment:update',
  /** حذف یک پرداختی/چک ثبت‌شده (اشتباه ثبت شده بود) */
  salePaymentDelete: 'sale:payment:delete',
  /** نشست ۶۱ · بند ۴-۳۵/۵۵ — صدور کد اعتبار خرید از اضافه‌دریافت موجود یک فاکتور */
  saleOverpayCredit: 'sale:overpay:credit',
  /** تغییر وضعیت یک چک: پاس شد / برگشت خورد / در جریان */
  saleChequeStatus: 'sale:cheque:status',
  /**
   * مورد ۶ / بند ۴-۷۹ — جایگزینی اتمیک چک (با چک تازه یا با نقد/کارت)، با
   * قاعدهٔ مبلغ «کمترِ چک قدیمی و بدهی آزاد» (رمز پنل نسیه)
   */
  saleChequeReplace: 'sale:cheque:replace',
  /** بند ۴-۸۰ — «تسویهٔ چک»: پول نقد/کارت امروز جای کاغذ (رمز پنل نسیه) */
  saleChequeSettle: 'sale:cheque:settle',
  /** بند ۴-۸۰ — «بستن چک»: وصل پرداخت‌های جدا ثبت‌شده به چک برگشتیِ باز (بدون پول تازه) */
  saleChequeClose: 'sale:cheque:close',
  /** فهرست چک‌های ثبت‌شده (سررسید، وضعیت، فاکتور) */
  saleChequeList: 'sale:cheque:list',
  /**
   * ---------------------------------------------------------------------
   * تعویض کالا (بخش ۶) و «بارکد اعتبار خرید بعدی».
   * ---------------------------------------------------------------------
   */
  /** محاسبهٔ read-only پشتوانهٔ واقعی مابه‌التفاوت تعویض */
  saleExchangePreview: 'sale:exchange:preview',
  /** دفتر آزمون ۴-۷۸ — پیش‌نمایش فقط‌خوانندهٔ «خلاصهٔ برگشت» (چهار خط + چک‌ها) */
  saleReturnPreview: 'sale:return:preview',
  /** بخش ۹-۱ (فقط‌خواندنی): x بارکد پاداش که این برگشت تسویه می‌کند */
  saleReturnRewardPreview: 'sale:return:reward-preview',
  /** ثبت یک تعویض: برگشت اقلام + فروش اقلام جایگزین در یک تراکنش */
  saleExchangeCreate: 'sale:exchange:create',
  /** فهرست تعویض‌های یک بازه با جزئیات کامل (تب «تعویض کالا» گزارشات) */
  saleExchangeList: 'sale:exchange:list',
  /** یک تعویض ثبت‌شده با همه‌ی جزئیاتش */
  saleExchangeGet: 'sale:exchange:get',
  /** چاپ «سند تعویض» (با بارکد اعتبار خرید بعدی، اگر صادر شده باشد) */
  printExchange: 'print:exchange',
  /**
   * ==================== افزوده‌های جلسه ۱۴ ====================
   * نام‌گذاری دقیقاً هم‌سبک کانال‌های موجود: `<دامنه>:<موضوع>:<عمل>`.
   */
  /** بند ۱۳ — چاپ رسید «برگشت از فروش» (خواهرِ print:exchange) */
  printReturn: 'print:return',
  /** فیش وصول نسیه (بعد از commit پرداخت؛ به ثبت پول وصل نیست) */
  printDebtPayment: 'print:debtPayment',
  /** HTML همان فیش برای تست/پیش‌نمایش (بدون چاپ) */
  printDebtPaymentPreviewHtml: 'print:debtPaymentPreviewHtml',
  /** دفتر آزمون ۴-۸۷ — چاپ حرارتی صورت‌حساب بدهکار (پشت قفل «نسیه») */
  printDebtorStatement: 'print:debtorStatement',
  /** بند ۱۶ — ثبت موجودی اول صندوق / برداشت / واریز وسط شیفت */
  cashboxMovementAdd: 'cashbox:movement:add',
  /** فهرست گردش‌های نقدی یک شیفت یا بازه */
  cashboxMovementList: 'cashbox:movement:list',
  /** پیش‌نمایش شفافِ فرمول expectedCash قبل از زدن دکمه‌ی نهایی بستن صندوق */
  cashboxExpected: 'cashbox:expected',
  /** تفکیک عدد مرجع هر صندوق (اصلی + فرعی) در یک بازه؛ پشت قفل پنل بستن صندوق */
  cashboxBoxReferences: 'cashbox:boxReferences',
  /** بند ۷ — بخش هشدارهای مدیریتی (ضدتقلب) */
  saleFraudReview: 'sale:fraud:review',
  /** بند ۴-۱۶ — شماره‌های جاافتاده/باطل‌شده‌ی فیش (فقط خواندنی) */
  saleReceiptGaps: 'sale:receipt:gaps',
  /** سیاست حسابداری (آستانه‌ی مغایرت، سقف اعتبار، گیت‌ها) */
  settingsAccountingPolicy: 'settings:accountingPolicy:get',
  settingsAccountingPolicySet: 'settings:accountingPolicy:set',
  /** بررسی یک بارکد اعتبار (مصرف‌نشده؟ منقضی؟ چه مبلغی؟) — بدون مصرف کردنش */
  storeCreditLookup: 'storeCredit:lookup',
  /** فهرست بارکدهای اعتبار یک بازه (صادرشده / مصرف‌شده) */
  storeCreditList: 'storeCredit:list',

  /**
   * =====================================================================
   * جلسه ۲۱ · ماژول «مدیریت اعتبار خرید».
   *
   * ⚠️ دو کانال بالا (`storeCreditLookup` / `storeCreditList`) عمداً دست‌نخورده
   * ماندند تا پنل فروش و فاکتور عمده یک خط هم عوض نشوند؛ همه‌ی قابلیت‌های تازه
   * کانال *جدید* گرفتند. هر کانالی که کار حساس می‌کند، سمت سرویس هم رمز مدیر
   * می‌خواهد (§۲۱: هیچ قاعده‌ای فقط به UI متکی نیست).
   * =====================================================================
   */
  /** پیش‌نمایش مصرف روی یک سبد، بدون تغییر چیزی (مبلغ قابل جذب + اقلام واجد شرایط) */
  creditPreview: 'credit:preview',
  /** داشبورد اعتبار: مجموع صادرشده/مصرف‌شده/باقی‌مانده/فعال/منقضی/تعهد فروشگاه */
  creditDashboard: 'credit:dashboard',
  /** فهرست اعتبارها با فیلتر نوع/وضعیت/مشتری/دسته/جست‌وجوی متنی */
  creditList: 'credit:list',
  /** جزئیات یک اعتبار + دفتر مصرف + Timeline کامل رویدادها */
  creditDetail: 'credit:detail',
  /** بازیابی اعتبارهای مستقیمِ متصل به بارکد فاکتور/شماره رسید؛ فقط برای مدیر */
  creditInvoiceLookup: 'credit:invoice:lookup',
  /**
   * افشای صریحِ یک کد اعتبار از یک source گزارش؛ فقط برای نشست فعالِ مدیر.
   * هیچ فهرست/گزارش معمولی نباید این مقدار را در DTO خودش حمل کند.
   */
  creditManagerCodeReveal: 'credit:manager:code:reveal',
  /** صدور تکیِ اعتبار توسط مدیریت (source = MANUAL) */
  creditIssue: 'credit:issue',
  /** Confirm actual handoff of a return/exchange barcode; activates its DRAFT credit. */
  creditDeliveryConfirm: 'credit:delivery:confirm',
  /** First print of a pending return/exchange credit; never activates it. */
  creditDeliveryPrint: 'credit:delivery:print',
  /** طرح ۱۴۰۵ · مورد ۱۲ — چاپ دوباره‌ی گواهی به دست فروشنده: یک بار، همان شیفت، با دلیل؛ بی پنجره و با چاپگر گواهی */
  creditSellerReprint: 'credit:seller-reprint',
  /** تب «چاپ دوباره» در مدیریت اعتبار (فقط خواندن) و «دیدم» مدیر */
  creditSellerReprints: 'credit:seller-reprints',
  creditSellerReprintsSeen: 'credit:seller-reprints:seen',
  /** چاپگر گواهی اعتبار (`credit.certificatePrinter`)؛ نام‌های مجازی پذیرفته نمی‌شوند */
  creditCertificatePrinterGet: 'credit:certificate-printer:get',
  creditCertificatePrinterSet: 'credit:certificate-printer:set',
  /** تولید گروهی (۱ تا هزاران) با Batch Insert و سنجش ظرفیت کد */
  creditBulkIssue: 'credit:bulk:issue',
  /** فهرست دسته‌های تولید گروهی (مبنای چاپ دسته‌ای) */
  creditBatchList: 'credit:batch:list',
  /** ابطال (تغییر وضعیت، نه حذف) — رمز مدیر + دلیل اجباری */
  creditVoid: 'credit:void',
  /** تعلیق موقت */
  creditSuspend: 'credit:suspend',
  /** فعال‌سازی مجدد (از تعلیق یا انقضا، با تمدید تاریخ) */
  creditReactivate: 'credit:reactivate',
  /** تغییر تاریخ انقضا */
  creditExpiryChange: 'credit:expiry:change',
  /** تغییر مبلغ (روی اعتبار مصرف‌شده ممنوع است) */
  creditAmountChange: 'credit:amount:change',
  /** تغییر دفعات مجاز مصرف / حالت چندباره / سقف هر تراکنش */
  creditUsesChange: 'credit:uses:change',
  /** تغییر دارنده و اطلاعات گیرنده */
  creditHolderChange: 'credit:holder:change',
  /** تغییر محدودیت کالا/دسته/حداقل خرید */
  creditRestrictionChange: 'credit:restriction:change',
  /** حذف واقعی (بدون مصرف) یا آرشیو (با مصرف) */
  creditDelete: 'credit:delete',
  /** ثبت چاپ سند اعتبار (نسخه‌ی دوم به بعد «نسخه‌ی مجدد» می‌خورد) */
  creditMarkPrinted: 'credit:markPrinted',
  /** فهرست «اعتبارهای واجد شرایط یادآوری» + دلیل فارسی هر ردیف */
  creditReminderCandidates: 'credit:reminder:candidates',
  /** ثبت یک یادآوری در صف (بدون هیچ ارسال واقعی پیامک) */
  creditReminderQueue: 'credit:reminder:queue',
  /** لاگ یادآوری‌های ثبت‌شده */
  creditReminderLogs: 'credit:reminder:logs',
  /** تنظیمات مرکزی اعتبار خرید (§۲۲) */
  creditSettingsGet: 'credit:settings:get',
  creditSettingsSet: 'credit:settings:set',
  creditRewardSettingsGet: 'credit:reward-settings:get',
  creditRewardSettingsSet: 'credit:reward-settings:set',
  /** چاپ سند اعتبار (نسخه‌ی دوم به بعد «نسخه‌ی مجدد») */
  printCredit: 'print:credit',
  /** چاپ گروهی یک دسته — یک Job چندصفحه‌ای، نه هزاران Job */
  printCreditBatch: 'print:credit:batch',
  /** خروجی PDF سند اعتبار (تکی یا چندصفحه‌ای) */
  creditPdf: 'credit:pdf',
  /** HTML پیش‌نمایش سند اعتبار (بدون چاپ) */
  creditPreviewHtml: 'credit:previewHtml',
  /** نشست ۳۱۷ — پیش‌نمایش/چاپ آزمایشی چاپگر در کارت «چاپ سند اعتبار» */
  creditSampleHtml: 'credit:sampleHtml',
  creditSamplePrint: 'credit:samplePrint',
  /** فهرست فاکتورهای نسیه (تسویه‌نشده/جزئی) + تسویه‌های نسیه‌ی بازه‌های قبل */
  saleCreditList: 'sale:credit:list',
  /** دفتر آزمون ۴-۸۷ — صورت‌حساب همهٔ فاکتورهای یک بدهکار (فقط خواندنی) */
  debtorStatement: 'sale:debtor:statement',
  /** دفتر آزمون ۴-۸۸ — «آخرین نام و ماندهٔ این شماره» برای خط زرد (فقط‌خواندنی، بدون قفل — TL-D30) */
  debtorSummary: 'sale:debtor:summary',
  /**
   * دفتر آزمون ۴-۸۹ — پیامک بدهی (فقط دستی): status | preview | send.
   * پشت قفل «ثبت پرداختی» (همان دو مکانی که این دکمه‌ها را دارند).
   */
  debtorSms: 'sms:debt:sms',
  /**
   * دفتر آزمون ۴-۹۰ — فهرست واریزهای حساب مدیر (فقط‌خواندنی) و تیک
   * «با پیامک بانک دیده شد». هر دو پشت همان قفل «گزارشات فروش».
   */
  managerDepositList: 'report:managerDeposits:list',
  managerDepositSetSeen: 'report:managerDeposits:setSeen',
  saleReportSummary: 'sale:report:summary',
  /** ردیف‌های آماده‌ی جدول «سرجمع فروش» + جمع‌ها */
  saleReportRows: 'sale:report:rows',
  /** ریز اسناد سازنده‌ی یک ردیف مالی؛ فقط‌خواندنی، با جست‌وجو/sort/page در main. */
  saleReportFinancialSources: 'sale:report:financialSources',
  /** شناسنامهٔ فقط‌خواندنیِ سند عضو منبع مالی؛ عضویت ref دوباره سمت main کنترل می‌شود. */
  saleReportFinancialDocument: 'sale:report:financialDocument',
  /** همان گزارش، ولی تفکیک‌شده به شیفت‌های هر روز */
  saleReportByShift: 'sale:report:byShift',
  /**
   * نشست ۳۱۸ — نمای تشخیص پل تطبیق (طرح برنده «کامیلا»).
   * open همیشه رمز تازه می‌خواهد؛ بقیه با نشستِ بازِ همان پنل کار می‌کنند.
   */
  saleReportBridgeDiagOpen: 'sale:report:bridgeDiag:open',
  saleReportBridgeDiagSources: 'sale:report:bridgeDiag:sources',
  saleReportBridgeDiagNotes: 'sale:report:bridgeDiag:notes',
  saleReportBridgeDiagNoteAdd: 'sale:report:bridgeDiag:noteAdd',
  saleReportBridgeDiagDoc: 'sale:report:bridgeDiag:doc',
  /** ردیف‌های «جزئیات فروش» (سطر کالا به کالا) */
  saleReportItems: 'sale:report:items',
  /**
   * ==================== افزوده‌های جلسه ۱۵ ====================
   * «دفتر رویداد» بازه: هر ردیف یک رویداد مالی/انباری با نوع رویداد، اثر روی
   * نقد، اثر روی موجودی و لینک به سند مبدأ (بخش ۵ سند مرجع).
   */
  saleReportLedger: 'sale:report:ledger',
  /**
   * ==================== افزوده‌ی جلسه ۱۶ ====================
   * بند ۵ — «سقف نمایش در برابر تعداد کل واقعی» برای *هر* جدول گزارش.
   *
   * چرا یک کانال جدا؟ چون تب‌های «جزئیات فروش»، «برگشت»، «تعویض»، «چک» و
   * «اعتبار خرید» هرکدام یک آرایه‌ی ساده برمی‌گردانند و جای امنی برای حمل
   * «تعداد کل» ندارند. اگر شکل آن پنج کانال عوض می‌شد، همه‌ی مصرف‌کننده‌های
   * موجود (پنل برگشت، جزئیات شیفت) هم‌زمان می‌شکستند. این کانال فقط *می‌شمارد*
   * و هیچ داده‌ای را تغییر نمی‌دهد، پس نوار قرمز «نمایش N از M ردیف» بدون هیچ
   * ریسکی روی همه‌ی تب‌ها می‌آید.
   */
  saleReportLimits: 'sale:report:limits',
  /** بند ۱۷ — این تاریخ در دوره‌ی بسته‌شده است؟ (فقط خواندن، بدون تغییر داده) */
  salePeriodLock: 'sale:periodLock:status',
  paymentMethods: 'payment:methods',

  // خرید
  purchaseCreate: 'purchase:create',
  purchaseUpdate: 'purchase:update',
  /** دفتر آزمون ۴-۱۱۸ — ابطال فاکتور خرید (رمز «ثبت فاکتور خرید» + دلیل اجباری) */
  purchaseVoid: 'purchase:void',
  purchaseList: 'purchase:list',
  purchaseGet: 'purchase:get',
  purchaseNextNo: 'purchase:nextNo',

  // اشخاص (مشتری / تامین‌کننده) — لازم برای فاکتور خرید و فاکتور فروش عمده
  customerList: 'customer:list',
  customerCreate: 'customer:create',
  /** ویرایش دستی یک مشتری (نام، تلفن، نوع، مبلغ خرید دستی) — پنل مشتریان */
  customerUpdate: 'customer:update',
  /** حذف یک مشتری از پنل مشتریانِ تنظیمات (با تایید آگاهانه) */
  customerDelete: 'customer:delete',
  /** پیدا کردن مشتری با شماره تلفن (فیلد مشتری پنل فروش) */
  customerByPhone: 'customer:byPhone',
  /** «بانک شماره مشتریان» در تنظیمات: همه‌ی مشتری‌ها + تعداد و جمع خریدشان */
  customerDirectory: 'customer:directory',
  supplierList: 'supplier:list',
  supplierCreate: 'supplier:create',
  /** نام روی فاکتور خرید: موجود را برمی‌گرداند یا ردیف تازه در همان فهرست می‌سازد */
  supplierEnsure: 'supplier:ensure',

  // انبار مرکزی (کاملاً مستقل از موجودی فروشگاه)
  secondaryStockList: 'secondaryStock:list',
  secondaryStockUpsert: 'secondaryStock:upsert',
  secondaryStockDelete: 'secondaryStock:delete',
  /** چند انبار / چند شعبه (بخش ۵) */
  secondaryWarehouseList: 'secondaryStock:warehouse:list',
  secondaryWarehouseUpsert: 'secondaryStock:warehouse:upsert',
  secondaryWarehouseDelete: 'secondaryStock:warehouse:delete',
  /** انتقال کالا بین دو انبار */
  secondaryStockTransfer: 'secondaryStock:transfer',
  /**
   * بند ۸ — انتقال از یک انبار این ماژول به **انبار فروشگاه** (موجودی واقعی
   * کالا). موجودی منفی فروشگاه هم درست لحاظ می‌شود: ۳− + ۱۰ = ۷.
   */
  secondaryStockToStore: 'secondaryStock:toStore',
  /**
   * ============ جلسه ۵۴ — «ساخت کالای جدید هنگام انتقال به فروشگاه» ============
   * مسیر *دوم* و کاملاً جدا از `secondaryStockToStore`: وقتی ردیف انبار مرکزی
   * هیچ کالای متناظری در انبار فروشگاه ندارد، همین کانال کالا/واریانت را
   * می‌سازد و **در همان تراکنش** انتقال را هم انجام می‌دهد (اتمیک).
   *
   * قفل: سرور برای این کانال *هر دو* کلید `secondaryToStore` و `products` را با
   * `assertPanelPassword` می‌سنجد (بیرون از `$transaction`)، چون هم موجودی
   * فروشگاه زیاد می‌شود و هم یک کالای تازه در ماژول کالاها ساخته می‌شود.
   * مسیر «انتقال به کالای موجود» مو‌به‌مو دست‌نخورده است.
   */
  secondaryStockToStoreNew: 'secondaryStock:toStoreNew',
  /** کالاهای پیشنهادی فروشگاه برای یک ردیف انبار مرکزی (تطبیق کد/بارکد/نام) */
  secondaryStoreCandidates: 'secondaryStock:storeCandidates',
  /** تاریخچه‌ی تغییرات یک ردیف / یک انبار */
  secondaryStockHistory: 'secondaryStock:history',

  /**
   * ================== جلسه ۴۷ — «از کدام انبار کسر شود؟» ==================
   * پیش‌نمایش **بدون هیچ نوشتنی**: برای هر قلم، موجودی همه‌ی منبع‌ها (انبار
   * فروشگاه + ردیف‌های تطبیق‌خورده‌ی هر انبار، با نام و کد هر ردیف). پنجره‌ی
   * انتخاب انبار با همین داده زنجیره‌ی سؤال‌ها را جلو می‌برد.
   */
  stockSourcePreview: 'stock:sourcePreview',
  /** «خلاصه‌ی کسری‌ها»ی یک فاکتور ثبت‌شده (رسید، فهرست فاکتورها، گزارش فروش) */
  saleStockSources: 'sale:stockSources',
  /** همان خلاصه برای چند فاکتور با هم (ستون فهرست و گزارش) */
  saleStockSourcesMany: 'sale:stockSourcesMany',

  // شیفت (جلسه ۱۹: هر رکورد شیفت = یک «نشست»)
  shiftCurrent: 'shift:current',
  // حضانت صندوق و رمز شخصی کارکنان؛ همه مسیرهای تازه‌اند و با feature flag فعال می‌شوند.
  custodyStatus: 'custody:status',
  midnightCloseStatus: 'midnight-close:status',
  midnightCloseSubmit: 'midnight-close:submit',
  midnightCloseSkip: 'midnight-close:skip',
  midnightCloseRecount: 'midnight-close:recount',
  custodyConfigGet: 'custody:config:get',
  custodyConfigSet: 'custody:config:set',
  custodyPinSet: 'custody:pin:set',
  custodyStaffList: 'custody:staff:list',
  custodyReport: 'custody:report',
  /** Main-generated export of a bounded manager custody-report page. Renderer
   * supplies scope only; it never supplies audit rows. */
  custodyReportExport: 'custody:report:export',
  /** Manager-only aggregate drawer + POS discrepancy cases. */
  custodyDiscrepancyReport: 'custody:discrepancy:report',
  custodyDiscrepancyReview: 'custody:discrepancy:review',
  custodyDiscrepancyExport: 'custody:discrepancy:export',

  custodyOpen: 'custody:open',
  custodyMorningStart: 'custody:morning-start',
  /** ۴-۲۰ — باز کردن اضطراری مدیر (فقط مدیر، فقط وقتی صندوق بسته است). */
  custodyManagerEmergencyOpen: 'custody:manager-emergency-open',
  /** PIN-authenticated recovery of orphan Shift rows created before custody. */
  custodyLegacyRecover: 'custody:legacy:recover',
  /** Manager-only append-only review note for recovery evidence. */
  custodyLegacyRecoveryReview: 'custody:legacy:review',
  custodyPlanList: 'custody:plan:list',
  /** فهرست read-only انتقال برنامه‌های قدیمی؛ هیچ تبدیل/حذفی انجام نمی‌دهد. */
  custodyPlanLegacyReview: 'custody:plan:legacy-review',
  custodyPlanSave: 'custody:plan:save',
  custodyPlanDelete: 'custody:plan:delete',
  custodyHandoverStart: 'custody:handover:start',
  custodyHandoverAccept: 'custody:handover:accept',
  custodyHandoverCancel: 'custody:handover:cancel',
  /** پوشش اضطراری با PIN و شمارش فیزیکی کارمند جایگزین. */
  custodyEmergencyCover: 'custody:emergency:cover',
  /** انتقال استثنایی مسئولیت فقط با مدیر منتخب، رمز مشترک مدیر و شمارش فیزیکی. */
  custodyMasterOverride: 'custody:master:override',
  custodyFinalClose: 'custody:close:final',
  custodyDispositionConfirm: 'custody:disposition:confirm',
  custodyDispositionReverse: 'custody:disposition:reverse',
  custodyUnresolvedResolve: 'custody:unresolved:resolve',
  /** شمارش شاهد صبح برای بازیابی شیفت رهاشده؛ PIN مسئول قبلی/مدیر نمی‌خواهد. */
  custodyUnattendedRecover: 'custody:unattended:recover',
  /** وضعیت نشست برای UI: بدون خطا، بدون ساختن نشست AUTO (برخلاف shift:current) */
  shiftStatus: 'shift:status',
  /** نشست ۳۱۰ · فاز ۲ — اعلام اضافه‌کاری نشستِ بازِ دیروز (گیت‌های سروری، فقط یک‌بار) */
  shiftOvertimeDeclare: 'shift:overtime:declare',
  shiftOpen: 'shift:open',
  shiftClose: 'shift:close',
  shiftList: 'shift:list',
  /**
   * =================== جلسه ۱۹ · مدل «نشست» ===================
   * داده‌ی فرم «باز کردن نشست / تعویض کارمند»: نام پیشنهادی سیستم بر اساس ساعت،
   * فهرست شیفت‌های تعریف‌شده، کارمندان فعال، و کارمند پیش‌فرض (آخرین نشست).
   */
  shiftSessionForm: 'shift:session:form',
  /** باز کردن یک نشست تازه (کارمند اجباری · override نام با دلیل اجباری) */
  shiftSessionOpen: 'shift:session:open',
  /** تأیید/ثبت کارمند همان نشست باز (بند ۳ — کارمند اجباری) */
  shiftSessionStaff: 'shift:session:staff',
  /** گزارش مستقل «نشست‌های با نام override‌شده» (سیگنال کنترل داخلی) */
  shiftOverrides: 'shift:overrides',
  /**
   * مورد ۵ — جزئیات کامل یک شیفت بسته‌شده (فروش‌ها، برگشت‌ها و تعویض‌ها، نسیه و
   * جمع‌بندی) — همان گزارش، ولی قفل‌شده روی یک شیفت.
   */
  shiftDetail: 'shift:detail',

  // صندوق و تجمیع
  cashClose: 'cash:close',
  cashSummary: 'cash:summary',
  cashSessions: 'cash:sessions',
  consolidationPreview: 'consolidation:preview',
  consolidationFinalize: 'consolidation:finalize',
  /** وضعیت تجمیع هر روز یک بازه (برای تجمیع با تأخیر) */
  consolidationDays: 'consolidation:days',
  /** تجمیع یک یا چند روز عقب‌افتاده، هر روز به‌صورت جدا */
  consolidationFinalizeDays: 'consolidation:finalizeDays',
  consolidationList: 'consolidation:list',

  // چاپ و بارکد
  printReceipt: 'print:receipt',
  /** چاپ رسید یک فاکتور ثبت‌شده (داده از دیتابیس + قالب تنظیمات) */
  printInvoice: 'print:invoice',
  /**
   * HTML رسیدِ فاکتور — برای صندوق فرعی: رسید را برنامهٔ اصلی می‌سازد (همین
   * کانال از راه دروازه)، چاپ روی چاپگرِ خودِ صندوق با `print:htmlLocal` است
   * (مورد ۸/۹ — «چاپ با همان کد چاپ روی چاپگر خودش، از رسیدی که اصلی ساخته»).
   */
  printInvoiceHtml: 'print:invoiceHtml',
  /** چاپِ HTMLِ آماده روی چاپگرِ همین رایانه — فقط محلی؛ در فهرست مجاز دروازه نیست. */
  printHtmlLocal: 'print:htmlLocal',
  /** HTML رسید برای پیش‌نمایش زنده در پنل تنظیمات (بدون چاپ) */
  printPreviewHtml: 'print:previewHtml',
  /** HTML یک لیبل نمونه برای «پیش‌نمایش زنده‌ی لیبل» در پنل تنظیمات (بدون چاپ) */
  printLabelPreviewHtml: 'print:labelPreviewHtml',
  /** چاپ حرارتی جمع‌های یک گزارش (گزارش فروش / بستن صندوق) */
  printThermalSummary: 'print:thermalSummary',
  printA4: 'print:a4',
  printLabels: 'print:labels',
  /**
   * نشست ۲۲۲ · فاز ۰ طرح چاپ — «آزمایش‌گر چاپ».
   * ابزار تشخیصیِ فنی: برگه‌ی اندازه‌گیری با/بدون `pageSize` می‌فرستد تا معلوم شود
   * درایور چاپگر چه اندازه‌ای را می‌پذیرد. رفتار هیچ چاپ دیگری را عوض نمی‌کند.
   */
  printDiagnose: 'print:diagnose',
  /**
   * نشست ۲۲۲ · فاز ۳ طرح چاپ (بخش ۶.۳) — resolver چاپگر.
   * `printersDetailed` فهرست زنده‌ی چاپگرها با «پیش‌فرض ویندوز» و نوع حدسی است
   * (کانال قدیمی `printers` فقط نام‌ها را می‌دهد و دست‌نخورده می‌ماند).
   * `printSetDefault` فقط `printerName` یک پروفایل را در main عوض می‌کند و نام را
   * با فهرست زنده اعتبارسنجی می‌کند (هیچ fallback خودکاری وجود ندارد).
   */
  printersDetailed: 'print:printersDetailed',
  printSetDefault: 'print:setDefaultPrinter',
  /**
   * نشست ۲۲۲ · فاز ۴ طرح چاپ (بخش ۷.۴) — «چاپ آزمایشی».
   * یک برگه‌ی اندازه‌گیری با همان `pageSize` پروفایل، از همان resolver و همان
   * `printHtml` مسیر واقعی چاپ می‌شود تا اگر برگه درست آمد، فاکتور/لیبل هم درست باشد.
   * ورودی هیچ قالبی ندارد: تنظیمات *ذخیره‌شده* سمت main خوانده می‌شود.
   */
  printTestPage: 'print:testPage',
  /**
   * «چاپ فاکتور نمونه» کارت‌های تکی/عمده: یک رسید *واقعی* با داده‌ی نمونه‌ی
   * همان پیش‌نمایش (`printService.previewHtml`) و تنظیمات ذخیره‌شده، از همان
   * موتور فاکتور واقعی (`printMaybeRaw`). برگه‌ی کالیبراسیون همچنان `printTestPage` است.
   */
  printSampleInvoice: 'print:sampleInvoice',
  barcodePng: 'barcode:png',

  // مدیر (رمز تنظیمات / کالاها / فاکتور خرید و «نشست مدیر»)
  /** بررسی رمز مدیریتی؛ ورود موفق = شروع نشست مدیر */
  managerVerify: 'manager:verify',
  /** بند ۴-۴۰ — خروج نشست مدیر / قفل خودکار بی‌کاری؛ نشست پنل سمت سرور پاک می‌شود */
  managerLogout: 'manager:logout',
  /** وضعیت مشتق‌شده‌ی نشست‌های همان پنجره؛ token یا actor را هرگز برنمی‌گرداند. */
  managerSessionStatus: 'manager:session:status',
  /** تمدید محدود نشست از پیش موجودِ مدیر در Main؛ هرگز نشست/اختیار تازه نمی‌سازد. */
  managerSessionTouch: 'manager:session:touch',
  /** تغییر رمز مدیریتی از داخل پنل تنظیمات */
  managerChangePassword: 'manager:changePassword',
  /** آیا رمز از حالت پیش‌فرض عوض شده است (فقط برای نمایش راهنما) */
  managerInfo: 'manager:info',
  /**
   * ---------------------------------------------------------------------
   * «رمز دوم اختصاصی» پنل‌های قفل‌دار.
   *
   * رمز مدیر همیشه همه‌ی قفل‌ها را باز می‌کند؛ رمز دوم فقط همان یک پنل را.
   * ---------------------------------------------------------------------
   */
  /** وضعیت رمز دوم همه‌ی پنل‌ها (فعال/غیرفعال + تاریخ تغییر) */
  managerPanelInfo: 'manager:panel:info',
  /** باز کردن یک پنل قفل‌دار با رمز مدیر یا رمز دوم همان پنل */
  managerPanelVerify: 'manager:panel:verify',
  /** تعریف/تغییر/حذف رمز دوم یک پنل (رمز مدیر لازم است) */
  managerPanelSetPassword: 'manager:panel:setPassword',
  /**
   * ---------------------------------------------------------------------
   * نشست دهم — مورد ۷: «رمز سوم»، مختص هر ترکیب «پنل × شیفت».
   *
   * اولویت بدون استثنا: رمز مدیر > رمز دوم پنل (همه‌ی شیفت‌ها) > رمز سوم
   * همان شیفت جاری. تعریف/تغییر/حذفش — مثل رمز دوم — رمز مدیر می‌خواهد.
   * ---------------------------------------------------------------------
   */
  managerPanelShiftSetPassword: 'manager:panel:shift:setPassword',
  /**
   * مورد ۴ — نمایش دوباره‌ی رمز دوم/سوم ذخیره‌شده (رمز مدیر لازم است).
   * توضیح کامل تصمیم رمزنگاری در بالای بخش «گاوصندوق» در AuthService.
   */
  managerPanelReveal: 'manager:panel:reveal',
  /**
   * وضعیت «قفل موقت» یک گیت ورود رمز (بخش ۲): قفل است؟ چند ثانیه مانده؟ چند
   * تلاش ناموفق تا قفل شدن؟ صفحه‌ی ورود رمز با همین، شمارش معکوس نشان می‌دهد.
   */
  managerGateStatus: 'manager:gate:status',
  /**
   * ---------------------------------------------------------------------
   * بند ۱ — «قفل ماژول‌ها»: برای هر ماژول، قفل رمز دوم روشن است یا خاموش.
   *
   * خواندنش آزاد است (هر گیتی در لحظه‌ی رندر لازمش دارد) ولی *نوشتنش* رمز
   * مدیر می‌خواهد، نه رمز دوم پنل تنظیمات.
   * ---------------------------------------------------------------------
   */
  managerPanelLocks: 'manager:panel:locks',
  managerPanelLocksSet: 'manager:panel:locks:set',
  /** دفتر آزمون ۴-۵۳: باز کردن فوری قفل رمز اشتباه (رمز تایپی مدیر) */
  managerPasswordLocksClear: 'manager:password:locks:clear',

  // عوارض و مالیات / حق سرویس بر اساس دسته‌بندی کالا (اسکوپ‌دار: pos | wholesale)
  chargesGet: 'charges:get',
  chargesSave: 'charges:save',

  /**
   * ---------------------------------------------------------------------
   * بند ۴ — ماژول «تخفیف و افزایش/کاهش قیمت» (تغییر گروهی قیمت کالاها).
   *
   * همیشه دو مرحله است: `preview` هیچ چیزی را عوض نمی‌کند و فقط می‌گوید «چه
   * کالایی از چه قیمتی به چه قیمتی می‌رود»؛ `apply` بعد از دیدن همان
   * پیش‌نمایش اجرا می‌شود. `revert` یک دسته‌ی ثبت‌شده را به قیمت‌های قبلش
   * برمی‌گرداند (تنها راه امنِ «اشتباه زدم، برگرد»).
   * ---------------------------------------------------------------------
   */
  priceAdjustPreview: 'priceAdjust:preview',
  priceAdjustApply: 'priceAdjust:apply',
  /** سابقه‌ی دسته‌های تغییر قیمت */
  priceAdjustBatches: 'priceAdjust:batches',
  /** کالاهای یک دسته‌ی ثبت‌شده (قیمت قبل و بعد) */
  priceAdjustBatchLines: 'priceAdjust:batch:lines',
  /** بازگردانی یک دسته به قیمت‌های قبلش */
  priceAdjustRevert: 'priceAdjust:revert',
  /**
   * ---------------------------------------------------------------------
   * نشست دهم — مورد ۲: ویرایش دامنه‌ی یک دسته‌ی ثبت‌شده و حذف ردیف‌های سابقه.
   *
   * ویرایش فقط *دامنه* را عوض می‌کند (نه فرمول): کالاهای بیرون‌رفته به قیمت
   * قبل برمی‌گردند، کالاهای تازه‌وارد با همان قاعده قیمت می‌گیرند و بقیه
   * دست‌نخورده می‌مانند. حذف، صریحاً می‌پرسد «قیمت‌ها هم برگردند یا نه».
   * ---------------------------------------------------------------------
   */
  priceAdjustBatchEdit: 'priceAdjust:batch:edit',
  priceAdjustBatchesDelete: 'priceAdjust:batches:delete',
  /**
   * مورد ۱ — «تخفیف گروهیِ در جریان» هر کالا، برای نمایش در پنل فروش
   * (قیمت قبل + درصد/مبلغ تخفیف). هیچ عددی را عوض نمی‌کند، فقط می‌خواند.
   */
  priceAdjustActiveDiscounts: 'priceAdjust:activeDiscounts',
  /**
   * مورد ۱ — اجرای فوریِ زمان‌بندهای رسیده. برنامه خودش هر لحظه این کار را
   * می‌کند؛ این کانال فقط برای دکمه‌ی «بازخوانی» صفحه است تا جدول سابقه
   * هیچ‌وقت عقب‌تر از واقعیت نباشد.
   */
  priceAdjustRunSchedule: 'priceAdjust:schedule:run',
  /** سیاست تخفیف پنل فروش (بند ۳) — خواندن و نوشتن */
  discountPolicyGet: 'discountPolicy:get',
  discountPolicySave: 'discountPolicy:save',
  discountTransferPolicySave: 'discountTransferPolicy:save',

  // سطل آشغال کالاها (حذف نرم + بازگردانی + حذف همیشگی)
  productTrash: 'product:trash',
  productRestore: 'product:restore',
  /** پیش‌نمایش حذف همیشگی: چه سابقه‌ای به این کالاها وصل است (بدون تغییر داده) */
  productPurgePreview: 'product:purge:preview',
  /** حذف همیشگی و غیرقابل‌بازگشت واریانت‌های انتخاب‌شده از دیتابیس */
  productPurge: 'product:purge',

  // بکاپ و بازگردانی
  /** بکاپ خودکار/دستی در پوشه‌ی داخلی برنامه (بدون دیالوگ) */
  backupNow: 'system:backup',
  /** تهیه بکاپ با انتخاب مسیر توسط کاربر (دیالوگ ذخیره‌ی ویندوز) */
  backupCreate: 'system:backup:create',
  /** فهرست بکاپ‌های موجود (خودکار + واردشده) */
  backupList: 'system:backup:list',
  /** انتخاب یک فایل بکاپ از دیسک و افزودنش به فهرست */
  backupImport: 'system:backup:import',
  /** اعمال یک بکاپ: جایگزینی کامل یا ادغام با داده‌ی فعلی */
  backupApply: 'system:backup:apply',
  /** حذف یک فایل بکاپ از فهرست (فایل خودکار هم پاک می‌شود) */
  backupForget: 'system:backup:forget',
  /** تنظیمات بکاپ خودکار: مسیر ذخیره‌سازی + بازه‌ی زمانی (مورد ۶) */
  backupConfig: 'system:backup:config',
  backupConfigSave: 'system:backup:config:save',
  /** انتخاب پوشه‌ی بکاپ خودکار با پنجره‌ی ویندوز (مورد ۶) */
  backupPickDir: 'system:backup:pickDir',
  /** ۴-۱۳۵ — حجم پایگاه، حجم بکاپ‌ها و جای خالی دیسک (خط تنظیمات) */
  backupStats: 'system:backup:stats',

  // سبک‌سازی و نگهداری دیتابیس
  dbStats: 'system:db:stats',
  maintenancePreview: 'system:maintenance:preview',
  maintenanceArchivePurge: 'system:maintenance:archivePurge',
  maintenanceVacuum: 'system:maintenance:vacuum',

  // سیستم
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  /** خواندن/نوشتن یک‌جای تنظیمات ساخت‌یافته (قالب رسید، فروش، شیفت) */
  settingsBundle: 'settings:bundle',
  settingsSaveBundle: 'settings:saveBundle',
  /**
   * ذخیره‌ی *فوری* سوییچ «تعیین شیفت بر اساس ساعت»، مستقل از دکمه‌ی ذخیره‌ی
   * کلی تنظیمات. تاثیر این سوییچ رفتاری و حیاتی است، پس نباید منتظر ذخیره‌ی
   * فرم بماند (مورد ۱).
   */
  settingsShiftByTime: 'settings:shift:byTime',
  /** نشست ۳۱۰ · فاز ۲ — سقف اضافه‌کاری شیفت (۰=خاموش؛ تغییر با رمز مدیر) */
  settingsShiftOvertimeMax: 'settings:shift:overtimeMax',
  /** تنها مسیر تغییر روش تک‌شیفت/چندشیفت و مسئول اصلی روزانه؛ دو config قدیمی/جدید را اتمی همگام می‌کند. */
  settingsCustodySchedulingWorkflow: 'settings:shift:custodySchedulingWorkflow',
  /**
   * جلسه ۱۹ · بند ۹ — «تاریخ و ساعت رسمی»: خواندن، ذخیره‌ی افست دستی، و دکمه‌ی
   * «بررسی ساعت سیستم» (بدون نیاز به اینترنت).
   */
  settingsOfficialTime: 'settings:time',
  settingsOfficialTimeSet: 'settings:time:set',
  settingsTimeCheck: 'settings:time:check',
  /** خروجی CSV (قابل باز شدن در اکسل) از هر جدول گزارش */
  exportCsv: 'system:exportCsv',
  /** خروجی اکسل استاندارد (xlsx) با انتخاب مسیر ذخیره توسط کاربر */
  exportExcel: 'system:exportExcel',
  printers: 'system:printers',

  // =========================================================================
  // جلسه ۱۷ — کانال‌های تازه (نام‌گذاری: <domain>:<topic>:<action>)
  // =========================================================================
  /** بند ۱ — فهرست «درخواست‌های کارت‌به‌کارت» (فقط مدیر) */
  cardTransferList: 'cardTransfer:list',
  /** بند ۱ — جزئیات یک درخواست، با زنجیره‌ی رویدادهای اصلاحی‌اش */
  cardTransferGet: 'cardTransfer:get',
  /** بند ۱ — ثبت «پرداخت شد» توسط مدیر */
  cardTransferPay: 'cardTransfer:pay',
  /** بند ۱ — رویداد اصلاحی جدید (ویرایش/حذف ممکن نیست) */
  cardTransferAdjust: 'cardTransfer:adjust',
  /** بند ۱ — بلوک «جریان‌های مالی خارج از فروش» */
  cardTransferOutOfSales: 'cardTransfer:outOfSales',
  /**
   * جلسه ۴۱ · کار ب — «رد/لغو» یک درخواست کارت‌به‌کارت، با دلیل اجباری و یک
   * تصمیم صریح درباره‌ی تکلیف کالای معلق (`releaseStock`).
   * ⚠️ نویسنده است و موجودی انبار را عوض می‌کند ⇒ `managerPassword` می‌خواهد
   * (گیت سمت سرور `assertPanelPassword(PANEL_KEYS.cardTransfers, …)`).
   */
  cardTransferCancel: 'cardTransfer:cancel',

  /**
   * -----------------------------------------------------------------------
   * جلسه ۴۱ · کار ب — «کالای برگشتیِ در انتظار تأیید مدیر».
   *
   * تنها کانالِ خواندنِ این عدد. هر پنج صفحه (انبار فروشگاه، گزارشات فروش،
   * انبارگردانی، بستن صندوق، پنل کارت‌به‌کارت) از همین یک کانال می‌خوانند تا
   * هیچ‌وقت دو عدد متفاوت ساخته نشود.
   *
   * ⚠️ **فقط خواندنی.** هیچ صفحه‌ای از این مسیر نمی‌تواند کالا را به موجودی
   * قابل‌فروش برگرداند؛ آن کار فقط با `cardTransfer:pay` / `cardTransfer:cancel`
   * و پشت قفل `PANEL_KEYS.cardTransfers` انجام می‌شود.
   * -----------------------------------------------------------------------
   */
  pendingRestockSummary: 'pendingRestock:summary',

  /** بند ۴-الف — کالاهای آماده برای فرم شمارش فیزیکی (با موجودی سیستمی لحظه) */
  stockCountVariants: 'stockCount:variants',
  /** بند ۴-الف — ثبت یک جلسه‌ی شمارش فیزیکی */
  stockCountSubmit: 'stockCount:submit',
  /** بند ۴-الف — فهرست جلسه‌های شمارش */
  stockCountList: 'stockCount:list',
  /** بند ۴-الف — جزئیات یک جلسه‌ی شمارش */
  stockCountGet: 'stockCount:get',
  /** بند ۴-ب — گزارش «مغایرت نیازمند بررسی» */
  stockCountDiscrepancy: 'stockCount:discrepancy',
  /** دفتر آزمون ۴-۱۱۶ — «ثبت مازاد» کنار ردیف مغایرت (رمز «اصلاح دستی موجودی») */
  stockCountSurplus: 'stockCount:surplus',

  /** بند ۵ — خواندن/نوشتن تنظیمات یادآوری انبارگردانی + وضعیت «امروز موعد است؟» */
  stocktakeScheduleGet: 'stocktake:schedule:get',
  stocktakeScheduleSet: 'stocktake:schedule:set',
  stocktakeDue: 'stocktake:due',
  stocktakeDismiss: 'stocktake:dismiss',

  /** یادآوری نسیه/چک سررسیدشده (ردیف چیپ‌ها زیر نوار بالا، هر کدام با ✕) */
  debtReminderDue: 'debtReminder:due',
  debtReminderDismiss: 'debtReminder:dismiss',
  /** دفتر آزمون ۴-۸۳ — خواندن و گذاشتن/عوض کردن «موعد پرداخت نسیه» (AuditLog، بدون رمز) */
  debtDueGet: 'debt:due:get',
  debtDueSet: 'debt:due:set',

  /** بند ۲ — فهرست کارمندان برای فیلتر «انتخاب کارمند (یا همه‌ی کارمندان)» */
  staffList: 'staff:list',
  /** بند ۲ — تب «عملکرد کارمندان» */
  staffPerformance: 'staff:performance:rows',
  /** بند ۲ — ریز تراکنش‌های یک کارمند */
  staffTransactions: 'staff:performance:transactions',
  /** بند ۳ — فاکتورهای با تخفیف بالاتر از آستانه */
  staffAbnormalDiscounts: 'staff:abnormalDiscounts',
  /** بند ۶ — تراکنش‌های خارج از بازه‌ی شیفت رسمی */
  staffOutOfShift: 'staff:outOfShift',

  // =========================================================================
  // «کارمندان فروشگاه» — ثبت/ویرایش/غیرفعال‌سازی (دست‌نخورده از جلسه ۱۸)
  //
  // `staff:list` بالا فقط یک فهرست خواندنیِ گزارشی است. ثبت ساختاری فقط از
  // مسیر اتمی manager-session پایین انجام می‌شود؛ `staff:save` عمومی حذف شده است.
  //
  // ⚠️ جلسه ۱۹ — کانال‌های «کارمند فعالِ پشت سیستم» (`staff:active` و
  // `staff:active:set`) حذف شدند: منبع «چه کسی پشت صندوق است» دیگر یک تنظیمِ
  // سراسری نیست، بلکه **کارمند همان نشست** است (بند ۳). ثبت/ویرایش/غیرفعال‌سازی
  // کارمندان دقیقاً مثل قبل سر جای خودش است.
  //
  // ⚠️ این یک سیستم ورود/احراز هویت نیست و هیچ قفل تجاری تازه‌ای نمی‌سازد.
  // =========================================================================
  /** فهرست کامل کارمندان + نقش‌های مجاز */
  staffDirectory: 'staff:directory',
  /** پروندهٔ کامل هویتی/استخدامی/بانکی؛ فقط نشست اصلی مدیر، هرگز در list عمومی نیست. */
  staffPersonnelGet: 'staff:personnel:get',
  /** ثبت پروندهٔ حساس با audit redacted؛ فقط نشست اصلی مدیر. */
  staffPersonnelSave: 'staff:personnel:save',
  /** ثبت اتمی User پایه + پروندهٔ پرسنلی محرمانه؛ وضعیت نیمه‌کاره نمی‌ماند. */
  staffPersonnelSaveComplete: 'staff:personnel:saveComplete',

  /**
   * گزارش مدیریت (ماژول جدا از گزارشات فروش). همه فقط‌خواندنی‌اند.
   * اعداد فروش از همان `sale:report:rows` می‌آیند؛ این کانال‌ها فرمول موازی نمی‌سازند.
   */
  mgmtTrend: 'mgmt:trend',
  mgmtCompare: 'mgmt:compare',
  mgmtStaff: 'mgmt:staff',
  mgmtStaffOptions: 'mgmt:staffOptions',
  mgmtSnapshot: 'mgmt:snapshot',
  mgmtCategory: 'mgmt:category',
  mgmtHeatmap: 'mgmt:heatmap',
  mgmtStock: 'mgmt:stock',
  mgmtAbc: 'mgmt:abc',
  mgmtSizeCurve: 'mgmt:sizeCurve',
  mgmtPurchaseVsSale: 'mgmt:purchaseVsSale',
  mgmtProfit: 'mgmt:profit',
  mgmtCostEngineStatus: 'mgmt:costEngine:status',
  mgmtCostEngineRun: 'mgmt:costEngine:run',
  mgmtCostEngineRebuild: 'mgmt:costEngine:rebuild',
  mgmtTargetGet: 'mgmt:target:get',
  mgmtTargetSet: 'mgmt:target:set',

  /**
   * پنل پیامکی — ماژول کاملاً مستقل.
   *
   * هیچ‌کدام از این کانال‌ها نه فروش را می‌خوانند و نه چیزی در فروش/برگشت/
   * اعتبار/گزارش‌ها می‌نویسند. تنها ارتباط، `sms:sendManual` است که کاربر
   * خودش صدا می‌زند.
   */
  smsDashboard: 'sms:dashboard',
  smsList: 'sms:list',
  smsDetail: 'sms:detail',
  /** ارسال دستیِ یک پیام (با زمان‌بندی اختیاری) */
  smsSendManual: 'sms:sendManual',
  /** برآورد تعداد بخش و هزینه، قبل از تأیید کاربر */
  smsEstimate: 'sms:estimate',
  /** «الان بفرست» — یک دور کامل صف، همین حالا */
  smsRunNow: 'sms:runNow',
  /** لغو یک پیام ارسال‌نشده (لغو ≠ حذف) */
  smsCancel: 'sms:cancel',
  /** لغو گروهی — قفل `smsDanger` */
  smsCancelBulk: 'sms:cancelBulk',
  /** برگرداندن یک پیام لغوشده/ناموفق‌قطعی به صف */
  smsRequeue: 'sms:requeue',
  /** تلاش مجدد دستی روی یک پیام ناموفق */
  smsRetryNow: 'sms:retryNow',
  smsSettingsGet: 'sms:settings:get',
  smsSettingsSet: 'sms:settings:set',
  smsTemplates: 'sms:templates',
  smsTemplateSave: 'sms:template:save',
  smsTemplateReset: 'sms:template:reset',
  smsProviders: 'sms:providers',
  smsProviderSave: 'sms:provider:save',
  smsProviderActivate: 'sms:provider:activate',
  smsProviderTest: 'sms:provider:test',

  // -------------------------------------------------------------------------
  // فاز ۴ — پیامک انبوه تبلیغاتی و دفتر «لغو ۱۱» (`panel: smsPanel`).
  // -------------------------------------------------------------------------
  /** دفترچه‌ی شماره‌های برنامه (چند نفر در دسترس‌اند) */
  smsCampaignBank: 'sms:campaign:bank',
  /** پیش‌نمایش: تعداد قابل ارسال، بخش‌ها، برآورد هزینه */
  smsCampaignPreview: 'sms:campaign:preview',
  /** ثبت کمپین (صف‌کردن، نه ارسال فوری) */
  smsCampaignCreate: 'sms:campaign:create',
  smsCampaignList: 'sms:campaign:list',
  smsCampaignDetail: 'sms:campaign:detail',
  /** لغو گروهی کمپین — قفل `smsDanger` */
  smsCampaignCancel: 'sms:campaign:cancel',
  /** دفتر انصراف‌ها («لغو ۱۱») */
  smsOptOutList: 'sms:optOut:list',
  smsOptOutAdd: 'sms:optOut:add',
  smsOptOutRemove: 'sms:optOut:remove',

  // -------------------------------------------------------------------------
  // طرح ۱۴۰۵ · موردهای ۱۳ و ۱۵ — پیام‌رسان تلگرام و بله (معماری §۴-۱). فقط از پنجرهٔ اصلی
  // برنامه؛ هر تغییر با رمز تایپی مدیر (دستهٔ ۱). کلید ربات هرگز از main برنمی‌گردد.
  // -------------------------------------------------------------------------
  messengerStatus: 'messenger:status',
  messengerSaveBot: 'messenger:bot:save',
  messengerRemoveBot: 'messenger:bot:remove',
  messengerSetEnabled: 'messenger:enabled',
  messengerSetOptions: 'messenger:options',
  messengerPairStart: 'messenger:pair:start',
  messengerPairConfirm: 'messenger:pair:confirm',
  messengerPairCancel: 'messenger:pair:cancel',
  messengerRecipientUpdate: 'messenger:recipient:update',
  messengerRecipientRemove: 'messenger:recipient:remove',
  messengerTest: 'messenger:test',
  messengerResetVault: 'messenger:vault:reset',
  /** مرحلهٔ ۶ (§۴-۱-ب): «پاسخ ربات به دکمه‌ها» و اجازهٔ تأیید هر گیرنده؛ هر دو رمز تایپی مدیر */
  messengerSetBotButtons: 'messenger:bot-buttons',
  messengerRecipientApprove: 'messenger:recipient:approve',
  // طرح ۱۴۰۵ — دروازهٔ مرکزی قفل‌ها (§۳-۷، §۳-۱۳، §۳-۱۷)
  gateUnlock: 'gate:unlock',
  gateCloseAll: 'gate:close-all',
  lockDurationsGet: 'lock-durations:get',
  lockDurationsSet: 'lock-durations:set',
  // مرحلهٔ ۶ — کدهای یک‌بارمصرف (§۳-۱۵) و مجوز زمان‌بندی‌شده (§۳-۱۶)
  locksRedeemCode: 'locks:redeem-code',
  locksCodesStatus: 'locks:codes:status',
  locksCodesCreate: 'locks:codes:create',
  locksCodesRevoke: 'locks:codes:revoke',
  locksCodesUnlock: 'locks:codes:unlock',
  scheduledGrantsList: 'scheduled-grants:list',
  scheduledGrantsCreate: 'scheduled-grants:create',
  scheduledGrantsCancel: 'scheduled-grants:cancel',
  // مرحلهٔ ۶ — کدهای بازیابی توقف اضطراری (§۴-۸)؛ فقط پنجرهٔ اصلی، ساخت و باطل کردن با رمز تایپی مدیر
  recoveryCodesStatus: 'remote-recovery-codes:status',
  recoveryCodesCreate: 'remote-recovery-codes:create',
  recoveryCodesRevoke: 'remote-recovery-codes:revoke',
  // مرحلهٔ ۸ — «صفر کردن برنامه» (§۴-۲): پیش‌نمایش (فقط خواندن)، اجرا (قفل کار `system.factory-reset`) و باز شدن دوباره
  factoryResetPreview: 'system:factory-reset:preview',
  factoryResetRun: 'system:factory-reset:run',
  factoryResetRelaunch: 'system:factory-reset:relaunch',

  // دستهٔ۱۰ — صندوق فرعی (۴-۱۴۵): جفت‌سازی، فهرست، پول خرد، «قطع این صندوق» و وضعیت دروازه
  terminalPairBegin: 'terminal:pairBegin',
  terminalList: 'terminal:list',
  terminalSetFloat: 'terminal:setFloat',
  terminalRevoke: 'terminal:revoke',
  terminalGatewayStatus: 'terminal:gatewayStatus',
  // سمت صندوق فرعی (۴-۱۴۳/۷-۷): جفت‌سازی با صندوق اصلی، وضعیت و پاک‌کردن
  terminalPairWithMain: 'terminal:pairWithMain',
  terminalClientStatus: 'terminal:clientStatus',
  terminalClientRetryPending: 'terminal:clientRetryPending',
  terminalRequestLookup: 'terminal:requestLookup',
  terminalRequestResume: 'terminal:requestResume',
  /** صف چاپ صندوق مبدأ (معیار ۱۴): کارهای در انتظار همین صندوق و تأیید چاپ */
  terminalPrintJobsPending: 'print:jobs:pending',
  terminalPrintJobAck: 'print:job:ack',
  /** مسئول Main: تحویل درخواست صندوق فرعی که به دفتر نرسیده یا پاسخش گم شده (§۵) */
  terminalRequestHandoff: 'terminal:requestHandoff',
  /** مدیر: گزارش تفکیکی بر اساس صندوق مبدأ (§۶) */
  terminalOriginReport: 'terminal:originReport',
  /** صف نوشتن صندوق‌های فرعی (فقط عدد؛ بدون payload) — §۴: انتظار و زمان ثبت جدا */
  terminalWriteQueueStatus: 'terminal:writeQueueStatus',
  /** مدیر: چاپ مجدد اعتباری که از صندوق فرعی صادر شده، روی چاپگر همان صندوق */
  creditReprintToOrigin: 'credit:reprint:toOrigin',
  terminalClientForget: 'terminal:clientForget'
} as const
