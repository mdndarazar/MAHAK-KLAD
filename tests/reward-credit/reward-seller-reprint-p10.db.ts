// دفتر آزمون S30، N13 و S38 (تصمیم مالک، §۱۲-۳): بارکد پاداش گواهی جدا دارد و
// «چاپ دوباره‌ی فروشنده با دلیل» را با قواعد برگشت/تعویض دارد:
//  - فقط بعد از چاپ اول (printCount > 0)؛
//  - دلیل اجباری: «چاپ ناقص» یا «سایر» (با توضیح دست‌کم ۱۰ حرف)؛
//  - فقط یک‌بار و فقط در همان روز صدور؛
//  - بارکد خرج‌شده، کامل‌خرج‌شده یا باطل: رد با پیام؛
//  - کانال چاپ نخست (creditDeliveryPrint) برای REWARD باز است (S38 نسخه‌ی §۱۲-۳ و S46).
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-seller-reprint-p10.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-reprint-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { reserveSellerReprint } = await import('../../src/main/services/storeCreditSellerReprint.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('reward-reprint')
const shiftId = seed.insert('Shift', { name: 'reward-reprint', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'M-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(
  JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
)
const categoryId = seed.category('reward-reprint-cat')
const productId = seed.product('reward-reprint-prod', categoryId)
let n = 0
const mk = (price: number) => {
  const id = seed.variant(productId, `rp-${++n}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=50, salePrice=? WHERE id=?').run(price, id)
  return id
}
const A = mk(30_000_000), B = mk(70_000_000)
const F: any = await salesService.create({
  userId, shiftId,
  lines: [
    { variantId: A, qty: 1, unitPrice: 30_000_000, discount: 0, tax: 0 },
    { variantId: B, qty: 1, unitPrice: 70_000_000, discount: 0, tax: 0 }
  ],
  payments: [{ methodId: cash, amount: 100_000_000, destination: 'CASH' }]
} as any)
const grant = sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(F.id) as any
const bcId = Number(grant.storeCreditId)
const bc = () => sql.prepare('SELECT * FROM "StoreCredit" WHERE id=?').get(bcId) as any
const expectReject = async (label: string, fn: () => Promise<unknown>, re: RegExp) => {
  let err: any = null
  try { await fn() } catch (e) { err = e }
  assert.ok(err, `${label}: باید رد شود`)
  assert.match(String(err.message), re, `${label}: پیام رد`)
}

// ---------- قبل از چاپ اول: رد ----------
await expectReject('قبل از چاپ اول', () => reserveSellerReprint({ creditId: bcId, userId, reasonCode: 'INCOMPLETE' }), /هنوز چاپ نشده/)

// شبیه‌سازی چاپ اول (printCount = 1، همان کاری که printCredit انجام می‌دهد)
sql.prepare('UPDATE "StoreCredit" SET printCount=1 WHERE id=?').run(bcId)

// ---------- دلیل اجباری ----------
await expectReject('بدون دلیل', () => reserveSellerReprint({ creditId: bcId, userId, reasonCode: '' }), /دلیل/)
await expectReject('سایر بدون توضیح', () => reserveSellerReprint({ creditId: bcId, userId, reasonCode: 'OTHER', explanation: 'کوتاه' }), /۱۰ حرفی|ده/)
const auditRows = Number((sql.prepare("SELECT COUNT(*) AS n FROM \"AuditLog\" WHERE entityId=? AND action='CREDIT_REPRINT'").get(bcId) as any).n)
assert.equal(auditRows, 0, 'رد شدن‌ها ردیفی نمی‌سازند')

// ---------- چاپ دوباره با دلیل «چاپ ناقص»: مجاز، یک‌بار ----------
const first = await reserveSellerReprint({ creditId: bcId, userId, reasonCode: 'INCOMPLETE' })
assert.equal(first.creditId, bcId, 'چاپ دوباره‌ی اول پذیرفته شود')
await expectReject('چاپ دوم در همان روز', () => reserveSellerReprint({ creditId: bcId, userId, reasonCode: 'INCOMPLETE' }), /یک بار/)

// ---------- روز بعد: رد ----------
sql.prepare('UPDATE "StoreCredit" SET printCount=1 WHERE id=?').run(bcId)
const tomorrow = new Date(Date.now() + 2 * 86_400_000)
await expectReject('روز بعد', () => reserveSellerReprint({ creditId: bcId, userId, reasonCode: 'INCOMPLETE', now: tomorrow }), /همان روز/)

// ---------- خرج‌شده: رد با پیام ----------
sql.prepare("UPDATE \"StoreCredit\" SET status='PARTIALLY_USED', usedAmount=200000 WHERE id=?").run(bcId)
await expectReject('بخشی خرج‌شده', () => reserveSellerReprint({ creditId: bcId, userId, reasonCode: 'INCOMPLETE' }), /بخشی خرج شده/)
sql.prepare("UPDATE \"StoreCredit\" SET status='USED', usedAmount=500000 WHERE id=?").run(bcId)
await expectReject('کامل‌خرج‌شده', () => reserveSellerReprint({ creditId: bcId, userId, reasonCode: 'INCOMPLETE' }), /کامل خرج شده/)
sql.prepare("UPDATE \"StoreCredit\" SET status='CANCELED', usedAmount=0 WHERE id=?").run(bcId)
await expectReject('باطل', () => reserveSellerReprint({ creditId: bcId, userId, reasonCode: 'INCOMPLETE' }), /باطل شده/)

// ---------- S38 (کانال چاپ نخست): handler برای REWARD باز است ----------
const ipc = readFileSync(join(process.cwd(), 'src/main/ipc/index.ts'), 'utf8')
const handler = ipc.slice(ipc.indexOf('handle(IPC.creditDeliveryPrint'), ipc.indexOf('handle(IPC.creditDeliveryPrint') + 1200)
assert.match(handler, /isReward\s*=\s*String\(credit\?\.source \?\? ''\) === 'REWARD'/, 'S38: کانال چاپ نخست REWARD را می‌پذیرد')
assert.match(handler, /!isReward && credit\.returnId == null/, 'S38: شرط بارکدهای دیگر دست‌نخورده')

console.log('S30 / N13 / S38 reprint OK')
