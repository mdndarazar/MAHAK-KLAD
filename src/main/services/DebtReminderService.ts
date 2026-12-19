/**
 * یادآوری موعد نسیه و چک — دفتر آزمون ۴-۸۳ (فقط هشدار؛ قفل و پول جابه‌جا نمی‌کند).
 *
 *   • موعد نسیه: `AuditLog` با اکشن `DEBT_DUE_SET` (بی ستون تازه، با شاخص
 *     `[action]` و `[entity, entityId]`؛ تاریخچهٔ عوض شدن موعد می‌ماند).
 *     نبودِ ردیف ⇐ پیش‌فرض امروز: از روز بعدِ فاکتور یادآوری می‌شود.
 *   • چیپ برای هر مورد (نسیه، چک در جریانِ سررسیدشده، چک برگشتیِ پرداخت‌نشده).
 *   • ✕ هر چیپ فقط همان را می‌بندد؛ در شیفت بعد یا N ساعت بعد (هر کدام زودتر)
 *     برمی‌گردد. عدد ساعت در تنظیمات (`debtReminder.repeatHours`، پیش‌فرض ۴).
 *   • قاعدهٔ کهنهٔ «سه شیفت اول، بعد هفتگی» حذف شد (به خواست مالک، ۴-۸۳).
 *   • چیپ نسیه فقط برای بخشی از مانده می‌آید که با چکِ باز (در جریان یا
 *     برگشتی) پوشیده نیست؛ پس بارِ دوباره‌شماری وجود ندارد.
 *   • نام بدهکار فقط وقتی قفل «نسیه» خاموش یا باز است به چیپ می‌آید.
 */
import { prisma } from '../db/client'
import { SETTING_KEYS } from '@shared/receipt'
import { jalaliToday, jalaliAddDays, faDigits, money, isValidJalaliDate, toJalaliDate, toLatinDigits } from '@shared/jalali'
import { toNumberRial } from '@shared/money'
import { remainingOf } from '@shared/settlement'
import { debtAdjustmentsByInvoice, adjustmentsOrEmpty } from './invoiceDebt'
import { shiftService } from './ShiftService'
import { auditOrThrow } from './AuditService'
import { readPanelLocks } from './AuthService'
import { isPanelUnlocked } from './panelSession'
import { BusinessError } from '../errors'
import { PANEL_KEYS, isPanelLockEnabled } from '@shared/panels'
import { AuditAction, ChequeStatus, PaymentEntryKind, OrderType, SaleStatus } from '@shared/enums'

/** یک چیپِ یادآوری — همان چیزی که ردیفِ زیر نوار بالا نشان می‌دهد. */
export interface DebtReminderChip {
  /** شناسهٔ پایدار مورد: `nasiyeh:<invoiceId>` | `cheque-pending:<paymentId>` | `cheque-bounced:<paymentId>` */
  key: string
  kind: 'nasiyeh' | 'chequePending' | 'chequeBounced'
  invoiceId: number
  /** متن کامل چیپ با جداکنندهٔ هزارگان؛ نام بدهکار فقط اگر قفل اجازه دهد داخلش هست. */
  text: string
  /** ریال: بخشِ پوشیده‌نشدهٔ مانده برای نسیه، مبلغ چک برای چک‌ها. */
  amount: number
  /** موعد نسیه (محاسبه‌شده) یا سررسید چک — برای مرتب‌سازی و نمایش. */
  dueJalali: string | null
}

export interface DebtReminderView {
  items: DebtReminderChip[]
  /** ساعت تکرار پس از ✕ (از تنظیمات؛ پیش‌فرض ۴). */
  hours: number
}

export interface DismissRow {
  key: string
  shiftId: number
  at: number
}

const LOG_CAP = 300
const DEFAULT_REPEAT_HOURS = 4
const isReceived = (p: { kind?: string | null; chequeStatus?: string | null }) =>
  (p.kind ?? PaymentEntryKind.CASH) !== PaymentEntryKind.CHEQUE || p.chequeStatus === ChequeStatus.CLEARED

/** پارسِ لاگ بستن‌ها؛ ردیف‌های کهنهٔ بدون `key` (قالب پیش از ۴-۸۳) نادیده گرفته می‌شوند. */
function parseLog(raw: unknown): DismissRow[] {
  let obj: any = raw
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw) } catch { return [] }
  }
  const rows = Array.isArray(obj) ? obj : Array.isArray(obj?.items) ? obj.items : []
  const out: DismissRow[] = []
  for (const r of rows) {
    const key = String(r?.key ?? '')
    const shiftId = Math.round(Number(r?.shiftId ?? 0))
    const at = Math.round(Number(r?.at ?? 0))
    if (!key || !Number.isFinite(at) || at <= 0) continue
    out.push({ key, shiftId, at })
  }
  return out.slice(-LOG_CAP)
}

/**
 * آیا همین چیپ الان پنهان بماند؟
 *   بسته شده و هنوز هم همان شیفت است و کمتر از N ساعت گذشته → بله.
 *   شیفت عوض شده (شیفت بعد) یا N ساعت گذشته (هر کدام زودتر) → نه.
 */
export function chipHidden(
  dismiss: DismissRow | undefined,
  currentShiftId: number,
  now: Date,
  hours: number
): boolean {
  if (!dismiss) return false
  if (dismiss.shiftId !== currentShiftId) return false
  return now.getTime() - dismiss.at < Math.max(1, hours) * 3600_000
}

/** موعد مؤثر یک فاکتور: ردیف `DEBT_DUE_SET` آخر، وگرنه روز بعدِ صدور. */
export function effectiveDue(issuedAtJalali: string | null, setDue: string | null): string | null {
  if (setDue) return setDue
  return issuedAtJalali ? jalaliAddDays(issuedAtJalali, 1) : null
}

function parseDueAfter(raw: unknown): string | null {
  let obj: any = raw
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw) } catch { return null }
  }
  const v = obj?.dueJalali
  if (v == null || v === '') return null
  const s = toLatinDigits(String(v)).trim()
  return isValidJalaliDate(s) ? s : null
}

async function readLog(): Promise<DismissRow[]> {
  const row = await prisma.setting.findUnique({ where: { key: SETTING_KEYS.debtReminderLog } })
  return parseLog(row?.value ?? null)
}

async function writeLog(items: DismissRow[]): Promise<void> {
  const keep = items.slice(-LOG_CAP)
  await prisma.setting.upsert({
    where: { key: SETTING_KEYS.debtReminderLog },
    create: { key: SETTING_KEYS.debtReminderLog, value: JSON.stringify({ items: keep }) },
    update: { value: JSON.stringify({ items: keep }) }
  })
}

/** ساعت تکرار چیپ پس از ✕ (تنظیمات، پیش‌فرض ۴؛ بازهٔ معقول ۱ تا ۱۶۸). */
export async function repeatHours(): Promise<number> {
  const row = await prisma.setting.findUnique({ where: { key: SETTING_KEYS.debtReminderRepeatHours } })
  const n = Math.round(Number(String(row?.value ?? '').trim()))
  return Number.isFinite(n) && n >= 1 && n <= 168 ? n : DEFAULT_REPEAT_HOURS
}

/** قفل «نسیه» خاموش یا باز ⇐ نام بدهکار داخل چیپ؛ روشن و بسته ⇐ فقط فاکتور و مبلغ. */
async function debtorNameVisible(): Promise<boolean> {
  try {
    const locks = await readPanelLocks()
    if (!isPanelLockEnabled(locks, PANEL_KEYS.salesCredit)) return true
    return isPanelUnlocked(PANEL_KEYS.salesCredit)
  } catch {
    return false
  }
}

interface InvoiceRow {
  id: number
  receiptNo: number
  issuedAtJalali: string | null
  /** ستون‌های پولِ پریسما `bigint`اند؛ `string | number` برای ردیف‌های کهنهٔ متنی می‌ماند. */
  grandTotal: string | number | bigint
  paidTotal: string | number | bigint
  voidedAt: Date | string | null
  status: string
  orderType: string
  debtorFirstName: string | null
  debtorLastName: string | null
  customer: { name: string; isDefault: boolean } | null
}

interface PayRow {
  id: number
  invoiceId: number
  amount: string | number | bigint
  kind: string
  chequeStatus: string | null
  bankName: string | null
  dueDate: Date | string | null
  dueDateJalali: string | null
  method: { label: string } | null
  invoice: InvoiceRow | null
}

const cleanName = (first: string | null, last: string | null, customer: InvoiceRow['customer']): string => {
  const snap = [first, last].map((x) => String(x ?? '').trim()).filter(Boolean).join(' ')
  if (snap) return snap
  const cname = String(customer?.name ?? '').trim()
  if (cname && !customer?.isDefault) return cname
  return ''
}

const invoiceAlive = (inv: InvoiceRow | null): boolean =>
  !!inv && inv.voidedAt == null && inv.status !== SaleStatus.DRAFT && inv.status !== SaleStatus.CANCELED

const dueOfCheque = (p: PayRow): string | null => {
  if (p.dueDateJalali) {
    const s = toLatinDigits(p.dueDateJalali).trim()
    if (isValidJalaliDate(s)) return s
  }
  if (p.dueDate) {
    try { return toJalaliDate(new Date(p.dueDate)) } catch { return null }
  }
  return null
}

async function loadDueMap(ids: number[]): Promise<Map<number, string | null>> {
  const map = new Map<number, string | null>()
  if (!ids.length) return map
  const rows = await prisma.auditLog.findMany({
    where: { action: AuditAction.DEBT_DUE_SET, entity: 'SaleInvoice', entityId: { in: ids } },
    orderBy: { id: 'asc' },
    select: { entityId: true, after: true }
  })
  for (const r of rows) {
    if (r.entityId != null) map.set(r.entityId, parseDueAfter(r.after))
  }
  return map
}

export const debtReminderService = {
  /** خواندن موعد فعلی یک فاکتور (آخرین ردیف `DEBT_DUE_SET`). */
  async getDue(invoiceId: number): Promise<{ dueJalali: string | null }> {
    if (!Number.isFinite(invoiceId) || invoiceId <= 0) return { dueJalali: null }
    const row = await prisma.auditLog.findFirst({
      where: { action: AuditAction.DEBT_DUE_SET, entity: 'SaleInvoice', entityId: invoiceId },
      orderBy: { id: 'desc' },
      select: { after: true }
    })
    return { dueJalali: parseDueAfter(row?.after) }
  },

  /**
   * گذاشتن/عوض کردن/حذف موعد — جدا از ثبت فروش (فقط ردیف `AuditLog`؛ بدون رمز).
   * نوشتنِ شکست‌خورده بالا می‌آید تا پیام «موعد ذخیره نشد» صادق باشد (`auditOrThrow`).
   */
  async setDue(input: { invoiceId?: number; dueJalali?: string | null; userId?: number | null }): Promise<{ dueJalali: string | null }> {
    const invoiceId = Math.round(Number(input?.invoiceId ?? 0))
    if (!Number.isFinite(invoiceId) || invoiceId <= 0) throw new BusinessError('فاکتور موعد مشخص نیست.')
    const inv = await prisma.saleInvoice.findUnique({ where: { id: invoiceId }, select: { id: true } })
    if (!inv) throw new BusinessError('فاکتور پیدا نشد.')
    const raw = input?.dueJalali
    const clean = raw == null || String(raw).trim() === '' ? null : toLatinDigits(String(raw)).trim()
    if (clean !== null && !isValidJalaliDate(clean))
      throw new BusinessError('موعد پرداخت باید تاریخ شمسی درست باشد (مثل ۱۴۰۵/۱۰/۰۵).')
    const before = await this.getDue(invoiceId)
    await auditOrThrow(prisma, {
      action: AuditAction.DEBT_DUE_SET,
      entity: 'SaleInvoice',
      entityId: invoiceId,
      userId: input?.userId ?? null,
      before: JSON.stringify({ dueJalali: before.dueJalali }),
      after: JSON.stringify({ dueJalali: clean }),
      note: clean ? 'تنظیم موعد پرداخت نسیه' : 'حذف موعد پرداخت نسیه'
    })
    return { dueJalali: clean }
  },

  /** فهرست چیپ‌های الان (موخرترین وضعیت؛ بدون هیچ قفلی — فقط نام بدهکار مشروط است). */
  async due(now = new Date()): Promise<DebtReminderView> {
    const today = jalaliToday()
    const hours = await repeatHours()
    const nameVisible = await debtorNameVisible()
    const openShift = await shiftService.anyOpenShift(prisma)
    const shiftId = openShift?.id ?? 0
    const dismisses = await readLog()
    const hiddenByKey = new Map(dismisses.map((d) => [d.key, d]))

    // ۱) فاکتورهای ناموجودِ باز (نسیه‌نما) + ۲) همهٔ چک‌های باز با فاکتورشان
    const [nasiyehRows, openPays] = await Promise.all([
      prisma.saleInvoice.findMany({
        where: {
          voidedAt: null,
          status: { notIn: [SaleStatus.DRAFT, SaleStatus.CANCELED] },
          orderType: { not: OrderType.EXCHANGE }
        },
        select: {
          id: true, receiptNo: true, issuedAtJalali: true, grandTotal: true, paidTotal: true,
          voidedAt: true, status: true, orderType: true,
          debtorFirstName: true, debtorLastName: true, customer: { select: { name: true, isDefault: true } }
        },
        take: 2000,
        orderBy: { id: 'asc' }
      }),
      prisma.payment.findMany({
        where: {
          voidedAt: null,
          kind: PaymentEntryKind.CHEQUE,
          chequeStatus: { in: [ChequeStatus.PENDING, ChequeStatus.BOUNCED] }
        },
        select: {
          id: true, invoiceId: true, amount: true, kind: true, chequeStatus: true,
          bankName: true, dueDate: true, dueDateJalali: true,
          method: { select: { label: true } },
          invoice: {
            select: {
              id: true, receiptNo: true, issuedAtJalali: true, grandTotal: true, paidTotal: true,
              voidedAt: true, status: true, orderType: true,
              debtorFirstName: true, debtorLastName: true, customer: { select: { name: true, isDefault: true } }
            }
          }
        },
        take: 2000,
        orderBy: { id: 'asc' }
      })
    ])

    const ids = new Set<number>()
    for (const inv of nasiyehRows) if (invoiceAlive(inv)) ids.add(inv.id)
    for (const p of openPays) if (invoiceAlive(p.invoice)) ids.add(p.invoiceId)
    const idList = [...ids]

    // ۳) همهٔ پرداختی‌های همین فاکتورها (مانده + پوششِ چک‌های باز) و ۴) موعد ثبت‌شده
    const [pays, dueMap] = await Promise.all([
      idList.length
        ? prisma.payment.findMany({
            where: { invoiceId: { in: idList }, voidedAt: null },
            select: {
              id: true, invoiceId: true, amount: true, kind: true, chequeStatus: true,
              bankName: true, dueDate: true, dueDateJalali: true,
              method: { select: { label: true } },
              invoice: {
                select: {
                  id: true, receiptNo: true, issuedAtJalali: true, grandTotal: true, paidTotal: true,
                  voidedAt: true, status: true, orderType: true,
                  debtorFirstName: true, debtorLastName: true, customer: { select: { name: true, isDefault: true } }
                }
              }
            },
            take: 4000,
            orderBy: { id: 'asc' }
          })
        : Promise.resolve([]),
      loadDueMap(idList)
    ])

    const receivedBy = new Map<number, number>()
    const openChequeBy = new Map<number, number>()
    for (const p of pays) {
      const amt = Math.max(0, toNumberRial(p.amount))
      if (isReceived(p)) receivedBy.set(p.invoiceId, (receivedBy.get(p.invoiceId) ?? 0) + amt)
      if (p.chequeStatus === ChequeStatus.PENDING || p.chequeStatus === ChequeStatus.BOUNCED)
        openChequeBy.set(p.invoiceId, (openChequeBy.get(p.invoiceId) ?? 0) + amt)
    }
    const adjs = await debtAdjustmentsByInvoice(prisma, idList)

    // ماندهٔ همهٔ فاکتورهای زندهٔ همین مجموعه — هم برای نسیه و هم برای «چک برگشتی تا صفر شدن مانده»
    const invoiceById = new Map<number, InvoiceRow>()
    for (const inv of nasiyehRows) if (invoiceAlive(inv)) invoiceById.set(inv.id, inv)
    for (const p of openPays) if (invoiceAlive(p.invoice)) invoiceById.set(p.invoiceId, p.invoice as InvoiceRow)
    for (const p of pays) if (invoiceAlive(p.invoice)) invoiceById.set(p.invoiceId, p.invoice as InvoiceRow)

    const remainingBy = new Map<number, number>()
    for (const inv of invoiceById.values()) {
      const adj = adjustmentsOrEmpty(adjs, inv.id)
      const d = remainingOf({
        grandTotal: toNumberRial(inv.grandTotal),
        received: receivedBy.get(inv.id) ?? 0,
        returnedValue: adj.returnedValue,
        refundFromReceived: adj.refundFromReceived
      })
      if (d.remaining > 0) remainingBy.set(inv.id, d.remaining)
    }

    const items: DebtReminderChip[] = []

    // — چیپ نسیه: فقط بخشی از مانده که با چکِ باز پوشیده نیست و موعدش رسیده
    // (نامزدها عین قاعدهٔ کهنه: فاکتوری که پولِ کاملِ آن ثبت شده نسیه نیست)
    const nasiyehChips: DebtReminderChip[] = []
    for (const inv of nasiyehRows) {
      if (!invoiceAlive(inv)) continue
      const paid = toNumberRial(inv.paidTotal)
      if (!(paid < toNumberRial(inv.grandTotal) || paid === 0)) continue
      const remaining = remainingBy.get(inv.id) ?? 0
      if (!(remaining > 0)) continue
      const uncovered = Math.max(0, remaining - (openChequeBy.get(inv.id) ?? 0))
      if (!(uncovered > 0)) continue
      const due = effectiveDue(inv.issuedAtJalali, dueMap.get(inv.id) ?? null)
      if (!due || due > today) continue
      const name = nameVisible ? cleanName(inv.debtorFirstName, inv.debtorLastName, inv.customer) : ''
      nasiyehChips.push({
        key: `nasiyeh:${inv.id}`,
        kind: 'nasiyeh',
        invoiceId: inv.id,
        text: `📒 نسیه${name ? ` · ${name}` : ''} · فاکتور ${faDigits(inv.receiptNo)} · مانده ${money(uncovered)} · موعد ${due}`,
        amount: uncovered,
        dueJalali: due
      })
    }
    nasiyehChips.sort((a, b) => (a.dueJalali === b.dueJalali ? a.invoiceId - b.invoiceId : String(a.dueJalali).localeCompare(String(b.dueJalali))))
    items.push(...nasiyehChips)

    // — چیپ چک در جریانِ سررسیدشده: تا ثبت وصول یا برگشت
    const pendingChips: DebtReminderChip[] = []
    for (const p of openPays) {
      if (p.chequeStatus !== ChequeStatus.PENDING) continue
      if (!invoiceAlive(p.invoice)) continue
      const due = dueOfCheque(p)
      if (!due || due > today) continue
      const amt = Math.max(0, toNumberRial(p.amount))
      const label = String(p.bankName ?? '').trim() || String(p.method?.label ?? '').trim() || 'چک'
      const dueText = due === today ? 'سررسید امروز' : `سررسید ${due}`
      pendingChips.push({
        key: `cheque-pending:${p.id}`,
        kind: 'chequePending',
        invoiceId: p.invoiceId,
        text: `🧾 چک ${label} ${money(amt)} · ${dueText} — وصول یا برگشت را ثبت کنید`,
        amount: amt,
        dueJalali: due
      })
    }
    pendingChips.sort((a, b) => (a.dueJalali === b.dueJalali ? a.invoiceId - b.invoiceId : String(a.dueJalali).localeCompare(String(b.dueJalali))))
    items.push(...pendingChips)

    // — چیپ چک برگشتیِ پرداخت‌نشده: تا تسویه یا صفر شدن ماندهٔ فاکتور
    const bouncedChips: DebtReminderChip[] = []
    for (const p of openPays) {
      if (p.chequeStatus !== ChequeStatus.BOUNCED) continue
      if (!invoiceAlive(p.invoice)) continue
      const remaining = remainingBy.get(p.invoiceId) ?? 0
      if (!(remaining > 0)) continue
      const amt = Math.max(0, toNumberRial(p.amount))
      const label = String(p.bankName ?? '').trim() || String(p.method?.label ?? '').trim() || 'چک'
      bouncedChips.push({
        key: `cheque-bounced:${p.id}`,
        kind: 'chequeBounced',
        invoiceId: p.invoiceId,
        text: `🧾 چک برگشتی ${label} ${money(amt)} · پرداخت نشده`,
        amount: amt,
        dueJalali: dueOfCheque(p)
      })
    }
    bouncedChips.sort((a, b) => a.invoiceId - b.invoiceId)
    items.push(...bouncedChips)

    // — ✕ هر چیپ: همان مورد تا شیفت بعد یا N ساعت بعد (هر کدام زودتر) پنهان
    const visible = items.filter((c) => !chipHidden(hiddenByKey.get(c.key), shiftId, now, hours))
    return { items: visible, hours }
  },

  /** بستنِ یک چیپ با ✕ (فکر کردنِ همان مورد؛ شیفت و ساعت در لاگ می‌ماند). */
  async dismiss(input: { itemKey?: string; userId?: number | null } = {}): Promise<DebtReminderView> {
    const key = String(input?.itemKey ?? '').trim()
    if (!key) throw new BusinessError('مورد یادآوری مشخص نیست.')
    const open = await shiftService.anyOpenShift(prisma)
    const log = await readLog()
    const shiftId = open?.id ?? 0
    const next = log.filter((d) => d.key !== key)
    next.push({ key, shiftId, at: Date.now() })
    await writeLog(next)
    void input.userId
    return this.due()
  }
}
