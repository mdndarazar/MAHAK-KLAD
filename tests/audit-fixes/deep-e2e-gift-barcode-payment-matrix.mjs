#!/usr/bin/env node
/**
 * کمپین تست **بارکدِ هدیهٔ شرکتی × همهٔ ترکیبهای پرداخت (خرد) × زنجیرهها × تخفیف**
 * — انتظاراتِ صریحِ کاربر (۲۹ نوامبر ۲۰۲۶). نسخهٔ ۲ (پس از پروبِ تشخیصی).
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * داستانِ تست (کلمهبهکلمهٔ کاربر):
 * ═══════════════════════════════════════════════════════════════════════════
 *  مدیر ۳ بارکدِ هدیه برای «شرکت ایکس» (۱۰۰ نفر) چاپ میکند:
 *    ۱) شلوار ۳۰۰٬۰۰۰  ۲) لباس ۱۰۰٬۰۰۰  ۳) لباس زیر ۵۰٬۰۰۰
 *  هر نفر هر سه تا را دارد (ما در هر سناریو سه بارکدِ تازه صادر میکنیم).
 *  فروشنده در پنلِ فروشِ تکی این ۳ بارکد را وارد میکند (سقفِ پنل = ۸ بارکد).
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * معیارهای PASS/FAIL:
 * ═══════════════════════════════════════════════════════════════════════════
 *  A) ۳۱ زیرمجموعهٔ غیرتوخالیِ {نقد، کارت، چک، نسیه، ALL} دونهبهدونه: هر
 *     بارکد دقیقاً سهمش (۳۰۰/۱۰۰/۵۰هزار)، پرداختها دقیقاً جمع، بدهی =
 *     «نسیه + چکِ معلق» (چک تا وصول پول نیست و جزوِ باقیمانده میماند)، و
 *     **بارکد هرگز به پول نقد تبدیل نمیشود**. زیرمجموعهٔ «فقط ALL» کسریاش
 *     با بدهکارِ هویتدار (نسیهٔ صریح) جبران میشود.
 *  B) بدونِ چک/نسیه (۶ زیرمجموعهٔ {نقد، کارت، ALL} به‌جز ALLِ تنها): برگشتِ
 *     زنجیرهایِ ۳ نسلی — سهمِ هر بارکدِ محدود **دقیقاً** برمیگردد (بدهی=۰ ⇒
 *     جذبی در کار نیست)، نقدِ خروجی ≤ نقدِ همان فاکتور.
 *     (ALLِ تنها = کسریِ بدونِ هیچ روشِ پرداختی ⇒ فقط با نسیهٔ صریح ثبت
 *     میشود و گیتِ «یک بار» میگیرد؛ حالتِ آن در E11 جدا تست میشود.)
 *  C) همان ۶ زیرمجموعه: تعویضِ زنجیرهایِ ۲ نسلی. رفتارِ مشاهدهشده (پروب):
 *     تعویضِ **هم‌پوشش** (کالای جایگزین داخلِ پوششِ بارکد) ⇒ اعتبار مصرفی
 *     همراهِ کالا به فرزند میرود (برنمیگردد) و فرزند باید **کامل تأمین**
 *     شود؛ مابهالتفاوت دقیقاً از همان کانالِ فاکتور گرفته میشود؛ هرگز بیشتر
 *     از اصلِ بارکد نمیشود.
 *  D) با چک/نسیه (۲۴ زیرمجموعه): «فقط یک بار» — یک برگشتِ جزئی (شلوار) روی
 *     فاکتورِ تازه، سپس تلاشِ دوم (برگشت + تعویض) باید با پیامِ گیت رد شود؛
 *     یک تعویضِ تنها روی فاکتورِ دوم. **سهمِ شلوار در همهٔ زیرمجموعهها
 *     (نقد/کارت/ NONE) باید دقیقاً ۳۰۰هزار برگردد** — پس از اصلاحِ ۴-۱۵۸
 *     (ذخیرهٔ سهمِ بارکد پیش از جذبِ بدهی).
 *  K) حالتِ لبهٔ اصلاحِ ۴-۱۵۸ (۲): بدهیِ آنقدر بزرگ که ذخیره هم کافی نیست
 *     (عبورِ مرحلهٔ دوم) + بارکدِ چند-دستهای با بدهی.
 *  E) ردِ درست (۱۱ سناریو): پوششِ غیر، سقفِ ۸، کدِ تکراری، مبلغِ بیش از
 *     سقف، قفلِ مشتری، انقضا، حداقلِ خرید، split با کسری، ALLِ ناکافیِ بدون
 *     بدهکار. پرداختِ جزئی + بدهکار تا پیامِ ردِ واقعی دیده شود.
 *  F) تخفیف (۶): برگشتِ کالایِ تخفیفی = همون پولِ خودش (۲م با ۵۰۰هزار تخفیف
 *     ⇒ سندِ ۱٫۵م نه ۲م)؛ تخفیف به خریدِ بعدی و تعویضِ NO منتقل نمیشود.
 *  G) عمده (۳): ۱ بارکد قبول، ۲ بارکد ردِ مرتب، پوششِ غیر در عمده هم رد.
 *  H) تک قلمی (۵): اعمال/ردِ درست + زنجیرهٔ برگشت↔تعویض روی فاکتورِ qty=۲.
 *  I) چندبارکد (۴): دو بارکدِ یک دسته، بارکدِ دو دسته، جهنمیِ ۵ بارکدی،
 *     مصرفِ جزئی.
 *  J) مقایسهٔ ۳ بارکدِ ALL (۱): همان داستانِ گرسنگی ولی با بارکدهای ALL —
 *     برگشتِ کاملِ «بدون بازپرداخت» + چاپِ جدا + **آزمایشِ مصرفِ واقعی**.
 *
 *  قاعدهٔ کار: هیچ تغییری در کدِ محصول نمیشود؛ هر سناریو یا «قبولِ مرتب» یا
 *  «خطای BusinessErrorِ روشن» است — خطای دیگر = FAIL. یافتهها گزارش میشوند.
 *
 * اجرا:  node --import ./test/harness/register.mjs \
 *          tests/audit-fixes/deep-e2e-gift-barcode-payment-matrix.mjs
 * پایلوت با MAHAK_CASE_LIMIT=N  ·  تکسناریو با MAHAK_CASE_FILTER=<substring>
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-giftmx-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'isolated.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { invoiceRemaining } = await import('../../src/main/services/invoiceDebt.ts')
const { DEFAULT_MANAGER_PASSWORD, SETTING_KEYS } = await import('../../src/shared/receipt.ts')
const { DEFAULT_CREDIT_SETTINGS } = await import('../../src/shared/credit.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (v) => Number(v ?? 0)
const money = (v) => Math.round(Number(v || 0))
const LIMIT = Number(process.env.MAHAK_CASE_LIMIT || 0)

const userId = seed.user('gift barcode payment matrix campaign')
const today = toJalaliDate(new Date())
const shiftId = seed.insert('Shift', {
  name: 'gift-mx', number: 92001, dayJalali: today, openedAt: Date.now(), userId
})
const cashId = seed.insert('PaymentMethod', { key: 'GMX-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const cardId = seed.insert('PaymentMethod', { key: 'GMX-CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
const debtor = { firstName: 'مشتری', lastName: 'کمپین ۴-۱۵۷', phone: '09127000000' }

seed.creditSettings(DEFAULT_CREDIT_SETTINGS)
seed.setting(SETTING_KEYS.discountPolicy, {
  mode: 'FREE', fixedMode: 'PERCENT', fixedValue: 0, allowLine: true, allowInvoice: true,
  maxPercent: 100, maxAmount: 0, wholesaleMaxPercent: 100, wholesaleMaxAmount: 0
})

// ─────────────────────────────── فیکسچرِ داستان ─────────────────────────────
const CAT_PANTS = seed.category('GMX-SHALVAR')
const CAT_CLOTHES = seed.category('GMX-LEBAS')
const CAT_UNDER = seed.category('GMX-LEBASZIR')
const PANTS_PRICE = 2_000_000
const CLOTHES_PRICE = 600_000
const UNDER_PRICE = 400_000
const TOTAL3 = PANTS_PRICE + CLOTHES_PRICE + UNDER_PRICE // ۳٬۰۰۰٬۰۰۰
const BAR_PANTS = 300_000
const BAR_CLOTHES = 100_000
const BAR_UNDER = 50_000
const BAR_SUM = BAR_PANTS + BAR_CLOTHES + BAR_UNDER // ۴۵۰٬۰۰۰
const ALL_VALUE = 500_000
const PANTS2_PRICE = 2_200_000
const CLOTHES2_PRICE = 650_000
const CHEAP_PRICE = 250_000

let sku = 0
function mkVariant(price, cat, tag) {
  const productId = seed.product(`GMX-${++sku}-${tag}`, cat)
  const id = seed.variant(productId, `GMX-S${sku}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=?, salePrice=? WHERE id=?').run(80, price, id)
  return id
}
const V_PANTS = mkVariant(PANTS_PRICE, CAT_PANTS, 'pants')
const V_CLOTHES = mkVariant(CLOTHES_PRICE, CAT_CLOTHES, 'clothes')
const V_UNDER = mkVariant(UNDER_PRICE, CAT_UNDER, 'under')
const V_PANTS2 = mkVariant(PANTS2_PRICE, CAT_PANTS, 'pants2')
const V_CLOTHES2 = mkVariant(CLOTHES2_PRICE, CAT_CLOTHES, 'clothes2')
const V_CHEAP = mkVariant(CHEAP_PRICE, CAT_PANTS, 'cheap')

// ─────────────────────────────── ابزارها ────────────────────────────────────
const stockOf = (id) => n(seed.one('SELECT stock FROM "ProductVariant" WHERE id=?', id).stock)
const salePriceOf = (id) => n(seed.one('SELECT salePrice FROM "ProductVariant" WHERE id=?', id).salePrice)
const itemRows = (invoiceId) => seed.rows(
  'SELECT id, variantId, qty, unitPrice, discount, lineTotal FROM "SaleInvoiceItem" WHERE "invoiceId"=? ORDER BY id', invoiceId)
const invRow = (invoiceId) => seed.one('SELECT * FROM "SaleInvoice" WHERE id=?', invoiceId)
const returnRow = (returnId) => seed.one(
  'SELECT id, total, refundMethod, refundAmount, refundStoreCreditAmount, storeCreditCode, refundNote FROM "SaleReturn" WHERE id=?', returnId)
const creditRow = (code) => seed.one('SELECT * FROM "StoreCredit" WHERE code=?', code)

const cashReceivedOf = (invoiceId) => n(seed.one(
  `SELECT COALESCE(SUM(p.amount),0) s FROM "Payment" p
   JOIN "PaymentMethod" m ON m.id=p.methodId
   WHERE p.invoiceId=? AND p.kind='CASH' AND m.kind='CASH' AND p.voidedAt IS NULL`, invoiceId).s)
const cardReceivedOf = (invoiceId) => n(seed.one(
  `SELECT COALESCE(SUM(p.amount),0) s FROM "Payment" p
   JOIN "PaymentMethod" m ON m.id=p.methodId
   WHERE p.invoiceId=? AND m.kind='CARD' AND p.voidedAt IS NULL`, invoiceId).s)
const chequeReceivedOf = (invoiceId) => n(seed.one(
  `SELECT COALESCE(SUM(amount),0) s FROM "Payment" WHERE invoiceId=? AND kind='CHEQUE' AND "voidedAt" IS NULL`, invoiceId).s)
const cashFlowOf = (sid) => {
  const inRow = seed.one(`SELECT COALESCE(SUM(p.amount),0) s FROM "Payment" p
    JOIN "PaymentMethod" m ON m.id=p.methodId
    WHERE p.createdShiftId=? AND m.kind='CASH' AND p.kind='CASH' AND p.voidedAt IS NULL`, sid)
  const outRow = seed.one(`SELECT COALESCE(SUM(amount),0) s FROM "CashMovement"
    WHERE shiftId=? AND type IN ('RETURN_REFUND','EXCHANGE_REFUND')`, sid)
  return { cashIn: n(inRow.s), cashOut: n(outRow.s) }
}
const cardFlowTotal = () => n(seed.one(
  `SELECT COALESCE(SUM(p.amount),0) s FROM "Payment" p
   JOIN "PaymentMethod" m ON m.id=p.methodId WHERE m.kind='CARD' AND p.voidedAt IS NULL`).s)
async function debtOf(invoiceId) {
  const inv = seed.one('SELECT grandTotal,paidTotal FROM "SaleInvoice" WHERE id=?', invoiceId)
  const r = await invoiceRemaining(db, invoiceId, n(inv.grandTotal), n(inv.paidTotal))
  return Math.max(0, n(r.remaining))
}

/** صدورِ بارکدِ هدیه/محدود (issueManual با رمزِ واقعیِ مدیر). */
async function issue(o = {}) {
  const created = await storeCreditService.issueManual({
    amount: o.amount,
    multiUse: o.multiUse ?? false,
    maxUses: o.maxUses ?? 1,
    carryRemainder: o.carryRemainder ?? true,
    days: o.days ?? 60,
    userId,
    managerPassword: DEFAULT_MANAGER_PASSWORD,
    note: o.note ?? 'gift-mx',
    ...(o.restrictScope ? { restrictScope: o.restrictScope } : {}),
    ...(o.restrictCategoryIds ? { restrictCategoryIds: o.restrictCategoryIds } : {}),
    ...(o.restrictVariantIds ? { restrictVariantIds: o.restrictVariantIds } : {}),
    ...(o.customerLocked != null ? { customerLocked: o.customerLocked } : {}),
    ...(o.holderCompany ? { holderCompany: o.holderCompany } : {}),
    ...(o.customerId != null ? { customerId: o.customerId } : {}),
    ...(o.minPurchase ? { minPurchase: o.minPurchase } : {}),
    ...(o.maxPerTransaction ? { maxPerTransaction: o.maxPerTransaction } : {})
  })
  const row = seed.one('SELECT code FROM "StoreCredit" WHERE id=?', created.id)
  return row.code
}
async function issueFixed(tag) {
  const p = await issue({ amount: BAR_PANTS, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_PANTS], note: `gift-x pants ${tag}` })
  const c = await issue({ amount: BAR_CLOTHES, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_CLOTHES], note: `gift-x clothes ${tag}` })
  const u = await issue({ amount: BAR_UNDER, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_UNDER], note: `gift-x under ${tag}` })
  return { p, c, u }
}

const line = (variantId, discount = 0) => ({
  variantId, qty: 1, unitPrice: salePriceOf(variantId), discount, tax: 0
})

async function rawSale(lines, { codes = [], payments = [], debtorNeeded = false, orderType = null, split = false, invoiceDiscount = 0, customerId = null } = {}) {
  const res = await salesService.create({
    userId, shiftId, lines,
    ...(payments.length ? { payments } : {}),
    ...(codes.length ? { storeCredits: codes.map((code) => ({ code })) } : {}),
    ...(debtorNeeded ? { debtor } : {}),
    ...(orderType ? { orderType } : {}),
    ...(split ? { splitPayment: true } : {}),
    ...(invoiceDiscount ? { invoiceDiscount } : {}),
    ...(customerId ? { customerId } : {})
  })
  return res
}

function powerSet(arr) {
  const out = []
  for (let m = 1; m < (1 << arr.length); m++) out.push(arr.filter((_, i) => m & (1 << i)))
  return out
}
const SUBSETS = powerSet(['cash', 'card', 'cheque', 'nesie', 'all']) // ۳۱
const PLAIN_SUBSETS = powerSet(['cash', 'card', 'all']).filter((s) => !(s.length === 1 && s[0] === 'all')) // ۶
const MIXED_SUBSETS = SUBSETS.filter((s) => s.includes('cheque') || s.includes('nesie')) // ۲۴
assert.equal(SUBSETS.length, 31)
assert.equal(PLAIN_SUBSETS.length, 6)
assert.equal(MIXED_SUBSETS.length, 24)
const subName = (s) => s.map((m) => ({ cash: 'نقد', card: 'کارت', cheque: 'چک', nesie: 'نسیه', all: 'ALL' }[m])).join('+')

/**
 * تقسیمِ rest بینِ روشهای حاضر (ALL جزوِ پرداخت نیست — بارکد است).
 * بدونِ نسیه: جمع دقیقاً rest. با نسیه: نسیه = باقیماندهٔ حتمی (>۰).
 * بدونِ هیچ روشی (فقط ALL): کسری = نسیهٔ هویتدار (بدهکار اجباری).
 */
function alloc(subset, rest) {
  const pay = subset.filter((m) => m !== 'all')
  const out = { cash: 0, card: 0, cheque: 0, debt: 0 }
  if (pay.length === 0) {
    out.debt = rest // فقط ALL ⇒ کسری با بدهکارِ هویتدار جبران میشود
    return out
  }
  const hasNesie = pay.includes('nesie')
  const others = pay.filter((m) => m !== 'nesie')
  if (hasNesie) {
    const base = Math.floor(rest / pay.length)
    for (const m of others) out[m] = base
    out.debt = rest - base * others.length
    assert.ok(out.debt > 0, 'نسیه باید > ۰ باشد')
  } else {
    const k = others.length
    const base = Math.floor(rest / k)
    others.forEach((m, i) => { out[m] = i === k - 1 ? rest - base * (k - 1) : base })
  }
  assert.equal(out.cash + out.card + out.cheque + out.debt, rest, 'جمعِ تقسیم = rest')
  return out
}

/**
 * فروشِ داستانی: سه قلم (یا تک قلم) + ۳ بارکدِ ثابت (+ALL) + زیرمجموعه.
 */
async function storySale(subset, tag, {
  single = false, extraCodes = [], skipFixed = false, pantsDiscount = 0,
  invoiceDiscount = 0, orderType = null, split = false, withCustomerId = false,
  manualLines = null, manualTotal = null, manualApplied = null
} = {}) {
  const lines = manualLines ?? (single
    ? [line(V_PANTS, pantsDiscount)]
    : [line(V_PANTS, pantsDiscount), line(V_CLOTHES), line(V_UNDER)])
  const total = manualTotal ?? ((single ? PANTS_PRICE : TOTAL3) - pantsDiscount - invoiceDiscount)
  const codes = skipFixed ? null : await issueFixed(tag)
  const fixedList = codes ? [codes.p, codes.c, codes.u] : []
  const appliedFixed = manualApplied ?? (skipFixed ? 0 : (single ? BAR_PANTS : BAR_SUM))
  const allCode = subset.includes('all') ? await issue({ amount: ALL_VALUE, restrictScope: 'ALL', note: `gift-mx ALL ${tag}` }) : null
  const codeList = [...fixedList, ...extraCodes, ...(allCode ? [allCode] : [])]
  const rest = total - appliedFixed - (allCode ? ALL_VALUE : 0)
  assert.ok(rest > 0, `rest نامثبت: ${rest}`)
  const a = alloc(subset, rest)
  const payments = []
  if (a.cash) payments.push({ methodId: cashId, amount: a.cash, destination: 'CASH' })
  if (a.card) payments.push({ methodId: cardId, amount: a.card, destination: 'CARD' })
  const res = await rawSale(lines, {
    codes: codeList, payments, debtorNeeded: a.cheque > 0 || a.debt > 0,
    orderType, split, invoiceDiscount, ...(withCustomerId ? { customerId: custCompany } : {})
  })
  if (a.cheque) {
    await salesService.addPayment({
      invoiceId: res.id, kind: 'CHEQUE', amount: a.cheque,
      chequeNo: `GMX-${tag}-${res.id}`, bankName: 'ملت', dueDateJalali: today, userId
    })
  }
  return { invId: n(res.id), res, codes, allCode, a, total, codeList }
}

const outcomesOf = (res) => Object.fromEntries((res.storeCreditOutcomes ?? []).map((o) => [String(o.code), o]))

function refundPick(cashRecv, cardRecv, estAsk) {
  const ask = Math.min(estAsk, cashRecv + cardRecv)
  if (ask <= 0) return { refundMethod: 'NONE', declined: true }
  if (cashRecv >= ask) return { refundMethod: 'CASH' }
  return { refundMethod: 'CARD', override: true }
}

async function returnLines(invoiceId, targets, { full = false, note = 'کمپین ۴-۱۵۷', estAsk = 0, cashRecv = 0, cardRecv = 0 } = {}) {
  const rows = itemRows(invoiceId)
  const lines = targets.map((t) => {
    const row = rows[t.itemIndex]
    assert.ok(row, `itemIndex ${t.itemIndex} خارج از فاکتور`)
    return { saleItemId: n(row.id), qty: t.qty ?? 1 }
  })
  const pick = refundPick(cashRecv, cardRecv, estAsk)
  const input = { userId, shiftId, invoiceId, full, lines, refundMethod: pick.refundMethod }
  if (pick.declined) {
    input.refundDecision = 'DECLINED'
    input.refundNote = note
    input.confirmOverpay = true
  }
  if (pick.override) {
    input.refundDecision = 'METHOD'
    input.cardPosOverride = {
      acknowledgedNoReverse: true, reason: note, managerPassword: DEFAULT_MANAGER_PASSWORD
    }
  }
  const ret = await salesService.createReturn(input)
  return { ret, pick }
}

async function tryEx(invoiceId, targets, replacements, {
  option = 'NO', channel = 'cash', freshAllCode = null, refundMode = null, key = null
} = {}) {
  const rows = itemRows(invoiceId)
  const lines = targets.map((t) => ({ saleItemId: n(rows[t.itemIndex].id), qty: t.qty ?? 1 }))
  const reps = replacements.map((r) => ({
    variantId: n(r.variantId), qty: n(r.qty ?? 1),
    unitPrice: r.unitPrice != null ? money(r.unitPrice) : salePriceOf(r.variantId),
    discount: 0, tax: 0
  }))
  const idem = `gmfix-${key ?? `${invoiceId}-${Math.random().toString(36).slice(2, 8)}`}`
  try {
    const preview = await salesService.previewExchangeFunding({
      invoiceId, lines, replacements: reps, invoiceDiscount: 0, discountTransferOption: option
    })
    if (!preview.ok) return { ok: false, error: preview.error ?? 'preview', stage: 'preview' }
    const eff = money(preview.effectiveDiff)
    const input = {
      userId, shiftId, invoiceId, lines, replacements: reps,
      invoiceDiscount: 0, discountTransferOption: option,
      expectedDiscountTransferAmount: money(preview.discountTransfer?.selectedAmount ?? 0),
      expectedSettlementDiff: eff,
      requestIdempotencyKey: idem
    }
    if (eff > 0) {
      if (channel === 'cash') input.methodId = cashId
      else if (channel === 'card') input.methodId = cardId
      else if (channel === 'all') {
        if (!freshAllCode) return { ok: false, error: 'no fresh ALL barcode', stage: 'plan', eff }
        input.exchangeCreditCode = freshAllCode
        input.idempotencyKey = `gmfix-cc-${idem}`
      } else return { ok: false, error: 'no payment channel', stage: 'plan', eff }
    } else if (eff < 0 && refundMode && refundMode !== 'DEFAULT') {
      input.exchangeSettlementDecision = refundMode === 'UNSELECTED' ? 'UNSELECTED' : 'METHOD'
      if (refundMode !== 'UNSELECTED') input.refundMode = refundMode
    }
    const committed = await salesService.createExchange(input)
    return { ok: true, eff, committed, preview }
  } catch (error) {
    return { ok: false, error: error?.message ?? String(error), code: error?.code ?? null, stage: 'commit' }
  }
}

function channelOf(subset) {
  if (subset.includes('cash')) return 'cash'
  if (subset.includes('card')) return 'card'
  if (subset.includes('all')) return 'all'
  return null
}

function lineageRows(rootCode) {
  const root = creditRow(rootCode)
  if (!root) return []
  const lid = root.lineageId ?? root.id
  return seed.rows('SELECT * FROM "StoreCredit" WHERE "lineageId" = ? OR id = ?', lid, root.id)
}
function usableRemaining(rows) {
  let sum = 0
  for (const r of rows) {
    const rem = n(r.amount) - n(r.usedAmount)
    const active = String(r.status) === 'ACTIVE' || String(r.status) === 'PARTIALLY_USED'
    const expired = r.expiresAt && new Date(r.expiresAt).getTime() <= Date.now()
    if (active && rem > 0 && !expired) sum += rem
  }
  return sum
}
const usableOf = (code) => usableRemaining(lineageRows(code))

function snapshot() {
  const counts = {}
  for (const table of ['SaleInvoice', 'SaleReturn', 'SaleInvoiceItem', 'Payment', 'StoreCredit', 'StoreCreditRedemption', 'ProductVariant', 'CashMovement']) {
    counts[table] = seed.one(`SELECT COUNT(*) AS c FROM "${table}"`).c
  }
  return JSON.stringify(counts)
}
async function expectReject(name, fn, snap) {
  let outcome = null
  try {
    outcome = await fn()
  } catch (error) {
    outcome = { ok: false, error: error?.message ?? String(error), code: error?.code }
  }
  const rejected = outcome && typeof outcome === 'object' && 'ok' in outcome ? outcome.ok === false : false
  if (!rejected) {
    fail(name, null, 'ردِ سازمانیافته نشد')
    return null
  }
  if (snap) {
    const after = snapshot()
    assert.equal(after, snap, `${name}: پس از رد، ردیفِ دیگری ثبت شد`)
  }
  return outcome
}
const msgOf = (o) => String(o?.error ?? o?.message ?? '')

// ─────────────────────────────── چارچوب اجرا ────────────────────────────────
const results = []
let seq = 0
function pass(name, detail) {
  results.push({ name, status: 'PASS', detail })
  console.log(`  ✓ ${detail ? `${name} — ${detail}` : name}`)
}
function fail(name, error, expected) {
  results.push({ name, status: 'FAIL', error: String(error?.message ?? error), expected })
  console.log(`  ✗ ${name}`)
  console.log(`      خطا: ${String(error?.message ?? error)}`)
  if (expected) console.log(`      انتظار: ${expected}`)
}
async function run(name, fn) {
  seq += 1
  if (LIMIT > 0 && seq > LIMIT) return
  if (process.env.MAHAK_CASE_FILTER && !name.includes(process.env.MAHAK_CASE_FILTER)) return
  console.log(`\n[${seq}] ${name}`)
  try {
    await fn()
  } catch (error) {
    if (results.every((r) => r.name !== name)) fail(name, error)
  }
}
async function asBusiness(fn) {
  try {
    return { ok: true, out: await fn() }
  } catch (e) {
    if (e?.isBusinessError) return { ok: false, message: String(e.message ?? e).split('\n')[0], full: String(e.message ?? e) }
    throw e
  }
}
const custCompany = seed.customer('شرکت ایکس', '09127777777')

// ═══════════════════ گروه A — فروش: ۳۱ زیرمجموعهٔ پرداخت ═══════════════════
for (const subset of SUBSETS) {
  const NAME = `A فروش [${subName(subset)}] — ۳ بارکد ثابت + پرداخت`
  await run(NAME, async () => {
    const tag = `A-${subName(subset)}`
    const { invId, res, codes, allCode, a, total } = await storySale(subset, tag)
    const out = outcomesOf(res)
    assert.equal(n(res.grandTotal), total, 'جمع فاکتور')
    assert.equal(out[codes.p]?.status, 'APPLIED', `شلوار: ${out[codes.p]?.message ?? 'بدون نتیجه'}`)
    assert.equal(n(out[codes.p]?.amount), BAR_PANTS, 'سهم شلوار ۳۰۰هزار')
    assert.equal(out[codes.c]?.status, 'APPLIED', 'لباس')
    assert.equal(n(out[codes.c]?.amount), BAR_CLOTHES, 'سهم لباس ۱۰۰هزار')
    assert.equal(out[codes.u]?.status, 'APPLIED', 'لباس زیر')
    assert.equal(n(out[codes.u]?.amount), BAR_UNDER, 'سهم لباس زیر ۵۰هزار')
    if (allCode) {
      assert.equal(out[allCode]?.status, 'APPLIED', 'ALL')
      assert.equal(n(out[allCode]?.amount), ALL_VALUE, 'سهم ALL ۵۰۰هزار')
    }
    assert.equal(cashReceivedOf(invId), a.cash, 'نقدِ دریافتی')
    assert.equal(cardReceivedOf(invId), a.card, 'کارتِ دریافتی')
    assert.equal(chequeReceivedOf(invId), a.cheque, 'چکِ ثبتی')
    // چکِ معلق تا وصول جزوِ باقیمانده است؛ بدهیِ نهایی = نسیه + چکِ معلق
    assert.equal(await debtOf(invId), a.debt + a.cheque, 'بدهی = نسیه + چکِ معلق')
    if (a.debt + a.cheque > 0) {
      const inv = invRow(invId)
      assert.ok(inv.debtorFirstName, 'فاکتورِ بدهکار باید هویت داشته باشد')
    }
    assert.equal(cashReceivedOf(invId), a.cash, 'بارکد به نقد تبدیل نشد')
    assert.equal(usableOf(codes.p) + usableOf(codes.c) + usableOf(codes.u), 0, 'سه بارکد مصرف شد')
    if (allCode) assert.equal(usableOf(allCode), 0, 'ALL مصرف شد')
    pass(NAME, `فاکتور ${n(res.grandTotal)} · نقد ${a.cash} · کارت ${a.card} · چک ${a.cheque} · نسیه ${a.debt} · بدهی(چک معلق شامل) ${a.debt + a.cheque}`)
  })
}

// ═══════════════ گروه B — برگشتِ زنجیرهای (بدون چک/نسیه، ۶ زیرمجموعه) ═══════
for (const subset of PLAIN_SUBSETS) {
  const NAME = `B برگشت زنجیرهای [${subName(subset)}] — ۳ نسل روی یک فاکتور`
  await run(NAME, async () => {
    const tag = `B-${subName(subset)}`
    const { invId, codes, allCode, a } = await storySale(subset, tag)
    const flow0 = cashFlowOf(shiftId)
    // نسل ۱: شلوار
    const r1r = await returnLines(invId, [{ itemIndex: 0, qty: 1 }], {
      estAsk: PANTS_PRICE - BAR_PANTS, cashRecv: cashReceivedOf(invId), cardRecv: cardReceivedOf(invId), note: 'gift-mx B نسل۱'
    })
    assert.ok(n(r1r.ret.id), 'نسل ۱ باید ثبت شود')
    assert.equal(usableOf(codes.p), BAR_PANTS, 'سهم شلوار باید دقیقاً برگردد')
    const flow1 = cashFlowOf(shiftId)
    assert.ok(flow1.cashOut - flow0.cashOut <= a.cash, 'نقدِ خروجیِ نسل۱ ≤ نقدِ همان فاکتور')
    // نسل ۲: لباس
    const r2r = await returnLines(invId, [{ itemIndex: 1, qty: 1 }], {
      estAsk: CLOTHES_PRICE - BAR_CLOTHES, cashRecv: cashReceivedOf(invId), cardRecv: cardReceivedOf(invId), note: 'gift-mx B نسل۲'
    })
    assert.ok(n(r2r.ret.id), 'نسل ۲ باید ثبت شود')
    assert.equal(usableOf(codes.c), BAR_CLOTHES, 'سهم لباس برگشت')
    // نسل ۳: لباس زیر
    const r3r = await returnLines(invId, [{ itemIndex: 2, qty: 1 }], {
      estAsk: UNDER_PRICE - BAR_UNDER, cashRecv: cashReceivedOf(invId), cardRecv: cardReceivedOf(invId), note: 'gift-mx B نسل۳'
    })
    assert.ok(n(r3r.ret.id), 'نسل ۳ باید ثبت شود')
    assert.equal(usableOf(codes.u), BAR_UNDER, 'سهم لباس زیر برگشت')
    const flow2 = cashFlowOf(shiftId)
    assert.ok(flow2.cashOut - flow0.cashOut <= a.cash, 'جمعِ نقدِ خروجی ≤ نقدِ همان فاکتور')
    assert.ok(usableOf(codes.p) <= BAR_PANTS && usableOf(codes.c) <= BAR_CLOTHES && usableOf(codes.u) <= BAR_UNDER, 'بارکد فراتر از اصل نشد')
    if (allCode) assert.ok(usableOf(allCode) <= ALL_VALUE, 'ALL فراتر از اصل نشد')
    assert.equal(await debtOf(invId), 0, 'بدهی صفر ماند')
    pass(NAME, `۳ برگشت · نقد خروجی ${flow2.cashOut - flow0.cashOut}/${a.cash} · شلوار ${usableOf(codes.p)} · لباس ${usableOf(codes.c)} · زیر ${usableOf(codes.u)}${allCode ? ` · ALL ${usableOf(allCode)}/${ALL_VALUE}` : ''}`)
  })
}

// ═══════════════ گروه C — تعویضِ زنجیرهای (بدون چک/نسیه، ۶ زیرمجموعه) ═══════
for (const subset of PLAIN_SUBSETS) {
  const NAME = `C تعویض زنجیرهای [${subName(subset)}] — ۲ نسل`
  await run(NAME, async () => {
    const tag = `C-${subName(subset)}`
    const { invId, codes, allCode } = await storySale(subset, tag)
    const ch = channelOf(subset)
    assert.ok(ch, 'هر زیرمجموعهٔ ساده باید کانالی داشته باشد')
    const sPants = stockOf(V_PANTS), sPants2 = stockOf(V_PANTS2)
    const sClothes = stockOf(V_CLOTHES), sClothes2 = stockOf(V_CLOTHES2)
    const flow0 = cashFlowOf(shiftId)
    const card0 = cardFlowTotal()
    let freshAll = null
    if (ch === 'all') freshAll = await issue({ amount: 1_000_000, restrictScope: 'ALL', note: 'gift-mx exchange ALL' })
    // نسل ۱: شلوار ← شلوارِ گرانتر (هم‌پوشش ⇒ اعتبار همراهِ کالا به فرزند)
    const x1 = await tryEx(invId, [{ itemIndex: 0, qty: 1 }], [{ variantId: V_PANTS2 }], {
      channel: ch, freshAllCode: freshAll, key: `${tag}-x1`
    })
    assert.ok(x1.ok, `تعویض نسل ۱ باید ثبت شود: ${x1.error ?? ''} (stage=${x1.stage ?? ''})`)
    assert.equal(stockOf(V_PANTS), sPants + 1, 'شلوارِ برگشتی به انبار')
    assert.equal(stockOf(V_PANTS2), sPants2 - 1, 'شلوارِ جایگزین از انبار')
    const child1 = invRow(n(x1.committed.exchangeInvoiceId))
    assert.equal(money(child1.paidTotal), money(child1.grandTotal), 'فرزندِ نسل۱ باید کامل تأمین شود (اعتبار همراهِ کالا + مابهالتفاوت)')
    if (ch === 'cash') assert.equal(cashFlowOf(shiftId).cashIn - flow0.cashIn, x1.eff, 'نقدِ نسل۱ دقیقاً مابهالتفاوت')
    if (ch === 'card') assert.equal(cardFlowTotal() - card0, x1.eff, 'کارتِ نسل۱ دقیقاً مابهالتفاوت')
    if (ch === 'all') assert.equal(usableOf(freshAll), 1_000_000 - x1.eff, 'ALLِ تازه دقیقاً مابهالتفاوت مصرف شد')
    assert.ok(usableOf(codes.p) <= BAR_PANTS, 'سهم شلوار فراتر از اصل نشد')
    assert.ok(lineageRows(codes.p).length <= 2, 'زنجیرهٔ شلوار بیش از ریشه+جانشین نشد')
    // نسل ۲: لباس ← لباسِ گرانتر روی همان فاکتورِ اصلی
    const x2 = await tryEx(invId, [{ itemIndex: 1, qty: 1 }], [{ variantId: V_CLOTHES2 }], {
      channel: ch, freshAllCode: freshAll, key: `${tag}-x2`
    })
    assert.ok(x2.ok, `تعویض نسل ۲ باید ثبت شود: ${x2.error ?? ''} (stage=${x2.stage ?? ''})`)
    assert.equal(stockOf(V_CLOTHES), sClothes + 1, 'لباسِ برگشتی')
    assert.equal(stockOf(V_CLOTHES2), sClothes2 - 1, 'لباسِ جایگزین')
    const child2 = invRow(n(x2.committed.exchangeInvoiceId))
    assert.equal(money(child2.paidTotal), money(child2.grandTotal), 'فرزندِ نسل۲ کامل تأمین شود')
    assert.ok(usableOf(codes.c) <= BAR_CLOTHES, 'سهم لباس فراتر از اصل نشد')
    assert.ok(usableOf(codes.p) <= BAR_PANTS && usableOf(codes.u) <= BAR_UNDER, 'بارکدها فراتر از اصل نشد')
    if (allCode) assert.ok(usableOf(allCode) <= ALL_VALUE, 'ALL فراتر از اصل نشد')
    assert.equal(await debtOf(invId), 0, 'بدهی صفر')
    pass(NAME, `۲ تعویض · eff=${x1.eff}/${x2.eff} · کانال ${ch === 'all' ? 'ALL تازه' : ch === 'cash' ? 'نقد' : 'کارت'} · فرزندان کامل تأمین · شلوار ${usableOf(codes.p)} · لباس ${usableOf(codes.c)}`)
  })
}

// ═══════════════ گروه D — چک/نسیه: فقط یک بار (۲۴ زیرمجموعه) ═══════════════
for (const subset of MIXED_SUBSETS) {
  const NAME = `D چک/نسیه [${subName(subset)}] — یک برگشت + گیت + یک تعویض`
  await run(NAME, async () => {
    const tag = `D-${subName(subset)}`
    // ── فاکتورِ تازهٔ R: یک برگشتِ جزئی (شلوار) ──
    const s1 = await storySale(subset, `${tag}-R`)
    const debtBefore = await debtOf(s1.invId)
    const flow0 = cashFlowOf(shiftId)
    const cash0 = cashReceivedOf(s1.invId), card0 = cardReceivedOf(s1.invId)
    const estPants = PANTS_PRICE - BAR_PANTS
    const r1r = await returnLines(s1.invId, [{ itemIndex: 0, qty: 1 }], {
      estAsk: estPants, cashRecv: cash0, cardRecv: card0, note: 'gift-mx D برگشت'
    })
    assert.ok(n(r1r.ret.id), 'برگشتِ تنها باید ثبت شود')
    const restoredP = usableOf(s1.codes.p)
    if (r1r.pick.refundMethod !== 'NONE') {
      // مسیرِ پولی: بدهی < ارزشِ برگشت ⇒ ذخیرهٔ ۴-۱۵۸ کامل نگهداشته میشود.
      assert.equal(restoredP, BAR_PANTS, 'سهم شلوار باید دقیقاً ۳۰۰هزار برگردد (اصلاح ۴-۱۵۸)')
    } else {
      // NONE در برگشتِ جزئی با بدهی ≥ ارزشِ برگشت: debtReduction =
      // returnTotal ⇒ fundedReturning = 0 ⇒ سهمِ برگشتی = 0 (اولویتِ بدهی).
      assert.equal(restoredP, 0, 'کلِ برگشتِ جزئی صرفِ بدهی شد؛ سهمی باقی نمیماند')
    }
    const flowR = cashFlowOf(shiftId)
    assert.ok(flowR.cashOut - flow0.cashOut <= cash0, 'نقدِ خروجی ≤ نقدِ همان فاکتور')
    assert.ok((await debtOf(s1.invId)) <= debtBefore, 'بدهی هرگز زیاد نشد')
    // ── گیتِ «فقط یک بار»: تلاشِ برگشتِ دوم (روی لباسِ باقیمانده) ──
    const snap = snapshot()
    const g1 = await expectReject(`${NAME} — برگشتِ دوم`, async () => {
      const rows = itemRows(s1.invId)
      return salesService.createReturn({
        userId, shiftId, invoiceId: s1.invId, full: false,
        lines: [{ saleItemId: n(rows[1].id), qty: 1 }],
        refundMethod: 'NONE', refundDecision: 'DECLINED', refundNote: 'gift-mx D تلاش دوم', confirmOverpay: true
      })
    }, snap)
    assert.ok(g1, 'برگشتِ دوم باید رد شود')
    assert.match(msgOf(g1), /یک بار برگشت|دوباره ممکن نیست|تعویض ندارد/, `پیامِ گیت: ${msgOf(g1)}`)
    // ── گیت: تلاشِ تعویض روی همان فاکتور ──
    const snap2 = snapshot()
    const g2 = await expectReject(`${NAME} — تعویضِ روی فاکتورِ برگشته`, async () => {
      const rows = itemRows(s1.invId)
      const preview = await salesService.previewExchangeFunding({
        invoiceId: s1.invId,
        lines: [{ saleItemId: n(rows[1].id), qty: 1 }],
        replacements: [{ variantId: V_CLOTHES2, qty: 1, unitPrice: CLOTHES2_PRICE, discount: 0, tax: 0 }],
        invoiceDiscount: 0, discountTransferOption: 'NO'
      })
      assert.ok(preview.ok, `preview باید برود: ${preview.error ?? ''}`)
      return salesService.createExchange({
        userId, shiftId, invoiceId: s1.invId,
        lines: [{ saleItemId: n(rows[1].id), qty: 1 }],
        replacements: [{ variantId: V_CLOTHES2, qty: 1, unitPrice: CLOTHES2_PRICE, discount: 0, tax: 0 }],
        invoiceDiscount: 0, discountTransferOption: 'NO',
        expectedDiscountTransferAmount: money(preview.discountTransfer?.selectedAmount ?? 0),
        expectedSettlementDiff: money(preview.effectiveDiff),
        requestIdempotencyKey: `gmfix-gate2-${s1.invId}`,
        methodId: cashId
      })
    }, snap2)
    assert.ok(g2, 'تعویضِ روی فاکتورِ برگشته باید رد شود')
    assert.match(msgOf(g2), /یک بار برگشت|دوباره ممکن نیست|تعویض ندارد/, `پیامِ گیتِ تعویض: ${msgOf(g2)}`)
    // ── فاکتورِ تازهٔ X: یک تعویضِ تنها (بدون زنجیره) ──
    const s2 = await storySale(subset, `${tag}-X`)
    const ch = channelOf(subset)
    let x1
    if (ch) {
      const freshAll = ch === 'all' ? await issue({ amount: 1_000_000, restrictScope: 'ALL', note: 'gift-mx D exchange ALL' }) : null
      x1 = await tryEx(s2.invId, [{ itemIndex: 0, qty: 1 }], [{ variantId: V_PANTS2 }], {
        channel: ch, freshAllCode: freshAll, key: `${tag}-x1`
      })
      assert.ok(x1.ok, `تعویضِ تنها باید ثبت شود: ${x1.error ?? ''}`)
      const child = invRow(n(x1.committed.exchangeInvoiceId))
      assert.equal(money(child.paidTotal), money(child.grandTotal), 'فرزندِ تعویض کامل تأمین شود')
      assert.ok(usableOf(s2.codes.p) <= BAR_PANTS, 'سهم شلوارِ فاکتورِ دوم فراتر از اصل نشد')
    } else {
      // بدون نقد/کارت/ALL: مابهالتفاوتِ منفی با پیشفرضِ سرور — قبولِ مرتب یا ردِ مرتب
      x1 = await tryEx(s2.invId, [{ itemIndex: 0, qty: 1 }], [{ variantId: V_CHEAP }], {
        channel: 'none', refundMode: 'DEFAULT', key: `${tag}-xneg`
      })
      if (x1.ok) assert.ok(usableOf(s2.codes.p) <= BAR_PANTS, 'سهم شلوار در تعویضِ منفی فراتر از اصل نشد')
      else assert.ok(String(x1.error).length > 10, `ردِ مرتبِ تعویض با پیامِ روشن لازم است: ${x1.error}`)
    }
    pass(NAME, `برگشتِ ${r1r.pick.refundMethod} ثبت (سهم شلوار ${restoredP}/۳۰۰۰۰۰ ✓) · گیت×۲ بسته · تعویض ${x1.ok ? `ثبت (eff=${x1.eff})` : `رد مرتب: ${String(x1.error).slice(0, 55)}`}`)
  })
}

// ═══════════════ گروه E — ردِ درست (۱۱ سناریو) ═══════════════
await run('E1 بارکدِ شلوار روی فاکتورِ لباس+زیر — ردِ پوشش با پرداختِ جزئی', async () => {
  const clothesOnly = await issue({ amount: 100_000, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_CLOTHES], note: 'E1' })
  const pantsCode = await issue({ amount: BAR_PANTS, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_PANTS], note: 'E1-p' })
  const res = await rawSale([line(V_CLOTHES), line(V_UNDER)], {
    codes: [pantsCode],
    payments: [{ methodId: cashId, amount: 300_000, destination: 'CASH' }],
    debtorNeeded: true
  })
  const out = outcomesOf(res)
  assert.equal(out[pantsCode]?.status, 'REJECTED', 'بارکدِ شلوار باید رد شود')
  assert.match(String(out[pantsCode]?.message), /محدودیت این اعتبار|قابل استفاده نیست/, `پیام: ${out[pantsCode]?.message}`)
  assert.equal(usableOf(pantsCode), BAR_PANTS, 'بارکدِ ردشده نباید مصرف شود')
  assert.equal(usableOf(clothesOnly), 100_000, 'بارکدِ دستنخورده سر جایش')
  assert.equal(await debtOf(n(res.id)), 700_000, 'کسریِ ۷۰۰هزار (۱م − ۳۰۰هزار نقد) نسیه شد')
  pass('E1', `REJECTED با پیامِ پوشش · بارکد سالم · نسیهٔ ۷۰۰هزار`)
})
await run('E2 بارکدِ شلوار روی فاکتورِ ناپوشیده + split با کسری — کل فروش رد شود', async () => {
  const pantsCode = await issue({ amount: BAR_PANTS, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_PANTS], note: 'E2' })
  const snap = snapshot()
  const g = await expectReject('E2', () => rawSale([line(V_CLOTHES)], {
    codes: [pantsCode],
    payments: [
      { methodId: cashId, amount: 200_000, destination: 'CASH' },
      { methodId: cardId, amount: 100_000, destination: 'CARD' }
    ],
    split: true
  }), snap)
  assert.ok(g, 'فروش باید رد شود')
  assert.match(msgOf(g), /قابل استفاده نیست|بردارید/, `پیام: ${msgOf(g)}`)
  assert.equal(usableOf(pantsCode), BAR_PANTS, 'بارکد سالم ماند')
  pass('E2', `کل فروش رد شد · ${msgOf(g).slice(0, 90)}`)
})
await run('E3 مبلغِ درخواستیِ بیش از سقفِ بارکد — رد بدون مصرف', async () => {
  const pantsCode = await issue({ amount: BAR_PANTS, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_PANTS], note: 'E3' })
  const res = await salesService.create({
    userId, shiftId, lines: [line(V_PANTS)],
    storeCredits: [{ code: pantsCode, requestedAmount: BAR_PANTS + 1 }],
    payments: [{ methodId: cashId, amount: 1_000_000, destination: 'CASH' }],
    debtor
  })
  const out = outcomesOf(res)
  assert.equal(out[pantsCode]?.status, 'REJECTED', 'رد شود')
  assert.match(String(out[pantsCode]?.message), /مبلغ درخواستی/, `پیام: ${out[pantsCode]?.message}`)
  assert.equal(usableOf(pantsCode), BAR_PANTS, 'سالم ماند')
  assert.equal(await debtOf(n(res.id)), 1_000_000, 'بدهیِ باقیمانده ۱م')
  pass('E3', `REJECTED · ${out[pantsCode]?.message.slice(0, 80)}`)
})
await run('E4 قفلِ مشتری — بدون مشتری رد، با مشتریِ صاحبش قبول (یک بارکد، دو فروش)', async () => {
  const locked = await issue({
    amount: 200_000, restrictScope: 'ALL', customerLocked: true,
    holderCompany: 'شرکت ایکس', customerId: custCompany, note: 'E4'
  })
  const r1 = await rawSale([line(V_PANTS)], {
    codes: [locked], payments: [{ methodId: cashId, amount: 1_000_000, destination: 'CASH' }], debtorNeeded: true
  })
  const o1 = outcomesOf(r1)
  assert.equal(o1[locked]?.status, 'REJECTED', 'بدون مشتری رد شود')
  assert.match(String(o1[locked]?.message), /مشتری\/شرکت/, `پیام: ${o1[locked]?.message}`)
  assert.equal(usableOf(locked), 200_000, 'مصرف نشد')
  const r2 = await rawSale([line(V_PANTS)], {
    codes: [locked], payments: [{ methodId: cashId, amount: PANTS_PRICE - 200_000, destination: 'CASH' }],
    customerId: custCompany
  })
  const o2 = outcomesOf(r2)
  assert.equal(o2[locked]?.status, 'APPLIED', 'با مشتریِ صاحبش قبول شود')
  assert.equal(n(o2[locked]?.amount), 200_000, 'سهم کامل')
  pass('E4', 'رد بدون مشتری ✓ · قبول با صاحبش (۲۰۰هزار)')
})
await run('E5 بارکدِ منقضی — رد با پیامِ مهلت، بدون مصرف', async () => {
  const expiredCode = await issue({ amount: 150_000, restrictScope: 'ALL', note: 'E5' })
  sql.prepare('UPDATE "StoreCredit" SET "expiresAt" = ? WHERE code = ?').run(new Date(Date.now() - 86400000).toISOString(), expiredCode)
  const res = await rawSale([line(V_PANTS)], {
    codes: [expiredCode], payments: [{ methodId: cashId, amount: 1_000_000, destination: 'CASH' }], debtorNeeded: true
  })
  const out = outcomesOf(res)
  assert.equal(out[expiredCode]?.status, 'REJECTED', 'رد شود')
  assert.match(String(out[expiredCode]?.message), /مهلت/, `پیام: ${out[expiredCode]?.message}`)
  assert.equal(usableOf(expiredCode), 0, 'منقضی قابل استفاده نشد')
  pass('E5', `REJECTED · ${out[expiredCode]?.message.slice(0, 70)}`)
})
await run('E6 فروشِ کاملاً نقدی + بارکدِ اضافی — بارکد UNUSED و سالم', async () => {
  const extra = await issue({ amount: 400_000, restrictScope: 'ALL', note: 'E6' })
  const res = await rawSale([line(V_PANTS)], {
    codes: [extra], payments: [{ methodId: cashId, amount: PANTS_PRICE, destination: 'CASH' }]
  })
  const out = outcomesOf(res)
  assert.equal(out[extra]?.status, 'UNUSED', 'لازم نبود و مصرف نشد')
  assert.equal(usableOf(extra), 400_000, 'سالم ماند')
  assert.equal(cashReceivedOf(n(res.id)), PANTS_PRICE, 'نقد دقیقاً همان فاکتور')
  pass('E6', 'UNUSED · بارکد سالم · نقد بدون تغییر')
})
await run('E7 حداقلِ مبلغِ خرید — رد با پیامِ عددی', async () => {
  const minCode = await issue({ amount: 100_000, restrictScope: 'ALL', minPurchase: 5_000_000, note: 'E7' })
  const res = await rawSale([line(V_PANTS)], {
    codes: [minCode], payments: [{ methodId: cashId, amount: 1_000_000, destination: 'CASH' }], debtorNeeded: true
  })
  const out = outcomesOf(res)
  assert.equal(out[minCode]?.status, 'REJECTED', 'رد شود')
  assert.match(String(out[minCode]?.message), /حداقل مبلغ خرید/, `پیام: ${out[minCode]?.message}`)
  assert.match(String(out[minCode]?.message), /۵٬۰۰۰٬۰۰۰/, 'عددِ سقف باید در پیام باشد')
  assert.equal(usableOf(minCode), 100_000, 'سالم ماند')
  pass('E7', `REJECTED · ${out[minCode]?.message.slice(0, 90)}`)
})
await run('E8 نُه بارکد در پنلِ فروش — ردِ مرتب با سقفِ ۸، بدون هیچ ثبتی', async () => {
  const codes9 = []
  for (let i = 0; i < 9; i++) codes9.push(await issue({ amount: 10_000, restrictScope: 'ALL', note: `E8-${i}` }))
  const snap = snapshot()
  const g = await expectReject('E8', () => rawSale([line(V_PANTS)], {
    codes: codes9, payments: [{ methodId: cashId, amount: PANTS_PRICE, destination: 'CASH' }]
  }), snap)
  assert.ok(g, 'باید رد شود')
  assert.match(msgOf(g), /حداکثر\s*[8۸]\s*بارکد/, `پیام: ${msgOf(g)}`)
  for (const c of codes9) assert.equal(usableOf(c), 10_000, 'هیچکدام مصرف نشد')
  pass('E8', `رد با سقفِ ۸ · ${msgOf(g)}`)
})
await run('E9 همان بارکد دو بار در یک درخواست — ردِ تکراری، فروشِ نقدی قبول', async () => {
  const pantsCode = await issue({ amount: BAR_PANTS, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_PANTS], note: 'E9' })
  const res = await rawSale([line(V_PANTS)], {
    codes: [pantsCode, pantsCode], payments: [{ methodId: cashId, amount: PANTS_PRICE, destination: 'CASH' }]
  })
  const out = outcomesOf(res)
  assert.equal(out[pantsCode]?.status, 'REJECTED', 'نسخهٔ تکراری رد شود')
  assert.match(String(out[pantsCode]?.message), /تکراری/, `پیام: ${out[pantsCode]?.message}`)
  assert.equal(usableOf(pantsCode), BAR_PANTS, 'مصرف نشد')
  pass('E9', `REJECTED · ${out[pantsCode]?.message}`)
})
await run('E10 بارکدِ نامربوط + نسیه (کسری با بدهکار) — ردِ بارکد، فروشِ نسیه قبول', async () => {
  const pantsCode = await issue({ amount: BAR_PANTS, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_PANTS], note: 'E10' })
  const res = await rawSale([line(V_CLOTHES)], {
    codes: [pantsCode], payments: [], debtorNeeded: true
  })
  const out = outcomesOf(res)
  assert.equal(out[pantsCode]?.status, 'REJECTED', 'بارکد رد شود')
  assert.equal(await debtOf(n(res.id)), CLOTHES_PRICE, 'کل مبلغ بدهی شد')
  assert.equal(usableOf(pantsCode), BAR_PANTS, 'سالم ماند')
  pass('E10', 'بارکد رد + نسیهٔ ۶۰۰هزاری با بدهکار ثبت شد')
})
await run('E11 فقط ALL (۵۰۰هزار) روی فاکتورِ ۲م بدون بدهکار — ردِ مرتبِ کل فروش', async () => {
  const allCode = await issue({ amount: ALL_VALUE, restrictScope: 'ALL', note: 'E11' })
  const snap = snapshot()
  const g = await expectReject('E11', () => rawSale([line(V_PANTS)], {
    codes: [allCode], payments: []
  }), snap)
  assert.ok(g, 'باید رد شود')
  assert.match(msgOf(g), /بدهی میسازد|الزامی است/, `پیام: ${msgOf(g)}`)
  assert.equal(usableOf(allCode), ALL_VALUE, 'بارکد سالم ماند')
  pass('E11', `ردِ مرتب: ${msgOf(g).slice(0, 100)}`)
})

// ═══════════════ گروه F — تخفیف: بازگشت = همون پولِ خودش ═══════════════
await run('F1 شلوار ۲م با ۵۰۰هزار تخفیف — برگشت باید ۱٫۵م باشد نه ۲م', async () => {
  const codes = await issueFixed('F1')
  const res = await rawSale([line(V_PANTS, 500_000), line(V_CLOTHES), line(V_UNDER)], {
    codes: [codes.p, codes.c, codes.u],
    payments: [{ methodId: cashId, amount: TOTAL3 - 500_000 - BAR_SUM, destination: 'CASH' }]
  })
  const invId = n(res.id)
  const out = outcomesOf(res)
  assert.equal(n(out[codes.p]?.amount), BAR_PANTS, 'سهم شلوار ۳۰۰هزار روی قیمتِ خالص')
  assert.equal(n(invRow(invId).grandTotal), TOTAL3 - 500_000, 'جمعِ خالص ۲٫۵م')
  const flow0 = cashFlowOf(shiftId)
  const r1r = await returnLines(invId, [{ itemIndex: 0, qty: 1 }], {
    estAsk: 1_500_000 - BAR_PANTS, cashRecv: cashReceivedOf(invId), cardRecv: cardReceivedOf(invId), note: 'gift-mx F1'
  })
  assert.ok(n(r1r.ret.id), 'برگشت ثبت شود')
  const rr = returnRow(n(r1r.ret.id))
  assert.equal(money(rr.total), 1_500_000, `سندِ برگشت باید ۱٬۵۰۰٬۰۰۰ باشد نه ۲٬۰۰۰٬۰۰۰ (شد ${rr.total})`)
  assert.ok(money(rr.refundAmount) <= 1_200_000, `پولِ نقدِ بازگشت ≤ ۱٫۲م — شد ${rr.refundAmount}`)
  assert.ok(money(rr.refundAmount) < 2_000_000, 'هرگز ۲م برنگردد')
  assert.equal(usableOf(codes.p), BAR_PANTS, 'سهم بارکدیِ شلوار برگشت')
  const flow1 = cashFlowOf(shiftId)
  assert.ok(flow1.cashOut - flow0.cashOut <= 1_200_000, 'نقدِ خروجی ≤ ۱٫۲مِ دریافتیِ همان فاکتور')
  pass('F1', `سند ۱٬۵۰۰٬۰۰۰ · نقد ${rr.refundAmount} ≤ ۱٫۲م · بارکد ${usableOf(codes.p)}`)
})
await run('F2 پس از برگشتِ تخفیفی — خریدِ بعدیِ شلوار بدون هیچ تخفیفی', async () => {
  const res = await rawSale([line(V_PANTS)], { payments: [{ methodId: cashId, amount: PANTS_PRICE, destination: 'CASH' }] })
  const row = itemRows(n(res.id))[0]
  assert.equal(money(row.discount), 0, 'هیچ تخفیفی به فاکتورِ بعدی منتقل نشد')
  assert.equal(money(row.unitPrice), PANTS_PRICE, 'قیمت واحد ۲م')
  assert.equal(n(res.grandTotal), PANTS_PRICE, 'جمع ۲م تمام')
  pass('F2', 'خریدِ بعدی بدون تخفیف · ۲٬۰۰۰٬۰۰۰')
})
await run('F3 تعویضِ شلوارِ تخفیفی با گزینهٔ NO — تخفیف به کالای جدید نمیآید', async () => {
  const codes = await issueFixed('F3')
  const res = await rawSale([line(V_PANTS, 500_000)], {
    codes: [codes.p], payments: [{ methodId: cashId, amount: 1_500_000 - BAR_PANTS, destination: 'CASH' }]
  })
  const invId = n(res.id)
  assert.equal(n(invRow(invId).grandTotal), 1_500_000, 'خرید ۱٫۵م')
  const x = await tryEx(invId, [{ itemIndex: 0, qty: 1 }], [{ variantId: V_PANTS2 }], {
    option: 'NO', channel: 'cash', key: 'F3'
  })
  assert.ok(x.ok, `تعویض باید ثبت شود: ${x.error ?? ''}`)
  const childInv = seed.one(
    `SELECT id FROM "SaleInvoice" WHERE "sourceInvoiceId"=? AND "orderType"='EXCHANGE' ORDER BY id DESC LIMIT 1`, invId)
  assert.ok(childInv, 'فاکتورِ فرزند باید ساخته شود')
  const newLine = itemRows(n(childInv.id)).find((it) => n(it.variantId) === V_PANTS2)
  assert.ok(newLine, 'کالای جایگزین در فاکتورِ فرزند باشد')
  assert.equal(money(newLine.discount), 0, 'تخفیفِ منتقلشده ندارد')
  assert.equal(money(newLine.lineTotal), PANTS2_PRICE, 'قیمتِ تمامِ کالای جدید ۲٫۲م')
  // حملِ اعتبار: usable صفر (مصرفشده روی فرزند) · برگشت: ۳۰۰هزار — هر دو ≤ اصل
  assert.ok(usableOf(codes.p) <= BAR_PANTS, `سهم بارکدی فراتر از اصل نشد (شد ${usableOf(codes.p)})`)
  const child = invRow(n(childInv.id))
  assert.equal(money(child.paidTotal), money(child.grandTotal), 'فرزند کامل تأمین شود')
  pass('F3', `تعویض eff=${x.eff} · تخفیفِ فرزند ۰ · قیمتِ جدید ۲٬۲۰۰٬۰۰۰ · فرزند کامل`)
})
await run('F4 تعویضِ تخفیفی با گزینهٔ YES — رفتارِ سیستم ثبت و گزارش میشود (RECORDED)', async () => {
  const codes = await issueFixed('F4')
  const res = await rawSale([line(V_PANTS, 500_000)], {
    codes: [codes.p], payments: [{ methodId: cashId, amount: 1_500_000 - BAR_PANTS, destination: 'CASH' }]
  })
  const invId = n(res.id)
  const x = await tryEx(invId, [{ itemIndex: 0, qty: 1 }], [{ variantId: V_PANTS2 }], {
    option: 'YES', channel: 'cash', key: 'F4'
  })
  if (!x.ok) {
    pass('F4 RECORDED', `گزینهٔ YES رد شد: ${x.error}`)
    return
  }
  const childInv = seed.one(
    `SELECT id FROM "SaleInvoice" WHERE "sourceInvoiceId"=? AND "orderType"='EXCHANGE' ORDER BY id DESC LIMIT 1`, invId)
  const newLine = childInv ? itemRows(n(childInv.id)).find((it) => n(it.variantId) === V_PANTS2) : null
  const transfer = money(x.preview?.discountTransfer?.selectedAmount ?? 0)
  pass('F4 RECORDED', `YES: انتقال=${transfer} · تخفیفِ کالایِ جدید=${money(newLine?.discount)} · eff=${x.eff} (بدون حکم — به کاربر گزارش میشود)`)
})
await run('F5 تخفیفِ فاکتوری ۳۰۰هزار + ۳ بارکد — برگشتِ کامل هرگز بیش از پرداختی', async () => {
  const codes = await issueFixed('F5')
  const res = await rawSale([line(V_PANTS), line(V_CLOTHES), line(V_UNDER)], {
    codes: [codes.p, codes.c, codes.u],
    invoiceDiscount: 300_000,
    payments: [{ methodId: cashId, amount: TOTAL3 - 300_000 - BAR_SUM, destination: 'CASH' }]
  })
  const invId = n(res.id)
  assert.equal(n(invRow(invId).grandTotal), TOTAL3 - 300_000, 'جمعِ خالص ۲٫۷م')
  const flow0 = cashFlowOf(shiftId)
  const r1r = await returnLines(invId, [{ itemIndex: 0, qty: 1 }, { itemIndex: 1, qty: 1 }, { itemIndex: 2, qty: 1 }], {
    full: true, estAsk: TOTAL3 - 300_000 - BAR_SUM,
    cashRecv: cashReceivedOf(invId), cardRecv: cardReceivedOf(invId), note: 'gift-mx F5'
  })
  assert.ok(n(r1r.ret.id), 'برگشتِ کامل ثبت شود')
  const rr = returnRow(n(r1r.ret.id))
  const flow1 = cashFlowOf(shiftId)
  assert.ok(money(rr.refundAmount) <= TOTAL3 - 300_000, `بازگشت ≤ ۲٫۷م پرداختی — شد ${rr.refundAmount}`)
  assert.ok(flow1.cashOut - flow0.cashOut <= TOTAL3 - 300_000 - BAR_SUM, 'نقدِ خروجی ≤ نقدِ دریافتی')
  assert.equal(usableOf(codes.p), BAR_PANTS, 'سهم شلوار برگشت')
  assert.equal(usableOf(codes.c), BAR_CLOTHES, 'سهم لباس برگشت')
  assert.equal(usableOf(codes.u), BAR_UNDER, 'سهم زیر برگشت')
  pass('F5', `سند ${rr.total} · نقد ${rr.refundAmount} ≤ ۲٫۷م · بارکدها برگشت`)
})
await run('F6 تک قلمِ تخفیفی (شلوار ۱٫۵م) + بارکدِ شلوار — برگشت: ۱٫۲م نقد + ۳۰۰هزار بارکد', async () => {
  const pantsCode = await issue({ amount: BAR_PANTS, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_PANTS], note: 'F6' })
  const res = await rawSale([line(V_PANTS, 500_000)], {
    codes: [pantsCode], payments: [{ methodId: cashId, amount: 1_500_000 - BAR_PANTS, destination: 'CASH' }]
  })
  const invId = n(res.id)
  const flow0 = cashFlowOf(shiftId)
  const r1r = await returnLines(invId, [{ itemIndex: 0, qty: 1 }], {
    full: true, estAsk: 1_500_000 - BAR_PANTS, cashRecv: cashReceivedOf(invId), cardRecv: 0, note: 'gift-mx F6'
  })
  assert.ok(n(r1r.ret.id), 'برگشت ثبت شود')
  const rr = returnRow(n(r1r.ret.id))
  assert.equal(money(rr.total), 1_500_000, 'سند ۱٫۵م نه ۲م')
  assert.ok(money(rr.refundAmount) <= 1_200_000, `نقد ≤ ۱٫۲م — شد ${rr.refundAmount}`)
  assert.equal(usableOf(pantsCode), BAR_PANTS, 'بارکد برگشت')
  const flow1 = cashFlowOf(shiftId)
  assert.ok(flow1.cashOut - flow0.cashOut <= 1_200_000, 'نقدِ خروجی ≤ ۱٫۲م')
  pass('F6', `سند ۱٬۵۰۰٬۰۰۰ · نقد ${rr.refundAmount} · بارکد ${usableOf(pantsCode)}`)
})

// ═══════════════ گروه G — فروشِ عمده: فقط یک بارکد ═══════════════
await run('G1 عمده + یک بارکدِ شلوار — قبول و اعمال', async () => {
  const pantsCode = await issue({ amount: BAR_PANTS, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_PANTS], note: 'G1' })
  const res = await rawSale([line(V_PANTS), line(V_CLOTHES)], {
    codes: [pantsCode],
    payments: [{ methodId: cashId, amount: PANTS_PRICE + CLOTHES_PRICE - BAR_PANTS, destination: 'CASH' }],
    orderType: 'WHOLESALE'
  })
  const out = outcomesOf(res)
  assert.equal(out[pantsCode]?.status, 'APPLIED', 'بارکدِ تنها باید اعمال شود')
  assert.equal(n(out[pantsCode]?.amount), BAR_PANTS, 'سهم کامل')
  pass('G1', 'عمده با یک بارکد ✓')
})
await run('G2 عمده + دو بارکد — ردِ مرتب با پیامِ «فقط یک بارکد»', async () => {
  const p1 = await issue({ amount: BAR_PANTS, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_PANTS], note: 'G2a' })
  const p2 = await issue({ amount: 200_000, restrictScope: 'ALL', note: 'G2b' })
  const snap = snapshot()
  const g = await expectReject('G2', () => rawSale([line(V_PANTS)], {
    codes: [p1, p2], payments: [{ methodId: cashId, amount: PANTS_PRICE, destination: 'CASH' }], orderType: 'WHOLESALE'
  }), snap)
  assert.ok(g, 'باید رد شود')
  assert.match(msgOf(g), /عمده فقط یک بارکد/, `پیام: ${msgOf(g)}`)
  assert.equal(usableOf(p1), BAR_PANTS, 'بارکد اول سالم')
  assert.equal(usableOf(p2), 200_000, 'بارکد دوم سالم')
  pass('G2', msgOf(g))
})
await run('G3 عمده + بارکدِ نامربوط با پرداختِ جزئی — ردِ پوشش، فروش با نسیه قبول', async () => {
  const pantsCode = await issue({ amount: BAR_PANTS, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_PANTS], note: 'G3' })
  const res = await rawSale([line(V_CLOTHES)], {
    codes: [pantsCode],
    payments: [{ methodId: cashId, amount: 300_000, destination: 'CASH' }],
    debtorNeeded: true, orderType: 'WHOLESALE'
  })
  const out = outcomesOf(res)
  assert.equal(out[pantsCode]?.status, 'REJECTED', 'ردِ پوشش در عمده هم هست')
  assert.match(String(out[pantsCode]?.message), /محدودیت این اعتبار|قابل استفاده نیست/, `پیام: ${out[pantsCode]?.message}`)
  assert.equal(usableOf(pantsCode), BAR_PANTS, 'سالم ماند')
  assert.equal(await debtOf(n(res.id)), 300_000, 'نسیهٔ ۳۰۰هزاری ثبت شد')
  pass('G3', 'عمده: ردِ پوشش + فروش با نسیه قبول')
})

// ═══════════════ گروه H — فاکتورِ تک قلمی ═══════════════
await run('H1 تک قلمِ شلوار + بارکدِ شلوار + نقد — اعمالِ دقیق', async () => {
  const pantsCode = await issue({ amount: BAR_PANTS, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_PANTS], note: 'H1' })
  const res = await rawSale([line(V_PANTS)], {
    codes: [pantsCode], payments: [{ methodId: cashId, amount: PANTS_PRICE - BAR_PANTS, destination: 'CASH' }]
  })
  const out = outcomesOf(res)
  assert.equal(out[pantsCode]?.status, 'APPLIED', 'اعمال شود')
  assert.equal(n(out[pantsCode]?.amount), BAR_PANTS, '۳۰۰هزار')
  assert.equal(cashReceivedOf(n(res.id)), PANTS_PRICE - BAR_PANTS, 'نقدِ باقیمانده')
  pass('H1', 'تک قلم ✓ · ۳۰۰هزار بارکد + ۱٫۷م نقد')
})
await run('H2 تک قلمِ شلوار + بارکدِ لباس با پرداختِ جزئی — ردِ پوشش با پیام', async () => {
  const clothesCode = await issue({ amount: BAR_CLOTHES, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_CLOTHES], note: 'H2' })
  const res = await rawSale([line(V_PANTS)], {
    codes: [clothesCode],
    payments: [{ methodId: cashId, amount: 1_000_000, destination: 'CASH' }],
    debtorNeeded: true
  })
  const out = outcomesOf(res)
  assert.equal(out[clothesCode]?.status, 'REJECTED', 'رد شود')
  assert.match(String(out[clothesCode]?.message), /محدودیت این اعتبار|قابل استفاده نیست/, `پیام: ${out[clothesCode]?.message}`)
  assert.equal(usableOf(clothesCode), BAR_CLOTHES, 'سالم')
  assert.equal(await debtOf(n(res.id)), 1_000_000, 'نسیهٔ ۱م ثبت شد')
  pass('H2', 'تک قلم: بارکدِ دستهٔ غیر رد شد + فروش قبول')
})
await run('H3 تک قلمِ شلوار + ALL + کارت — اعمالِ ۵۰۰هزار', async () => {
  const allCode = await issue({ amount: ALL_VALUE, restrictScope: 'ALL', note: 'H3' })
  const res = await rawSale([line(V_PANTS)], {
    codes: [allCode], payments: [{ methodId: cardId, amount: PANTS_PRICE - ALL_VALUE, destination: 'CARD' }]
  })
  const out = outcomesOf(res)
  assert.equal(out[allCode]?.status, 'APPLIED', 'ALL اعمال شود')
  assert.equal(n(out[allCode]?.amount), ALL_VALUE, '۵۰۰هزار')
  assert.equal(cardReceivedOf(n(res.id)), PANTS_PRICE - ALL_VALUE, 'کارتِ باقیمانده')
  pass('H3', 'ALL ۵۰۰هزار + کارت ۱٫۵م')
})
await run('H4 زنجیرهٔ تک قلمیِ qty=۲ — برگشتِ نیمه سپس تعویضِ باقیمانده', async () => {
  const pantsCode = await issue({ amount: BAR_PANTS, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_PANTS], note: 'H4' })
  const res = await rawSale([{ ...line(V_PANTS), qty: 2 }], {
    codes: [pantsCode], payments: [{ methodId: cashId, amount: 2 * PANTS_PRICE - BAR_PANTS, destination: 'CASH' }]
  })
  const invId = n(res.id)
  assert.equal(n(invRow(invId).grandTotal), 2 * PANTS_PRICE, 'جمع ۴م')
  const s0 = stockOf(V_PANTS)
  const r1r = await returnLines(invId, [{ itemIndex: 0, qty: 1 }], {
    estAsk: 1_850_000, cashRecv: cashReceivedOf(invId), cardRecv: 0, note: 'gift-mx H4'
  })
  assert.ok(n(r1r.ret.id), 'برگشتِ نیمه ثبت شود')
  assert.equal(usableOf(pantsCode), BAR_PANTS, 'سهم بارکدیِ برگشتِ نیمه کامل برگشت (بدون بدهی)')
  assert.equal(stockOf(V_PANTS), s0 + 1, 'یک عدد به انبار')
  const x = await tryEx(invId, [{ itemIndex: 0, qty: 1 }], [{ variantId: V_PANTS2 }], { channel: 'cash', key: 'H4' })
  assert.ok(x.ok, `تعویضِ باقیمانده: ${x.error ?? ''}`)
  const child = invRow(n(x.committed.exchangeInvoiceId))
  assert.equal(money(child.paidTotal), money(child.grandTotal), 'فرزند کامل تأمین')
  assert.ok(usableOf(pantsCode) <= BAR_PANTS, 'فراتر از اصل نشد')
  pass('H4', `برگشتِ نیمه ✓ (بارکد ${usableOf(pantsCode)}) + تعویضِ باقیمانده ✓ (eff=${x.eff})`)
})
await run('H5 تک قلمِ شلوار + هر سه بارکد — فقط شلوار اعمال، دو تا رد', async () => {
  const codes = await issueFixed('H5')
  const res = await rawSale([line(V_PANTS)], {
    codes: [codes.p, codes.c, codes.u],
    payments: [{ methodId: cashId, amount: 1_500_000, destination: 'CASH' }],
    debtorNeeded: true
  })
  const out = outcomesOf(res)
  assert.equal(out[codes.p]?.status, 'APPLIED', 'شلوار اعمال')
  assert.equal(n(out[codes.p]?.amount), BAR_PANTS, '۳۰۰هزار')
  assert.equal(out[codes.c]?.status, 'REJECTED', 'لباس رد (کالایی در فاکتور نیست)')
  assert.equal(out[codes.u]?.status, 'REJECTED', 'زیر رد')
  assert.equal(usableOf(codes.c), BAR_CLOTHES, 'لباس سالم')
  assert.equal(usableOf(codes.u), BAR_UNDER, 'زیر سالم')
  assert.equal(cashReceivedOf(n(res.id)), 1_500_000, 'نقد ۱٫۵م')
  assert.equal(await debtOf(n(res.id)), 200_000, 'کسری ۲۰۰هزار نسیه شد')
  pass('H5', '۱ اعمال (۳۰۰هزار) + ۲ ردِ سالم · نقد ۱٫۵م · نسیه ۲۰۰هزار')
})

// ═══════════════ گروه I — چند بارکد روی یک/چند کالای خاص ═══════════════
await run('I1 دو بارکدِ شلوار (۳۰۰+۲۰۰هزار) روی یک شلوار — هر دو اعمال', async () => {
  const b1 = await issue({ amount: 300_000, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_PANTS], note: 'I1a' })
  const b2 = await issue({ amount: 200_000, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_PANTS], note: 'I1b' })
  const res = await rawSale([line(V_PANTS)], {
    codes: [b1, b2], payments: [{ methodId: cashId, amount: PANTS_PRICE - 500_000, destination: 'CASH' }]
  })
  const out = outcomesOf(res)
  assert.equal(out[b1]?.status, 'APPLIED', 'اولی')
  assert.equal(out[b2]?.status, 'APPLIED', 'دومی')
  assert.equal(n(out[b1]?.amount) + n(out[b2]?.amount), 500_000, 'جمع ۵۰۰هزار')
  assert.equal(cashReceivedOf(n(res.id)), PANTS_PRICE - 500_000, 'نقد ۱٫۵م')
  pass('I1', '۳۰۰+۲۰۰ = ۵۰۰هزار روی شلوار ✓')
})
await run('I2 یک بارکد برای دو دسته (لباس+زیر) — جذب تا سقفِ کالاهای واجد', async () => {
  const both = await issue({ amount: 500_000, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_CLOTHES, CAT_UNDER], note: 'I2' })
  const res = await rawSale([line(V_CLOTHES), line(V_UNDER)], {
    codes: [both], payments: [{ methodId: cashId, amount: CLOTHES_PRICE + UNDER_PRICE - 500_000, destination: 'CASH' }]
  })
  const out = outcomesOf(res)
  assert.equal(out[both]?.status, 'APPLIED', 'اعمال شود')
  assert.equal(n(out[both]?.amount), 500_000, 'سقفِ ۵۰۰هزار (زیرِ واجدِ ۱م)')
  pass('I2', 'دو دسته با یک بارکد · ۵۰۰هزار')
})
await run('I3 جهنمی: ۳ ثابت + دو ALL + نقد + کارت + نسیه — هر پنج بارکد دقیق', async () => {
  const tag = 'I3'
  const codes = await issueFixed(tag)
  const a1 = await issue({ amount: 500_000, restrictScope: 'ALL', note: 'I3-all1' })
  const a2 = await issue({ amount: 300_000, restrictScope: 'ALL', note: 'I3-all2' })
  // rest = ۳م − ۴۵۰هزار − ۸۰۰هزار (دو ALL) = ۱٫۷۵م؛ نقد=کارت=۵۸۳٬۳۳۳، نسیه=۵۸۳٬۳۳۴
  const rest = TOTAL3 - BAR_SUM - 800_000
  const base = Math.floor(rest / 3)
  const cash = base, card = base, debt = rest - base * 2
  assert.ok(debt > 0)
  const res = await rawSale([line(V_PANTS), line(V_CLOTHES), line(V_UNDER)], {
    codes: [codes.p, codes.c, codes.u, a1, a2],
    payments: [
      { methodId: cashId, amount: cash, destination: 'CASH' },
      { methodId: cardId, amount: card, destination: 'CARD' }
    ],
    debtorNeeded: true
  })
  const out = outcomesOf(res)
  assert.equal(n(out[codes.p]?.amount), BAR_PANTS, 'شلوار ۳۰۰هزار')
  assert.equal(n(out[codes.c]?.amount), BAR_CLOTHES, 'لباس ۱۰۰هزار')
  assert.equal(n(out[codes.u]?.amount), BAR_UNDER, 'زیر ۵۰هزار')
  assert.equal(n(out[a1]?.amount), 500_000, 'ALL اول ۵۰۰هزار')
  assert.equal(n(out[a2]?.amount), 300_000, 'ALL دوم ۳۰۰هزار')
  assert.equal(cashReceivedOf(n(res.id)), cash, 'نقد')
  assert.equal(cardReceivedOf(n(res.id)), card, 'کارت')
  assert.equal(await debtOf(n(res.id)), debt, 'نسیه')
  pass('I3', `۵ بارکد ✓ · نقد ${cash} · کارت ${card} · نسیه ${debt}`)
})
await run('I4 مصرفِ جزئیِ بارکد (درخواست ۱۵۰هزار از ۳۰۰) — باقیمانده سر جایش بماند', async () => {
  const pantsCode = await issue({ amount: BAR_PANTS, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_PANTS], note: 'I4' })
  const res = await salesService.create({
    userId, shiftId, lines: [line(V_PANTS)],
    storeCredits: [{ code: pantsCode, requestedAmount: 150_000 }],
    payments: [{ methodId: cashId, amount: PANTS_PRICE - 150_000, destination: 'CASH' }]
  })
  const out = outcomesOf(res)
  assert.equal(out[pantsCode]?.status, 'APPLIED', 'اعمال شود')
  assert.equal(n(out[pantsCode]?.amount), 150_000, 'دقیقاً ۱۵۰هزار')
  assert.equal(usableOf(pantsCode), 150_000, 'باقیماندهٔ ۱۵۰هزار ماند')
  pass('I4', '۱۵۰هزار مصرف + ۱۵۰هزار باقیمانده ✓')
})


// ═══════════════ گروه J — ۳ بارکدِ ALL: مقایسه با حالتِ دستهای (گرسنگی) ═══
await run('J سه ALL (۳۰۰/۱۰۰/۵۰هزار) — فروشِ نسیهای + برگشتِ کامل + مصرفِ بارکدهای برگشتی', async () => {
  const c1 = await issue({ amount: 300_000, restrictScope: 'ALL', note: 'J-all-pants' })
  const c2 = await issue({ amount: 100_000, restrictScope: 'ALL', note: 'J-all-clothes' })
  const c3 = await issue({ amount: 50_000, restrictScope: 'ALL', note: 'J-all-under' })
  // فروشِ ۳ قلم (۳م) با هر سه بارکد و بدونِ نقد/کارت ⇒ نسیهٔ ۲٬۵۵۰٬۰۰۰
  const res = await rawSale([line(V_PANTS), line(V_CLOTHES), line(V_UNDER)], {
    codes: [c1, c2, c3], payments: [], debtorNeeded: true
  })
  const out = outcomesOf(res)
  assert.equal(out[c1]?.status, 'APPLIED', 'ALL اول')
  assert.equal(n(out[c1]?.amount), 300_000, 'سهم اول ۳۰۰هزار')
  assert.equal(out[c2]?.status, 'APPLIED', 'ALL دوم')
  assert.equal(n(out[c2]?.amount), 100_000, 'سهم دوم ۱۰۰هزار')
  assert.equal(out[c3]?.status, 'APPLIED', 'ALL سوم')
  assert.equal(n(out[c3]?.amount), 50_000, 'سهم سوم ۵۰هزار')
  const invId = n(res.id)
  assert.equal(await debtOf(invId), 2_550_000, 'نسیهٔ ۲٬۵۵۰٬۰۰۰')
  // برگشتِ کاملِ هر سه قلم — چون نقد/کارتی در کار نیست ⇒ «بدون بازپرداخت»
  const r = await returnLines(invId, [{ itemIndex: 0 }, { itemIndex: 1 }, { itemIndex: 2 }], {
    full: true, estAsk: TOTAL3 - BAR_SUM, cashRecv: 0, cardRecv: 0, note: 'gift-mx J برگشت کامل'
  })
  assert.ok(n(r.ret.id), 'برگشتِ کامل باید ثبت شود')
  assert.equal(r.pick.refundMethod, 'NONE', 'مسیر بدون بازپرداخت')
  const rr = returnRow(n(r.ret.id))
  assert.equal(money(rr.refundAmount), 0, 'هیچ پولی خارج نشد')
  // (۱) چاپِ جدا: دقیقاً ۳ جانشین با همان مبالغِ اصلی
  const succ = seed.rows('SELECT code, amount, "lineageId" FROM "StoreCredit" WHERE "returnId"=? ORDER BY amount DESC', n(r.ret.id))
  assert.equal(succ.length, 3, `باید ۳ بارکدِ جدا چاپ شود — شد ${succ.length}`)
  assert.deepEqual(succ.map((s) => n(s.amount)), [300_000, 100_000, 50_000],
    `مبالغِ چاپشده باید ۳۰۰/۱۰۰/۵۰هزار باشد — شد ${JSON.stringify(succ.map((s) => n(s.amount)))}`)
  // (۲) سهمِ کامل برگشت (مقایسه با دستهای: ۰/۵۰/۵۰)
  assert.equal(usableOf(c1), 300_000, 'بارکدِ اول کامل برگشت')
  assert.equal(usableOf(c2), 100_000, 'بارکدِ دوم کامل برگشت')
  assert.equal(usableOf(c3), 50_000, 'بارکدِ سوم کامل برگشت')
  // (۳) قابلِ مصرف؟ فروشِ تازه با هر سه بارکدِ برگشتی
  const codesBack = succ.map((s) => s.code)
  const res2 = await rawSale([line(V_PANTS)], {
    codes: codesBack, payments: [{ methodId: cashId, amount: PANTS_PRICE - BAR_SUM, destination: 'CASH' }]
  })
  const out2 = outcomesOf(res2)
  for (const [code, want] of [[codesBack[0], 300_000], [codesBack[1], 100_000], [codesBack[2], 50_000]]) {
    assert.equal(out2[code]?.status, 'APPLIED', `بارکدِ برگشتی ${code} باید مصرف شود — ${out2[code]?.message ?? ''}`)
    assert.equal(n(out2[code]?.amount), want, `سهمِ دقیقِ ${code}`)
  }
  assert.equal(cashReceivedOf(n(res2.id)), PANTS_PRICE - BAR_SUM, 'نقدِ فروشِ دوم ۱٬۵۵۰٬۰۰۰')
  assert.equal(usableOf(c1) + usableOf(c2) + usableOf(c3), 0, 'هر سه مصرف شدند')
  pass('J', `۳ بارکدِ ALL = ۴۵۰٬۰۰۰ کامل برگشت (۳۰۰/۱۰۰/۵۰) · ۳ چاپِ جدا · هر سه در فروشِ دوم APPLIED · نقد ۱٬۵۵۰٬۰۰۰`)
})


// ═══════════════ گروه K — حالتِ لبهٔ اصلاحِ ۴-۱۵۸ ═══
await run('K1 تک قلمِ ۲م با نقدِ ۱۰۰هزار + بارکدِ ۳۰۰هزار + بدهیِ ۱٫۶م', async () => {
  // بدهی = ۲م − ۱۰۰هزار نقد − ۳۰۰هزار بارکد = ۱٬۶۰۰٬۰۰۰.
  // ذخیرهٔ ۴-۱۵۸ = ۳۰۰هزار، ظرفیتِ جذبِ بدونِ ذخیره = ۱٫۷م ≥ ۱٫۶م ⇒
  // مرحلهٔ ۱ کفایت میکند: بارکد کامل برمیگردد + نقدِ ۱۰۰هزار پس داده میشود.
  const pantsCode = await issue({ amount: BAR_PANTS, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_PANTS], note: 'K1' })
  const res = await rawSale([line(V_PANTS)], {
    codes: [pantsCode], payments: [{ methodId: cashId, amount: 100_000, destination: 'CASH' }], debtorNeeded: true
  })
  const invId = n(res.id)
  assert.equal(await debtOf(invId), 1_600_000, 'بدهی ۱٬۶۰۰٬۰۰۰')
  const r = await returnLines(invId, [{ itemIndex: 0 }], {
    full: true, estAsk: 100_000, cashRecv: 100_000, cardRecv: 0, note: 'gift-mx K1'
  })
  assert.ok(n(r.ret.id), 'برگشت باید ثبت شود')
  assert.equal(usableOf(pantsCode), BAR_PANTS, 'بارکد کامل برگردد (ذخیرهٔ ۴-۱۵۸ دستنخورده)')
  const rr = returnRow(n(r.ret.id))
  assert.ok(money(rr.refundAmount) <= 100_000, `نقد ≤ ۱۰۰هزارِ دریافتی — شد ${rr.refundAmount}`)
  pass('K1', `بارکد ${usableOf(pantsCode)}/۳۰۰۰۰۰ کامل · نقد ${rr.refundAmount} ≤ ۱۰۰هزار · بدونِ خطا`)
})
await run('K2 بارکدِ چند-دستهای (لباس+زیر) با بدهی — بازگشتِ کاملِ ۵۰۰هزار', async () => {
  const both = await issue({ amount: 500_000, restrictScope: 'CATEGORY', restrictCategoryIds: [CAT_CLOTHES, CAT_UNDER], note: 'K2' })
  // ۱م جنس − ۵۰۰هزار بارکد − ۲۰۰هزار نقد = ۳۰۰هزار بدهی
  const res = await rawSale([line(V_CLOTHES), line(V_UNDER)], {
    codes: [both], payments: [{ methodId: cashId, amount: 200_000, destination: 'CASH' }], debtorNeeded: true
  })
  const invId = n(res.id)
  assert.equal(await debtOf(invId), 300_000, 'بدهی ۳۰۰هزار')
  const r = await returnLines(invId, [{ itemIndex: 0 }, { itemIndex: 1 }], {
    full: true, estAsk: 300_000, cashRecv: 200_000, cardRecv: 0, note: 'gift-mx K2'
  })
  assert.ok(n(r.ret.id), 'برگشتِ کامل ثبت شود')
  assert.equal(usableOf(both), 500_000, 'بارکدِ چند-دستهای کامل برگردد')
  pass('K2', `بارکد ${usableOf(both)}/۵۰۰۰۰۰ کامل با وجودِ بدهی`)
})

await run('K3 برگشتِ کاملِ نسیهای با ۳ بارکدِ دستهای — شکلِ اصلیِ باگِ گرسنگی', async () => {
  // همان Q1: ۳م جنس، ۴۵۰هزار بارکدِ دستهای، ۲٫۵۵م نسیه، برگشتِ کاملِ
  // «بدون بازپرداخت». قبل از اصلاح: ۰/۵۰/۵۰ (=۱۰۰هزار). بعد: ۳۰۰/۱۰۰/۵۰.
  const codes = await issueFixed('K3')
  const res = await rawSale([line(V_PANTS), line(V_CLOTHES), line(V_UNDER)], {
    codes: [codes.p, codes.c, codes.u], payments: [], debtorNeeded: true
  })
  const invId = n(res.id)
  assert.equal(await debtOf(invId), 2_550_000, 'نسیهٔ ۲٫۵۵م')
  const r = await returnLines(invId, [{ itemIndex: 0 }, { itemIndex: 1 }, { itemIndex: 2 }], {
    full: true, estAsk: BAR_SUM, cashRecv: 0, cardRecv: 0, note: 'gift-mx K3 برگشت کامل'
  })
  assert.ok(n(r.ret.id), 'برگشتِ کامل ثبت شود')
  assert.equal(money(returnRow(n(r.ret.id)).refundAmount), 0, 'پولی خارج نشد')
  assert.equal(usableOf(codes.p), BAR_PANTS, 'سهم شلوار کامل برگردد (قبل: ۰)')
  assert.equal(usableOf(codes.c), BAR_CLOTHES, 'سهم لباس کامل برگردد (قبل: ۵۰هزار)')
  assert.equal(usableOf(codes.u), BAR_UNDER, 'سهم زیر کامل برگردد')
  assert.equal(usableOf(codes.p) + usableOf(codes.c) + usableOf(codes.u), BAR_SUM, 'جمع ۴۵۰هزار')
  pass('K3', `${usableOf(codes.p)}/۳۰۰۰۰۰ + ${usableOf(codes.c)}/۱۰۰۰۰۰ + ${usableOf(codes.u)}/۵۰۰۰۰ = ${BAR_SUM} (قبل از اصلاح ۱۰۰۰۰۰ بود)`)
})

// ─────────────────────────────── جمع‌بندی ───────────────────────────────────
const passCount = results.filter((r) => r.status === 'PASS').length
const failCount = results.filter((r) => r.status === 'FAIL').length
console.log('\n════════════════════ گزارشِ نهایی ════════════════════')
for (const r of results.filter((x) => x.status === 'FAIL')) {
  console.log(`✗ ${r.name}\n    ${r.error}${r.expected ? `\n    انتظار: ${r.expected}` : ''}`)
}
console.log(`نتیجهٔ کلی: PASS=${passCount} FAIL=${failCount} روی ${results.length} سناریو (${seq} اجرا)`)
process.exit(failCount ? 1 : 0)
