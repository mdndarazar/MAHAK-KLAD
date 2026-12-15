/**
 * طرح ۱۴۰۵ · مورد ۴-۱۴۵ (و ۷-۲) — رجیستری صندوق‌ها: جفت‌سازی، شمارهٔ آزاد،
 * پول خرد و «قطع این صندوق».
 *
 *  ۱) کد جفت‌سازی ۸ نویسه‌ای با ۱۰ دقیقه فرصت؛ نشستِ در فایل می‌ماند.
 *  ۲) نخستین جفت‌سازی = صندوق ۱، بعدی = صندوق ۲ (کمترین شمارهٔ آزاد).
 *  ۳) کد غلط = شمارش تلاش؛ سقف = TOO_MANY_ATTEMPTS تا نشستِ تازه.
 *  ۴) انقضای ۱۰ دقیقه = EXPIRED و پاک‌شدن نشست.
 *  ۵) «قطع این صندوق»: کلید بی‌اثر، شماره برای جفتِ بعدی آزاد می‌شود، پول خرد
 *     و شماره در ردیف می‌مانند (۴-۱۴۵).
 *  ۶) پول خرد ثابت روی فایل می‌ماند (نوشتن اتمی؛ نمونهٔ تازه همان را می‌خواند).
 *  ۷) `hasEverPaired` پس از نخستین جفت‌سازی درست است — شرط دیده شدن «گزارش
 *     صندوق‌ها» حتی با همهٔ صندوق‌های قطع‌شده (۴-۱۴۹).
 *  ۸) تأیید کلید: فقط با همان کلیدِ ثبت‌شده و صندوقِ فعال.
 *  ۹) صف نوشتن: بی صندوقِ وصل، کار بی‌درنگ اجرا می‌شود؛ با صندوقِ وصل،
 *     کارها پشت سر هم (ترتیبی) و خطا صف را نمی‌شکند (۴-۱۴۷/۳).
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-145-terminal-registry.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-145-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')

const KEY_A = 'a'.repeat(64)
const KEY_B = 'b'.repeat(64)
const KEY_C = 'c'.repeat(64)

const {
  createTerminalRegistry,
  terminalRegistry,
  PAIR_TTL_MS,
  PAIR_MAX_ATTEMPTS
} = await import('../../src/main/services/terminal/terminalRegistry.ts')
const { enqueueWrite, setTerminalConnected, terminalConnectedCount, terminalWriteQueueMetrics } = await import(
  '../../src/main/services/terminal/terminalWriteQueue.ts'
)
const { terminalName, MAIN_TERMINAL_NAME } = await import(
  '../../src/main/services/terminal/terminalTypes.ts'
)

/** ساعتِ قابل پیشرواندن برای انقضا. */
function clockedRegistry(file) {
  let clock = Date.parse('2026-12-05T10:00:00+03:30')
  const reg = createTerminalRegistry({ file, now: () => clock })
  return {
    reg,
    advance(ms) {
      clock += ms
    }
  }
}

test('کد جفت‌سازی: ۸ نویسه از الفبا، ۱۰ دقیقه فرصت، نشست در فایل', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'mahak-term-pair-')), 'terminals.json')
  const { reg } = clockedRegistry(file)
  const { code, expiresAt } = await reg.beginPairing()
  assert.match(code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/)
  assert.ok(!/[0OI1]/.test(code), 'حروف مبهم نباید در کد بیایند')
  assert.equal(expiresAt - Date.parse('2026-12-05T10:00:00+03:30'), PAIR_TTL_MS)
  const onDisk = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(onDisk.pairing.code, code)
  assert.equal(onDisk.pairing.attempts, 0)
})

test('شماره‌گذاری: نخستین جفت‌سازی = ۱، بعدی = ۲ (کمترین شمارهٔ آزاد)', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'mahak-term-num-')), 'terminals.json')
  const { reg } = clockedRegistry(file)
  await reg.beginPairing()
  const first = await reg.claimPairing((await readPairCode(file)), KEY_A)
  assert.deepEqual(first, { ok: true, number: 1, changeFloat: 0 })
  await reg.beginPairing()
  const second = await reg.claimPairing((await readPairCode(file)), KEY_B)
  assert.deepEqual(second, { ok: true, number: 2, changeFloat: 0 })
  assert.equal(reg.hasEverPaired(), true)
})

test('کد غلط: شمارش تلاش تا سقف، بعد نشستِ تازه دوباره باز می‌کند', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'mahak-term-attempts-')), 'terminals.json')
  const { reg } = clockedRegistry(file)
  await reg.beginPairing()
  const code = (await readPairCode(file))
  for (let i = 1; i < PAIR_MAX_ATTEMPTS; i++) {
    const r = await reg.claimPairing('ZZZZZZZZ', KEY_A)
    assert.deepEqual(r, { ok: false, reason: 'WRONG_CODE' }, `تلاش ${i}`)
  }
  const cap = await reg.claimPairing('ZZZZZZZZ', KEY_A)
  assert.deepEqual(cap, { ok: false, reason: 'TOO_MANY_ATTEMPTS' })
  const again = await reg.claimPairing(code, KEY_A)
  assert.deepEqual(again, { ok: false, reason: 'TOO_MANY_ATTEMPTS' }, 'کد درست هم پس از سقف رد می‌شود')
  const fresh = await reg.beginPairing()
  assert.notEqual(fresh.code, '')
  const after = await reg.claimPairing(fresh.code, KEY_A)
  assert.equal(after.ok, true, 'نشست تازه دوباره جفت‌سازی می‌دهد')
})

test('انقضا: پس از ۱۰ دقیقه کد می‌پرد و نشست پاک می‌شود', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'mahak-term-exp-')), 'terminals.json')
  const { reg, advance } = clockedRegistry(file)
  await reg.beginPairing()
  const code = await readPairCode(file)
  advance(PAIR_TTL_MS + 1)
  const r = await reg.claimPairing(code, KEY_A)
  assert.deepEqual(r, { ok: false, reason: 'EXPIRED' })
  const again = await reg.claimPairing(code, KEY_A)
  assert.deepEqual(again, { ok: false, reason: 'NO_SESSION' })
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).pairing, null)
})

test('قطع این صندوق: کلید بی‌اثر، شماره آزاد، پول خرد سر جایش', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'mahak-term-revoke-')), 'terminals.json')
  const { reg } = clockedRegistry(file)
  await reg.beginPairing()
  await reg.claimPairing(await readPairCode(file), KEY_A)
  await reg.setChangeFloat(1, 150_000)
  assert.equal(reg.verifyKey(1, KEY_A), true)
  const revoked = await reg.revoke(1)
  assert.equal(revoked?.status, 'REVOKED')
  assert.equal(reg.verifyKey(1, KEY_A), false, 'کلید قطع‌شده کار نمی‌کند')
  assert.equal(reg.get(1)?.changeFloat, 150_000, 'شماره و پول خرد ثابت می‌مانند')
  await reg.beginPairing()
  const reuse = await reg.claimPairing(await readPairCode(file), KEY_B)
  assert.deepEqual(reuse, { ok: true, number: 1, changeFloat: 150_000 }, 'شمارهٔ قطع‌شده به رایانهٔ تازه می‌رسد')
  assert.equal(reg.list().filter((t) => t.status === 'ACTIVE').length, 1)
  assert.equal(reg.hasEverPaired(), true)
  assert.equal(await reg.revoke(9), null)
})

test('پول خرد: نوشتن اتمی و ماندن روی فایل (نمونهٔ تازه همان را می‌خواند)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mahak-term-float-'))
  const file = join(dir, 'terminals.json')
  const { reg } = clockedRegistry(file)
  await reg.beginPairing()
  await reg.claimPairing(await readPairCode(file), KEY_A)
  await reg.setChangeFloat(1, 250_000)
  assert.equal(existsSync(`${file}.tmp`), false, 'فایل موقت پس از rename نمی‌ماند')
  const reopened = createTerminalRegistry({ file })
  assert.equal(reopened.get(1)?.changeFloat, 250_000)
  await assert.rejects(() => reg.setChangeFloat(1, -5), /پول خرد/)
  await assert.rejects(() => reg.setChangeFloat(7, 1000), /پیدا نشد/)
})

test('تأیید کلید: فقط صندوق فعال با همان کلید', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'mahak-term-key-')), 'terminals.json')
  const { reg } = clockedRegistry(file)
  await reg.beginPairing()
  await reg.claimPairing(await readPairCode(file), KEY_A)
  assert.equal(reg.verifyKey(1, KEY_A), true)
  assert.equal(reg.verifyKey(1, KEY_B), false)
  assert.equal(reg.verifyKey(2, KEY_A), false)
  assert.equal(reg.verifyKey(1, 'short'), false)
  const bad = await reg.claimPairing('ABCD1234', 'nothex')
  assert.deepEqual(bad, { ok: false, reason: 'BAD_INPUT' })
  const noSession = await createTerminalRegistry({ file }).claimPairing('ABCD1234', KEY_C)
  assert.deepEqual(noSession, { ok: false, reason: 'NO_SESSION' })
})

test('رجیستری پیش‌فرض: terminals.json در userData برنامه', async () => {
  const reg = terminalRegistry()
  const { code } = await reg.beginPairing()
  assert.match(code, /^[A-Z0-9]{8}$/)
  assert.equal(existsSync(join(ROOT, 'terminals.json')), true)
  const claim = await reg.claimPairing(code, KEY_C)
  assert.equal(claim.ok, true)
  assert.equal(reg.hasEverPaired(), true)
})

test('نام‌ها: صندوق اصلی و صندوق‌های فرعی با رقم فارسی', () => {
  assert.equal(MAIN_TERMINAL_NAME, 'صندوق اصلی')
  assert.equal(terminalName(1), 'صندوق ۱')
  assert.equal(terminalName(12), 'صندوق ۱۲')
})

test('گواهی دروازه: self-signed یک‌بار ساخته می‌شود و از فایل خوانده می‌ماند', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mahak-term-cert-'))
  const { ensureTerminalCert, __resetTerminalCertCacheForTest } = await import(
    '../../src/main/services/terminal/terminalCert.ts'
  )
  __resetTerminalCertCacheForTest()
  const first = await ensureTerminalCert(dir)
  assert.match(first.cert, /-----BEGIN CERTIFICATE-----/)
  assert.match(first.key, /-----BEGIN (RSA )?PRIVATE KEY-----/)
  assert.equal(existsSync(join(dir, 'terminal-cert.pem')), true)
  assert.equal(existsSync(join(dir, 'terminal-key.pem')), true)
  // فایل‌ها باقی می‌مانند: دومین فراخوانی همان گواهی را برمی‌گرداند.
  const second = await ensureTerminalCert(dir)
  assert.equal(second.cert, first.cert)
  assert.equal(second.key, first.key)
  // کلیدِ خراب ⇒ ساختِ تازه از فایلِ ناسالم
  writeFileSync(join(dir, 'terminal-key.pem'), 'junk', 'utf8')
  __resetTerminalCertCacheForTest()
  const third = await ensureTerminalCert(dir)
  assert.match(third.key, /PRIVATE KEY/)
  assert.notEqual(third.cert, first.cert)
  __resetTerminalCertCacheForTest()
})

test('صف نوشتن: بی صندوق بی‌درنگ؛ با صندوق وصل ترتیبی و مقاوم به خطا', async () => {
  setTerminalConnected(0)
  const order = []
  const direct = await enqueueWrite(async () => {
    order.push('direct')
    return 1
  })
  assert.equal(direct, 1)
  assert.deepEqual(order, ['direct'], 'بی صندوق وصل: بدون صف، همان رفتار امروز')
  order.length = 0

  setTerminalConnected(1)
  try {
    assert.equal(terminalConnectedCount(), 1)
    const slow = enqueueWrite(async () => {
      await new Promise((r) => setTimeout(r, 20))
      order.push('slow')
      return 'slow'
    })
    const failing = enqueueWrite(async () => {
      order.push('fail')
      throw new Error('database is locked')
    })
    const after = enqueueWrite(async () => {
      order.push('after')
      return 'after'
    })
    await assert.rejects(() => failing, /database is locked/)
    assert.equal(await after, 'after', 'خطای یک کار صف را نمی‌شکند')
    assert.equal(await slow, 'slow')
    assert.deepEqual(order, ['slow', 'fail', 'after'], 'کارها پشت سر هم اجرا می‌شوند')
    const metrics = terminalWriteQueueMetrics()
    assert.equal(metrics.waiting, 0)
    assert.equal(metrics.inFlight, 0)
    assert.ok(metrics.samples >= 4, 'latency نمونه‌ها در صف جمع شده‌اند')
    assert.ok(metrics.queueWaitMs.max >= 10, 'انتظار صف از زمان اجرای task جدا اندازه‌گیری می‌شود')
    assert.ok(metrics.executionMs.max >= 15, 'زمان اجرای task جدا اندازه‌گیری می‌شود')
  } finally {
    setTerminalConnected(-1)
  }
  assert.equal(terminalConnectedCount(), 0)
})

/** کد نشستِ در جریان را از فایل می‌خواند (همان چیزی که صندوق تازه می‌بیند). */
async function readPairCode(file) {
  for (let i = 0; i < 50; i++) {
    try {
      const onDisk = JSON.parse(readFileSync(file, 'utf8'))
      if (onDisk.pairing?.code) return onDisk.pairing.code
    } catch {
      /* هنوز نوشته نشده */
    }
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error('کد جفت‌سازی در فایل پیدا نشد')
}
