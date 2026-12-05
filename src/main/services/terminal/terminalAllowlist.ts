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
  /** آیا این methodId از نوع نقد/کارت است؟ (دفتر اصلی تزریق می‌کند) */
  isAllowedPaymentMethod?: (methodId: number) => boolean
}

export type AllowResult = { ok: true } | { ok: false; error: string }

export interface TerminalChannelSpec {
  kind: TerminalChannelKind
  validate(payload: Record<string, unknown>, ctx: AllowContext): AllowResult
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

function validateSale(p: Record<string, unknown>, ctx: AllowContext): AllowResult {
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
        if (!ctx.isAllowedPaymentMethod(pay.methodId)) return fail('RULE:paymentKind')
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

export const TERMINAL_CHANNELS: Record<string, TerminalChannelSpec> = {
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
  'sale:periodLock:status': { kind: 'read', validate: validateFields(['at', 'atJalali']) }
  // افزوده‌های بعدیِ دستهٔ۱۰: sale:return, sale:exchange, report:today,
  // gate:lock, print:create …
}

export function validateTerminalRequest(
  channel: string,
  payload: unknown,
  ctx: AllowContext = {}
): AllowResult {
  const spec = TERMINAL_CHANNELS[channel]
  if (!spec) return fail('CHANNEL')
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return fail('PAYLOAD')
  return spec.validate(payload as Record<string, unknown>, ctx)
}

/** نوع کانال برای صف نوشتن؛ ناشناخته ⇒ null. */
export function terminalChannelKind(channel: string): TerminalChannelKind | null {
  return TERMINAL_CHANNELS[channel]?.kind ?? null
}
