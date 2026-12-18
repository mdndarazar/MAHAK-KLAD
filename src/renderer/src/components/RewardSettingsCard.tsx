import { useEffect, useRef, useState } from 'react'
import { call, CH } from '../lib/api'
import PasswordField from './PasswordField'
import { toLatinDigits } from '@shared/jalali'
import { SETTING_KEYS } from '@shared/receipt'
import { DEFAULT_REWARD_SETTINGS, parseRewardSettings, validateRewardSettingsInput } from '@shared/rewardCredit'

/** تنظیم پاداش از تنظیمات اعتبار برگشت/تعویض مستقل است. */
export default function RewardSettingsCard() {
  const [enabled, setEnabled] = useState(false)
  const [threshold, setThreshold] = useState('')
  const [reward, setReward] = useState('')
  const [password, setPassword] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const busy = useRef(false)

  useEffect(() => {
    let active = true
    call<string | null>(CH.settingsGet, { key: SETTING_KEYS.creditReward }).then((raw) => {
      if (!active) return
      const value = raw == null ? DEFAULT_REWARD_SETTINGS : parseRewardSettings(raw)
      setEnabled(value.enabled)
      setThreshold(value.thresholdX == null ? '' : String(value.thresholdX))
      setReward(value.rewardY == null ? '' : String(value.rewardY))
      setLoaded(true)
    }).catch((err: unknown) => {
      if (active) setError(`تنظیمات پاداش خوانده نشد؛ برای جلوگیری از بازنویسی، ذخیره غیرفعال است. ${err instanceof Error ? err.message : ''}`)
    })
    return () => { active = false }
  }, [])

  async function save() {
    if (!loaded || busy.current) return
    const result = validateRewardSettingsInput({ enabled, thresholdX: toLatinDigits(threshold).trim(), rewardY: toLatinDigits(reward).trim() })
    if (!result.ok) { setError(result.message); setNotice(null); return }
    busy.current = true
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      await call(CH.settingsSet, { key: SETTING_KEYS.creditReward, value: JSON.stringify(result.value), managerPassword: toLatinDigits(password).trim() })
      setThreshold(result.value.thresholdX == null ? '' : String(result.value.thresholdX))
      setReward(result.value.rewardY == null ? '' : String(result.value.rewardY))
      setNotice('تنظیمات پاداش ذخیره شد؛ تغییر فقط بر صدورهای بعدی اثر دارد.')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'ذخیرهٔ تنظیمات پاداش انجام نشد.')
    } finally {
      setPassword('')
      setSaving(false)
      busy.current = false
    }
  }

  return (
    <section className="bg-white rounded shadow p-4 space-y-3" aria-label="تنظیمات پاداش خرید">
      <h3 className="font-bold">پاداش خرید</h3>
      <p className="kbd">بارکد پاداش: بی‌انقضا · بدون محدودیت دفعات · تا تمام شدن مبلغ. این قواعد ثابت‌اند.</p>
      <p className="text-amber-800 bg-amber-50 rounded p-2">تسویهٔ برگشت و تعویض در حال تکمیل است؛ اگر پاداش خرج‌شده باطل شود، فعلاً عملیات برای جلوگیری از خطای مالی ثبت نمی‌شود.</p>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={enabled} disabled={!loaded || saving} onChange={(event) => setEnabled(event.target.checked)} />
        فعال‌سازی پاداش خرید
      </label>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        <label>آستانهٔ هر پله (ریال)
          <input className="inp" type="text" inputMode="numeric" dir="ltr" value={threshold} disabled={!loaded || saving} onChange={(event) => setThreshold(event.target.value)} />
        </label>
        <label>مبلغ پاداش هر پله (ریال)
          <input className="inp" type="text" inputMode="numeric" dir="ltr" value={reward} disabled={!loaded || saving} onChange={(event) => setReward(event.target.value)} />
        </label>
      </div>
      <p className="kbd">اگر آستانه یا مبلغ پاداش صفر یا خالی باشد، حتی با فعال بودن تنظیم، پاداشی صادر نمی‌شود.</p>
      <label>رمز مدیر برای ذخیرهٔ تنظیمات پاداش
        <PasswordField value={password} onChange={(event) => setPassword(event.target.value)} disabled={!loaded || saving} />
      </label>
      {error && <p role="alert" className="text-rose-700">{error}</p>}
      {notice && <p role="status" className="text-emerald-700">{notice}</p>}
      <button type="button" className="btn" onClick={() => void save()} disabled={!loaded || saving}>ذخیرهٔ تنظیمات پاداش</button>
    </section>
  )
}
