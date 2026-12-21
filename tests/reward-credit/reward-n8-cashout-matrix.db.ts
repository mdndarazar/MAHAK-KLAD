// N8 — آزمون focused: خریدی که ۱۰۰٪ با بارکد پاداش پرداخت شده، نباید با نقد/کارت/C2C به پول تبدیل شود.
// STORE_CREDIT مجاز است، چون فقط ارزش اعتباری را نگه می‌دارد و CashMovement نمی‌سازد.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-n8-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { issueStoreCredit } = await import('../../src/main/services/StoreCreditService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-n8')
const shiftId = seed.insert('Shift', { name: 'reward-n8', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'N8-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 }))
const category = seed.category('reward-n8-cat')
const product = seed.product('reward-n8-prod', category)
let seq = 0
const variant = (price: number) => {
  const id = seed.variant(product, `n8-${++seq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=100, salePrice=? WHERE id=?').run(price, id)
  return id
}
const FItem = variant(100_000_000)
const F: any = await salesService.create({
  userId, shiftId,
  lines: [{ variantId: FItem, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 }],
  payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }]
} as any)
const grant = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
assert.ok(grant && grant.status === 'ISSUED', 'بارکد پاداش برای فاکتور منبع صادر شده باشد')
const reward = sql.prepare('SELECT * FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId)) as any
const code = reward.code
const HItem = variant(500_000)
const H: any = await salesService.create({
  userId, shiftId,
  lines: [{ variantId: HItem, qty: 1, unitPrice: 500_000, discount: 0, tax: 0 }],
  storeCredits: [{ code, requestedAmount: 500_000 }],
  payments: []
} as any)
const hLine = Number((sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?').get(H.id) as any).id)
async function assertNoneNoCash(creditCode: string, label: string) {
  const item = variant(500_000)
  const sale: any = await salesService.create({
    userId, shiftId, lines: [{ variantId: item, qty: 1, unitPrice: 500_000, discount: 0, tax: 0 }],
    storeCredits: [{ code: creditCode, requestedAmount: 500_000 }], payments: []
  } as any)
  const lineId = Number((sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?').get(sale.id) as any).id)
  const movesBefore = Number((sql.prepare('SELECT COUNT(*) AS n FROM "CashMovement" WHERE shiftId=?').get(shiftId) as any).n)
  const result: any = await salesService.createReturn({
    userId, shiftId, invoiceId: sale.id, full: true,
    lines: [{ saleItemId: lineId, qty: 1 }],
    refundDecision: 'DECLINED', refundMethod: 'NONE', refundNote: `N8 ${label}: مشتری بازپرداخت نمی‌خواهد`
  } as any)
  assert.equal(String(result.refundMethod), 'NONE', `N8: ${label}/NONE explicit decline is recorded`)
  assert.equal(Number(result.refundAmount ?? 0), 0, `N8: ${label}/NONE has zero cash refund`)
  assert.equal(Number((sql.prepare('SELECT COUNT(*) AS n FROM "CashMovement" WHERE shiftId=?').get(shiftId) as any).n), movesBefore,
    `N8: ${label}/NONE creates no physical movement`)
}
assert.equal(Number((sql.prepare('SELECT paidTotal FROM "SaleInvoice" WHERE id=?').get(H.id) as any).paidTotal), 500_000,
  'خرید H کاملاً با بارکد پرداخت شده باشد')

for (const method of ['CASH', 'CARD', 'CARD_TO_CARD']) {
  const returnsBefore = Number((sql.prepare('SELECT COUNT(*) AS n FROM "SaleReturn" WHERE invoiceId=?').get(H.id) as any).n)
  const movementsBefore = Number((sql.prepare('SELECT COUNT(*) AS n FROM "CashMovement" WHERE shiftId=?').get(shiftId) as any).n)
  const input: any = {
    userId, shiftId, invoiceId: H.id, full: true,
    lines: [{ saleItemId: hLine, qty: 1 }],
    refundDecision: 'METHOD', refundMethod: method, refundAmount: 500_000
  }
  if (method === 'CARD') input.cardPosOverride = { acknowledgedNoReverse: true, reason: 'N8 بدون پشتوانه', managerPassword: '1357' }
  await assert.rejects(() => salesService.createReturn(input), undefined,
    `N8: ${method} برای کالای کاملاً بارکدی نباید پول ایجاد کند`)
  assert.equal(Number((sql.prepare('SELECT COUNT(*) AS n FROM "SaleReturn" WHERE invoiceId=?').get(H.id) as any).n), returnsBefore,
    `N8: رد ${method} بی‌اثر باشد`)
  assert.equal(Number((sql.prepare('SELECT COUNT(*) AS n FROM "CashMovement" WHERE shiftId=?').get(shiftId) as any).n), movementsBefore,
    `N8: رد ${method} هیچ CashMovement نسازد`)
}

const creditReturn: any = await salesService.createReturn({
  userId, shiftId, invoiceId: H.id, full: true,
  lines: [{ saleItemId: hLine, qty: 1 }],
  refundDecision: 'METHOD', refundMethod: 'STORE_CREDIT', refundAmount: 500_000
} as any)
const returnId = Number(creditReturn.id ?? creditReturn.returnId)
const returnRow = sql.prepare('SELECT refundMethod, refundAmount, refundStoreCreditAmount, storeCreditId FROM "SaleReturn" WHERE id=?').get(returnId) as any
assert.equal(Number(returnRow.refundAmount), 0, 'N8: سهمی که با اعتبار خریداری شده نباید نقداً برگشت بخورد')
assert.equal(Number((sql.prepare('SELECT COUNT(*) AS n FROM "CashMovement" WHERE refType=? AND refId=?').get('SaleReturn', returnId) as any).n), 0,
  'N8: برگشت با بارکد/STORE_CREDIT وجه فیزیکی ثبت نکند')
const successor = sql.prepare("SELECT status, amount, sourceInvoiceId FROM \"StoreCredit\" WHERE source='REWARD' AND returnId=?").get(returnId) as any
assert.ok(successor, 'N8: سهم پاداش به اعتبار جانشین برگردد، نه پول')
assert.equal(successor.status, 'ACTIVE')
assert.equal(Number(successor.amount), 500_000)
assert.equal(Number(successor.sourceInvoiceId), F.id)
const rewardSuccessorCode = String((sql.prepare('SELECT code FROM "StoreCredit" WHERE source=\'REWARD\' AND returnId=? ORDER BY id DESC LIMIT 1').get(returnId) as any).code)
await assertNoneNoCash(rewardSuccessorCode, 'REWARD')
// منابع معمول دیگرِ کد در schema: EXCHANGE (شامل اعتبار برگشت/تعویض)، MANUAL و OVERPAY.
// همان سه مسیر نقدی برای هر منبع باید بدون ثبت سند/وجه رد شوند.
for (const source of ['EXCHANGE', 'MANUAL', 'OVERPAY']) {
  let overpayBackingInvoiceId: number | null = null
  if (source === 'OVERPAY') {
    // Legacy/historical fixture: current policy rejects new overpayment. Model an
    // existing invoice with 500k actual overpay so the OVERPAY source is real.
    const backingVariant = variant(500_000)
    const backingSale: any = await salesService.create({
      userId, shiftId,
      lines: [{ variantId: backingVariant, qty: 1, unitPrice: 500_000, discount: 0, tax: 0 }],
      payments: [{ methodId: cash, amount: 500_000, destination: 'CASH' }]
    } as any)
    const payment = sql.prepare('SELECT id FROM "Payment" WHERE invoiceId=? ORDER BY id LIMIT 1').get(backingSale.id) as any
    sql.prepare('UPDATE "Payment" SET amount=1000000, overpayAmount=500000 WHERE id=?').run(Number(payment.id))
    sql.prepare('UPDATE "SaleInvoice" SET paidTotal=1000000 WHERE id=?').run(backingSale.id)
    overpayBackingInvoiceId = Number(backingSale.id)
  }
  const credit: any = await issueStoreCredit(db as any, {
    amount: 500_000, source, sourceInvoiceId: overpayBackingInvoiceId, userId, status: 'ACTIVE', issuedAt: new Date(), days: null,
    multiUse: false, maxUses: 1, carryRemainder: true, restrictScope: 'ALL'
  } as any)
  const item = variant(500_000)
  const sale: any = await salesService.create({
    userId, shiftId,
    lines: [{ variantId: item, qty: 1, unitPrice: 500_000, discount: 0, tax: 0 }],
    storeCredits: [{ code: credit.code, requestedAmount: 500_000 }], payments: []
  } as any)
  const line = Number((sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?').get(sale.id) as any).id)
  assert.equal(String((sql.prepare('SELECT source FROM "StoreCredit" WHERE id=?').get(Number(credit.id)) as any).source), source,
    `N8: منبع ${source} حفظ شود`)
  for (const method of ['CASH', 'CARD', 'CARD_TO_CARD']) {
    const beforeReturns = Number((sql.prepare('SELECT COUNT(*) AS n FROM "SaleReturn" WHERE invoiceId=?').get(sale.id) as any).n)
    const beforeMoves = Number((sql.prepare('SELECT COUNT(*) AS n FROM "CashMovement" WHERE shiftId=?').get(shiftId) as any).n)
    const req: any = {
      userId, shiftId, invoiceId: sale.id, full: true,
      lines: [{ saleItemId: line, qty: 1 }],
      refundDecision: 'METHOD', refundMethod: method, refundAmount: 500_000
    }
    if (method === 'CARD') req.cardPosOverride = { acknowledgedNoReverse: true, reason: 'N8 منبع غیرنقدی', managerPassword: '1357' }
    await assert.rejects(() => salesService.createReturn(req), undefined,
      `N8: ${source}/${method} بدون پشتوانه نباید وجه ایجاد کند`)
    assert.equal(Number((sql.prepare('SELECT COUNT(*) AS n FROM "SaleReturn" WHERE invoiceId=?').get(sale.id) as any).n), beforeReturns,
      `N8: ${source}/${method} rejection mutation-free`)
    assert.equal(Number((sql.prepare('SELECT COUNT(*) AS n FROM "CashMovement" WHERE shiftId=?').get(shiftId) as any).n), beforeMoves,
      `N8: ${source}/${method} no physical movement`)
  }
  const beforeStoreCreditMoves = Number((sql.prepare('SELECT COUNT(*) AS n FROM "CashMovement" WHERE shiftId=?').get(shiftId) as any).n)
  const noncashReturn: any = await salesService.createReturn({
    userId, shiftId, invoiceId: sale.id, full: true,
    lines: [{ saleItemId: line, qty: 1 }],
    refundDecision: 'METHOD', refundMethod: 'STORE_CREDIT', refundAmount: 500_000
  } as any)
  const overpaySuccessor = sql.prepare('SELECT code, source, status, amount, sourceInvoiceId FROM "StoreCredit" WHERE returnId=? ORDER BY id DESC LIMIT 1').get(Number(noncashReturn.id ?? noncashReturn.returnId)) as any
  assert.equal(Number(noncashReturn.refundAmount ?? 0), 0, `N8: ${source}/STORE_CREDIT نباید refund نقدی ثبت کند`)
  assert.equal(Number((sql.prepare('SELECT COUNT(*) AS n FROM "CashMovement" WHERE shiftId=?').get(shiftId) as any).n), beforeStoreCreditMoves,
    `N8: ${source}/STORE_CREDIT وجه فیزیکی نسازد`)
  assert.ok(overpaySuccessor, `N8: ${source}/STORE_CREDIT value must be represented as successor credit`)
  assert.equal(overpaySuccessor.status, 'ACTIVE')
  assert.equal(Number(overpaySuccessor.amount), 500_000)
  if (source === 'OVERPAY') {
    assert.equal(overpaySuccessor.source, 'OVERPAY', 'N8: OVERPAY source survives backed noncash return')
    assert.equal(Number(overpaySuccessor.sourceInvoiceId), overpayBackingInvoiceId,
      'N8: OVERPAY successor preserves its actual backing invoice')
  }
  await assertNoneNoCash(String(overpaySuccessor.code), source)
}
console.log('N8 REWARD/EXCHANGE/MANUAL/OVERPAY: CASH/CARD/C2C rejection mutation-free; STORE_CREDIT restores value without physical cash; NONE does not cash out PASS')
