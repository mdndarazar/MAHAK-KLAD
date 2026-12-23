import React from 'react'
import { money } from '@shared/jalali'

export interface RewardExchangeDisclosureGrant {
  grantId: number
  basisAtIssue: number
  threshold: number
  rewardAmount: number
  clawback: number
  unusedAmount: number
  reasonCode: 'BASIS_BELOW_THRESHOLD'
}

export interface RewardExchangeDisclosureProps {
  basisN: number
  grants: RewardExchangeDisclosureGrant[]
  returnTotal: number
  exchangeTotal: number
  grossEligibleReturn: number
  moneyRefund: number
  sourceCreditRefund: number
  clawback: number
  netRefund: number
  customerOwes: number
}

/** Plain-language preview only; this component never chooses or records settlement. */
export default function RewardExchangeDisclosure(props: RewardExchangeDisclosureProps) {
  const { basisN, grants, returnTotal, exchangeTotal, grossEligibleReturn, moneyRefund, sourceCreditRefund, clawback, netRefund, customerOwes } = props
  if (grants.length === 0 && clawback <= 0) return null
  return (
    <div className="col-span-2 md:col-span-4 rounded border border-amber-300 bg-white p-3 space-y-2" data-testid="exchange-reward-readonly-disclosure" aria-live="polite">
      <b>چرا مبلغ بازپرداخت تغییر کرده؟</b>
      {grants.map((item) => (
        <div key={item.grantId} className="rounded bg-amber-50 p-2 space-y-1">
          <div>بعد از این برگشت و تعویض، مبلغ خریدِ پاداش‌دهنده به {money(basisN)} ریال می‌رسد و از حد لازمِ {money(item.threshold)} ریال کمتر می‌شود؛ بنابراین بارکد پاداش {money(item.rewardAmount)} ریالی باطل خواهد شد.</div>
          <div>مشتری قبلاً {money(item.clawback)} ریال از پاداش را خرج کرده است. این مبلغ از پولی که در این برگشت قرار است به او پس بدهیم کم می‌شود.</div>
          {item.unusedAmount > 0 && (
            <div>از پاداش، {money(item.unusedAmount)} ریال خرج‌نشده مانده است؛ این مانده باطل می‌شود و دیگر قابل استفاده نیست. برای این مانده بارکد تازه‌ای صادر نمی‌شود.</div>
          )}
        </div>
      ))}
      <div>ارزش کالای برگشتی {money(returnTotal)} ریال است و کالای جایگزین {money(exchangeTotal)} ریال.</div>
      <div>ارزشِ قابل بازگشت پیش از حساب‌کردن پاداش {money(grossEligibleReturn)} ریال است؛ پس از حساب‌کردن {money(clawback)} ریال پاداش خرج‌شده، بازگشت خالص {money(netRefund)} ریال می‌شود.</div>
      <div>از مبلغ خالص، {money(moneyRefund)} ریال به‌صورت وجه واقعی و {money(sourceCreditRefund)} ریال به‌صورت اعتبارِ همان نوع برمی‌گردد؛ اعتبار نقد نمی‌شود.</div>
      {customerOwes > 0 ? (
        <div className="font-bold text-rose-800">پولِ قابل بازپرداخت برای پوشاندن کل مبلغ پاداش کافی نیست؛ مشتری فقط تفاوتِ {money(customerOwes)} ریال را نقد یا با کارت می‌پردازد. فقط همین پولی که واقعاً دریافت شود در دریافتی صندوق/کارت ثبت می‌شود.</div>
      ) : (
        <div className="font-bold text-emerald-800">مشتری پول جداگانه‌ای بابت پاداش نمی‌پردازد؛ بازپرداخت خالص {money(netRefund)} ریال است و طبق روش تسویهٔ انتخاب‌شده پرداخت یا به اعتبار خرید تبدیل می‌شود.</div>
      )}
      <div className="kbd">اگر مشتری بعداً کالایی را که با بخشِ تسویه‌شدهٔ این پاداش خریده برگرداند، همان سهم مانند اعتبار خرید عادی به او برمی‌گردد؛ پاداش باطل‌شده دوباره فعال نمی‌شود.</div>
      <div className="kbd">این فقط پیش‌نمایش است؛ مبلغ نهایی هنگام ثبت دوباره محاسبه می‌شود.</div>
    </div>
  )
}
