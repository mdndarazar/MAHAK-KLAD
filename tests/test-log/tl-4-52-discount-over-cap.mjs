/**
 * دفتر آزمون ۴-۵۲ — «تخفیف بیش از سقف» با گیتِ «تأیید مدیر» (قاعدهٔ «ج»؛ کلید جدا از قیمت مرجع).
 *
 *  - سقف ۱۰٪، تخفیف ۲۰٪ بدون تأیید ⇒ رد و هیچ نوشتنی؛ با رمز مدیر ⇒ ثبت؛ رمز غلط ⇒ رد.
 *  - بلیت یک‌بارمصرف (OTP) و مجوز راه دور از همان دروازه می‌گذرند و فاکتور ثبت می‌شود.
 *  - فاکتور عمده با `wholesaleMaxPercent` همان رفتار را دارد؛ سیاست‌های OFF/FIXED دست‌نخورده.
 *  - جمع‌ها و گزارش (پل تطبیق) با زمانِ بدون سقف یکی‌اند؛ Audit همان ردیف `discountOverCap` را دارد.
 *  - سیم‌کشی: SalesService (gateAction + allowOverCapApproval فقط در ثبت/ویرایش)، Pos (پیام + 🔑)،
 *    messenger (خط «تخفیف بیش از سقف» مهم)، کاتالوگ/پنل‌ها؛ صفحهٔ عمده « SalesInvoice » دست‌نخورده است.
 *  - زنجیرهٔ تعویض (exchange caller بدون پرچم) همان ردِ کاملِ امروز را نگه می‌دارد.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-52-discount-over-cap.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-52-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { addGateTicket, clearGateTickets } = await import('../../src/main/services/locks/tickets.ts')
const { runInGateCall } = await import('../../src/main/services/locks/callContext.ts')
const { SETTING_KEYS, DEFAULT_MANAGER_PASSWORD: PW } = await import('../../src/shared/receipt.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const { parsePanelLocks } = await import('../../src/shared/panels.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db

const userId = seed.user('آزمون ۴-۵۲ سقف تخفیف')
const today = toJalaliDate(new Date())
const shiftId = seed.insert('Shift', { name: 'صبح', number: 1, dayJalali: today, openedAt: Date.now() - 3600_000, userId })
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const buyer = seed.insert('Customer', { code: 'W452', name: 'خریدار ۴-۵۲', isWholesale: 1 })
const pid = seed.product('کالای ۴-۵۲', seed.category('دستهٔ ۴-۵۲'))
const vid = seed.variant(pid, 'سایز ۱')
sql.prepare('UPDATE "ProductVariant" SET stock = 500, salePrice = 1000000 WHERE id = ?').run(vid)

const invoices = () => seed.count('SaleInvoice')
const returns = () => seed.count('SaleReturn')
const setDiscount = (p) => seed.setting(SETTING_KEYS.discountPolicy, { mode: 'FREE', fixedMode: 'PERCENT', fixedValue: 0, allowLine: true, allowInvoice: true, maxPercent: 100, maxAmount: 0, wholesaleMaxPercent: 100, wholesaleMaxAmount: 0, ...p })

const line = (o = {}) => ({ variantId: vid, qty: 1, unitPrice: 1_000_000, discount: 0, tax: 0, ...o })
const retail = (o = {}) => ({ userId, shiftId, deductInventory: false, debtor: { firstName: 'مشتری', lastName: 'تستی', phone: '09120000000' }, lines: [line()], payments: [], ...o })
const wholesale = (o = {}) => ({
  userId, shiftId, orderType: 'WHOLESALE', customerId: buyer, deductInventory: false,
  wholesaleDiscountPercent: null, invoiceDiscount: 0, invoiceTax: 0,
  debtor: { firstName: 'مشتری', lastName: 'عمده', phone: '09120000000' },
  lines: [line()], payments: [], ...o
})
const rejectsWith = (fn, re) =>
  assert.rejects(fn, (e) => { assert.match(String(e?.message ?? e), re); return true })

test('کلید گیت: policy جدا، پیش‌فرض روشن، کلید حساسِ قفل کار', async () => {
  const { GATE_CATALOG, GATE_ACTION_IDS } = await import('../../src/shared/gateCatalog.ts')
  const entry = GATE_CATALOG['sales.discount-over-cap']
  assert.deepEqual(
    { id: entry.id, lockKey: entry.lockKey, category: entry.category, origin: entry.origin, lockKind: entry.lockKind },
    { id: 'sales.discount-over-cap', lockKey: 'act-discount-over-cap', category: 3, origin: 'MANAGER_PASSWORD', lockKind: 'policy' }
  )
  assert.ok(GATE_ACTION_IDS.includes('sales.discount-over-cap'))
  assert.equal(parsePanelLocks({})['act-discount-over-cap'], true, 'fresh install has it on')
})

test('سقف ۱۰٪، تخفیف ۲۰٪ بدون تأیید ⇒ رد و بدون نوشتن', async () => {
  setDiscount({ maxPercent: 10 })
  const n0 = invoices()
  await rejectsWith(() => salesService.create(retail({ invoiceDiscount: 200_000 })), /سقف/)
  assert.equal(invoices(), n0, 'no invoice written')
  await rejectsWith(() => salesService.create(retail({ lines: [line({ discount: 200_000 })] })), /سقف/)
  assert.equal(invoices(), n0, 'still nothing written')
})

test('رمز غلط ⇒ رد؛ رمز مدیر ⇒ ثبت با همان جمع‌ها', async () => {
  setDiscount({ maxPercent: 10 })
  const n0 = invoices()
  await rejectsWith(() => salesService.create(retail({ invoiceDiscount: 200_000, managerPassword: 'wrong-452' })), /رمز|سقف/)
  assert.equal(invoices(), n0, 'wrong password writes nothing')
  const inv = await salesService.create(retail({ invoiceDiscount: 200_000, managerPassword: PW }))
  assert.equal(Number(inv.grandTotal), 800_000, 'discount math unchanged: 1M − 200k')
  assert.equal(Number(inv.goodsTotal), 1_000_000)
  const audit = seed.one('SELECT after FROM "AuditLog" WHERE action = ? ORDER BY id DESC LIMIT 1', 'SALE_CREATE')
  assert.match(String(audit?.after ?? ''), /"discountOverCap"/, 'Audit row carries discountOverCap')
})

test('بلیت یک‌بارمصرف و مجوز راه دور ⇒ ثبت', async () => {
  setDiscount({ maxPercent: 10 })
  clearGateTickets()
  assert.equal(addGateTicket(userId, 'sales.discount-over-cap', 60_000, 'SENSITIVE_CODE'), true, 'OTP-style ticket')
  const byOtp = await runInGateCall(userId, () => salesService.create(retail({ invoiceDiscount: 200_000 })))
  assert.equal(Number(byOtp.grandTotal), 800_000)
  clearGateTickets()
  assert.equal(addGateTicket(userId, 'sales.discount-over-cap', 60_000, 'REMOTE_GRANT'), true, 'remote grant')
  const byRemote = await runInGateCall(userId, () => salesService.create(retail({ invoiceDiscount: 200_000 })))
  assert.equal(Number(byRemote.grandTotal), 800_000)
  clearGateTickets()
})

test('فاکتور عمده: سقف خودش (۱۰٪) — رد بدون تأیید، ثبت با تأیید', async () => {
  setDiscount({ maxPercent: 100, wholesaleMaxPercent: 10 })
  const n0 = invoices()
  await rejectsWith(() => salesService.create(wholesale({ lines: [line({ discount: 200_000 })] })), /سقف عمده|جمع تخفیف/)
  assert.equal(invoices(), n0, 'wholesale over-cap writes nothing')
  const inv = await salesService.create(wholesale({ lines: [line({ discount: 200_000 })], managerPassword: PW }))
  assert.equal(Number(inv.grandTotal), 800_000, 'wholesale discount math unchanged')
  setDiscount({ maxPercent: 100, wholesaleMaxPercent: 100 })
})

test('سیاست‌های OFF و FIXED دست‌نخورده‌اند (بدون گیت، حتی با رمز)', async () => {
  setDiscount({ mode: 'OFF' })
  await rejectsWith(() => salesService.create(retail({ invoiceDiscount: 1, managerPassword: PW })), /غیرفعال/)
  setDiscount({ mode: 'FIXED', fixedValue: 10 })
  await rejectsWith(() => salesService.create(retail({ invoiceDiscount: 50_000, managerPassword: PW })), /ثابت/)
  setDiscount({ mode: 'FREE', maxPercent: 100 })
})

test('جمع‌ها و گزارش مثل زمان بدون سقف‌اند', async () => {
  setDiscount({ maxPercent: 100 })
  const free = await salesService.create(retail({ invoiceDiscount: 200_000 }))
  setDiscount({ maxPercent: 10 })
  const capped = await salesService.create(retail({ invoiceDiscount: 200_000, managerPassword: PW }))
  assert.equal(Number(capped.grandTotal), Number(free.grandTotal), 'same grandTotal as uncapped')
  assert.equal(Number(capped.goodsTotal), Number(free.goodsTotal))
  const rep = await salesService.reportRows({ fromJalali: today, toJalali: today, withDrillDown: true, bridgeSourceTake: 200 })
  assert.equal(rep.accounting.bridge.unexplained, 0, 'bridge stays closed with approved over-cap discounts')
  setDiscount({ maxPercent: 100 })
})

test('زنجیرهٔ تعویض (کالای جایگزین) همان ردِ کاملِ امروز را دارد', () => {
  const src = readFileSync(join(ROOT, 'src/main/services/SalesService.ts'), 'utf8')
  assert.equal((src.match(/allowOverCapApproval: true/g) ?? []).length, 2, 'only create + update pass the flag')
  assert.equal(/preverifySalePolicy\([\s\S]{0,400}allowOverCapApproval/.test(src.slice(src.indexOf('async createExchange'))), false,
    'createExchange caller stays without the flag ⇒ old exact reject')
})

test('سیم‌کشی: پیام و 🔑 در POS، پیام مهم در تلگرام، صفحهٔ عمده دست‌نخورده', () => {
  const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')
  const svc = read('src/main/services/SalesService.ts')
  assert.match(svc, /gateAction\('sales\.discount-over-cap'/, 'server gate is wired')
  assert.match(svc, /تخفیف بیش از سقف \(/, 'manager sees what crossed the cap')
  const pos = read('src/renderer/src/pages/Pos.tsx')
  assert.match(pos, /const OVERCAP_GATE = 'sales\.discount-over-cap'/)
  assert.match(pos, /quietGates: \[PRICE_GATE, OVERCAP_GATE\]/, 'POS keeps the standard unlock window')
  assert.match(pos, /GATE_REQUIRED:\$\{OVERCAP_GATE\}/, 'POS re-dispatches so the window opens with the message')
  const mev = read('src/main/services/cloud/messenger/messengerEvents.ts')
  assert.match(mev, /تخفیف بیش از سقف: /, 'telegram line with amount and cap')
  assert.match(mev, /important: abnormal \|\| !!overCap/, 'merged with the 4-36 abnormal line as important')
  assert.match(mev, /parseMethodLine\(row\.note\)/, 'approval route comes from the fixed note line when present')
  const inv = read('src/renderer/src/pages/SalesInvoice.tsx')
  assert.equal(inv.includes('discount-over-cap'), false, 'wholesale page stays frozen: generic gate window only')
})
