import { faDigits, money } from '@shared/jalali'

/**
 * دفتر آزمون ۴-۷۸ — «خلاصهٔ برگشت، پیش از ثبت»: زیر کالاهای انتخاب‌شده. همهٔ
 * اعداد از پیش‌نمایش فقط‌خوانندهٔ سرور می‌آید (`sale:return:preview` یا
 * `sale:exchange:preview`)؛ اینجا هیچ عددی ساخته نمی‌شود. جمعِ چهار خط همیشه
 * برابر ارزش برگشت (در تعویض: مازاد بر کالای تازه) است.
 */

export type FundingFourLines = { creditDebt: number; barcode: number; cheque: number; money: number }
export type FundingCheque = {
  id: number
  chequeNo: string | null
  dueDateJalali: string | null
  status: string
  amount: number
  exceedsAfter?: boolean
}
export type FundingPreview = {
  ok: boolean
  error?: string
  returnTotal?: number
  debtBefore?: number
  reward?: { basisBefore: number; basisAfter: number; voidCount: number; clawback: number } | null
  rewardSettlement?: { refundDue: number; netRefund: number; customerPays: number } | null
  rewardExchangeSettlement?: { effectiveDiff: number; netRefund: number; customerPays: number } | null
  fourLines?: FundingFourLines
  payments?: Array<{ kind: string; label: string; amount: number; barcode?: boolean }>
  creditGap?: number
  cheques?: FundingCheque[]
  projection?: { remainingAfter: number; autoVoidIds: number[]; needReviewIds: number[]; clearedChequeTotal: number }
}

export const chequeStatusLabel = (status: string): string =>
  status === 'PENDING' ? 'در جریان' : status === 'CLEARED' ? 'پاس شد' : status === 'BOUNCED' ? 'برگشت خورد' : status || '—'

export function chequeFate(
  preview: FundingPreview | null | undefined,
  chequeId: number
): 'عودت خودکار' | 'نیاز به بازبینی' | 'دست نمی‌خورد' {
  if (preview?.projection?.autoVoidIds?.includes(chequeId)) return 'عودت خودکار'
  if (preview?.projection?.needReviewIds?.includes(chequeId)) return 'نیاز به بازبینی'
  return 'دست نمی‌خورد'
}

export default function ReturnFundingSummary({
  mode,
  preview
}: {
  mode: 'return' | 'exchange'
  preview: FundingPreview | null
}) {
  if (!preview) return null
  if (!preview.ok) {
    return (
      <div className="bg-white rounded shadow p-2 text-sm text-rose-700" data-testid="return-funding-summary">
        خلاصهٔ برگشت: {preview.error ?? 'پیش‌نمایش در دسترس نیست.'}
      </div>
    )
  }
  const four = preview.fourLines
  if (!four) return null
  const family = (preview.cheques ?? []).filter((c) => c.status === 'PENDING' || c.status === 'BOUNCED')
  const sum = four.creditDebt + four.barcode + four.cheque + four.money
  const value = preview.returnTotal ?? 0
  const clearedTotal = preview.projection?.clearedChequeTotal ?? 0
  const paymentsLine = (preview.payments ?? []).map((p) => `${p.label} ${money(p.amount)}`).join(' · ')
  return (
    <div className="bg-white rounded shadow p-2 space-y-1 text-sm leading-6" data-testid="return-funding-summary">
      <b>خلاصهٔ برگشت (پیش از ثبت)</b>
      {preview.reward && (
        <div className="rounded border border-amber-400 bg-amber-50 p-2" role="status">
          <b>پیش‌بینی پاداش</b>
          <div>مبنای زنجیره: {money(preview.reward.basisBefore)} ← پس از {mode === 'exchange' ? 'تعویض' : 'برگشت'} {money(preview.reward.basisAfter)} ریال</div>
          {preview.reward.voidCount > 0
            ? <div>با این {mode === 'exchange' ? 'تعویض' : 'برگشت'} {faDigits(preview.reward.voidCount)} پاداش باطل می‌شود؛ مبلغ مصرف‌شده: {money(preview.reward.clawback)} ریال.</div>
            : <div>پاداش با این {mode === 'exchange' ? 'تعویض' : 'برگشت'} معتبر می‌ماند.</div>}
          {mode === 'return' && preview.rewardSettlement && (
            <div data-testid="reward-settlement-preview">
              <div>سهم وجه واقعی پیش از تسویه: {money(preview.rewardSettlement.refundDue)} ریال</div>
              <div>بازپرداخت خالص پیش‌بینی‌شده: {money(preview.rewardSettlement.netRefund)} ریال</div>
              <div>کسری پیش‌بینی‌شده برای پرداخت مشتری: {money(preview.rewardSettlement.customerPays)} ریال</div>
              <div className="text-xs">فقط برآورد برگشت ساده، بدون بازپرداخت قبلی یا چک؛ انتخاب روش و تأیید پرداخت هنوز فعال نیست.</div>
            </div>
          )}
          {mode === 'exchange' && preview.rewardExchangeSettlement && (
            <div data-testid="reward-exchange-settlement-preview">
              <div>بازپرداخت خالص پیش‌بینی‌شدهٔ تعویض: {money(preview.rewardExchangeSettlement.netRefund)} ریال</div>
              <div>مبلغ پیش‌بینی‌شده برای پرداخت مشتری: {money(preview.rewardExchangeSettlement.customerPays)} ریال</div>
              <div className="text-xs">فقط برآورد تعویض ساده با پرداخت نقد/کارت؛ انتخاب روش و تأیید پرداخت هنوز فعال نیست.</div>
            </div>
          )}
          {preview.reward.clawback > 0 && <div className="font-bold text-rose-700">تسویهٔ پاداش مصرف‌شده هنوز فعال نیست؛ این {mode === 'exchange' ? 'تعویض' : 'برگشت'} فعلاً ثبت نمی‌شود.</div>}
          <div className="text-xs">این پیش‌بینی فقط برای اطلاع است و هنگام ثبت دوباره محاسبه می‌شود.</div>
        </div>
      )}
      <div className="kbd">
        مشتری چه پرداخته: {paymentsLine || '—'}
        {(preview.creditGap ?? 0) > 0 && <> · نسیه {money(preview.creditGap!)}</>}
      </div>
      <div className="kbd">
        {mode === 'exchange' ? 'مازاد کالای برگشتی بر کالای تازه' : 'ارزش کالای برگشتی'}: {money(value)} ریال
        {preview.debtBefore != null && <> · باقی‌ماندهٔ بدهی پیش از برگشت: {money(preview.debtBefore)} ریال</>}
      </div>
      {preview.reward && preview.reward.clawback > 0 && (
        <div className="font-semibold text-amber-900" data-testid="reward-funding-before-settlement">
          چهار خط زیر پیش از کسر پاداش مصرف‌شده‌اند و مبلغ نهایی پرداخت یا بازپرداخت نیستند.
        </div>
      )}
      <ul data-testid="return-four-lines">
        <li>۱. کم شدن نسیه/بدهی: {money(four.creditDebt)} ریال</li>
        <li>
          ۲. برگشت به بارکد: {money(four.barcode)} ریال
          {four.barcode > 0 && <span className="text-slate-500"> (به خودِ بارکد یا بارکد جانشین، طبق قاعدهٔ بارکد)</span>}
        </li>
        {family.length > 0 && (
          <li>
            ۳. چک: {money(four.cheque)} ریال
            {family.map((c) => (
              <span key={c.id} className="block kbd">
                چک {c.chequeNo ? `شماره ${faDigits(c.chequeNo)}` : ''} به مبلغ {money(c.amount)} · سررسید{' '}
                {c.dueDateJalali ? faDigits(c.dueDateJalali) : '—'} · {chequeStatusLabel(c.status)} — پس از ثبت:{' '}
                {chequeFate(preview, c.id)}
              </span>
            ))}
          </li>
        )}
        <li>
          ۴. سهم پولی مشتری: {money(four.money)} ریال
          {four.money > 0 && clearedTotal > 0 && (
            <span className="block kbd">
              {money(clearedTotal)} ریال از این پول با چک به حساب مدیر رفته بود؛ می‌توانید «کارت‌به‌کارت توسط مدیر» را
              بزنید.
            </span>
          )}
        </li>
      </ul>
      <div className="kbd text-slate-600">
        جمع چهار خط: {money(sum)} ریال {sum === value ? '= ارزش برگشت' : `در برابر ارزش ${money(value)} ریال`}
      </div>
    </div>
  )
}
