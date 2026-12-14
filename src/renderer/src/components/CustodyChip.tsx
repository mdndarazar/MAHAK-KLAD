import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { createPortal } from 'react-dom'
import { call, CH } from '../lib/api'
import { money } from '@shared/jalali'
import { useTopmostModalKey } from './Modal'
import { useManagerSession } from '../hooks/useManagerSession'
import AmountInput from './AmountInput'

type Staff = { id: number; name: string; role: string; isActive: boolean; hasCustodyPin: boolean; mustChangePin: boolean }
type Status = {
  enabled: boolean
  /** Durable main-process verdict; a recovery case can govern even if a stale
   * config row says the feature is disabled. */
  governed?: boolean
  state: 'NO_SESSION' | 'ACTIVE' | 'HANDOVER_PENDING' | string
  epoch: number
  custodian: { id: number; name: string | null } | null
  shift: { id: number; name: string; openedAt: string } | null
  pendingHandover: { id: number; fromUserId: number; selectedRecipientUserId: number; startedAt: string; status?: string; resolutionKind?: string | null; countedAtStart?: number; resolutionReason?: string | null; blindCountedCash?: number | null } | null
  schedule: { planId: number; title: string; scheduledEndAt: string } | null
  schedulingPolicy?: { mode: 'SINGLE_SHIFT' | 'MULTI_SHIFT'; configured: boolean; singleShiftCustodianUserId: number | null }
  dailyBoundary?: { day: string; startAt: string; due: boolean } | null
  reminder: { due: boolean; bucket: number | null; repeatMinutes: number; scheduledEndAt: string | null }
  /** ۴-۲۲ — نوار پایان شیفت (فقط نمایش؛ رندر در ShiftEndBar). */
  shiftEnd?: {
    phase: 'ENDING_SOON' | 'WAITING' | 'FREE_OVERTIME' | 'SINGLE_DAY_END' | null
    until: string | null
    mode: 'SINGLE_SHIFT' | 'MULTI_SHIFT'
    scheduledEndAt: string | null
    autoCloseAt: string | null
    freeOvertime: boolean
    title: string | null
  } | null
  unresolvedCount: number
  unresolved: Array<{ id: number; shiftId: number; openedAt: string; nightExpectedCash: number | null; evidence?: string | null }>
  legacyBlock?: null | {
    count: number
    shiftIds: number[]
    shifts: Array<{ id: number; name: string; number: number; sessionSeq: number; dayJalali: string; openedAt: string; legacyUserName: string | null }>
  }
  /** Main exposes only that a recovery boundary remains; never its amount. */
  legacyOpeningRequired?: boolean
}

type View = 'main' | 'open' | 'managerOpen' | 'morningOpening' | 'handover' | 'accept' | 'emergency' | 'masterOverride' | 'close' | 'recover' | 'resolve' | 'changePin' | 'legacyRecovery'

/**
 * Small, opt-in custody control surface. The old ShiftSessionChip remains the
 * entire UI when the feature is off; therefore an installation can enable this
 * module only after staff credentials have been deliberately configured.
 */
export function CustodyChip({ showSetup = true, showOperations = true }: { showSetup?: boolean; showOperations?: boolean } = {}) {
  const [status, setStatus] = useState<Status | null>(null)
  const [staff, setStaff] = useState<Staff[]>([])
  const [visible, setVisible] = useState(false)
  const [view, setView] = useState<View>('main')
  const [selectedUserId, setSelectedUserId] = useState<number | ''>('')
  const [recipientId, setRecipientId] = useState<number | ''>('')
  const [password, setPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [repeatNewPassword, setRepeatNewPassword] = useState('')
  const [managerId, setManagerId] = useState<number | ''>('')
  const [managerPassword, setManagerPassword] = useState('')
  const [countedCash, setCountedCash] = useState('')
  const [note, setNote] = useState('')
  const [legacyRecoveryKey, setLegacyRecoveryKey] = useState('')
  const [legacyAcknowledged, setLegacyAcknowledged] = useState({ missedHandover: false, physicalCount: false, responsibilityBoundary: false })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dismissedReminderBucket, setDismissedReminderBucket] = useState<number | null>(null)
  const { isManager } = useManagerSession()

  const reload = useCallback(async () => {
    try {
      const next = await call<Status>(CH.custodyStatus, {})
      setStatus(next)
      setStaff(await call<Staff[]>(CH.custodyStaffList, {}))
    } catch {
      // The established shift chip remains usable if an old database has not
      // migrated yet. No renderer fallback may silently create a shift here.
    }
  }, [])

  useEffect(() => {
    void reload()
    const timer = window.setInterval(() => void reload(), 30_000)
    return () => window.clearInterval(timer)
  }, [reload])

  useTopmostModalKey(visible, (event) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    if (!busy) setVisible(false)
  })

  if (!status) return null
  // An OPEN recovery record is still a custody operation even if a stale or
  // manually altered config row says disabled. Keep the PIN/count recovery UI
  // available; hiding it would strand the drawer after legacy paths close.
  const governed = status.governed === true || status.enabled === true
  if (!governed) return isManager && showSetup ? <CustodySetup onReady={reload} policy={status.schedulingPolicy} /> : null
  if (!showOperations) return null
  const eligible = staff.filter((row) => row.isActive && row.hasCustodyPin && !row.mustChangePin && (row.role === 'CASHIER' || row.role === 'MANAGER'))
  /** Main is authoritative, but an explicitly configured single-shift dialog
   * must not misleadingly offer a name-only choice of unrelated workers. */
  const openingEligible = status.schedulingPolicy?.configured && status.schedulingPolicy.mode === 'SINGLE_SHIFT'
    ? eligible.filter((row) => row.id === status.schedulingPolicy?.singleShiftCustodianUserId)
    : eligible
  const managers = eligible.filter((row) => row.role === 'MANAGER')
  const legacyBlock = status.legacyBlock
  const nameOf = (id: number | null | undefined) => staff.find((row) => row.id === id)?.name ?? 'کارمند انتخاب‌شده'
  const reset = (next: View = 'main') => {
    setView(next)
    setPassword('')
    setNewPassword('')
    setRepeatNewPassword('')
    setManagerPassword('')
    setCountedCash('')
    setNote('')
    setError(null)
  }
  const normalHandoverDifferencePending = status.state === 'HANDOVER_RECOUNT' && status.pendingHandover?.status === 'PENDING' && status.pendingHandover?.blindCountedCash != null
  const resumeHandoverDifference = () => {
    const pending = status.pendingHandover
    reset('accept')
    if (pending?.blindCountedCash != null) setCountedCash(String(pending.blindCountedCash))
  }
  const resumeEmergency = () => {
    const pending = status.pendingHandover
    reset('emergency')
    if (pending?.status === 'EMERGENCY_RECOUNT') {
      setSelectedUserId(pending.selectedRecipientUserId)
      setCountedCash(pending.countedAtStart == null ? '' : String(pending.countedAtStart))
      setNote(pending.resolutionReason ?? '')
    }
  }
  const resumeMasterOverride = () => {
    const pending = status.pendingHandover
    reset('masterOverride')
    if (pending?.status === 'MASTER_OVERRIDE_RECOUNT') {
      setManagerId(pending.selectedRecipientUserId)
      setCountedCash(pending.countedAtStart == null ? '' : String(pending.countedAtStart))
      setNote(pending.resolutionReason ?? '')
    }
  }
  const amount = () => {
    const value = Number(countedCash)
    if (!Number.isSafeInteger(value) || value < 0) throw new Error('شمارش نقدی را به‌صورت عدد صحیحِ صفر یا بیشتر وارد کنید.')
    return value
  }
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      reset()
      await reload()
      window.dispatchEvent(new Event('mahak:shift-changed'))
    } catch (e: any) {
      setError(e?.message ?? 'عملیات انجام نشد.')
      // A failed command can still have durably frozen a blind count. Refresh
      // the server verdict so the operator sees the only safe next action.
      await reload()
    } finally {
      setBusy(false)
    }
  }
  const showReminder = !!status.reminder?.due && status.reminder.bucket !== dismissedReminderBucket
  // ۴-۲۲ — هشدار ساعت ۲۳:۵۵ تک‌شیفت به نوار قرمز تایمردار `ShiftEndBar`
  // (زیر نوار بالا، در همهٔ بخش‌ها) منتقل شد؛ اینجا فقط یادآوریِ داخلِ پنجره می‌ماند.
  const emergencyInProgress = status.state === 'HANDOVER_RECOUNT' && status.pendingHandover?.status === 'EMERGENCY_RECOUNT'
  const masterOverrideInProgress = status.state === 'HANDOVER_RECOUNT' && status.pendingHandover?.status === 'MASTER_OVERRIDE_RECOUNT'
  const title =
    status.legacyBlock
      ? `${status.legacyBlock.count} نشست قدیمی نیازمند بازیابی است`
      : normalHandoverDifferencePending
        ? `مغایرتِ شمارشِ تحویل برای ${nameOf(status.pendingHandover?.selectedRecipientUserId)} منتظر دلیل است`
      : masterOverrideInProgress
        ? `شمارش تحویل اضطراری صندوق به مدیر ${nameOf(status.pendingHandover?.selectedRecipientUserId)} در حال ثبت است`
        : emergencyInProgress
          ? `شمارش پوشش اضطراریِ ${nameOf(status.pendingHandover?.selectedRecipientUserId)} در حال ثبت است`
          : status.state === 'HANDOVER_PENDING'
            ? `تحویل در انتظار تأیید ${nameOf(status.pendingHandover?.selectedRecipientUserId)}`
            : status.state === 'ACTIVE'
              ? `صندوق: ${status.custodian?.name ?? 'مسئول نامشخص'}`
              : 'صندوق بدون مسئول فعال'

  return (
    <>
      <button
        className={`text-xs px-2 py-1 rounded whitespace-nowrap font-bold ${status.state === 'HANDOVER_PENDING' ? 'bg-rose-600 hover:bg-rose-700' : status.state === 'ACTIVE' ? 'bg-emerald-700 hover:bg-emerald-800' : 'bg-amber-500 hover:bg-amber-600'}`}
        onClick={() => { setVisible(true); reset() }}
        title="حضانت صندوق: مسئول فعلی، تحویل احرازشده و بستن نهایی"
      >
        {status.legacyBlock ? '⚠ صندوق · نیازمند بازیابی شیفت قدیمی' : normalHandoverDifferencePending ? '⚠ اختلاف تحویل نیازمند دلیل' : masterOverrideInProgress ? '⚠ تحویل اضطراری به مدیر در حال ثبت' : emergencyInProgress ? '⚠ پوشش اضطراری در حال ثبت' : status.state === 'HANDOVER_PENDING' ? '⚠ تحویل صندوق در انتظار تأیید' : status.state === 'ACTIVE' ? `صندوق · ${status.custodian?.name ?? 'فعال'}` : 'صندوق · نیازمند ورود'}
      </button>
      {visible ? createPortal(
        <div className="fixed inset-0 z-[80] bg-black/55 flex justify-center items-start overflow-auto p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setVisible(false) }}>
          <section className="w-full max-w-xl bg-white rounded-lg shadow-xl p-5 mt-8 text-slate-800" dir="rtl">
            <div className="flex items-start gap-3 border-b pb-3 mb-4">
              <div className="flex-1"><h2 className="font-bold text-lg">حضانت صندوق</h2><p className="text-xs text-slate-500 mt-1">{title} · تغییر مسئول با PIN شخصی و شمارش مستقل انجام می‌شود؛ «تحویل اضطراری صندوق به مدیر» فقط استثنای مدیر با رمز مشترک است.</p></div>
              <button className="text-slate-500 hover:text-slate-900 px-2" onClick={() => !busy && setVisible(false)} aria-label="بستن">×</button>
            </div>
            {showReminder ? <div className="mb-3 p-3 rounded border border-amber-300 bg-amber-50 text-sm"><b>یادآوری پایان برنامهٔ شیفت</b><br />برنامهٔ «{status.schedule?.title ?? 'شیفت'}» به پایان رسیده است. فروش متوقف نمی‌شود و همچنان به مسئول فعلی منتسب است؛ در زمان مناسب تحویل یا بستن نهایی را ثبت کنید.<button className="block mt-2 underline" onClick={() => setDismissedReminderBucket(status.reminder.bucket)}>فعلاً بستن این یادآوری</button></div> : null}
            {error ? <div className="mb-3 p-2 rounded bg-red-50 text-red-700 text-sm">{error}</div> : null}
            {view === 'main' ? <>
              {status.unresolvedCount ? <div className="mb-3 p-3 bg-amber-50 border border-amber-300 text-sm rounded">{status.unresolvedCount} پروندهٔ شمارشِ بازیابی دارید (شیفت رهاشده/منقضی یا مسئول آرشیوشده). هر کارمند فعال با رمز شخصی و شمارش فیزیکی می‌تواند آن را بازیابی کند؛ نه PIN مسئول قبلی و نه PIN مدیر لازم نیست. <button className="underline font-bold" onClick={() => reset('recover')}>ثبت شمارش شاهد صبح</button>{isManager ? <> <span className="text-slate-500">·</span> <button className="underline" onClick={() => reset('resolve')}>تعیین تکلیف مدیر</button></> : null}</div> : null}
              {status.legacyBlock ? <div className="mb-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm leading-6 text-amber-950"><b>نشست قدیمی نیازمند بازیابی است.</b><p className="mt-1">تا ثبت شمارش واقعی، فروش و افتتاح صندوق قفل است. بازیابی، مسئولیت فروش‌ها یا اختلاف‌های گذشته را به شما منتقل نمی‌کند؛ مسئولیت شما فقط پس از افتتاح جداگانهٔ صندوق جدید آغاز می‌شود.</p><button className="btn-primary mt-3 w-full" onClick={() => { reset('legacyRecovery'); setLegacyRecoveryKey(`legacy-${crypto.randomUUID()}`); setLegacyAcknowledged({ missedHandover: false, physicalCount: false, responsibilityBoundary: false }) }}>ثبت بازیابی شیفت قدیمی</button></div> : null}
              {status.state === 'NO_SESSION' && !status.legacyBlock ? <button className="w-full btn-primary py-3" onClick={() => reset('open')}>ورود مسئول و باز کردن صندوق</button> : null}
              {status.state === 'NO_SESSION' && !status.legacyBlock ? <button className="w-full py-3 mt-2 rounded font-bold border border-rose-400 bg-rose-50 text-rose-700 hover:bg-rose-100" onClick={() => reset('managerOpen')}>باز کردن اضطراری مدیر</button> : null}
              {status.dailyBoundary?.due ? <div className="mb-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm leading-6"><b>شمارش واقعی آغاز روز کاری ({status.dailyBoundary.day})</b><p className="mt-1">مرز مالی نیمه‌شب اعمال شده است. شیفت و فروش تا زمان ثبت شمارش بدون قفل ادامه دارند؛ این شمارش فقط مسئولیت بخش جدید را ثبت می‌کند و مغایرت بخش قبلی را به آن منتقل نمی‌کند.</p><button className="btn-primary mt-3 w-full" onClick={() => reset('morningOpening')}>ثبت شمارش کور کشو و کارت‌خوان</button></div> : null}
              {status.state === 'ACTIVE' ? <div className={`grid gap-3 ${isManager ? 'grid-cols-2 md:grid-cols-4' : 'grid-cols-3'}`}><button className="btn-secondary py-3" onClick={() => reset('handover')}>تحویل عادی</button><button className="btn-secondary py-3" onClick={() => reset('emergency')}>پوشش اضطراری</button>{isManager ? <button className="btn-secondary py-3 border-amber-400 text-amber-900" onClick={() => reset('masterOverride')}>تحویل اضطراری به مدیر</button> : null}<button className="btn-primary py-3" onClick={() => reset('close')}>بستن نهایی</button></div> : null}
              {status.state === 'HANDOVER_PENDING' ? <div className="grid grid-cols-2 gap-3"><button className="btn-primary py-3" onClick={() => reset('accept')}>تأیید تحویل‌گیرنده</button><button className="btn-secondary py-3" onClick={() => reset('handover')}>لغو با رمز تحویل‌دهنده</button></div> : null}
              {emergencyInProgress ? <div className="p-3 rounded bg-amber-50 text-sm leading-6">شمارش پوشش اضطراری برای <b>{nameOf(status.pendingHandover?.selectedRecipientUserId)}</b> موقتاً صندوق را متوقف کرده است. همان کارمند باید با همان PIN، شمارش و دلیل، ثبت را ادامه دهد.<button className="block mt-2 underline font-bold" onClick={resumeEmergency}>ادامهٔ پوشش اضطراری</button></div> : null}
              {masterOverrideInProgress ? <div className="p-3 rounded bg-amber-50 text-sm leading-6">تحویل اضطراری صندوق به مدیر <b>{nameOf(status.pendingHandover?.selectedRecipientUserId)}</b> موقتاً صندوق را متوقف کرده است. همان مدیر با همان رمز مشترک مدیر، شمارش و دلیل باید ثبت را ادامه دهد.<button className="block mt-2 underline font-bold" onClick={resumeMasterOverride}>ادامهٔ تحویل اضطراری</button></div> : null}
              {normalHandoverDifferencePending ? <div className="p-3 rounded bg-rose-50 border border-rose-200 text-sm leading-6"><b>اختلاف شمارشِ تحویل، صندوق را متوقف کرده است.</b> هیچ فروش یا محاسبهٔ تازه‌ای تا تکمیل این مرز مالی انجام نمی‌شود. فقط <b>{nameOf(status.pendingHandover?.selectedRecipientUserId)}</b> می‌تواند با همان شمارش و PIN خود دلیل اختلاف را ثبت کند؛ یا مسئول قبلی با PIN خودش تحویل را لغو کند.<div className="grid grid-cols-2 gap-2 mt-3"><button className="btn-primary" onClick={resumeHandoverDifference}>ثبت دلیل و تکمیل تحویل</button><button className="btn-secondary" onClick={() => reset('handover')}>لغو با PIN تحویل‌دهنده</button></div></div> : null}
              {staff.some((row) => row.isActive && row.hasCustodyPin && row.mustChangePin) ? <button className="mt-3 text-sm underline text-slate-700" onClick={() => reset('changePin')}>تغییر رمز موقت کارکنان</button> : null}
            </> : null}
            {view === 'open' ? <CredentialForm staff={openingEligible} selected={selectedUserId} setSelected={setSelectedUserId} password={password} setPassword={setPassword} amount={countedCash} setAmount={setCountedCash} label="مجموع فیزیکی کشو و کارت‌خوان در افتتاح" submit="باز کردن صندوق" busy={busy} onBack={() => reset()} showNote={status.legacyOpeningRequired === true} note={note} setNote={setNote} noteLabel="اگر شمارش افتتاح با شمارش بازیابی متفاوت باشد، دلیل روشن (حداقل ۱۰ حرف)" onSubmit={() => run(async () => { if (!selectedUserId) throw new Error('مسئول صندوق را انتخاب کنید.'); await call(CH.custodyOpen, status.legacyOpeningRequired
              ? { userId: selectedUserId, password, countedCash: amount(), boundaryReason: note.trim() || undefined }
              : { userId: selectedUserId, password, operationalTotal: amount() }) })} /> : null}
            {view === 'morningOpening' ? <PasswordOnly label={`برای روز کاری ${status.dailyBoundary?.day ?? 'امروز'} فقط مسئول فعلی، با PIN شخصی خودش شمارش واقعی را ثبت می‌کند. مرجع مالی از گزارش رسمی همان لحظه خوانده می‌شود؛ صفر فرضی یا شمارش نیمه‌شب جای این شمارش نیست.`} password={password} setPassword={setPassword} amount={countedCash} setAmount={setCountedCash} amountLabel="مجموع واقعی نقد کشو و کارت‌خوان" busy={busy} onBack={() => reset()} submit="ثبت شمارش آغاز روز" onSubmit={() => run(() => call(CH.custodyMorningStart, { password, operationalTotal: amount() }))} /> : null}
            {view === 'managerOpen' ? <ManagerEmergencyOpenForm staff={managers} selected={selectedUserId} setSelected={setSelectedUserId} password={password} setPassword={setPassword} amount={countedCash} setAmount={setCountedCash} reason={note} setReason={setNote} busy={busy} onBack={() => reset()} onSubmit={() => run(async () => { if (!selectedUserId) throw new Error('مدیر را انتخاب کنید.'); await call(CH.custodyManagerEmergencyOpen, { userId: selectedUserId, password, operationalTotal: amount(), reason: note.trim() }) })} /> : null}
            {view === 'legacyRecovery' && legacyBlock ? <LegacyRecoveryForm legacy={legacyBlock} staff={openingEligible} selected={selectedUserId} setSelected={setSelectedUserId} password={password} setPassword={setPassword} amount={countedCash} setAmount={setCountedCash} note={note} setNote={setNote} acknowledgements={legacyAcknowledged} setAcknowledgements={setLegacyAcknowledged} busy={busy} onBack={() => reset()} onSubmit={() => run(async () => { if (!selectedUserId) throw new Error('کارمند مجاز شیفت فعلی را انتخاب کنید.'); if (!legacyAcknowledged.missedHandover || !legacyAcknowledged.physicalCount || !legacyAcknowledged.responsibilityBoundary) throw new Error('هر سه تأیید بازیابی را بخوانید و تأیید کنید.'); await call(CH.custodyLegacyRecover, { userId: selectedUserId, password, countedCash: amount(), note: note.trim() || undefined, ackTextVersion: 'LEGACY_RECOVERY_V1', idempotencyKey: legacyRecoveryKey, seenEpoch: status.epoch, seenShiftIds: legacyBlock.shiftIds }) })} /> : null}
            {view === 'changePin' ? <ChangeTemporaryPinForm staff={staff.filter((row) => row.isActive && row.hasCustodyPin && row.mustChangePin)} selected={selectedUserId} setSelected={setSelectedUserId} temporaryPassword={password} setTemporaryPassword={setPassword} newPassword={newPassword} setNewPassword={setNewPassword} repeatNewPassword={repeatNewPassword} setRepeatNewPassword={setRepeatNewPassword} busy={busy} onBack={() => reset()} onSubmit={() => run(async () => { if (!selectedUserId) throw new Error('کارمند دارای رمز موقت را انتخاب کنید.'); if (newPassword !== repeatNewPassword) throw new Error('تکرار رمز جدید یکسان نیست.'); await call(CH.custodyPinSet, { userId: selectedUserId, currentPassword: password, newPassword }) })} /> : null}
            {view === 'handover' ? (status.state === 'HANDOVER_PENDING' || normalHandoverDifferencePending) ? <PasswordOnly label={normalHandoverDifferencePending ? "شمارشِ دارای اختلاف به‌عنوان سند باقی می‌ماند؛ فقط مسئول قبلی با PIN خودش می‌تواند تحویل متوقف‌شده را لغو و فروش را به دورهٔ مسئولیت قبلی بازگرداند." : "برای لغو تحویل، مسئول قبلی رمز خودش را وارد می‌کند"} password={password} setPassword={setPassword} busy={busy} onBack={() => reset()} submit="لغو تحویل" onSubmit={() => run(() => call(CH.custodyHandoverCancel, { handoverId: status.pendingHandover?.id, password }))} /> : <CredentialForm staff={eligible.filter((row) => row.id !== status.custodian?.id)} selected={recipientId} setSelected={setRecipientId} password={password} setPassword={setPassword} amount={countedCash} setAmount={setCountedCash} label="مجموع کور کشو و کارت‌خوان پیش از تحویل" submit="شروع تحویل" busy={busy} onBack={() => reset()} selectLabel="تحویل‌گیرنده" onSubmit={() => run(async () => { if (!recipientId) throw new Error('تحویل‌گیرنده را انتخاب کنید.'); await call(CH.custodyHandoverStart, { toUserId: recipientId, password, operationalTotal: amount(), note: note.trim() || undefined }) })} /> : null}
            {view === 'accept' ? <PasswordOnly label={`فقط ${nameOf(status.pendingHandover?.selectedRecipientUserId)} با رمز شخصی خود، مجموع کشو و کارت‌خوان را مستقل و بدون دیدن مبلغ انتظار وارد می‌کند. پس از ثبت، فقط تأیید خنثی نمایش داده می‌شود.`} password={password} setPassword={setPassword} amount={countedCash} setAmount={setCountedCash} amountLabel="مجموع فیزیکی کشو و کارت‌خوان" busy={busy} onBack={() => reset()} submit="شمارش و پذیرش تحویل" onSubmit={() => run(() => call(CH.custodyHandoverAccept, { handoverId: status.pendingHandover?.id, password, operationalTotal: amount() }))} /> : null}
            {view === 'emergency' ? <EmergencyCoverForm staff={eligible.filter((row) => row.id !== status.custodian?.id)} selected={selectedUserId} setSelected={setSelectedUserId} password={password} setPassword={setPassword} amount={countedCash} setAmount={setCountedCash} reason={note} setReason={setNote} busy={busy} inProgress={emergencyInProgress} onBack={() => reset()} onSubmit={() => run(async () => { if (!selectedUserId) throw new Error('کارمند پوشش‌دهنده را انتخاب کنید.'); await call(CH.custodyEmergencyCover, { userId: selectedUserId, password, operationalTotal: amount(), reason: note.trim() }) })} /> : null}
            {view === 'masterOverride' ? <MasterOverrideForm managers={managers.filter((row) => row.id !== status.custodian?.id)} managerId={managerId} setManagerId={setManagerId} managerPassword={managerPassword} setManagerPassword={setManagerPassword} amount={countedCash} setAmount={setCountedCash} reason={note} setReason={setNote} busy={busy} inProgress={masterOverrideInProgress} onBack={() => reset()} onSubmit={() => run(async () => { if (!managerId) throw new Error('مدیر مسئول تحویل اضطراری را انتخاب کنید.'); await call(CH.custodyMasterOverride, { managerUserId: managerId, managerPassword, operationalTotal: amount(), reason: note.trim() }) })} /> : null}
            {view === 'close' ? <PasswordOnly label="مسئول فعلی مجموع واقعی کشو و کارت‌خوان را کور و با PIN شخصی ثبت می‌کند. مبلغ انتظار یا اختلاف به او نمایش داده نمی‌شود." password={password} setPassword={setPassword} amount={countedCash} setAmount={setCountedCash} amountLabel="مجموع فیزیکی کشو و کارت‌خوان" busy={busy} onBack={() => reset()} submit="ثبت بستن نهایی" onSubmit={() => run(() => call(CH.custodyFinalClose, { password, operationalTotal: amount() }))} /> : null}
            {view === 'recover' ? <MorningRecoveryForm resolutions={status.unresolved} staff={eligible} selected={selectedUserId} setSelected={setSelectedUserId} password={password} setPassword={setPassword} amount={countedCash} setAmount={setCountedCash} note={note} setNote={setNote} busy={busy} onBack={() => reset()} onSubmit={(resolutionId: number) => run(async () => { if (!selectedUserId) throw new Error('شاهد صبح را انتخاب کنید.'); await call(CH.custodyUnattendedRecover, { resolutionId, userId: selectedUserId, password, operationalTotal: amount(), note: note.trim() || undefined }) })} /> : null}
            {view === 'resolve' ? <ResolveForm resolutions={status.unresolved} managers={managers} managerId={managerId} setManagerId={setManagerId} password={managerPassword} setPassword={setManagerPassword} amount={countedCash} setAmount={setCountedCash} note={note} setNote={setNote} busy={busy} onBack={() => reset()} onSubmit={(id: number) => run(async () => { if (!managerId) throw new Error('مدیر تصمیم‌گیرنده را انتخاب کنید.'); await call(CH.custodyUnresolvedResolve, { resolutionId: id, managerUserId: managerId, managerPassword, countedCash: amount(), reason: note.trim(), attribution: 'UNASSIGNED' }) })} /> : null}
          </section>
        </div>, document.body) : null}
    </>
  )
}

/** Initial activation is visible only inside the established manager session.
 * The main process still verifies the existing manager secret before it creates
 * the first personal manager credential, so this convenience UI is never the
 * security boundary. */
function CustodySetup({ onReady, policy }: { onReady: () => Promise<void>; policy?: Status['schedulingPolicy'] }) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const activate = async () => {
    setBusy(true); setError(null)
    try {
      // Re-read Main's canonical choice; never infer a default single-shift mode
      // from an empty installation or trust renderer-submitted policy fields.
      const current = await call<Status>(CH.custodyStatus, {})
      if (current.schedulingPolicy?.configured !== true)
        throw new Error('ابتدا روش تک‌شیفت/چندشیفت و برنامهٔ مربوط را در تنظیمات شیفت ذخیره کنید.')
      await call(CH.custodyConfigSet, { config: { enabled: true, mode: current.schedulingPolicy.mode } })
      await onReady()
      setOpen(false)
    } catch (e: any) { setError(e?.message ?? 'راه‌اندازی انجام نشد.') } finally { setBusy(false) }
  }
  const goToShiftSettings = () => { setOpen(false); navigate('/settings') }
  return <><button className="text-xs px-2 py-1 rounded whitespace-nowrap font-bold bg-amber-500 hover:bg-amber-600" onClick={() => setOpen(true)}>راه‌اندازی حضانت صندوق</button>{open ? createPortal(<div className="fixed inset-0 z-[80] bg-black/55 flex justify-center items-start overflow-auto p-4"><section className="w-full max-w-lg bg-white rounded-lg shadow-xl p-5 mt-8 text-slate-800" dir="rtl"><h2 className="font-bold text-lg border-b pb-3">راه‌اندازی حضانت صندوق</h2>{policy?.configured ? <><p className="text-sm leading-6 mt-3">روش انتخاب‌شده: <b>{policy.mode === 'SINGLE_SHIFT' ? 'تک‌شیفت' : 'چندشیفت'}</b>. حضانت فقط با همین انتخاب ذخیره‌شده فعال می‌شود؛ انتخاب یا برنامهٔ ضمنی نداریم.</p><p className="text-xs leading-5 mt-3 text-slate-600">پس از فعال‌سازی، مسئول مجاز با PIN شخصی و شمارش فیزیکی می‌تواند کار را آغاز کند. در چندشیفت، کارکنان و ساعت‌های هر شیفت از همان تنظیمات خوانده می‌شوند.</p></> : <><p className="text-sm leading-6 mt-3">پیش از شروع فروش، مدیر باید در <b>تنظیمات ← شیفت</b> صریحاً تک‌شیفت یا چندشیفت را انتخاب کند؛ در تک‌شیفت مسئول اصلی روزانه و در چندشیفت ساعت‌ها و کارکنان هر شیفت را ذخیره کند.</p><p className="text-xs leading-5 mt-3 text-slate-600">تا پیش از ذخیرهٔ این انتخاب، حضانت فعال و نخستین فروش آزاد نمی‌شود. پس از ذخیره به این بخش برگردید و حضانت را فعال کنید.</p></>}{error ? <div className="my-3 p-2 rounded bg-red-50 text-red-700 text-sm">{error}</div> : null}<div className="flex gap-2 mt-5"><button className="btn-secondary flex-1" disabled={busy} onClick={() => setOpen(false)}>انصراف</button>{policy?.configured ? <button className="btn-primary flex-1" disabled={busy} onClick={() => void activate()}>{busy ? 'در حال فعال‌سازی…' : `فعال‌سازی ${policy.mode === 'SINGLE_SHIFT' ? 'تک‌شیفت' : 'چندشیفت'}`}</button> : <button className="btn-primary flex-1" disabled={busy} onClick={goToShiftSettings}>رفتن به تنظیمات شیفت</button>}</div></section></div>, document.body) : null}</>
}

function ChangeTemporaryPinForm({ staff, selected, setSelected, temporaryPassword, setTemporaryPassword, newPassword, setNewPassword, repeatNewPassword, setRepeatNewPassword, busy, onBack, onSubmit }: any) {
  return <div className="space-y-3"><p className="text-sm leading-6 bg-slate-50 p-3 rounded">رمز موقت فقط برای یک‌بار استفاده است. هر کارمند فقط با رمز موقت خودش می‌تواند رمز شخصی خود را تعیین کند؛ مدیر هرگز رمز نهایی را نمی‌بیند.</p><label className="block text-sm">کارمند<select className="input mt-1 w-full" value={selected} onChange={(e) => setSelected(e.target.value ? Number(e.target.value) : '')}><option value="">انتخاب کنید…</option>{staff.map((row: Staff) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label><label className="block text-sm">رمز موقت<input className="input mt-1 w-full" type="password" value={temporaryPassword} onChange={(e) => setTemporaryPassword(e.target.value)} autoComplete="current-password" /></label><label className="block text-sm">رمز شخصی جدید<input className="input mt-1 w-full" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" /></label><label className="block text-sm">تکرار رمز شخصی<input className="input mt-1 w-full" type="password" value={repeatNewPassword} onChange={(e) => setRepeatNewPassword(e.target.value)} autoComplete="new-password" /></label><div className="flex gap-2"><button className="btn-secondary flex-1" onClick={onBack} disabled={busy}>بازگشت</button><button className="btn-primary flex-1" onClick={onSubmit} disabled={busy}>{busy ? 'در حال ثبت…' : 'ثبت رمز شخصی'}</button></div></div>
}

function CredentialForm({ staff, selected, setSelected, password, setPassword, amount, setAmount, label, submit, busy, onBack, onSubmit, selectLabel = 'مسئول صندوق', amountLabel = 'شمارش نقدی', showNote = false, note, setNote, noteLabel }: any) {
  return <div className="space-y-3">{showNote ? <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm leading-6 text-amber-950"><b>افتتاح مستقل پس از بازیابی</b><p className="mt-1">دوباره، بدون دیدن مبلغ بازیابی، کشو را شمارش کنید. اگر برنامه اختلاف را تشخیص دهد، همین دلیل کوتاه لازم می‌شود؛ این اختلاف فروش را متوقف یا تأیید مدیر را لازم نمی‌کند.</p></div> : null}<label className="block text-sm">{selectLabel}<select className="input mt-1 w-full" value={selected} onChange={(e) => setSelected(e.target.value ? Number(e.target.value) : '')}><option value="">انتخاب کنید…</option>{staff.map((row: Staff) => <option key={row.id} value={row.id}>{row.name} ({row.role === 'MANAGER' ? 'مدیر' : 'صندوقدار'})</option>)}</select></label><label className="block text-sm">رمز شخصی<input className="input mt-1 w-full" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label><label className="block text-sm">{label}<AmountInput value={amount} onChange={setAmount} placeholder="۰" /></label>{showNote ? <label className="block text-sm">{noteLabel}<textarea className="input mt-1 w-full" value={note} onChange={(e) => setNote(e.target.value)} placeholder="فقط در صورت اختلاف، دلیل ثبت می‌شود." /></label> : null}<div className="flex gap-2"><button className="btn-secondary flex-1" onClick={onBack} disabled={busy}>بازگشت</button><button className="btn-primary flex-1" onClick={onSubmit} disabled={busy}>{busy ? 'در حال ثبت…' : submit}</button></div></div>
}
function LegacyRecoveryForm({ legacy, staff, selected, setSelected, password, setPassword, amount, setAmount, note, setNote, acknowledgements, setAcknowledgements, busy, onBack, onSubmit }: any) {
  const needsNote = legacy.count > 1 || String(amount).trim() === '0'
  const setAck = (key: string, value: boolean) => setAcknowledgements((prior: any) => ({ ...prior, [key]: value }))
  return <div className="space-y-3"><div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm leading-6 text-amber-950"><b>بازیابی نشست‌های قدیمی</b><p className="mt-1">این عملیات فقط شمارش واقعی فعلی را به‌عنوان سند پایان دورهٔ قدیم ثبت می‌کند. فروش‌ها، کسری‌ها و اضافه‌های گذشته به شما منتقل نمی‌شوند. پس از ثبت، باید جداگانه صندوق جدید را با شمارش افتتاح خودتان باز کنید.</p></div><div className="rounded border border-slate-200 bg-slate-50 p-3 text-sm"><b>نشست‌های نیازمند بازیابی</b><ul className="mt-2 list-disc pr-5 space-y-1">{legacy.shifts.map((row: any) => <li key={row.id}>#{row.id} · {row.name} · {row.dayJalali || 'روز ثبت‌نشده'} · {row.legacyUserName ? `ثبت‌شده در سیستم قدیم به نام ${row.legacyUserName}` : 'ثبت‌کنندهٔ قدیمی نامشخص'}</li>)}</ul><p className="mt-2 text-xs text-slate-600">مبلغ مورد انتظار عمداً پیش از شمارش نمایش داده نمی‌شود.</p></div><label className="block text-sm">کارمند مجاز شیفت فعلی<select className="input mt-1 w-full" value={selected} onChange={(e) => setSelected(e.target.value ? Number(e.target.value) : '')}><option value="">انتخاب کنید…</option>{staff.map((row: Staff) => <option key={row.id} value={row.id}>{row.name} ({row.role === 'MANAGER' ? 'مدیر' : 'صندوقدار'})</option>)}</select></label><label className="block text-sm">PIN شخصی<input className="input mt-1 w-full" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label><label className="block text-sm">شمارش واقعی فعلی کشو<AmountInput value={amount} onChange={setAmount} placeholder="۰" /></label><div className="space-y-2 rounded border border-slate-200 p-3 text-sm"><label className="flex gap-2"><input type="checkbox" checked={acknowledgements.missedHandover} onChange={(e) => setAck('missedHandover', e.target.checked)} />تحویل عادی قبلی انجام نشده یا این نشست‌ها نیازمند بازیابی‌اند.</label><label className="flex gap-2"><input type="checkbox" checked={acknowledgements.physicalCount} onChange={(e) => setAck('physicalCount', e.target.checked)} />مبلغ بالا را واقعاً از پول موجود در کشو شمارش کرده‌ام.</label><label className="flex gap-2"><input type="checkbox" checked={acknowledgements.responsibilityBoundary} onChange={(e) => setAck('responsibilityBoundary', e.target.checked)} />می‌دانم مسئولیت فروش‌ها، کسری‌ها و اضافه‌های نشست‌های قدیمی به من منتقل نمی‌شود؛ مسئولیت من فقط پس از افتتاح جدید آغاز می‌شود.</label></div><label className="block text-sm">یادداشت بازیابی {needsNote ? <b className="text-rose-700">(اجباری)</b> : <span className="text-slate-500">(در صورت نیاز)</span>}<textarea className="input mt-1 w-full" value={note} onChange={(e) => setNote(e.target.value)} placeholder="برای نمونه: تحویل شب قبل انجام نشده و شمارش واقعی صبح ثبت شد." /></label><p className="text-xs leading-5 text-slate-500">اگر محاسبهٔ انتظارِ دادهٔ قدیمی ناقص باشد، برنامه ممکن است یادداشت را الزامی کند؛ مبلغ سیستم پیش از شمارش به شما نمایش داده نمی‌شود.</p><div className="flex gap-2"><button className="btn-secondary flex-1" onClick={onBack} disabled={busy}>بازگشت</button><button className="btn-primary flex-1" onClick={onSubmit} disabled={busy}>{busy ? 'در حال ثبت…' : 'ثبت بازیابی و ادامه'}</button></div></div>
}

function ManagerEmergencyOpenForm({ staff, selected, setSelected, password, setPassword, amount, setAmount, reason, setReason, busy, onBack, onSubmit }: any) {
  return <div className="space-y-3"><p className="text-sm leading-6 bg-rose-50 border border-rose-200 p-3 rounded"><b>باز کردن اضطراری مدیر</b> فقط وقتی صندوق بسته است (هیچ مسئول فعالی ندارد) و فقط برای مدیر با رمز شخصیِ غیرموقتِ خودش، در تک‌شیفت و چندشیفت و هر ساعتی. از آن لحظه مدیر مسئول صندوق است تا تحویل یا بستن؛ تنظیمات (مسئول اصلی روزانه و تیک شیفت‌ها) عوض نمی‌شود. این راه جدا از «پوشش اضطراری» و «تحویل اضطراری به مدیر» است.</p><label className="block text-sm">مدیر<select className="input mt-1 w-full" value={selected} onChange={(e) => setSelected(e.target.value ? Number(e.target.value) : '')}><option value="">انتخاب کنید…</option>{staff.map((row: Staff) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label><label className="block text-sm">رمز شخصی مدیر<input className="input mt-1 w-full" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label><label className="block text-sm">مجموع فیزیکی کشو و کارت‌خوان<AmountInput value={amount} onChange={setAmount} placeholder="۰" /></label><label className="block text-sm">دلیل باز کردن اضطراری (حداقل ۱۰ حرف)<textarea className="input mt-1 w-full" value={reason} onChange={(e) => setReason(e.target.value)} /></label><div className="flex gap-2"><button className="btn-secondary flex-1" onClick={onBack} disabled={busy}>بازگشت</button><button className="flex-1 rounded px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold disabled:opacity-50" disabled={busy} onClick={onSubmit}>{busy ? 'در حال ثبت…' : 'ثبت باز کردن اضطراری مدیر'}</button></div></div>
}

function EmergencyCoverForm({ staff, selected, setSelected, password, setPassword, amount, setAmount, reason, setReason, busy, inProgress, onBack, onSubmit }: any) {
  return <div className="space-y-3"><p className="text-sm leading-6 bg-rose-50 border border-rose-200 p-3 rounded"><b>پوشش اضطراری</b> فقط وقتی استفاده می‌شود که مسئول فعلی حاضر نیست. شخص پوشش‌دهنده با PIN خودش و شمارش فیزیکی مسئولیت دورهٔ تازه را می‌گیرد؛ دلیل و اختلاف روی دورهٔ مسئول قبلی می‌ماند.</p>{inProgress ? <p className="text-xs leading-5 text-amber-800">برای ادامه، دقیقاً همان کارمند، شمارش و دلیل ثبت‌شده را وارد کنید.</p> : null}<label className="block text-sm">کارمند پوشش‌دهنده<select className="input mt-1 w-full" value={selected} onChange={(e) => setSelected(e.target.value ? Number(e.target.value) : '')}><option value="">انتخاب کنید…</option>{staff.map((row: Staff) => <option key={row.id} value={row.id}>{row.name} ({row.role === 'MANAGER' ? 'مدیر' : 'صندوقدار'})</option>)}</select></label><label className="block text-sm">PIN شخصی کارمند پوشش‌دهنده<input className="input mt-1 w-full" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label><label className="block text-sm">مجموع فیزیکی کشو و کارت‌خوان<AmountInput value={amount} onChange={setAmount} placeholder="۰" /></label><label className="block text-sm">دلیل اضطراری (حداقل ۱۰ حرف)<textarea className="input mt-1 w-full" value={reason} onChange={(e) => setReason(e.target.value)} /></label><div className="flex gap-2"><button className="btn-secondary flex-1" onClick={onBack} disabled={busy}>بازگشت</button><button className="btn-primary flex-1" disabled={busy} onClick={onSubmit}>{busy ? 'در حال ثبت…' : inProgress ? 'ادامه و تکمیل پوشش' : 'ثبت پوشش اضطراری'}</button></div></div>
}
function MasterOverrideForm({ managers, managerId, setManagerId, managerPassword, setManagerPassword, amount, setAmount, reason, setReason, busy, inProgress, onBack, onSubmit }: any) {
  return <div className="space-y-3"><p className="text-sm leading-6 bg-rose-50 border border-rose-200 p-3 rounded"><b>تحویل اضطراری صندوق به مدیر</b> مسیر استثناییِ مدیر است، نه تحویل عادی: مدیر فعالِ انتخاب‌شده با <b>رمز مشترک مدیر</b> و شمارش فیزیکی، مسئولیت بخش جدید را می‌پذیرد. اختلاف و دلیل روی بخش مسئول قبلی ثبت می‌شود؛ رمز شخصی مدیر در این فرم وارد نمی‌شود.</p>{inProgress ? <p className="text-xs leading-5 text-amber-800">برای ادامه، دقیقاً همان مدیر، شمارش و دلیل ثبت‌شده را با رمز مشترک مدیر وارد کنید.</p> : null}<label className="block text-sm">مدیر مسئول تحویل اضطراری<select className="input mt-1 w-full" value={managerId} onChange={(e) => setManagerId(e.target.value ? Number(e.target.value) : '')}><option value="">انتخاب کنید…</option>{managers.map((row: Staff) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label><label className="block text-sm">رمز مشترک مدیر<input className="input mt-1 w-full" type="password" value={managerPassword} onChange={(e) => setManagerPassword(e.target.value)} autoComplete="current-password" /></label><label className="block text-sm">مجموع فیزیکی کشو و کارت‌خوان<AmountInput value={amount} onChange={setAmount} placeholder="۰" /></label><label className="block text-sm">دلیل تحویل اضطراری (حداقل ۱۰ حرف)<textarea className="input mt-1 w-full" value={reason} onChange={(e) => setReason(e.target.value)} /></label><div className="flex gap-2"><button className="btn-secondary flex-1" onClick={onBack} disabled={busy}>بازگشت</button><button className="btn-primary flex-1" disabled={busy} onClick={onSubmit}>{busy ? 'در حال ثبت…' : inProgress ? 'ادامه و تکمیل تحویل اضطراری' : 'ثبت تحویل اضطراری به مدیر'}</button></div></div>
}
function PasswordOnly({ label, password, setPassword, amount, setAmount, note, setNote, noteLabel = 'یادداشت (برای بستن خالی ضروری است)', amountLabel = 'شمارش نقدی', submit, busy, onBack, onSubmit }: any) {
  return <div className="space-y-3"><p className="text-sm leading-6 bg-slate-50 p-3 rounded">{label}</p><label className="block text-sm">رمز شخصی<input className="input mt-1 w-full" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>{setAmount ? <label className="block text-sm">{amountLabel}<AmountInput value={amount} onChange={setAmount} placeholder="۰" /></label> : null}{setNote ? <label className="block text-sm">{noteLabel}<textarea className="input mt-1 w-full" value={note} onChange={(e) => setNote(e.target.value)} /></label> : null}<div className="flex gap-2"><button className="btn-secondary flex-1" onClick={onBack} disabled={busy}>بازگشت</button><button className="btn-primary flex-1" onClick={onSubmit} disabled={busy}>{busy ? 'در حال ثبت…' : submit}</button></div></div>
}
function MorningRecoveryForm({ resolutions, staff, selected, setSelected, password, setPassword, amount, setAmount, note, setNote, busy, onBack, onSubmit }: any) {
  const [resolutionId, setResolutionId] = useState<number | ''>(resolutions[0]?.id ?? '')
  return <div className="space-y-3"><p className="text-sm leading-6 bg-amber-50 p-3 rounded">این شمارش، سند بخش صندوقِ رهاشده یا مسئول آرشیوشده را با مبلغ واقعی می‌بندد؛ مسئولیت صندوق جدید ایجاد نمی‌کند. پس از آن، مسئول بعدی باید جداگانه با PIN و شمارش خودش صندوق را باز کند.</p><label className="block text-sm">پروندهٔ شمارش بازیابی<select className="input mt-1 w-full" value={resolutionId} onChange={(e) => setResolutionId(Number(e.target.value))}>{resolutions.map((row: any) => <option key={row.id} value={row.id}>{row.evidence === 'CUSTODIAN_ARCHIVED' ? 'مسئول آرشیوشده' : 'شیفت رهاشده'} · نشست {row.shiftId}{row.nightExpectedCash != null ? ` · نقد مورد انتظار ${money(row.nightExpectedCash)}` : ''}</option>)}</select></label><label className="block text-sm">شاهد صبح<select className="input mt-1 w-full" value={selected} onChange={(e) => setSelected(e.target.value ? Number(e.target.value) : '')}><option value="">انتخاب کنید…</option>{staff.map((row: Staff) => <option key={row.id} value={row.id}>{row.name} ({row.role === 'MANAGER' ? 'مدیر' : 'صندوقدار'})</option>)}</select></label><label className="block text-sm">رمز شخصی شاهد<input className="input mt-1 w-full" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label><label className="block text-sm">مجموع کشو و کارت‌خوان<AmountInput value={amount} onChange={setAmount} placeholder="۰" /></label><label className="block text-sm">یادداشت شاهد (در صورت مغایرت طبق سیاست صندوق لازم است)<textarea className="input mt-1 w-full" value={note} onChange={(e) => setNote(e.target.value)} /></label><div className="flex gap-2"><button className="btn-secondary flex-1" onClick={onBack} disabled={busy}>بازگشت</button><button className="btn-primary flex-1" disabled={busy || !resolutionId} onClick={() => onSubmit(resolutionId)}>{busy ? 'در حال ثبت…' : 'ثبت شمارش صبح'}</button></div></div>
}
function ResolveForm({ resolutions, managers, managerId, setManagerId, password, setPassword, amount, setAmount, note, setNote, busy, onBack, onSubmit }: any) {
  const [resolutionId, setResolutionId] = useState<number | ''>(resolutions[0]?.id ?? '')
  return <div className="space-y-3"><p className="text-sm bg-amber-50 p-3 rounded">این تصمیم فقط پروندهٔ بازیابی گذشته را می‌بندد و مسئولیت صندوق فعال را تغییر نمی‌دهد.</p><label className="block text-sm">پروندهٔ بازیابی<select className="input mt-1 w-full" value={resolutionId} onChange={(e) => setResolutionId(Number(e.target.value))}>{resolutions.map((row: any) => <option key={row.id} value={row.id}>{row.evidence === 'CUSTODIAN_ARCHIVED' ? 'مسئول آرشیوشده' : 'شیفت رهاشده'} · نشست {row.shiftId}{row.nightExpectedCash != null ? ` · انتظار ${money(row.nightExpectedCash)}` : ''}</option>)}</select></label><label className="block text-sm">مدیر تصمیم‌گیرنده<select className="input mt-1 w-full" value={managerId} onChange={(e) => setManagerId(e.target.value ? Number(e.target.value) : '')}><option value="">انتخاب کنید…</option>{managers.map((row: Staff) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label><label className="block text-sm">رمز مدیر<input className="input mt-1 w-full" type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></label><label className="block text-sm">شمارش نقدی شب<AmountInput value={amount} onChange={setAmount} /></label><label className="block text-sm">دلیل تصمیم (حداقل ۱۰ حرف)<textarea className="input mt-1 w-full" value={note} onChange={(e) => setNote(e.target.value)} /></label><div className="flex gap-2"><button className="btn-secondary flex-1" onClick={onBack} disabled={busy}>بازگشت</button><button className="btn-primary flex-1" disabled={busy || !resolutionId} onClick={() => onSubmit(resolutionId)}>{busy ? 'در حال ثبت…' : 'ثبت تصمیم مدیر'}</button></div></div>
}
