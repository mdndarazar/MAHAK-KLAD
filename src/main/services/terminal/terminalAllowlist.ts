/**
 * طرح ۱۴۰۵ · دستهٔ ۱۰ (۴-۱۴۷ و ۷-۳) — فهرست کانال‌ها و فیلدهای مجازِ صندوق فرعی.
 *
 * صندوق فرعی فقط همین کانال‌ها را دارد؛ هر کانالِ ناشناخته یا هر فیلدِ ناشناخته
 * درون payload ⇒ رد. برای فروش (۴-۱۴۳):
 *   • فروش تکی؛ پول فقط کشو و کارتخوان (نقد/کارت) — نه نسیه، نه چک، نه مقصد
 *     «به حساب مدیر»؛
 *   • `issuedAtJalali` هرگز از صندوق فرعی نمی‌آید (تاریخِ سند همیشه رایانهٔ اصلی)؛
 *   • `deductInventory` همیشه true (موجودی همیشه کم می‌شود)؛
 *   • `orderType` فقط INTERNAL/DELIVERY (پیک)؛ بدون عمده/عمده‌فروشی/مخابراتی؛
 *   • بدون `allowPartial` (نسیه)، بدون `debtor`، بدون `warehousePlan` (کسرِ
 *     انبار مرکزی = تصمیم صندوق اصلی).
 *
 * قواعدِ فیلدِ پرداخت (مقصد/نوع روش) با `ctx.isAllowedPaymentMethod` به دفترِ
 * اصلی وصل می‌شود؛ بدون آن، فقط ساختار بررسی می‌شود (واحد-تست‌پذیر).
 * کانال‌های بعدی (برگشت/تعویض، جست‌وجو، گزارش‌ها، قفلِ پنل، چاپ) همین‌جا
 * اضافه می‌شوند — بدون ثبت‌شان، دروازه از همان اول رد می‌کند.
 */

export type TerminalChannelKind = 'read' | 'write'

export interface AllowContext {
  /** آیا این methodId از نوع نقد/کارت است؟ (دفتر اصلی تزریق می‌کند؛ async چون از دیتابیس می‌خواند) */
  isAllowedPaymentMethod?: (methodId: number) => boolean | Promise<boolean>
}

export type AllowResult = { ok: true } | { ok: false; error: string }

export interface TerminalChannelSpec {
  kind: TerminalChannelKind
  validate(payload: Record<string, unknown>, ctx: AllowContext): AllowResult | Promise<AllowResult>
}

const fail = (error: string): AllowResult => ({ ok: false, error })

/** فیلدهای مجازِ `sale:create` (همهٔ بقیه ⇒ `FIELD:<name>`). */
const SALE_FIELDS = new Set([
  'customerId',
  'customerPhone',
  'customerName',
  'remoteCustomer',
  'userId',
  'shiftId',
  'saleOperatorMode',
  'saleOperatorUserId',
  'saleOperatorPassword',
  'orderType',
  'lines',
  'invoiceDiscount',
  'serviceCharge',
  'invoiceTax',
  'deliveryFee',
  'payments',
  'splitPayment',
  'note',
  'tableNo',
  'deductInventory',
  'autoCentralWithdraw',
  // فیلدهای شناختهٔ `CreateSaleInput` که **برای صندوق فرعی ممنوع‌اند**: در
  // فهرست می‌مانند تا ردِ آن‌ها با پیام قاعده (RULE:…) گزارش شود، نه «فیلد
  // ناشناخته». `FIELD:` فقط برای چیزی است که اصلاً به این کانال راه ندارد.
  'allowPartial',
  'debtor',
  'issuedAtJalali',
  'wholesaleDiscountPercent',
  'warehousePlan'
])

async function validateSale(p: Record<string, unknown>, ctx: AllowContext): Promise<AllowResult> {
  for (const key of Object.keys(p)) {
    if (!SALE_FIELDS.has(key)) return fail(`FIELD:${key}`)
  }
  if (p.allowPartial === true) return fail('RULE:allowPartial')
  if (p.debtor !== undefined && p.debtor !== null) return fail('RULE:debtor')
  if (typeof p.issuedAtJalali === 'string' && p.issuedAtJalali.trim() !== '') {
    return fail('RULE:issuedAtJalali')
  }
  if (p.deductInventory === false) return fail('RULE:deductInventory')
  if (p.orderType === 'WHOLESALE' || p.orderType === 'PHONE') return fail('RULE:orderType')
  if (p.wholesaleDiscountPercent !== undefined && p.wholesaleDiscountPercent !== null) {
    return fail('RULE:wholesaleDiscountPercent')
  }
  if (p.warehousePlan !== undefined && p.warehousePlan !== null) return fail('RULE:warehousePlan')
  if (Array.isArray(p.payments)) {
    for (const raw of p.payments) {
      if (!raw || typeof raw !== 'object') continue
      const pay = raw as Record<string, unknown>
      if (pay.destination === 'MANAGER') return fail('RULE:destination')
      if (ctx.isAllowedPaymentMethod && typeof pay.methodId === 'number') {
        if (!(await ctx.isAllowedPaymentMethod(pay.methodId))) return fail('RULE:paymentKind')
      }
    }
  }
  return { ok: true }
}

/** اعتبارسنجِ سادهٔ «فقط همین فیلدها» برای کانال‌های خواندنی. */
function validateFields(allowed: readonly string[]) {
  return (p: Record<string, unknown>): AllowResult => {
    for (const key of Object.keys(p)) {
      if (!allowed.includes(key)) return fail(`FIELD:${key}`)
    }
    return { ok: true }
  }
}

// ------------------------------------------------------------------ برگشت/تعویض (۴-۱۴۳)
/**
 * ۴-۱۴۳ — برگشت و تعویضِ صندوق فرعی با قیدِ «بدون نسیه و چک»:
 *  • روشهای بازپرداخت: نقد/کارت/بارکد اعتبار/انصراف — `CARD_TO_CARD` کارِ مدیر
 *    است (درخواستِ انتقالِ معلق تا «پرداخت شد» در پنل قفل‌دار) و رد می‌شود؛
 *  • چکِ مابه‌التفاوتِ تعویض (`chequeNo/bankName/dueDateJalali`) پذیرفته نمی‌شود؛
 *  • همهٔ کلیدهای رمز/تأییدِ مدیر و قدرتهای تأیید (`force/allowRemoved/
 *    managerFullRefund/confirmOverpay/…`) یا `FIELD` یا `RULE` می‌خورند؛
 *  • methodIdهای پرداختِ مابه‌التفاوت با `ctx.isAllowedPaymentMethod` فقط
 *    نقد/کارت‌اند (نسیه/چک/سفته از دفتر اصلی رد می‌شود).
 *
 * فیلدهای *شناخته‌شدهٔ ممنوع* در فهرست می‌مانند تا ردشان با `RULE:` گزارش شود
 * (همان قرارداد `SALE_FIELDS`)؛ ناشناخته‌ها `FIELD:`.
 */
const RETURN_FIELDS = new Set([
  'invoiceId',
  'full',
  'lines',
  'note',
  'userId',
  'refundMethod',
  'refundDecision',
  'refundAmount',
  'refundReference',
  'refundNote',
  'customerCardNumber',
  'creditDays',
  // شناخته‌شده ولی ممنوع برای صندوق فرعی:
  'force',
  'allowRemoved',
  'managerFullRefund',
  'managerPassword',
  'overrideReason',
  'afterDeadlineReason',
  'confirmOverpay',
  'overpayAsCredit',
  'overpayManagerPassword',
  'cardPosOverride'
])
const RETURN_METHODS = new Set(['CASH', 'CARD', 'STORE_CREDIT', 'NONE'])
const RETURN_DECISIONS = new Set(['UNSELECTED', 'METHOD', 'DECLINED'])
const CARD16_RE = /^[0-9۰-۹]{16}$/

function isBlank(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '')
}

async function validateReturn(p: Record<string, unknown>, _ctx: AllowContext): Promise<AllowResult> {
  for (const key of Object.keys(p)) {
    if (!RETURN_FIELDS.has(key)) return fail(`FIELD:${key}`)
  }
  // قدرتهای تأیید و رمزها — فقط صندوق اصلی.
  if (p.force === true) return fail('RULE:force')
  if (p.allowRemoved === true) return fail('RULE:allowRemoved')
  if (p.managerFullRefund === true) return fail('RULE:managerFullRefund')
  if (p.confirmOverpay === true) return fail('RULE:confirmOverpay')
  if (p.overpayAsCredit === true) return fail('RULE:overpayAsCredit')
  if (!isBlank(p.managerPassword)) return fail('RULE:managerPassword')
  if (!isBlank(p.overrideReason)) return fail('RULE:overrideReason')
  if (!isBlank(p.afterDeadlineReason)) return fail('RULE:afterDeadlineReason')
  if (!isBlank(p.overpayManagerPassword)) return fail('RULE:overpayManagerPassword')
  if (p.cardPosOverride !== undefined && p.cardPosOverride !== null) return fail('RULE:cardPosOverride')
  // بازپرداخت: بدون کارت‌به‌کارت (کارِ مدیر) و بدون هیچ روشِ ناشناخته.
  if (!isBlank(p.refundMethod) && !RETURN_METHODS.has(String(p.refundMethod))) {
    return fail('RULE:refundMethod')
  }
  if (!isBlank(p.refundDecision) && !RETURN_DECISIONS.has(String(p.refundDecision))) {
    return fail('RULE:refundDecision')
  }
  if (
    p.invoiceId !== undefined &&
    !(typeof p.invoiceId === 'number' && Number.isInteger(p.invoiceId) && p.invoiceId >= 1)
  ) {
    return fail('RULE:invoiceId')
  }
  if (typeof p.customerCardNumber === 'string' && p.customerCardNumber.trim() !== '') {
    if (!CARD16_RE.test(p.customerCardNumber.trim())) return fail('RULE:customerCardNumber')
  }
  return { ok: true }
}

const EXCHANGE_FIELDS = new Set([
  'invoiceId',
  'full',
  'lines',
  'replacements',
  'note',
  'customerCardNumber',
  'userId',
  'methodId',
  'splitPayment',
  'payments',
  'exchangeCreditCode',
  'idempotencyKey',
  'requestIdempotencyKey',
  'discountTransferOption',
  'expectedDiscountTransferAmount',
  'destination',
  'invoiceDiscount',
  'invoiceTax',
  'serviceCharge',
  'expectedSettlementDiff',
  'creditDays',
  'autoCentralWithdraw',
  'refundMode',
  'exchangeSettlementDecision',
  'refundAmount',
  // شناخته‌شده ولی ممنوع برای صندوق فرعی («بدون چک» + قدرتهای مدیری):
  'force',
  'allowRemoved',
  'chequeNo',
  'bankName',
  'dueDateJalali',
  'managerPassword',
  'storeCreditManagerPassword',
  'overrideReason',
  'afterDeadlineReason',
  'cardPosOverride'
])
const EXCHANGE_REFUND_MODES = new Set(['CASH', 'CARD', 'STORE_CREDIT'])
const TRANSFER_OPTIONS = new Set(['NO', 'YES', 'YES_ZERO'])
const SETTLEMENT_DECISIONS = new Set(['UNSELECTED', 'METHOD'])

async function validateExchange(
  p: Record<string, unknown>,
  ctx: AllowContext
): Promise<AllowResult> {
  for (const key of Object.keys(p)) {
    if (!EXCHANGE_FIELDS.has(key)) return fail(`FIELD:${key}`)
  }
  if (p.force === true) return fail('RULE:force')
  if (p.allowRemoved === true) return fail('RULE:allowRemoved')
  if (!isBlank(p.chequeNo)) return fail('RULE:chequeNo')
  if (!isBlank(p.bankName)) return fail('RULE:bankName')
  if (!isBlank(p.dueDateJalali)) return fail('RULE:dueDateJalali')
  if (!isBlank(p.managerPassword)) return fail('RULE:managerPassword')
  if (!isBlank(p.storeCreditManagerPassword)) return fail('RULE:storeCreditManagerPassword')
  if (!isBlank(p.overrideReason)) return fail('RULE:overrideReason')
  if (!isBlank(p.afterDeadlineReason)) return fail('RULE:afterDeadlineReason')
  if (p.cardPosOverride !== undefined && p.cardPosOverride !== null) return fail('RULE:cardPosOverride')
  if (!isBlank(p.refundMode) && !EXCHANGE_REFUND_MODES.has(String(p.refundMode))) {
    return fail('RULE:refundMode')
  }
  if (
    !isBlank(p.exchangeSettlementDecision) &&
    !SETTLEMENT_DECISIONS.has(String(p.exchangeSettlementDecision))
  ) {
    return fail('RULE:exchangeSettlementDecision')
  }
  if (
    !isBlank(p.discountTransferOption) &&
    !TRANSFER_OPTIONS.has(String(p.discountTransferOption))
  ) {
    return fail('RULE:discountTransferOption')
  }
  if (
    p.invoiceId !== undefined &&
    !(typeof p.invoiceId === 'number' && Number.isInteger(p.invoiceId) && p.invoiceId >= 1)
  ) {
    return fail('RULE:invoiceId')
  }
  if (typeof p.customerCardNumber === 'string' && p.customerCardNumber.trim() !== '') {
    if (!CARD16_RE.test(p.customerCardNumber.trim())) return fail('RULE:customerCardNumber')
  }
  // مابه‌التفاوت: فقط نقد/کارت (نسیه/چک/سفته از دفتر اصلی رد می‌شود).
  if (ctx.isAllowedPaymentMethod && typeof p.methodId === 'number') {
    if (!(await ctx.isAllowedPaymentMethod(p.methodId))) return fail('RULE:paymentKind')
  }
  if (Array.isArray(p.payments)) {
    for (const raw of p.payments) {
      if (!raw || typeof raw !== 'object') continue
      const pay = raw as Record<string, unknown>
      if (pay.destination === 'MANAGER') return fail('RULE:destination')
      if (ctx.isAllowedPaymentMethod && typeof pay.methodId === 'number') {
        if (!(await ctx.isAllowedPaymentMethod(pay.methodId))) return fail('RULE:paymentKind')
      }
    }
  }
  return { ok: true }
}

export const TERMINAL_CHANNELS: Record<string, TerminalChannelSpec> = {
  // Midnight count is a shared central boundary, even when the cashier is on a
  // paired terminal. Status is read-only; submit/skip are idempotent writes.
  // Recount/admin and morning custody rotation are intentionally not exposed.
  'midnight-close:status': { kind: 'read', validate: validateFields([]) },
  'midnight-close:submit': { kind: 'write', validate: validateFields(['countedTotal']) },
  'midnight-close:skip': { kind: 'write', validate: validateFields([]) },
  'sale:create': { kind: 'write', validate: validateSale },
  // خواندنی‌های پنل فروش (۴-۱۴۳: جست‌وجوی کالا/بارکد، مشتری، روش‌های پرداخت،
  // وضعیت نشست/حضورانت/قفل دوره، تخفیف‌های فعال — همه از دادهٔ برنامهٔ اصلی)
  'variant:byBarcode': { kind: 'read', validate: validateFields(['barcode']) },
  'payment:methods': { kind: 'read', validate: validateFields([]) },
  'shift:current': { kind: 'read', validate: validateFields([]) },
  'custody:status': { kind: 'read', validate: validateFields([]) },
  'custody:staff:list': { kind: 'read', validate: validateFields([]) },
  'customer:byPhone': { kind: 'read', validate: validateFields(['phone']) },
  'priceAdjust:activeDiscounts': { kind: 'read', validate: validateFields(['variantIds']) },
  'sale:periodLock:status': { kind: 'read', validate: validateFields(['at', 'atJalali']) },
  // برگشت/تعویض و پیش‌نمایشهایشان (۴-۱۴۳ — «بدون نسیه و چک»)
  // جست‌وجوی فاکتور/رسید از روی بارکد یا شمارهٔ فاکتور در **همهٔ** صندوق‌ها (طرح §۳-۱ و §۵):
  // فقط خواندن؛ کدِ فاکتور از دادهٔ مرکزی خوانده می‌شود و هیچ سند یا پرداختی تغییر نمی‌کند.
  'sale:byReturnCode': { kind: 'read', validate: validateFields(['code']) },
  // صف چاپ صندوق مبدأ (معیار ۱۴): فقط کارهای همین صندوق؛ تأیید چاپ idempotent است.
  'print:jobs:pending': { kind: 'read', validate: validateFields([]) },
  'print:job:ack': { kind: 'write', validate: validateFields(['jobId']) },
  'sale:return:preview': {
    kind: 'read',
    validate: validateFields(['invoiceId', 'full', 'lines'])
  },
  'sale:exchange:preview': {
    kind: 'read',
    validate: validateFields([
      'invoiceId',
      'lines',
      'replacements',
      'full',
      'invoiceDiscount',
      'invoiceTax',
      'serviceCharge',
      'discountTransferOption',
      'refundAmount'
    ])
  },
  'sale:return': { kind: 'write', validate: validateReturn },
  'sale:exchange:create': { kind: 'write', validate: validateExchange },
  // چاپ دوباره (۴-۱۴۸ — «با قاعده‌های امروز، فقط برای سندهای همان صندوق»؛
  // قواعدِ چاپ (رمزِ چاپ دوباره، یک‌بار، همان شیفت) همان قواعدِ اصلی‌اند و
  // مالکیتِ سند در دروازه با برچسب `صندوق: N` سنجیده می‌شود.)
  'print:invoice': {
    kind: 'write',
    validate: validateFields([
      'invoiceId',
      'copies',
      'silent',
      'deviceName',
      'paidTotal',
      'profile',
      'reprint',
      'password'
    ])
  },
  'credit:seller-reprint': {
    kind: 'write',
    validate: validateFields(['id', 'reasonCode', 'explanation'])
  },
  // رسیدِ HTML برای چاپ روی چاپگرِ خودِ صندوق فرعی (مورد ۸/۹ — ساخت با اصلی،
  // چاپ محلی با print:htmlLocal که در فهرست نیست). مالکیت سند همان چکِ
  // print:invoice است (فقط سندهای همان صندوق).
  'print:invoiceHtml': {
    kind: 'read',
    validate: validateFields(['invoiceId', 'paidTotal', 'profile'])
  }
  // افزوده‌های بعدیِ دستهٔ۱۰: report:today, gate:lock, print:create …
}

export async function validateTerminalRequest(
  channel: string,
  payload: unknown,
  ctx: AllowContext = {}
): Promise<AllowResult> {
  const spec = TERMINAL_CHANNELS[channel]
  if (!spec) return fail('CHANNEL')
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return fail('PAYLOAD')
  return spec.validate(payload as Record<string, unknown>, ctx)
}

/** نوع کانال برای صف نوشتن؛ ناشناخته ⇒ null. */
export function terminalChannelKind(channel: string): TerminalChannelKind | null {
  return TERMINAL_CHANNELS[channel]?.kind ?? null
}
