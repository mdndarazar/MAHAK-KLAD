/**
 * دفتر آزمون ۴-۶۹ — قفل ورود کد اعتبار: فقط حدس زدن شمرده می‌شود (`guardCreditCode` در `StoreCreditService.ts`؛ پنل فروش `Pos.tsx`).
 *
 *  - بارکد واقعیِ خرج‌شده، منقضی، باطل یا معلق فقط پیام روشن خودش را می‌دهد: نه شمرده می‌شود، نه شمارنده را صفر می‌کند
 *    (پس با آن نمی‌شود قفل را دور زد)؛ سابقهٔ «تلاش ناموفق» مثل امروز برای همه ثبت می‌شود.
 *  - سه کدِ ساختگیِ کامل ⇐ همان قفل ۱۰ دقیقه برای کل فروشگاه، با پیام «کد اعتبار … فروش با نقد و کارت ادامه دارد» و بی «رمز»؛
 *    کد درست همان امروز شمارنده را صفر می‌کند؛ قفل رمزها (`AuthService.ts`) و متنش همان.
 *  - «ثبت» در پنل فروش بارکدی را که «بررسی» همین الان رد کرده دوباره نمی‌فرستد (حدس یک بار شمرده می‌شود، نه دو بار).
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-69-credit-code-lock.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-69-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService, guardCreditCode } = await import('../../src/main/services/StoreCreditService.ts')
const { authService } = await import('../../src/main/services/AuthService.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (v) => Number(v ?? 0)
const pos = readFileSync(join(ROOT, 'src/renderer/src/pages/Pos.tsx'), 'utf8')

const userId = seed.user('آزمون ۴-۶۹')
const shiftId = seed.insert('Shift', { name: 'صبح', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now() - 3600_000, userId })
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const productId = seed.product('کالای ۴-۶۹', seed.category('دستهٔ ۴-۶۹'))
let vseq = 0
const variant = (price) => {
  const id = seed.variant(productId, `سایز ${++vseq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ? WHERE id = ?').run(price, id)
  return id
}
const line = (price) => [{ variantId: variant(price), qty: 1, unitPrice: price, discount: 0, tax: 0 }]
const issue = async (amount) => {
  const safe = await storeCreditService.issueManual({ amount, multiUse: false, carryRemainder: true, userId, managerPassword: DEFAULT_MANAGER_PASSWORD })
  return { id: safe.id, code: seed.one('SELECT code FROM "StoreCredit" WHERE id=?', safe.id).code }
}
const spent = async (amount) => {
  const c = await issue(amount)
  await salesService.create({ userId, shiftId, lines: line(amount), payments: [], storeCredits: [{ code: c.code, requestedAmount: null }] })
  return c
}
const gate = () => {
  const r = seed.one('SELECT failCount, lockedUntil, lockCount FROM "AuthLockout" WHERE gate=?', '__credit_code__')
  return { fails: n(r?.failCount), locked: !!r?.lockedUntil, lockCount: n(r?.lockCount) }
}
const resetGate = () => sql.prepare('DELETE FROM "AuthLockout" WHERE gate = ?').run('__credit_code__')
const refusal = async (code) => {
  let message = null
  await assert.rejects(storeCreditService.lookup({ code, userId }), (e) => { message = e.message; return true })
  return message
}
const blocked = () => n(seed.one('SELECT COUNT(*) c FROM "AuditLog" WHERE action = ?', 'CREDIT_REDEEM_BLOCKED').c)
let fakeSeq = 0
/** کدِ کاملِ ساختگی (۹ نویسه؛ هرگز صادر نشده) */
const fake = () => `ZQ${String(++fakeSeq).padStart(6, '0')}X`

test('real barcodes that cannot be spent (used, expired, voided, suspended) give their own message and are never counted: four checks of one used barcode, then the good barcode of the next customer works', async () => {
  resetGate()
  const used = await spent(20000)
  const expired = await issue(25000), voided = await issue(15000), suspended = await issue(10000), good = await issue(30000)
  sql.prepare('UPDATE "StoreCredit" SET expiresAt = ?, expiresAtJalali = ? WHERE id = ?').run(Date.now() - 86_400_000, '1404/01/01', expired.id)
  sql.prepare('UPDATE "StoreCredit" SET status = ? WHERE id = ?').run('CANCELED', voided.id)
  sql.prepare('UPDATE "StoreCredit" SET status = ? WHERE id = ?').run('SUSPENDED', suspended.id)
  const audits = blocked()
  for (let i = 1; i <= 4; i++) {
    const message = await refusal(used.code)
    assert.match(message, /کامل مصرف شده است/)
    assert.doesNotMatch(message, /تلاش دیگر|قفل|رمز/, `check ${i} of the used barcode is not an attempt`)
  }
  assert.match(await refusal(expired.code), /مهلتش ۱۴۰۴\/۰۱\/۰۱ به پایان رسیده بود/)
  assert.match(await refusal(voided.code), /باطل شده است/)
  assert.match(await refusal(suspended.code), /«معلق» است/)
  assert.deepEqual(gate(), { fails: 0, locked: false, lockCount: 0 })
  assert.equal(blocked(), audits + 7, 'each failed check still leaves its «تلاش ناموفق» record, as today')
  assert.equal((await storeCreditService.lookup({ code: good.code, userId })).remaining, 30000)

  // روند واقعی صندوق: فروش با همان بارکدِ خرج‌شده در کادر و پرداخت کامل نقد ⇐ ثبت؛ بارکد رد و شمرده نمی‌شود
  const sale = await salesService.create({ userId, shiftId, lines: line(50000), payments: [{ methodId: cash, amount: 50000 }], storeCredits: [{ code: used.code, requestedAmount: null }] })
  assert.deepEqual(sale.storeCreditOutcomes.map((o) => [o.status, o.amount]), [['REJECTED', 0]])
  assert.match(sale.storeCreditOutcomes[0].message, /کامل مصرف شده است/)
  assert.deepEqual(gate(), { fails: 0, locked: false, lockCount: 0 })
  const paid = await salesService.create({ userId, shiftId, lines: line(60000), payments: [{ methodId: cash, amount: 30000 }], storeCredits: [{ code: good.code, requestedAmount: 30000 }] })
  assert.equal(n(paid.storeCreditApplied), 30000, 'the good barcode pays')
})

test('three made-up full-length codes ⇒ the same 10-minute lock, worded «کد اعتبار» and never «رمز»; a good code waits; cash sales go on; the lock ends on time', async () => {
  resetGate()
  const good = await issue(40000)
  const m1 = await refusal(fake())
  const m2 = await refusal(fake())
  const m3 = await refusal(fake())
  assert.match(m1, /پیدا نشد/)
  assert.match(m1, /\n۲ تلاش دیگر باقی مانده است؛ بعد از آن ورود کد اعتبار برای ۱۰ دقیقه قفل می‌شود\.$/)
  assert.match(m2, /\n۱ تلاش دیگر باقی مانده است؛ بعد از آن ورود کد اعتبار برای ۱۰ دقیقه قفل می‌شود\.$/)
  assert.match(m3, /^کد اعتبار ۳ بار پشت‌سرهم اشتباه وارد شد\.\nتا ۱۰ دقیقه دیگر ورود کد اعتبار بسته است؛ فروش با نقد و کارت ادامه دارد\.\nاین قفل مخصوص ورود کد اعتبار خرید است و حتی کد درست هم تا پایان این مدت پذیرفته نمی‌شود\.\nپایان قفل: /)
  for (const m of [m1, m2, m3]) assert.doesNotMatch(m, /رمز/)
  assert.deepEqual(gate(), { fails: 0, locked: true, lockCount: 1 })

  const during = await refusal(good.code)
  assert.match(during, /^تا ۱۰ دقیقه دیگر ورود کد اعتبار بسته است؛ فروش با نقد و کارت ادامه دارد\./)
  assert.doesNotMatch(during, /رمز/)
  assert.match(await refusal(fake()), /^تا ۱۰ دقیقه دیگر ورود کد اعتبار بسته است/, 'more guesses during the lock: the same lock message')
  assert.deepEqual(gate(), { fails: 0, locked: true, lockCount: 1 })
  const sale = await salesService.create({ userId, shiftId, lines: line(40000), payments: [{ methodId: cash, amount: 40000 }] })
  assert.equal(n(sale.remaining), 0, 'cash sales go on during the lock')

  sql.prepare('UPDATE "AuthLockout" SET lockedUntil = ? WHERE gate = ?').run(Date.now() - 1000, '__credit_code__')
  assert.equal((await storeCreditService.lookup({ code: good.code, userId })).remaining, 40000, 'after ten minutes the good code works')
  resetGate()
})

test('an unusable barcode in between neither counts nor resets the counter, so it cannot be used to dodge the lock; a good code still resets it, as today', async () => {
  resetGate()
  const used = await spent(10000)
  const good = await issue(10000)
  await refusal(fake())
  await refusal(fake())
  assert.equal(gate().fails, 2)
  await refusal(used.code)
  assert.equal(gate().fails, 2, 'not counted and not reset')
  await refusal(fake())
  assert.deepEqual(gate(), { fails: 0, locked: true, lockCount: 1 }, 'the third guess locks')
  resetGate()
  await refusal(fake())
  await refusal(fake())
  await storeCreditService.lookup({ code: good.code, userId })
  assert.deepEqual(gate(), { fails: 0, locked: false, lockCount: 0 }, 'a good code resets the counter (unchanged)')
  // پیش‌نمایش (همان گیت) هم همین قاعده را دارد
  await assert.rejects(storeCreditService.preview({ code: used.code, applicable: 10000, lines: [], userId }), /کامل مصرف شده است/)
  assert.equal(gate().fails, 0)
  await assert.rejects(storeCreditService.preview({ code: fake(), applicable: 10000, lines: [], userId }), /پیدا نشد/)
  assert.equal(gate().fails, 1)
  resetGate()
})

test('the password locks are untouched (AuthService): a wrong manager password still speaks of «رمز»', async () => {
  const message = await authService.verify({ password: 'wrong-4-69' }).then(() => null, (e) => e.message)
  assert.match(message, /رمز/)
  sql.prepare('DELETE FROM "AuthLockout" WHERE gate = ?').run('__manager__')
})

/* ---------------- پنل فروش: «ثبت» بارکدِ ردشده را دوباره نمی‌فرستد ---------------- */
const allInputsSrc = readFileSync(join(ROOT, 'src/renderer/src/pages/Pos.tsx'), 'utf8').match(/        const allCreditInputs = \[\n[\s\S]*?\n        \]\n/)
assert.ok(allInputsSrc, 'POS allCreditInputs')
const allInputs = new Function('creditCode', 'creditErr', 'creditInfo', 'creditMore', `${allInputsSrc[0]}\nreturn allCreditInputs`)

test('POS «ثبت» leaves out a barcode «بررسی» just rejected (its message stays by the box), so a guessed code is counted once, not twice', async () => {
  const info = { id: 1 }
  assert.deepEqual(allInputs('ABC123', 'پیدا نشد', null, []), [], 'rejected primary code: not sent')
  assert.deepEqual(allInputs('ABC123', null, info, []), [{ id: 'primary', code: 'ABC123' }], 'accepted primary code: sent')
  assert.deepEqual(allInputs('', null, null, [
    { id: 'm1', code: 'GOOD01', info, error: null },
    { id: 'm2', code: 'USED01', info: null, error: 'کامل مصرف شده است' },
    { id: 'm3', code: ' ', info: null, error: null }
  ]), [{ id: 'm1', code: 'GOOD01' }], 'extra barcodes: only the accepted one')
  assert.ok(/\.\.\.\(creditCode\.trim\(\) && creditCheckedCode !== normalizeCreditCode\(creditCode\)/.test(pos), 'an unchecked code is still checked first at «ثبت» (unchanged)')

  resetGate()
  const guess = fake()
  await refusal(guess)
  assert.equal(gate().fails, 1, '«بررسی» counts the guess once')
  const sale = await salesService.create({
    userId, shiftId, lines: line(30000), payments: [{ methodId: cash, amount: 30000 }],
    storeCredits: allInputs(guess, 'پیدا نشد', null, []).map((row) => ({ code: row.code, requestedAmount: null }))
  })
  assert.deepEqual(sale.storeCreditOutcomes, [], 'the rejected code is not in the sale request')
  assert.equal(gate().fails, 1, 'and is not counted again')
  await assert.rejects(guardCreditCode(guess), /پیدا نشد/)
  assert.equal(gate().fails, 2, 'before 4-69 the same code went again with «ثبت» and counted twice')
  resetGate()
})
