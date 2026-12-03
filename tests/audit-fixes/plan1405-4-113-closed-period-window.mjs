/**
 * طرح ۱۴۰۵ · مورد ۴-۱۱۲ و ۴-۱۱۳ — «پنجرهٔ سراسری کار در دورهٔ بسته‌شده» (معماری §23).
 *
 *  - ۴-۱۱۲ د: تجمیع‌نشده در روزِ باز مثل امروز ویرایش می‌شود. ب: فاکتورِ برگشت‌دار با متن یخ‌زدهٔ ب (بدون پنجره).
 *    الف: تجمیع‌شده پیش از هر رمز/پنجره/درخواست با متن یخ‌زدهٔ الف، حتی با رمز درست مدیر. ج: نشان «تجمیع‌شده»
 *    در لیست و `get` + پین‌های رابط/ابزار.
 *  - ۴-۱۱۳ بند ۱: ویرایش روزِ بسته ⇐ کد `GATE_REQUIRED:period.closed-entry` و متن پنجره (بدون «با تاریخ امروز»)؛
 *    دلیل <۳ حرف پاسخ را عوض نمی‌کند. بند ۲: بلیت/تأیید یک‌بار ⇐ «ثبت» دوباره می‌رود، پاسخ `closedPeriod` و
 *    خط «روش تأیید … · نام تأییدکننده …» در `note`؛ بار دوم دوباره پنجره. بند ۳: پرداختِ روزِ بسته همان پنجره.
 *    بند ۷: ثبت تازه/برگشت پنجره نمی‌بینند.
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-113-closed-period-window.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-113-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { shiftService } = await import('../../src/main/services/ShiftService.ts')
const { cashboxService } = await import('../../src/main/services/CashboxService.ts')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { addGateTicket } = await import('../../src/main/services/locks/tickets.ts')
const { runInGateCall } = await import('../../src/main/services/locks/callContext.ts')
const { runWithPanelSessionOwner } = await import('../../src/main/services/panelSession.ts')
const { GATE_REQUIRED_PREFIX } = await import('../../src/shared/gateCatalog.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const { jalaliToday, faDigits } = await import('@shared/jalali')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db

const manager = seed.user('مدیر ۴-۱۱۳')
const seller = seed.user('فروشنده ۴-۱۱۳')
sql.prepare('UPDATE "User" SET role=? WHERE id=?').run('CASHIER', seller)
sql.prepare('UPDATE "User" SET role=? WHERE id=?').run('MANAGER', manager)

const category = seed.category('دسته ۴-۱۱۳')
const product = seed.product('کالای ۴-۱۱۳', category)
const variant = seed.variant(product, 'M')
sql.prepare('UPDATE "ProductVariant" SET salePrice=?, stock=? WHERE id=?').run(100_000, 999, variant)
const cash = seed.insert('PaymentMethod', { key: 'B4113-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })

const EDIT_CONSOLIDATED_MSG =
  'این فاکتور در «تجمیع و انتقال» قطعی شده و ویرایش نمی‌شود، حتی با رمز مدیر. برای اصلاح، برگشت یا تعویض بزنید (رمز نمی‌خواهد) یا فاکتور تازه ثبت کنید.'
const EDIT_RETURNED_MSG =
  'این فاکتور برگشت دارد و اقلامش ویرایش نمی‌شود. برای اصلاح، برگشت یا تعویض بزنید یا فاکتور تازه ثبت کنید.'
const WINDOW_SUBJECT = 'مال روز بستهٔ '
const FIVE_WAYS = 'رمز، کد یک‌بارمصرف یا مجوز راه دور'
const windowGate = 'GATE_REQUIRED:period.closed-entry'

const closeAllOpen = () => sql.prepare('UPDATE "Shift" SET closedAt = ? WHERE closedAt IS NULL').run(Date.now())
const outcome = async (fn) => {
  try {
    return { ok: true, value: await fn() }
  } catch (err) {
    return { ok: false, err }
  }
}
const inCall = (owner, fn) => runWithPanelSessionOwner(owner, () => runInGateCall(owner, fn))
const today = jalaliToday()

async function sellToday(userId = seller) {
  return salesService.create({
    userId,
    deductInventory: false,
    lines: [{ variantId: variant, qty: 1, unitPrice: 100_000, discount: 0, tax: 0 }],
    payments: [{ methodId: cash, amount: 100_000, destination: 'CASH' }]
  })
}
const editPayload = (id, userId = seller, extra = {}) => ({
  id,
  userId,
  deductInventory: false,
  lines: [{ variantId: variant, qty: 1, unitPrice: 100_000, discount: 0, tax: 0 }],
  ...extra
})
let openInvoice = null

test('۴-۱۱۲ د — تجمیع‌نشده در روزِ باز مثل امروز ویرایش می‌شود (بدون پنجره)', async () => {
  closeAllOpen()
  await shiftService.ensureCurrent()
  const a = await sellToday()
  assert.ok(a.id, 'فروش ثبت شد')
  const r = await outcome(() => salesService.update(editPayload(a.id)))
  assert.ok(r.ok, `ویرایش آزاد باید برود · ${r.err?.message ?? ''}`)
  openInvoice = a.id
})

test('۴-۱۱۲ ب — فاکتورِ برگشت‌دار: متن یخ‌زدهٔ ب، بدون پنجره', async () => {
  const fresh = await sellToday()
  const ret = await outcome(() =>
    salesService.createReturn({ invoiceId: fresh.id, full: true, userId: seller, refundDecision: 'METHOD', refundMethod: 'CASH' })
  )
  assert.ok(ret.ok, `برگشت ثبت شد · ${ret.err?.message ?? ''}`)

  const r = await outcome(() => salesService.update(editPayload(fresh.id)))
  assert.ok(!r.ok, 'ویرایشِ برگشت‌دار رد می‌شود')
  assert.equal(String(r.err?.message ?? ''), EDIT_RETURNED_MSG, 'متن یخ‌زدهٔ ب')
  assert.ok(!String(r.err?.code ?? '').startsWith(GATE_REQUIRED_PREFIX), 'پنجره نمی‌گیرد')
})

test('۴-۱۱۲ الف — تجمیع‌شده: پیش از هر رمز/پنجره/درخواست همان پاسخ، حتی با رمز مدیر', async () => {
  const fresh = await sellToday()
  const f = await cashboxService.finalize({ fromJalali: today, toJalali: today, dayJalali: today, userId: manager })
  assert.ok(f?.consolidation?.id, 'تجمیع و انتقال انجام شد')

  for (const [label, extra] of [
    ['بدون رمز', {}],
    ['با رمز درست مدیر', { managerPassword: DEFAULT_MANAGER_PASSWORD, overrideReason: 'اصلاح فاکتور' }],
    ['با رمز خراب', { managerPassword: '0000', overrideReason: 'اصلاح فاکتور' }]
  ]) {
    const r = await outcome(() => salesService.update(editPayload(fresh.id, seller, extra)))
    assert.ok(!r.ok, `${label}: رد می‌شود`)
    assert.equal(String(r.err?.message ?? ''), EDIT_CONSOLIDATED_MSG, `${label}: متن یخ‌زدهٔ الف`)
    assert.ok(!String(r.err?.code ?? '').startsWith(GATE_REQUIRED_PREFIX), `${label}: کد پنجره نمی‌گیرد`)
  }
})

test('۴-۱۱۳ بند ۱ — ویرایش روزِ بسته: پنجرهٔ سراسری با متن الف؛ دلیل کوتاه پاسخ را عوض نمی‌کند', async () => {
  const open = await sellToday()
  openInvoice = open.id
  const now = Date.now()
  // شاخهٔ صندوقِ بستهٔ امروز که بازه‌اش «اکنون» را می‌پوشاند ⇒ روزِ امروز بسته است (الگوی fix-s136)
  seed.insert('CashSession', {
    fromDate: now - 5 * 3600_000,
    toDate: now + 5 * 3600_000,
    dayJalali: today,
    closedAt: now - 60_000,
    createdAt: now - 5 * 3600_000
  })
  const { periodLockService } = await import('../../src/main/services/PeriodLockService.ts')
  const st = await periodLockService.status({ at: new Date() })
  assert.equal(st.locked, true, `روز بسته شد · ${JSON.stringify(st.reasons ?? [])}`)

  const noPw = await outcome(() => salesService.update(editPayload(open.id)))
  assert.ok(!noPw.ok, 'ویرایش بدون رمز رد می‌شود')
  const msg = String(noPw.err?.message ?? '')
  assert.equal(noPw.err?.code, windowGate, `کد پنجره · ${msg}`)
  assert.ok(msg.includes(WINDOW_SUBJECT), `«مال روز بستهٔ» در متن هست · ${msg}`)
  assert.ok(msg.includes(faDigits(today)), `تاریخ روزِ بسته در متن هست · ${msg}`)
  assert.ok(msg.includes(FIVE_WAYS), `پنج‌راه در متن هست · ${msg}`)
  assert.ok(!msg.includes('با تاریخ امروز'), 'خط «با تاریخ امروز ثبت کنید» نمی‌آید')

  const shortReason = await outcome(() => salesService.update(editPayload(open.id, seller, { overrideReason: 'ab' })))
  assert.ok(!shortReason.ok, 'دلیل ۲ حرفی رد است')
  assert.equal(shortReason.err?.code, windowGate, 'هنوز همان پنجره است')

  openInvoice = open.id
})

test('۴-۱۱۳ بند ۲ — تأیید یک‌بار (بلیت): «ثبت» دوباره می‌رود، closedPeriod و خط «روش تأیید … نام تأییدکننده»؛ بار دوم دوباره پنجره', async () => {
  const id = openInvoice
  const OWNER = 7701
  assert.ok(id, 'فاکتورِ پنجره از تست قبل')
  const made = addGateTicket(OWNER, 'period.closed-entry', 600_000, 'REMOTE_GRANT', { approverName: 'مدیر تلگرام' })
  assert.ok(made, 'بلیت تأیید ساخته شد')
  // دلیلِ نوشته‌شده در پنجره همراه «ثبت» دوباره می‌رود (دلیل پیش از بلیت سنجیده می‌شود)
  const resend = () => editPayload(id, seller, { overrideReason: 'اصلاح روز بسته' })

  const r = await outcome(() => inCall(OWNER, () => salesService.update(resend())))
  assert.ok(r.ok, `ثبت دوباره پس از تأیید می‌رود · ${r.err?.message ?? ''}`)
  assert.equal(r.value?.closedPeriod, true, 'پاسخ closedPeriod برای پیام ✏️')

  const row = sql.prepare(`SELECT * FROM "AuditLog" WHERE action = 'SALE_UPDATE' ORDER BY id DESC LIMIT 1`).get()
  assert.ok(
    String(row?.note ?? '').includes('روش تأیید: مجوز راه دور · نام تأییدکننده: مدیر تلگرام'),
    `خط روش+نام در note · ${row?.note ?? ''}`
  )

  const again = await outcome(() => inCall(OWNER, () => salesService.update(resend())))
  assert.ok(!again.ok, 'بلیت یک‌بار مصرف شد')
  assert.equal(again.err?.code, windowGate, 'بار دوم دوباره پنجره')
})

test('۴-۱۱۳ بند ۳ — پرداختِ روزِ بسته همان پنجره را می‌دهد (بند هـ)', async () => {
  const id = openInvoice
  const r = await outcome(() =>
    salesService.addPayment({ invoiceId: id, methodId: cash, amount: 25_000, paidAtJalali: today, userId: seller, destination: 'CASH' })
  )
  assert.ok(!r.ok, 'پرداخت بدون رمز رد می‌شود')
  const msg = String(r.err?.message ?? '')
  assert.equal(r.err?.code, windowGate, `کد پنجره · ${msg}`)
  assert.ok(msg.includes(WINDOW_SUBJECT) && msg.includes(FIVE_WAYS), `متن پنجره برای پرداخت · ${msg}`)
})

test('۴-۱۱۲ ج — نشان «تجمیع‌شده» در لیست و get + پین‌های رابط و ابزار', async () => {
  const listed = await salesService.list({ skip: 0, take: 100 })
  const rows = Array.isArray(listed) ? listed : (listed?.rows ?? [])
  assert.ok(rows.some((r) => r?.consolidated === true), 'ردیف تجمیع‌شده consolidated=true دارد')
  assert.ok(rows.some((r) => r?.consolidated === false), 'ردیف تجمیع‌نشده consolidated=false دارد')

  const consRow = rows.find((r) => r?.consolidated === true)
  const got = await salesService.get(consRow.id)
  assert.equal(got?.consolidated, true, 'get() نشان تجمیع‌شده')
  const plainRow = rows.find((r) => r?.consolidated === false)
  const got2 = await salesService.get(plainRow.id)
  assert.equal(got2?.consolidated, false, 'get() تجمیع‌نشده')

  const invoice = readFileSync(resolve('src/renderer/src/pages/SalesInvoice.tsx'), 'utf8')
  assert.ok(invoice.includes(EDIT_CONSOLIDATED_MSG), 'متن الف در startEdit هست')
  assert.ok(invoice.indexOf(EDIT_CONSOLIDATED_MSG) < invoice.indexOf('setEditId(inv.id)'), 'پاسخ پیش از پرکردن فرم می‌آید')
  assert.ok(invoice.includes('تجمیع‌شده'), 'نشان ردیف در لیست هست')
  assert.ok(invoice.includes("'mahak-gate-reason'"), 'شنوندهٔ رویداد دلیل هست')
  assert.ok(invoice.includes('overrideReason: gateReasonRef.current'), 'بازارسال با دلیل همراه می‌رود')
  assert.ok(invoice.includes('✏️ فاکتور'), 'پیام نتیجهٔ ✏️ هست')
  assert.ok(invoice.includes('closedPeriod'), 'فلش از closedPeriod روشن می‌شود')

  const dialog = readFileSync(resolve('src/renderer/src/components/GateUnlockDialog.tsx'), 'utf8')
  assert.ok(dialog.includes('REASON_REQUIRED_GATES'), 'کادر دلیل برای period.closed-entry هست')
  assert.ok(dialog.includes('mahak-gate-reason'), 'رویداد دلیل از پنجره می‌رود')
  assert.ok(dialog.includes('reason.trim().length >= 3'), 'دلیل ≥۳ حرف اجباری است')

  const box = readFileSync(resolve('src/renderer/src/components/RemoteRequestBox.tsx'), 'utf8')
  assert.ok(box.includes('reason: reason?.trim()'), 'دلیل در payload درخواست هست')

  const modal = readFileSync(resolve('src/renderer/src/components/InvoicePaymentsModal.tsx'), 'utf8')
  assert.ok(modal.includes("'mahak-gate-reason'"), 'مدال پرداخت هم شنوندهٔ دلیل است')

  const remoteIpc = readFileSync(resolve('src/main/ipc/remoteAuth.ts'), 'utf8')
  assert.ok(remoteIpc.includes('appendPendingGateDetail'), 'دلیل به ریز درخواست می‌چسبد')

  const registry = readFileSync(resolve('src/main/services/RemoteGrantRegistry.ts'), 'utf8')
  assert.ok(registry.includes('export function appendPendingGateDetail'), 'append در registry هست')

  const events = readFileSync(resolve('src/main/services/cloud/messenger/messengerEvents.ts'), 'utf8')
  assert.ok(events.includes('✏️ ویرایش فاکتور'), 'پیام ✏️ تلگرام/بله هست')
  assert.ok(events.includes('پیش: '), 'مبلغ قبل در پیام هست')
  assert.ok(events.includes('پس: '), 'مبلغ بعد در پیام هست')

  const catalog = readFileSync(resolve('src/shared/gateCatalog.ts'), 'utf8')
  assert.ok(catalog.includes('نام تأییدکننده'), 'فرمت نام تأییدکننده در gateMethodNoteLine هست')

  const tool = readFileSync(resolve('docs/audit/day-boundary-scenarios.mjs'), 'utf8')
  assert.ok(tool.includes('/«رمز مدیر» و «دلیل» اجباری/'), 'regex S6 فقط الگوی قدیمیِ گمراه‌کننده را می‌گیرد')
})

test('۴-۱۱۳ بند ۷ — ثبت تازه و برگشت در روزِ بسته پنجره نمی‌بینند', async () => {
  // ثبت تازه در روزِ بسته با قاعدهٔ خودش (رمز+دلیلِ ثبتِ اصلاحی) رد یا می‌رود؛ هرگز پنجرهٔ ۴-۱۱۳ نمی‌گیرد
  const fresh = await outcome(() => sellToday())
  const freshMsg = String(fresh.err?.message ?? '')
  assert.ok(!freshMsg.includes(WINDOW_SUBJECT), `ثبت تازه پنجره نمی‌گیرد · ${freshMsg}`)
  assert.ok(!String(fresh.err?.code ?? '').startsWith(GATE_REQUIRED_PREFIX), `ثبت تازه کد پنجره نمی‌گیرد · ${freshMsg}`)

  const id = fresh.value?.id ?? openInvoice
  const ret = await outcome(() =>
    salesService.createReturn({ invoiceId: id, full: true, userId: seller, refundDecision: 'METHOD', refundMethod: 'CASH' })
  )
  const msg = String(ret.err?.message ?? '')
  assert.ok(!msg.includes(WINDOW_SUBJECT), `برگشت پنجره نمی‌گیرد · ${msg}`)
})
