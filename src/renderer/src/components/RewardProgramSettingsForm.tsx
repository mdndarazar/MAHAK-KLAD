import type { RewardSettings } from '@shared/rewardCredit'
import { money } from '@shared/jalali'
import { CheckField } from './CreditPickers'

export default function RewardProgramSettingsForm({
  settings,
  setSettings,
  onSave,
  busy,
  passwordRequired
}: {
  settings: RewardSettings
  setSettings: (next: RewardSettings) => void
  onSave: () => void
  busy: boolean
  passwordRequired: boolean
}) {
  const setAmount = (key: 'thresholdX' | 'rewardY', raw: string) => {
    if (raw === '') return setSettings({ ...settings, [key]: null })
    const value = Number(raw)
    setSettings({ ...settings, [key]: value })
  }
  const valid = (value: number | null) => value == null || (Number.isSafeInteger(value) && value >= 0)
  const validAmounts = valid(settings.thresholdX) && valid(settings.rewardY)
  const canIssue = settings.enabled && (settings.thresholdX ?? 0) > 0 && (settings.rewardY ?? 0) > 0

  return (
    <section className="bg-white rounded shadow p-4 space-y-3 border-2 border-amber-300" aria-label="تنظیمات پاداش خرید">
      <div>
        <h2 className="font-bold text-base">پاداش خرید با بارکد اعتباری</h2>
        <p className="kbd leading-6">
          X آستانهٔ مبلغ خالص اقلام فاکتور و Y مبلغ بارکد پاداش است. هر دو به ریال‌اند.
          تنظیم فقط روی صدورهای بعدی اثر دارد؛ آستانه و مبلغ هر پاداش صادرشده در سابقهٔ همان فاکتور ثابت می‌ماند.
        </p>
      </div>
      <CheckField
        label="صدور بارکد پاداش خرید فعال باشد"
        checked={settings.enabled}
        onChange={(enabled) => setSettings({ ...settings, enabled })}
        hint="خاموش‌کردن، صدورهای آینده را متوقف می‌کند؛ بارکدهای قبلی را پاک یا خرج‌شده نمی‌کند."
      />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <label className="block">
          <span>آستانهٔ صدور X (ریال)</span>
          <input className="inp" type="number" min="0" step="1" inputMode="numeric" dir="ltr"
            value={settings.thresholdX ?? ''} onChange={(e) => setAmount('thresholdX', e.target.value)} />
          <span className="kbd">مثال: {money(100_000_000)} ریال</span>
        </label>
        <label className="block">
          <span>مبلغ هر پاداش Y (ریال)</span>
          <input className="inp" type="number" min="0" step="1" inputMode="numeric" dir="ltr"
            value={settings.rewardY ?? ''} onChange={(e) => setAmount('rewardY', e.target.value)} />
          <span className="kbd">مثال: {money(500_000)} ریال</span>
        </label>
      </div>
      {!validAmounts && <div className="bg-rose-50 border border-rose-300 rounded p-2 text-rose-800">X و Y باید عدد صحیح نامنفی باشند.</div>}
      {settings.enabled && !canIssue && <div className="bg-amber-50 border border-amber-300 rounded p-2 text-amber-900">برای صدور، فعال‌بودن تنظیم و مقدار مثبت برای X و Y لازم است.</div>}
      {passwordRequired && <p className="kbd">برای ذخیره، رمز مدیر یا رمز تنظیمات اعتبار را در کادر رمز همین صفحه وارد کن.</p>}
      <button className="btn btn-primary" type="button" disabled={busy || !validAmounts} onClick={onSave}>
        {busy ? 'در حال ذخیره…' : 'ذخیرهٔ تنظیمات پاداش'}
      </button>
    </section>
  )
}
