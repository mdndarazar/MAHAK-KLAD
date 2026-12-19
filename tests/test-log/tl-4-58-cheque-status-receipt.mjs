/**
 * دفتر آزمون ۴-۵۸ — وضعیت چک روی رسید (فقط متن ردیف چک).
 *
 *  - در جریان ⇐ «چک در جریان، سررسید ۱۴۰۵/۱۰/۰۴»؛ پاس‌شده ⇐ «چک پاس‌شده»؛ برگشتی ⇐ «چک برگشتی، جزو پرداختی نیست».
 *  - «به حساب مدیر»، ردیف نقد و کارت، «مبلغ پرداختی»، «مانده حساب» و هیچ عدد دیگری عوض نمی‌شود؛ رسید عمده هم همین.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-58-cheque-status-receipt.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-58-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
register('../audit-fixes/support/s129-hooks.mjs', import.meta.url)

await import('../audit-fixes/support/s129-electron-mock.mjs')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { printService } = await import('../../src/main/services/PrintService.ts')
const { DEFAULT_MANAGER_PASSWORD: PW } = await import('../../src/shared/receipt.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('فروشنده ۴-۵۸')
const shiftId = seed.insert('Shift', { name: 'شیفت ۴-۵۸', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'CARD', label: 'کارت', kind: 'CARD', isActive: 1, sortOrder: 2 })
const cat = seed.category('پوشاک ۴-۵۸')
let seq = 0
const item = (price) => {
  const id = seed.variant(seed.product(`کالای ۴-۵۸ ${++seq}`, cat), `کالای ۴-۵۸ ${seq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ? WHERE id = ?').run(price, id)
  return id
}
/** همان استخراج سطرهای ابزار اعتبار خرید (`htmlLines`). */
const lines = (html) =>
  html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<br\s*\/?>/g, '\n').replace(/<\/(div|h1|tr|p|section)>/g, '\n')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').split('\n').map((x) => x.trim()).filter(Boolean)
const receipt = async (id) => lines(await printService.invoiceHtml(id))
const payLine = (ls) => ls.find((l) => l.startsWith('نحوه پرداخت')) ?? ''
const sumLine = (ls, label) => ls.find((l) => l.startsWith(label)) ?? null
const sale = async (orderType) => {
  const inv = await salesService.create({
    userId, shiftId, ...(orderType ? { orderType } : {}),
    debtor: { firstName: 'مریم', lastName: 'رضایی', phone: '09120000058' },
    lines: [{ variantId: item(100000), qty: 1, unitPrice: 100000, discount: 0, tax: 0 }],
    payments: [{ methodId: cash, amount: 30000, destination: 'CASH' }, { methodId: card, amount: 20000, destination: 'CARD' }],
    splitPayment: true, allowPartial: true, saleRequestIdempotencyKey: `tl-4-58-${orderType ?? 'retail'}-${seq}`
  })
  const pay = await salesService.addPayment({ userId, invoiceId: Number(inv.id), kind: 'CHEQUE', amount: 40000, chequeNo: `CHQ-58-${seq}`, dueDateJalali: '1405/10/04' })
  return { id: Number(inv.id), chequeId: Number(pay?.payment?.id ?? pay?.id ?? seed.one('SELECT id FROM "Payment" WHERE invoiceId = ? AND kind = ? ORDER BY id DESC LIMIT 1', Number(inv.id), 'CHEQUE').id) }
}

test('a 100,000 invoice: 30,000 cash, 20,000 card and a 40,000 cheque in progress, then cleared, then bounced — the cheque row says which; the numbers stay (owner device test)', async () => {
  const s = await sale()
  const pending = await receipt(s.id)
  const p1 = payLine(pending)
  assert.ok(p1.includes('نقدی : ۳۰٬۰۰۰ ریال') && p1.includes('کارت : ۲۰٬۰۰۰ ریال'), p1)
  assert.match(p1, /چک در جریان، سررسید ۱۴۰۵\/۱۰\/۰۴[^:]* : ۴۰٬۰۰۰ ریال/)
  assert.ok(!/(^|· )چک( —[^:]*)? : ۴۰٬۰۰۰/.test(p1), 'no bare «چک» any more')
  const paidPending = sumLine(pending, 'مبلغ پرداختی'), restPending = sumLine(pending, 'مانده حساب')

  await salesService.setChequeStatus({ id: s.chequeId, status: 'CLEARED', destination: 'MANAGER', managerPassword: PW, userId })
  const cleared = await receipt(s.id)
  assert.match(payLine(cleared), /چک پاس‌شده[^:]* : ۴۰٬۰۰۰ ریال/)
  assert.ok(!payLine(cleared).includes('در جریان'))
  assert.notEqual(sumLine(cleared, 'مبلغ پرداختی'), paidPending, 'a cleared cheque is paid money, as today')

  const s2 = await sale()
  await salesService.setChequeStatus({ id: s2.chequeId, status: 'BOUNCED', destination: 'MANAGER', managerPassword: PW, userId })
  const bounced = await receipt(s2.id)
  assert.match(payLine(bounced), /چک برگشتی، جزو پرداختی نیست[^:]* : ۴۰٬۰۰۰ ریال/)
  assert.deepEqual([sumLine(bounced, 'مبلغ پرداختی'), sumLine(bounced, 'مانده حساب')], [paidPending, restPending], 'a bounced cheque counts as nothing, as for one in progress')
})

test('the wholesale receipt says the same, and «to the manager\'s account» stays as today', async () => {
  const w = await sale('WHOLESALE')
  const p = payLine(await receipt(w.id))
  assert.match(p, /چک در جریان، سررسید ۱۴۰۵\/۱۰\/۰۴[^:]* : ۴۰٬۰۰۰ ریال/)
  const dest = seed.one('SELECT destination FROM "Payment" WHERE id = ?', w.chequeId).destination
  if (dest === 'MANAGER') assert.ok(p.includes('چک در جریان، سررسید ۱۴۰۵/۱۰/۰۴ — به حساب مدیر'), p)
})

test('only the cheque label changed: every other line of the receipt is what the old label gives', async () => {
  const s = await sale()
  const now = await receipt(s.id)
  const old = now.map((l) => l.replace('چک در جریان، سررسید ۱۴۰۵/۱۰/۰۴', 'چک'))
  assert.deepEqual(now.filter((l) => !l.startsWith('نحوه پرداخت')), old.filter((l) => !l.startsWith('نحوه پرداخت')))
})
