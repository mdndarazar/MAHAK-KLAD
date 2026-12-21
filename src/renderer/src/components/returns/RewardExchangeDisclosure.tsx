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
  grossRealMoney: number
  clawback: number
  netRefund: number
  customerOwes: number
}

/** Read-only server-preview explanation; this component never chooses or submits a settlement. */
export default function RewardExchangeDisclosure(props: RewardExchangeDisclosureProps) {
  const { basisN, grants, returnTotal, exchangeTotal, grossRealMoney, clawback, netRefund, customerOwes } = props
  if (grants.length === 0 && clawback <= 0) return null
  return (
    <div className="col-span-2 md:col-span-4 rounded border border-amber-300 bg-white p-3 space-y-2" data-testid="exchange-reward-readonly-disclosure" aria-live="polite">
      <b>خلاصهٔ فقط‌خواندنی تسویهٔ پاداش و وجه واقعی</b>
      {grants.map((grant) => (
        <div key={grant.grantId} className="rounded bg-amber-50 p-2 space-y-1">
          <div>مبنای ثبت پاداش: <b>{money(grant.basisAtIssue)}</b> ریال؛ پاداش صادرشده: <b>{money(grant.rewardAmount)}</b> ریال.</div>
          <div>مبنای زنجیره پس از این تعویض: <b>{money(basisN)}</b> ریال؛ آستانهٔ این پاداش: <b>{money(grant.threshold)}</b> ریال.</div>
          <div className="font-bold text-amber-900">مبنای پس از تعویض زیر آستانه است؛ این grant و بارکد پاداش آن با ثبت تعویض باطل می‌شود.</div>
          <div>مبلغ پاداشی که قبلاً خرج شده و در این تسویه منظور می‌شود (x): <b>{money(grant.clawback)}</b> ریال. ماندهٔ خرج‌نشدهٔ بارکد: <b>{money(grant.unusedAmount)}</b> ریال.</div>
        </div>
      ))}
      <div>ارزش کالای برگشتی: <b>{money(returnTotal)}</b> ریال؛ کالای جایگزین: <b>{money(exchangeTotal)}</b> ریال.</div>
      <div>وجه واقعیِ قابل‌تسویه پیش از x: <b>{money(grossRealMoney)}</b> ریال؛ کسر پاداش خرج‌شده: <b>− {money(clawback)}</b> ریال.</div>
      {customerOwes > 0
        ? <div className="font-bold text-rose-800">بازپرداخت وجه واقعی برای مشتری صفر است و مشتری باید <b>{money(customerOwes)}</b> ریال بابت تفاوت x به فروشگاه بپردازد.</div>
        : <div className="font-bold text-emerald-800">بازپرداخت خالصِ قابل‌تسویه: <b>{money(netRefund)}</b> ریال. با انتخاب نقد، حداکثر این مبلغ نقدی پرداخت می‌شود؛ اگر مبلغ نقدی کمتری تعیین شود، مانده طبق فرم تسویه به اعتبار می‌رود. با انتخاب اعتبار خرید، این مبلغ به‌صورت بارکد صادر می‌شود.</div>}
      <div className="kbd">این خلاصه فقط برای توضیح است: هیچ روش تسویه‌ای انتخاب یا ثبت نمی‌کند و هیچ مبلغی را پرداخت/صادر نمی‌کند. روش تسویه را جداگانه مثل روال معمول انتخاب کنید.</div>
    </div>
  )
}
