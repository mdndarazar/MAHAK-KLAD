/**
 * دفتر آزمون ۴-۸۸ — «خط زرد» زیر کادرِ تلفن (مشترکِ پنل فروش تکی و فاکتور عمده).
 *
 * یک پیاده‌سازی برای هر دو پنل («فروش تکی و عمده یکسان» — بند ۵):
 *
 *   • تلفن کامل (۸ رقم) ⇐ با تأخیر کوتاه «آخرین نام و ماندهٔ این شماره» از
 *     `sale:debtor:summary` می‌آید (بدون قفل — تصویب مالک TL-D30).
 *   • نام فقط وقتی پر می‌شود که **هر دو** کادر خالی باشند؛ فروشنده می‌تواند
 *     عوض کند و کادرِ پر هرگز دست نمی‌خورد.
 *   • خط زرد: «این شماره N فاکتور باز دارد · مانده X» (+ «چک در جریان Y»
 *     جدا). کلیک ⇐ صورت‌حساب ۴-۸۷ با همان شماره — قفل «نسیه» سمت سرور.
 *   • «سقف نسیه» (تنظیمات فروش): فقط‌هشدار، بی‌رمز، بی‌توقف، بی‌پنجرهٔ
 *     تأیید — این کامپوننت هیچ محاسبهٔ پولی نمی‌کند؛ عدد را صفحهٔ میزبان
 *     می‌دهد و متن را `@shared/receipt` می‌سازد.
 */
import { useEffect, useState } from 'react'
import { call, CH } from '../lib/api'
import { debtCapWarningText, debtSummaryLineText } from '@shared/receipt'
import DebtorStatement from './DebtorStatement'
import type { DebtorStatementSummary } from '@shared/types'

export default function DebtorPhoneHint({
  phone,
  invoiceCredit,
  capRial,
  first,
  last,
  onFill
}: {
  /** تلفنِ همین حالا روی کادر (هر شکلی) */
  phone: string
  /** نسیهٔ همین فاکتور — عدد صفحه (POS: creditRemaining، عمده: saleDebt) */
  invoiceCredit: number
  /** «سقف نسیه» از تنظیمات فروش؛ ۰/خالی = خاموش */
  capRial: number
  /** کادرهای نام فعلی — فقط وقتی هر دو خالی‌اند پر می‌شوند */
  first: string
  last: string
  onFill: (firstName: string, lastName: string) => void
}) {
  const [summary, setSummary] = useState<DebtorStatementSummary | null>(null)
  const [tick, setTick] = useState(0)
  const [stmtPhone, setStmtPhone] = useState<string | null>(null)
  const digits = (phone.match(/[0-9۰-۹]/g) ?? []).length

  useEffect(() => {
    if (digits < 8) {
      setSummary(null)
      return
    }
    let alive = true
    const timer = setTimeout(() => {
      call<DebtorStatementSummary>(CH.debtorSummary, { phone })
        .then((s) => void (alive && setSummary(s && s.found ? s : null)))
        .catch(() => void (alive && setSummary(null)))
    }, 350)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [phone, digits, tick])

  useEffect(() => {
    if (!summary?.found) return
    if (first || last) return // کادرِ پر دست نمی‌خورد
    if (summary.firstName || summary.lastName) onFill(summary.firstName ?? '', summary.lastName ?? '')
  }, [summary, first, last, onFill])

  const line = summary?.found ? debtSummaryLineText(summary) : null
  const cap =
    digits >= 8
      ? debtCapWarningText({
          capRial,
          prevRemaining: summary?.found ? summary.totalRemaining : 0,
          invoiceCredit
        })
      : null
  if (!line && !cap) return null

  return (
    <>
      <div className="rounded border border-amber-400 bg-amber-100 px-2 py-1 space-y-0.5 text-amber-900">
        {line ? (
          <button
            type="button"
            className="text-right font-bold underline decoration-dotted"
            title="باز کردن صورت‌حساب این شماره (با قفل «نسیه» اگر روشن باشد)"
            onClick={() => setStmtPhone(phone.trim())}
          >
            {line}
          </button>
        ) : null}
        {cap ? <div className="font-bold">{cap}</div> : null}
      </div>
      {/* کلیک ⇐ صورت‌حساب ۴-۸۷؛ قفل «نسیه» روی کانال، سمت سرور */}
      <DebtorStatement
        open={stmtPhone != null}
        invoiceId={null}
        phone={stmtPhone}
        onClose={() => setStmtPhone(null)}
        onChanged={() => setTick((t) => t + 1)}
      />
    </>
  )
}
