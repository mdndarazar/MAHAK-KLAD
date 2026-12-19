import { useEffect, useState } from 'react'
import Modal from '../Modal'
import { normalizeCustomerFullName, normalizeCustomerPhone, normalizeCustomerAccountNo } from '@shared/customerContact'
import { normalizeCustomerCardNumber, isValidCustomerCardNumber } from '@shared/customerCard'

export interface CustomerCardDraft {
  fullName: string
  phone: string
  card: string
  accountNo: string
}

/**
 * پاپاپ فروشنده هنگام انتخاب «کارت‌به‌کارت مدیر» (دستور مالک ۲۰۲۶-۱۲-۰۹):
 * نام، تلفن و کارت **اجباری**؛ شماره حساب **اختیاری**. سرور نرم میماند —
 * سختگیری فقط همین‌جاست؛ قالب تلفن با ماژول مشترکِ سرور یکی است.
 */
export default function CustomerCardTransferDialog({
  open,
  onClose,
  value,
  onSave
}: {
  open: boolean
  onClose: () => void
  value: CustomerCardDraft
  onSave: (next: CustomerCardDraft) => void
}) {
  const [fullName, setFullName] = useState(value.fullName)
  const [phone, setPhone] = useState(value.phone)
  const [card, setCard] = useState(value.card)
  const [accountNo, setAccountNo] = useState(value.accountNo)
  const [err, setErr] = useState<string | null>(null)

  // با هر بار باز شدن، پیشنویس از مقدار فعلی پر میشود (مقدار ثابتِ state والد).
  useEffect(() => {
    if (!open) return
    setFullName(value.fullName)
    setPhone(value.phone)
    setCard(value.card)
    setAccountNo(value.accountNo)
    setErr(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const handleSave = () => {
    const name = normalizeCustomerFullName(fullName)
    if (!name) return setErr('نام و نام خانوادگی مشتری لازم است.')
    const digits = normalizeCustomerPhone(phone)
    if (!digits) return setErr('شماره تلفن درست نیست؛ موبایل ایران (09xxxxxxxxx) لازم است — ارقام فارسی هم پذیرفته میشود.')
    const cardDigits = normalizeCustomerCardNumber(card)
    if (!isValidCustomerCardNumber(cardDigits)) return setErr('شماره کارت درست نیست؛ ۱۶ رقم با بررسی درستی لازم است.')
    onSave({
      fullName: name,
      phone: digits,
      card: cardDigits,
      accountNo: normalizeCustomerAccountNo(accountNo) ?? ''
    })
    setErr(null)
    onClose()
  }

  return (
    <Modal open={open} title="💳 مشخصات مشتری برای کارت‌به‌کارت مدیر" onClose={onClose} width="max-w-md">
      <div className="space-y-3 text-sm">
        <div className="rounded border border-sky-300 bg-sky-50 p-2 text-xs leading-6 text-sky-900">
          نام، تلفن و شماره کارت برای ثبت لازم‌اند؛ شماره حساب اختیاری است. همین مشخصات به‌صورت کپی‌پذیر برای مدیر در
          بله و تلگرام میرود تا کارت‌به‌کارت انجام شود.
        </div>

        {err && <div className="rounded border border-rose-400 bg-rose-50 p-2 text-xs text-rose-800">{err}</div>}

        <div>
          <label className="block text-xs font-bold mb-1">نام و نام خانوادگی مشتری *</label>
          <input
            className="inp w-full text-xs"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="مثلاً: علی رضایی"
            maxLength={120}
          />
        </div>

        <div>
          <label className="block text-xs font-bold mb-1">شماره تلفن مشتری *</label>
          <input
            className="inp w-full text-xs"
            dir="ltr"
            inputMode="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="09123456789 (ارقام فارسی یا +98 هم پذیرفته میشود)"
          />
        </div>

        <div>
          <label className="block text-xs font-bold mb-1">شماره کارت مشتری (۱۶ رقم) *</label>
          <input
            className="inp w-full text-xs"
            dir="ltr"
            inputMode="numeric"
            value={card}
            onChange={(e) => setCard(e.target.value)}
            placeholder="603799… (ارقام فارسی هم پذیرفته میشود)"
          />
        </div>

        <div>
          <label className="block text-xs font-bold mb-1">شماره حساب مشتری (اختیاری)</label>
          <input
            className="inp w-full text-xs"
            dir="ltr"
            inputMode="numeric"
            value={accountNo}
            onChange={(e) => setAccountNo(e.target.value)}
            placeholder="فقط رقم، تا ۳۴ رقم"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button className="btn text-xs" onClick={onClose}>
            انصراف
          </button>
          <button className="btn btn-primary text-xs" onClick={handleSave}>
            ثبت مشخصات
          </button>
        </div>
      </div>
    </Modal>
  )
}
