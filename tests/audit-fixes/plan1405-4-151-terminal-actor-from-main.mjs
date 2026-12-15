/**
 * طرح صندوق فرعی §۶ — مسئول فروش/برگشت صندوق فرعی از Main خوانده می‌شود.
 *
 *  الف) فروش صندوق فرعی با userId جعلی ⇒ فاکتور مسئول نشست بازِ Main را می‌گیرد.
 *  ب) بدون شیفت باز در Main ⇒ userId = null (نامشخص)، نه مقدار صندوق فرعی.
 *  ج) برگشت از صندوق فرعی هم همین قاعده را دارد.
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-151-terminal-actor-from-main.mjs
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-151-actor-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
process.env.HARNESS_SAFE_STORAGE = '1'
process.env.TZ = 'Asia/Tehran'

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { toJalaliDate } = await import('@shared/jalali')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { registerTerminalChannel, unregisterTerminalChannel, dispatchTerminal } = await import(
  '../../src/main/services/terminal/terminalSender.ts'
)
const { handoffTerminalWrite } = await import('../../src/main/services/terminal/terminalHandoff.ts')
const { shiftService } = await import('../../src/main/services/ShiftService.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const sellerMain = seed.user('فروشنده صندوق اصلی')
const bogus = seed.user('کارمند جعلی صندوق فرعی')
const cat = seed.category('actor')
const product = seed.product('کالای مسئول', cat)
const cash = seed.insert('PaymentMethod', { key: 'ACT-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const shiftId = seed.insert('Shift', { name: 'actor', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now() - 3600_000, userId: sellerMain })
const PRICE = 500_000
const variant = (stock) => {
  const id = seed.variant(product, `actor-${Math.random().toString(16).slice(2, 7)}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = ?, salePrice = ? WHERE id = ?').run(stock, PRICE, id)
  return id
}
const salePayload = (variantId, userId) => ({
  userId, shiftId,
  lines: [{ variantId, qty: 1, unitPrice: PRICE, discount: 0, tax: 0 }],
  payments: [{ methodId: cash, amount: PRICE }]
})
const hex = (n) => n.toString(16).padStart(2, '0').repeat(32)
registerTerminalChannel('sale:create', (p) => salesService.create(p))

after(() => {
  try { unregisterTerminalChannel('sale:create') } catch {}
  try { db.$disconnect?.() } catch {}
})

test('الف) userId جعلی صندوق فرعی ذخیره نمی‌شود؛ مسئول نشست بازِ Main ثبت می‌شود', async () => {
  const v = variant(5)
  const key = hex(0xa1)
  await dispatchTerminal('sale:create', salePayload(v, bogus), 2, key)
  const inv = sql.prepare('SELECT userId, shiftId FROM "SaleInvoice" WHERE "saleRequestKey" = ?').get(`terminal-2-${key}`)
  assert.equal(Number(inv.userId), sellerMain, 'مسئول از Main')
  assert.notEqual(Number(inv.userId), bogus)
  assert.equal(Number(inv.shiftId), shiftId, 'شیفت از Main (نه شناسه‌ی payload)')
})

test('ب) بدون شیفت باز در Main: فروش رد می‌شود یا مسئول null؛ هرگز مسئول صندوق فرعی ذخیره نمی‌شود', async () => {
  const { mainActorForTerminal } = await import('../../src/main/services/terminal/terminalSender.ts')
  sql.prepare('UPDATE "Shift" SET "closedAt" = ? WHERE id = ?').run(Date.now(), shiftId)
  try {
    assert.equal(await mainActorForTerminal(), null, 'بدون شیفت باز، مسئول Main نامشخص است')
    const v = variant(5)
    const key = hex(0xb2)
    await dispatchTerminal('sale:create', salePayload(v, bogus), 2, key).catch(() => null)
    const inv = sql.prepare('SELECT userId FROM "SaleInvoice" WHERE "saleRequestKey" = ?').get(`terminal-2-${key}`)
    if (inv) assert.notEqual(Number(inv.userId), bogus, 'هیچ‌گاه مسئول صندوق فرعی ذخیره نشود')
  } finally {
    sql.prepare('UPDATE "Shift" SET "closedAt" = NULL WHERE id = ?').run(shiftId)
  }
})

test('ج) برگشت از صندوق فرعی هم مسئول Main را می‌گیرد', async () => {
  const v = variant(5)
  const saleKey = hex(0xc3)
  await dispatchTerminal('sale:create', salePayload(v, sellerMain), 3, saleKey)
  const inv = sql.prepare('SELECT id FROM "SaleInvoice" WHERE "saleRequestKey" = ?').get(`terminal-3-${saleKey}`)
  const item = sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE "invoiceId" = ?').get(inv.id)
  registerTerminalChannel('sale:return', (p) => salesService.createReturn(p))
  try {
    const ret = await dispatchTerminal('sale:return', {
      userId: bogus, shiftId, invoiceId: inv.id, full: true,
      lines: [{ saleItemId: Number(item.id), qty: 1 }],
      refundDecision: 'METHOD', refundMethod: 'CASH', refundAmount: PRICE
    }, 3, hex(0xc4))
    const row = sql.prepare('SELECT userId FROM "SaleReturn" WHERE id = ?').get(ret.id ?? ret.returnId ?? ret.return?.id)
    assert.equal(Number(row.userId), sellerMain)
  } finally {
    unregisterTerminalChannel('sale:return')
  }
})

test('د) فرم تحویل (شکل ارسال UI): شیفت از shiftService؛ userId=null ⇒ مسئول Main؛ مقصد از نوع روش', async () => {
  const cur = await shiftService.current(null)
  assert.equal(Number(cur.id), shiftId, 'شیفت باز Main')
  const v = variant(5)
  const key = hex(0xd5)
  const uiPayload = {
    userId: null,
    shiftId: cur.id,
    lines: [{ variantId: v, qty: 1, unitPrice: PRICE, discount: 0, tax: 0 }],
    payments: [{ methodId: cash, amount: PRICE, destination: 'CASH' }]
  }
  registerTerminalChannel('sale:create', (p) => salesService.create(p))
  const out = await handoffTerminalWrite({
    terminalNumber: 6, requestKey: key, channel: 'sale:create', payload: uiPayload, dispatch: dispatchTerminal
  })
  assert.equal(out.status, 'TAKEN_OVER')
  const inv = sql.prepare('SELECT userId, shiftId FROM "SaleInvoice" WHERE "saleRequestKey" = ?').get(`terminal-6-${key}`)
  assert.equal(Number(inv.userId), sellerMain, 'userId=null از فرم ⇒ مسئول نشست بازِ Main')
  assert.equal(Number(inv.shiftId), shiftId)
})
