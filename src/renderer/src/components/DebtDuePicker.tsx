import { useState } from 'react'
import { faDigits, jalaliToday, jalaliAddDays, jalaliAddMonths } from '@shared/jalali'
import JalaliDateInput from './JalaliDateInput'

/**
 * دفتر آزمون ۴-۸۳ — «موعد پرداخت» اختیاریِ نسیه: دکمه‌های «۱ هفته»، «۲ هفته»،
 * «۱ ماه» و «تاریخ». خالی ⇐ مثل امروز (از روز بعدِ فاکتور یادآوری می‌شود).
 * کنترل‌شده است: هر جا (صندوق فروش، فاکتور عمده، پنجرهٔ پرداختی‌ها) خودِ
 * صفحه تصمیم می‌گیرد که مقدار را نگه دارد یا همان لحظه ذخیره کند.
 */
export default function DebtDuePicker({
  value,
  onChange,
  compact = false
}: {
  value: string | null
  onChange: (v: string | null) => void
  compact?: boolean
}) {
  const [pickDate, setPickDate] = useState(false)
  const today = jalaliToday()
  const presets: Array<[string, string]> = [
    ['۱ هفته', jalaliAddDays(today, 7)],
    ['۲ هفته', jalaliAddDays(today, 14)],
    ['۱ ماه', jalaliAddMonths(today, 1)]
  ]
  return (
    <div className={`flex flex-wrap items-center gap-1 ${compact ? 'text-[11px]' : 'text-xs'}`}>
      <span className="kbd">موعد پرداخت (اختیاری)</span>
      {presets.map(([label, date]) => (
        <button
          key={label}
          type="button"
          className={`btn py-0.5 px-2 ${value === date ? 'btn-primary' : ''}`}
          onClick={() => {
            onChange(date)
            setPickDate(false)
          }}
        >
          {label}
        </button>
      ))}
      <button
        type="button"
        className={`btn py-0.5 px-2 ${pickDate ? 'btn-primary' : ''}`}
        onClick={() => setPickDate((v) => !v)}
      >
        تاریخ
      </button>
      {value ? (
        <span className="kbd">
          موعد: {faDigits(value)}{' '}
          <button type="button" className="text-rose-700 font-bold px-1" title="حذف موعد" onClick={() => onChange(null)}>
            ✕
          </button>
        </span>
      ) : (
        <span className="kbd opacity-70">خالی = از روز بعدِ فاکتور</span>
      )}
      {pickDate ? (
        <JalaliDateInput value={value ?? ''} onChange={(v) => onChange(v || null)} className="inp w-32 py-0.5" autoFocus />
      ) : null}
    </div>
  )
}
