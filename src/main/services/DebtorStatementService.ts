/**
 * دفتر آزمون ۴-۸۷ — «صورت‌حساب بدهکار» (فقط خواندنی).
 *
 * یک کلیک روی ردیف فهرست نسیه (یا دکمهٔ پنجرهٔ «پرداختی‌ها / اقساط») همهٔ
 * فاکتورهای همان بدهکار را در یک صفحه می‌آورد:
 *
 *   • **هویت:** شناسایی با `phoneTail` — دقیقاً همان قاعدهٔ `findCustomerByPhone`
 *     (`0912…`، `912…`، `+98912…` یکی‌اند) — و برای فاکتورهای بی‌تلفنِ دادهٔ
 *     قدیمی با نام کامل (مورد ۷ سند). فاکتوری که تلفنِ *دیگری* دارد با نام
 *     به این صورت‌حساب نمی‌آید.
 *   • **پول و چک:** ماندهٔ هر فاکتور و «سنجش چک» عیناً از `salesService.payments`
 *     می‌آید — همان تابعی که پنجرهٔ «پرداختی‌ها / اقساط» می‌خواند؛ پس جمعِ
 *     صورت‌حساب، تب نسیه و پنجرهٔ پرداختی‌ها هیچ‌وقت دو عدد متفاوت نشان
 *     نمی‌دهند. چکِ در جریان پول دریافت‌شده نیست و از مانده کم نمی‌شود.
 *   • **هیچ نوشتنی** در این سرویس نیست (آزمون `tl-4-87`).
 *   • **قفل:** کانال IPC پشت `assertSalesCreditRead` (همان قفل «نسیه»)؛ قفل
 *     تازه‌ای ساخته نمی‌شود.
 *   • **موعد (۴-۸۳):** ستونش هست؛ مقدارش تا پیاده‌سازی آن بند `null` می‌ماند
 *     (بدون مهاجرت؛ خواندن `DEBT_DUE_SET` با ۴-۸۳ همین‌جا می‌نشیند).
 *
 * حجم (§۲-۱): پرس‌وجو در دسته‌های ثابت ۴۰۰تایی خوانده می‌شود؛ نتیجه فقط
 * فاکتورهای یک بدهکار است (بازهٔ تاریخی نامحدودِ روزانه نیست).
 */
import type { Prisma } from '@prisma/client'
import { prisma } from '../db/client'
import { BusinessError } from '../errors'
import { phoneTail } from './PartyService'
import { REPORT_EXCLUDED_SALE_STATUSES, debtorSnapshotName, salesService } from './SalesService'
import type {
  DebtorStatementInput,
  DebtorStatementInvoice,
  DebtorStatementSummary,
  DebtorStatementView
} from '@shared/types'

/** هر پرس‌وجو در دسته‌های ثابت خوانده می‌شود تا حجمِ یکجا سربار نشود. */
const READ_BATCH = 400
/** نام مشتریِ سراسری هرگز کلید نامِ صورت‌حساب نیست (هزاران فاکتور بی‌هویت). */
const GENERIC_CUSTOMER_NAME = 'مشتری عمومی'
/** حداقل دنبالهٔ معنادار برای تطبیق تلفن — همان سقف `findCustomerByPhone`. */
const MIN_TAIL = 7

const clean = (v: unknown): string => String(v ?? '').trim().replace(/\s+/g, ' ')

/** ردیفِ خوانده‌شده از فاکتورها — شکل مشترک صورت‌حساب (۴-۸۷) و خلاصهٔ شماره (۴-۸۸). */
interface CandidateInvoice {
  id: number
  receiptNo: number
  issuedAt: Date | string
  issuedAtJalali: string | null
  orderType: string
  debtorFirstName: string | null
  debtorLastName: string | null
  debtorPhone: string | null
  customer: { name: string; phone: string | null; isDefault: boolean } | null
}

/**
 * شاخه‌های SQLِ فقط‌تلفن (هر سه شکل یک شماره): `endsWith` فقط «نامزد» می‌آورد؛
 * تساوی دقیق `phoneTail` در `matchesPhoneTail` همین‌جا سنجیده می‌شود.
 */
function phoneBranches(tail: string): Prisma.SaleInvoiceWhereInput[] {
  if (tail.length < MIN_TAIL) return []
  return [{ debtorPhone: { endsWith: tail } }, { customer: { phone: { endsWith: tail } } }]
}

/** تطبیق نهاییِ تلفن: تلفنِ بدهکار یا تلفنِ مشتریِ ثبت‌شده ⇐ دُمای دقیق برابر. */
function matchesPhoneTail(inv: CandidateInvoice, tail: string): boolean {
  if (tail.length < MIN_TAIL) return false
  const debtor = clean(inv.debtorPhone)
  if (debtor && phoneTail(debtor) === tail) return true
  const customer = clean(inv.customer?.phone)
  if (customer && phoneTail(customer) === tail) return true
  return false
}

/** خواندن همهٔ کاندیداها در دسته‌های ثابت — همان حلقهٔ §۲-۱ برای هر دو پرسش. */
async function loadCandidates(where: Prisma.SaleInvoiceWhereInput): Promise<CandidateInvoice[]> {
  const out: CandidateInvoice[] = []
  for (let batchSkip = 0; ; batchSkip += READ_BATCH) {
    const batch = await prisma.saleInvoice.findMany({
      where,
      include: { customer: { select: { name: true, phone: true, isDefault: true } } },
      orderBy: [{ issuedAt: 'asc' }, { receiptNo: 'asc' }, { id: 'asc' }],
      skip: batchSkip,
      take: READ_BATCH
    })
    out.push(...(batch as unknown as CandidateInvoice[]))
    if (batch.length < READ_BATCH) break
  }
  return out
}

interface StatementSeed {
  /** تلفن همان‌طور که روی فاکتور/مشتری ثبت شده (برای نمایش) */
  phone: string | null
  /** نام کامل بدهکار (بدون «مشتری عمومی») */
  name: string | null
  firstName: string | null
  lastName: string | null
}

/**
 * هویت بدهکار: از خودِ فاکتور (مسیر دکمهٔ «صورت‌حساب») یا از ورودی مستقیم.
 * نام فقط وقتی «کامل» است کلید می‌شود؛ نامِ تک‌کلمه‌ای/عمومی رد می‌شود.
 */
async function resolveSeed(input: DebtorStatementInput): Promise<StatementSeed> {
  const invoiceId = Number(input.invoiceId ?? 0)
  if (invoiceId) {
    const inv = await prisma.saleInvoice.findUnique({
      where: { id: invoiceId },
      include: { customer: { select: { name: true, phone: true, isDefault: true } } }
    })
    if (!inv) throw new BusinessError('این فاکتور پیدا نشد؛ صورت‌حساب باز نشد.')
    const firstName = clean(inv.debtorFirstName) || null
    const lastName = clean(inv.debtorLastName) || null
    const registered = inv.customer && !inv.customer.isDefault ? inv.customer : null
    const phone = clean(inv.debtorPhone) || clean(registered?.phone) || null
    let name = debtorSnapshotName(inv) || clean(registered?.name) || null
    if (name === GENERIC_CUSTOMER_NAME) name = null
    if (!phone && !name)
      throw new BusinessError('این فاکتور نه شماره تلفن دارد و نه نام بدهکار اختصاصی؛ صورت‌حساب با این ردیف ممکن نیست.')
    return { phone, name, firstName, lastName }
  }
  const phone = clean(input.phone) || null
  const full = clean(input.name) || null
  const name = full === GENERIC_CUSTOMER_NAME ? null : full
  const tail = phoneTail(phone)
  if (tail.length < MIN_TAIL && !name)
    throw new BusinessError('برای صورت‌حساب باید شماره تلفن کامل یا نام کامل بدهکار مشخص باشد.')
  // نام فقط برای مسیر بدون invoiceId دو تکه می‌شود (نام/نام خانوادگی فرم POS)؛
  // مسیر اصلی (دکمهٔ ردیف) همیشه از خودِ فاکتور first/last دقیق می‌گیرد.
  const sp = name ? name.indexOf(' ') : -1
  const firstName = sp > 0 ? name!.slice(0, sp) : null
  const lastName = sp > 0 ? name!.slice(sp + 1) : null
  return { phone: phone || null, name, firstName, lastName }
}

export const debtorStatementService = {
  /**
   * صورت‌حساب یک بدهکار — فقط خواندنی. `input.invoiceId` مسیر دکمهٔ ردیف؛
   * phone/name مسیر ۴-۸۸. جمع‌ها روی همهٔ فاکتورهای نمایش‌داده‌شده‌اند.
   */
  async statement(input: DebtorStatementInput = {}): Promise<DebtorStatementView> {
    const seed = await resolveSeed(input)
    const includeSettled = input.includeSettled === true
    const tail = phoneTail(seed.phone)

    /** شاخه‌های پرس‌وجو: تلفن (هر شکلی) یا نامِ فاکتورهای بی‌تلفن. */
    const branches: Prisma.SaleInvoiceWhereInput[] = [...phoneBranches(tail)]
    if (seed.firstName && seed.lastName)
      branches.push({ AND: [{ debtorPhone: null }, { debtorFirstName: seed.firstName }, { debtorLastName: seed.lastName }] })
    /** دادهٔ قدیمیِ بی‌snapshot: هویت روی مشتری ثبت‌شده است (بی‌تلفن، وگرنه شاخهٔ تلفن خودش می‌آوردش) */
    if (seed.name)
      branches.push({ AND: [{ debtorPhone: null, debtorFirstName: null, debtorLastName: null }, { customer: { name: seed.name, phone: null } }] })
    if (!branches.length)
      throw new BusinessError('برای این ردیف نه شماره تلفنِ قابل تطبیقی ثبت شده و نه نام بدهکار کاملی؛ صورت‌حساب ممکن نیست.')

    const where: Prisma.SaleInvoiceWhereInput = {
      // همان دامنهٔ گزارش‌ها: فاکتورِ باطل‌شده هیچ‌جا نمی‌آید
      voidedAt: null,
      status: { notIn: REPORT_EXCLUDED_SALE_STATUSES },
      OR: branches
    }

    /** خواندن در دسته‌های ثابت؛ ترتیب همان تب نسیه (تاریخ صعودی). */
    const candidates = await loadCandidates(where)

    /**
     * سنجش نهایی با همان قاعدهٔ یکی‌دانستن شماره‌ها: `endsWith` در SQL فقط
     * «نامزد» می‌آورد (پیشوندهای احتمالی را هم رد می‌کند) و تساوی دقیق
     * `phoneTail` همین‌جا انجام می‌شود. فاکتورِ بی‌تلفن با نام کامل فقط
     * وقتی می‌آید که هیچ تلفنی نداشته باشد (تلفنِ دیگر = صورت‌حساب دیگر).
     */
    const matched: typeof candidates = []
    for (const inv of candidates) {
      if (matchesPhoneTail(inv, tail)) {
        matched.push(inv)
        continue
      }
      const invDebtorPhone = clean(inv.debtorPhone)
      const customerPhone = clean(inv.customer?.phone)
      if (invDebtorPhone || customerPhone) continue
      if (!seed.name) continue
      const snapshot = debtorSnapshotName(inv)
      if (snapshot) {
        if (snapshot === seed.name) matched.push(inv)
        continue
      }
      const registered = inv.customer && !inv.customer.isDefault ? inv.customer : null
      if (registered && clean(registered.name) === seed.name) matched.push(inv)
    }

    /** هر فاکتور با همان تابع پنجرهٔ پرداختی‌ها — بدون هیچ کپی از قاعدهٔ پول. */
    const invoices: DebtorStatementInvoice[] = []
    for (const inv of matched) {
      const view = await salesService.payments({ invoiceId: inv.id })
      if (view.settled && !includeSettled) continue
      invoices.push({
        invoiceId: view.invoiceId,
        receiptNo: view.receiptNo,
        dateJalali: view.dateJalali,
        time: view.time,
        orderTypeLabel: view.orderTypeLabel,
        customerName: view.customerName,
        grandTotal: view.grandTotal,
        paidTotal: view.paidTotal,
        remaining: view.remaining,
        pendingChequeTotal: view.pendingChequeTotal,
        settlementLabel: view.settlementLabel,
        settled: view.settled,
        /** ۴-۸۳ — تا پیاده‌سازی موعد، خالی (ستون از همین‌جا پر می‌شود) */
        dueJalali: null,
        payments: view.payments
      })
    }

    return {
      debtorName: seed.name,
      debtorPhone: seed.phone,
      openCount: invoices.filter((i) => !i.settled).length,
      invoiceCount: invoices.length,
      totalRemaining: invoices.reduce((s, i) => s + i.remaining, 0),
      pendingChequeTotal: invoices.reduce((s, i) => s + i.pendingChequeTotal, 0),
      includeSettled,
      invoices
    }
  },

  /**
   * دفتر آزمون ۴-۸۸ — «آخرین نام و ماندهٔ این شماره» (فقط‌خواندنی).
   *
   * خط زرد زیر کادرِ تلفن و پر شدن خودکارِ نام در هر دو پنل تکی و عمده:
   * فقط همان شمارهٔ تاییدشده (بدون فهرست بدهکاران و بدون قفل — تصویب مالک،
   * TL-D30: خط زرد همیشه دیده شود؛ «کلیک ⇐ صورت‌حساب» پشت «نسیه»).
   * مانده و «چک در جریان» با همان تابع پولِ صورت‌حساب ۴-۸۷ می‌آیند، پس عدد
   * خط زرد ⇐ تب نسیه ⇐ صورت‌حساب همیشه یکی است. نام = آخرین فاکتورِ همین
   * شماره که نام دارد (snapshot بدهکار، وگرنه نام مشتریِ ثبت‌شده).
   */
  async summary(input: { phone?: string } = {}): Promise<DebtorStatementSummary> {
    const empty: DebtorStatementSummary = {
      found: false,
      firstName: null,
      lastName: null,
      name: null,
      openCount: 0,
      totalRemaining: 0,
      pendingChequeTotal: 0
    }
    const tail = phoneTail(clean(input.phone))
    // شمارهٔ نیمه‌کاره یا تازه ⇐ هیچ (همان قاعدهٔ ۸ رقم پنل‌ها)
    if (tail.length < MIN_TAIL) return empty

    const where: Prisma.SaleInvoiceWhereInput = {
      voidedAt: null,
      status: { notIn: REPORT_EXCLUDED_SALE_STATUSES },
      OR: phoneBranches(tail)
    }
    const candidates = await loadCandidates(where)
    const matched = candidates.filter((inv) => matchesPhoneTail(inv, tail))
    if (!matched.length) return empty

    /** آخرین نام: از انتهای فهرستِ صعودی (تازه‌ترین فاکتور) به عقب می‌گردیم. */
    let firstName: string | null = null
    let lastName: string | null = null
    let name: string | null = null
    for (let i = matched.length - 1; i >= 0; i--) {
      const inv = matched[i]
      const f = clean(inv.debtorFirstName)
      const l = clean(inv.debtorLastName)
      if (f && l) {
        firstName = f
        lastName = l
        name = `${f} ${l}`
        break
      }
      const registered = inv.customer && !inv.customer.isDefault ? inv.customer : null
      const full = clean(registered?.name)
      if (full && full !== GENERIC_CUSTOMER_NAME) {
        const sp = full.indexOf(' ')
        firstName = sp > 0 ? full.slice(0, sp) : full
        lastName = sp > 0 ? full.slice(sp + 1) : null
        name = full
        break
      }
      // فاکتورِ بی‌نام ⇐ سراغ فاکتور قبلیِ همان شماره
    }

    /** آمار بازها — همان تابع پولِ صورت‌حساب؛ هیچ محاسبهٔ پولیِ تازه‌ای نیست. */
    let openCount = 0
    let totalRemaining = 0
    let pendingChequeTotal = 0
    for (const inv of matched) {
      const view = await salesService.payments({ invoiceId: inv.id })
      if (view.settled) continue
      openCount += 1
      totalRemaining += view.remaining
      pendingChequeTotal += view.pendingChequeTotal
    }

    return { found: true, firstName, lastName, name, openCount, totalRemaining, pendingChequeTotal }
  }
}
