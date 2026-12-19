// دفتر آزمون S43، S31، N3 و S28 (بخش ۱۰، ۱۲-۲ و ۱۱):
// - S43: ثبت برگشت S2 و S3 بدون تأیید اضافه‌دریافت (`confirmOverpay`) خطای کاذب نمی‌دهد.
// - S31: بارکد پاداش باطل‌شده در فروش همان رفتار بارکد عادی باطل‌شده را دارد.
// - N3: تغییر کارت برگشت/تعویض (مدت، چندباره، باقی‌مانده) روی بارکد پاداش بی‌تأثیر است.
// - S28: صدور در صندوق ۱، خرج در ۲، برگشت در ۳؛ ردیف‌ها به همان شیفت وصل می‌شوند.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-guards-batch2-p10.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-batch2-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-batch2')
const today = toJalaliDate(new Date())
const mkShift = (no: number) => seed.insert('Shift', { name: `reward-b2-${no}`, number: no, dayJalali: today, openedAt: Date.now(), userId })
const shiftId = mkShift(1)
const cash = seed.insert('PaymentMethod', { key: 'M-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const setReward = (thresholdX: number) => sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(
  JSON.stringify({ enabled: true, thresholdX, rewardY: 500_000 })
)
setReward(100_000_000)
const categoryId = seed.category('reward-b2-cat')
const productId = seed.product('reward-b2-prod', categoryId)
let n = 0
const mk = (price: number) => {
  const id = seed.variant(productId, `b2-${++n}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=200, salePrice=? WHERE id=?').run(price, id)
  return id
}
const one = (sqlText: string, ...args: any[]) => sql.prepare(sqlText).get(...args) as any
const lineOf = (invoiceId: number, variantId: number) => Number(one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?', invoiceId, variantId).id)

// ---------- S43: برگشت S2 و S3 بدون confirmOverpay ----------
async function s43(tag: string, a: number, b: number, line: number, refund: number, customerCash?: number) {
  const A = mk(a), B = mk(b)
  const F: any = await salesService.create({
    userId, shiftId,
    lines: [
      { variantId: A, qty: 1, unitPrice: a, discount: 0, tax: 0 },
      { variantId: B, qty: 1, unitPrice: b, discount: 0, tax: 0 }
    ],
    payments: [{ methodId: cash, amount: a + b, destination: 'CASH' }]
  } as any)
  const v = line === 1 ? A : B
  await salesService.createReturn({
    userId, shiftId, invoiceId: F.id, full: false,
    lines: [{ saleItemId: lineOf(F.id, v), qty: 1 }], refundMethod: 'CASH', refundAmount: refund,
    ...(customerCash ? { rewardClawbackCash: customerCash } : {})
  } as any)
  assert.equal(Number(one('SELECT COUNT(*) AS n FROM "SaleReturn" WHERE invoiceId=?', F.id).n), 1, `${tag}: برگشت بدون خطای تأیید اضافه‌دریافت ثبت شد`)
}
await s43('S43-S2', 30_000_000, 70_000_000, 1, 30_000_000)
await s43('S43-S3', 300_000, 99_700_000, 1, 300_000, 200_000)

// ---------- S31: بارکد پاداش باطل در برابر بارکد عادی باطل ----------
const A31 = mk(100_000_000), A31b = mk(100_000_000)
const F31: any = await salesService.create({
  userId, shiftId,
  lines: [{ variantId: A31, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 }],
  payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }]
} as any)
// بارکد پاداش باطل‌شده: تعویض به ۸۰ زیر آستانه
const P31 = mk(80_000_000)
await salesService.createExchange({
  userId, shiftId, invoiceId: F31.id,
  lines: [{ saleItemId: lineOf(F31.id, A31), qty: 1 }],
  replacements: [{ variantId: P31, qty: 1, unitPrice: 80_000_000, discount: 0, tax: 0 }],
  methodId: cash, discountTransferOption: 'NO', refundMode: 'STORE_CREDIT'
} as any)
const rewardCode = one('SELECT sc.code FROM "SaleRewardGrant" g JOIN "StoreCredit" sc ON sc.id=g.storeCreditId WHERE g.invoiceId=?', F31.id).code
assert.equal(one('SELECT status FROM "StoreCredit" WHERE code=?', rewardCode).status, 'CANCELED', 'S31: بارکد پاداش CANCELED')
// بارکد عادی: برگشت نقدی با بازپرداخت «بارکد اعتباری» ⇒ بارکد برگشت، سپس باطل دستی
const F31b: any = await salesService.create({
  userId, shiftId,
  lines: [{ variantId: A31b, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 }],
  payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }]
} as any)
await salesService.createReturn({
  userId, shiftId, invoiceId: F31b.id, full: true,
  lines: (sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?').all(F31b.id) as any[]).map((r) => ({ saleItemId: Number(r.id), qty: 1 })),
  refundMethod: 'STORE_CREDIT', refundAmount: 100_000_000
} as any)
const normalCode = one('SELECT code FROM "StoreCredit" WHERE returnId IS NOT NULL AND source<>\'REWARD\' ORDER BY id DESC LIMIT 1').code
sql.prepare("UPDATE \"StoreCredit\" SET status='CANCELED' WHERE code=?").run(normalCode)

async function attempt(code: string, amount: number) {
  const A = mk(50_000_000)
  try {
    const r: any = await salesService.create({
      userId, shiftId,
      lines: [{ variantId: A, qty: 1, unitPrice: 50_000_000, discount: 0, tax: 0 }],
      storeCredits: [{ code, requestedAmount: amount }],
      payments: [{ methodId: cash, amount: 50_000_000 - amount, destination: 'CASH' }]
    } as any)
    return { ok: true, outcomes: (r.creditOutcomes ?? []).map((o: any) => String(o.status ?? o.outcome ?? '')).sort().join(',') }
  } catch (e: any) {
    // خط «دلیل ابطال» فقط برای بارکد پاداش افزوده شده (اطلاع، بدون تغییر رفتار رد) و جدا بررسی می‌شود
    const full = String(e?.message ?? e)
    const reason = full.split('\n').find((l) => l.startsWith('دلیل ابطال')) ?? null
    const core = full.split('\n').filter((l) => !l.startsWith('دلیل ابطال')).join('\n')
    return { ok: false, msg: core.replace(/\(([A-Za-z0-9]+)\)/g, '(CODE)').replace(/[0-9۰-۹]+/g, '#'), reason }
  }
}
const viaReward = await attempt(rewardCode, 100_000)
const viaNormal = await attempt(normalCode, 100_000)
assert.equal(viaReward.ok, viaNormal.ok, `S31: هر دو رد یا هر دو پذیرفته (پاداش=${JSON.stringify(viaReward)} عادی=${JSON.stringify(viaNormal)})`)
assert.equal(viaReward.msg ?? '', viaNormal.msg ?? '', 'S31: پیام رد یکسان')
assert.ok(viaReward.reason && !viaNormal.reason, 'S31: بارکد پاداش دلیل ابطال را هم نشان می‌دهد (افزوده، بدون تغییر رفتار)')
assert.equal(viaReward.outcomes ?? '', viaNormal.outcomes ?? '', 'S31: وضعیت creditOutcomes یکسان')
assert.equal(one('SELECT status FROM "StoreCredit" WHERE code=?', rewardCode).status, 'CANCELED', 'S31: بارکد پاداش همچنان CANCELED')

// ---------- N3: تغییر کارت برگشت/تعویض روی بارکد پاداش بی‌تأثیر ----------
const A3 = mk(100_000_000), B3 = mk(100_000_000)
const F3: any = await salesService.create({
  userId, shiftId,
  lines: [
    { variantId: A3, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 },
    { variantId: B3, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 }
  ],
  payments: [{ methodId: cash, amount: 200_000_000, destination: 'CASH' }]
} as any)
const g3 = one('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?', F3.id)
const snap = (id: number) => { const r = one('SELECT status, amount, usedAmount, maxUses, multiUse, expiresAt, sourceInvoiceId FROM "StoreCredit" WHERE id=?', id); return JSON.stringify({ ...r, expiresAt: String(r.expiresAt) }) }
const before3 = snap(Number(g3.storeCreditId))
const row = one('SELECT value FROM "Setting" WHERE key=\'credit.settings\'')
const cs = row ? JSON.parse(row.value) : {}
cs.types = { ...(cs.types ?? {}), EXCHANGE: { days: 1, maxUses: 5, multiUse: true } }
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.settings',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(cs))
assert.equal(snap(Number(g3.storeCreditId)), before3, 'N3: بارکد پاداش پس از تغییر کارت برگشت/تعویض بدون تغییر')

// ---------- S28: صندوق فرعی: صدور در ۱، خرج در ۲، برگشت در ۳ ----------
const s1 = shiftId, s2 = mkShift(2), s3 = mkShift(3)
// فروش فقط به شیفت باز همین لحظه نسبت داده می‌شود: شیفت‌ها پشت سر هم باز و بسته می‌شوند
const closeShift = (id: number) => sql.prepare('UPDATE "Shift" SET closedAt=? WHERE id=?').run(Date.now(), id)
sql.prepare('UPDATE "Shift" SET closedAt=? WHERE id<>?').run(Date.now(), s1)
sql.prepare('UPDATE "Shift" SET closedAt=NULL WHERE id=?').run(s1)
const A28 = mk(30_000_000), B28 = mk(70_000_000)
const F28: any = await salesService.create({
  userId, shiftId: s1,
  lines: [
    { variantId: A28, qty: 1, unitPrice: 30_000_000, discount: 0, tax: 0 },
    { variantId: B28, qty: 1, unitPrice: 70_000_000, discount: 0, tax: 0 }
  ],
  payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }]
} as any)
const g28 = one('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?', F28.id)
assert.equal(Number(one('SELECT shiftId FROM "SaleInvoice" WHERE id=?', F28.id).shiftId), s1, 'S28: فاکتور صدور در شیفت ۱')
const bcCode = one('SELECT code FROM "StoreCredit" WHERE id=?', Number(g28.storeCreditId)).code
const C28 = mk(100_000_000)
closeShift(s1)
sql.prepare('UPDATE "Shift" SET closedAt=NULL WHERE id=?').run(s2)
const G28: any = await salesService.create({
  userId, shiftId: s2,
  lines: [{ variantId: C28, qty: 1, unitPrice: 100_000_000, discount: 0, tax: 0 }],
  storeCredits: [{ code: bcCode, requestedAmount: 500_000 }],
  payments: [{ methodId: cash, amount: 99_500_000, destination: 'CASH' }]
} as any)
assert.equal(Number(one('SELECT shiftId FROM "SaleInvoice" WHERE id=?', G28.id).shiftId), s2, 'S28: فاکتور خرج در شیفت ۲')
assert.ok(one('SELECT COUNT(*) AS n FROM "Payment" WHERE invoiceId=? AND storeCreditId IS NOT NULL', G28.id).n >= 1, 'S28: پرداخت بارکد روی فاکتور شیفت ۲ ثبت شد')
closeShift(s2)
sql.prepare('UPDATE "Shift" SET closedAt=NULL WHERE id=?').run(s3)
const ret28: any = await salesService.createReturn({
  userId, shiftId: s3, invoiceId: F28.id, full: false,
  lines: [{ saleItemId: lineOf(F28.id, A28), qty: 1 }], refundMethod: 'CASH', refundAmount: 30_000_000
} as any)
assert.equal(Number(one('SELECT shiftId FROM "SaleReturn" WHERE id=?', Number(ret28.id)).shiftId), s3, 'S28: برگشت در شیفت ۳')

console.log('S43 / S31 / N3 / S28 OK')
