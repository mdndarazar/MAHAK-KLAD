/**
 * طرح صندوق فرعی · معیار ۱۴ — مبدأ اعتبار، صف چاپ صندوق مبدأ و پمپ چاپ.
 *
 *  الف) اعتبارِ صادرشده در دروازهٔ صندوق N، مبدأ N می‌گیرد؛ از صندوق اصلی null.
 *  ب) چاپ مجدد از Main فقط کار `PENDING` برای همان صندوق می‌سازد و هیچ اعتبار تازه‌ای نمی‌سازد.
 *  ج) اعتبار بدون مبدأ رد می‌شود (چاپ از چاپگر Main، نه حدس).
 *  د) کلید تکراری ⇒ همان کار؛ کلید تکراری با سند دیگر ⇒ رد.
 *  هـ) هر صندوق فقط کارهای خودش را می‌بیند و فقط کار خودش را تأیید می‌کند.
 *  و) پمپ: چاپ ناموفق ⇒ تأیید نمی‌شود و تلاش بعدی همان نسخه‌های باقی‌مانده را چاپ می‌کند.
 *  ز) پمپ: چاپ انجام و تأیید ناموفق ⇒ تلاش بعدی فقط تأیید می‌فرستد؛ دوباره چاپ نمی‌کند.
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-150-terminal-credit-origin-print.mjs
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-150-credit-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
process.env.HARNESS_SAFE_STORAGE = '1'
process.env.TZ = 'Asia/Tehran'

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { runWithTerminalNumber } = await import('../../src/main/services/locks/callContext.ts')
const { issueStoreCredit } = await import('../../src/main/services/StoreCreditService.ts')
const {
  enqueueCreditReprintToOrigin,
  listPendingPrintJobs,
  ackPrintJob
} = await import('../../src/main/services/terminal/terminalPrintJobs.ts')
const { createTerminalPrintPump } = await import('../../src/main/terminalClient/terminalPrintPump.ts')

const db = harnessClient()
const sql = db.$harness.db
const countCredits = () => Number(sql.prepare('SELECT COUNT(*) AS c FROM "StoreCredit"').get().c)
const jobRow = (id) => sql.prepare('SELECT * FROM "TerminalPrintJob" WHERE id = ?').get(id)
const K = (n) => n.toString(16).padStart(2, '0').repeat(32)

const issue = (terminal) => {
  const run = () => issueStoreCredit(db, { amount: 500_000, source: 'MANUAL', days: null })
  return terminal == null ? run() : runWithTerminalNumber(terminal, run)
}
const fromTerminal3 = await issue(3)
const fromTerminal5 = await issue(5)
const fromMain = await issue(null)
const fromTerminal5Other = await issue(5)
const fromTerminal7 = await issue(7)

after(() => {
  try { db.$disconnect?.() } catch {}
})

test('الف) مبدأ صدور: صندوق N ⇒ N؛ صدور از صندوق اصلی ⇒ null', () => {
  assert.equal(Number(sql.prepare('SELECT "issuedTerminalNumber" AS t FROM "StoreCredit" WHERE id = ?').get(fromTerminal3.id).t), 3)
  assert.equal(Number(sql.prepare('SELECT "issuedTerminalNumber" AS t FROM "StoreCredit" WHERE id = ?').get(fromTerminal5.id).t), 5)
  assert.equal(sql.prepare('SELECT "issuedTerminalNumber" AS t FROM "StoreCredit" WHERE id = ?').get(fromMain.id).t, null)
})

test('ب) چاپ مجدد از Main: کار PENDING برای همان صندوق؛ هیچ اعتبار تازه‌ای ساخته نمی‌شود', async () => {
  const before = countCredits()
  const job = await enqueueCreditReprintToOrigin({ creditId: fromTerminal3.id, requestKey: K(1), copies: 2 })
  assert.equal(job.terminalNumber, 3)
  assert.equal(job.creditId, fromTerminal3.id)
  assert.equal(job.status, 'PENDING')
  assert.equal(countCredits(), before, 'چاپ مجدد نباید اعتبار بسازد')
  assert.equal(jobRow(job.jobId).status, 'PENDING', 'کار در پایگاه داده و در انتظار است')
})

test('ج) اعتبار بدون مبدأ صندوق فرعی رد می‌شود؛ شناسهٔ نامعتبر هم رد می‌شود', async () => {
  await assert.rejects(
    () => enqueueCreditReprintToOrigin({ creditId: fromMain.id, requestKey: K(2) }),
    /از صندوق فرعی صادر نشده/
  )
  await assert.rejects(() => enqueueCreditReprintToOrigin({ creditId: fromTerminal3.id, requestKey: 'short' }), /معتبر نیست/)
  await assert.rejects(() => enqueueCreditReprintToOrigin({ creditId: 999999, requestKey: K(3) }), /پیدا نشد/)
  await assert.rejects(() => enqueueCreditReprintToOrigin({ creditId: fromTerminal3.id, requestKey: K(4), copies: 9 }), /تعداد نسخه باید بین/)
})

test('د) کلید تکراری همان کار را برمی‌گرداند؛ با سند دیگر رد می‌شود', async () => {
  const first = await enqueueCreditReprintToOrigin({ creditId: fromTerminal5.id, requestKey: K(5), copies: 1 })
  const again = await enqueueCreditReprintToOrigin({ creditId: fromTerminal5.id, requestKey: K(5), copies: 1 })
  assert.equal(again.jobId, first.jobId)
  const countJobs = sql.prepare('SELECT COUNT(*) AS c FROM "TerminalPrintJob" WHERE "requestKey" = ?').get(K(5)).c
  assert.equal(Number(countJobs), 1)
  await assert.rejects(
    () => enqueueCreditReprintToOrigin({ creditId: fromTerminal5Other.id, requestKey: K(5), copies: 1 }),
    /قبلاً برای سند دیگری/
  )
  // همان کلید روی صندوق دیگر، کار مستقل است (کلید در دامنهٔ صندوق).
  const otherTerminal = await enqueueCreditReprintToOrigin({ creditId: fromTerminal3.id, requestKey: K(5), copies: 1 })
  assert.notEqual(otherTerminal.jobId, first.jobId)
})

test('هـ) هر صندوق فقط کارهای خودش را می‌بیند و فقط کار خودش را تأیید می‌کند', async () => {
  const forFive = await enqueueCreditReprintToOrigin({ creditId: fromTerminal5.id, requestKey: K(6), copies: 1 })
  const seenBy3 = (await listPendingPrintJobs(3)).jobs.map((j) => j.jobId)
  const seenBy5 = (await listPendingPrintJobs(5)).jobs.map((j) => j.jobId)
  assert.equal(seenBy3.includes(forFive.jobId), false, 'صندوق ۳ کار صندوق ۵ را نمی‌بیند')
  assert.equal(seenBy5.includes(forFive.jobId), true)
  const sample = (await listPendingPrintJobs(5)).jobs.find((j) => j.jobId === forFive.jobId)
  assert.equal(typeof sample.html, 'string')
  assert.ok(sample.html.length > 50, 'HTML سند قبلی برای چاپ برگردد')

  await assert.rejects(() => ackPrintJob(3, forFive.jobId), /متعلق به این صندوق نیست/)
  assert.equal(jobRow(forFive.jobId).status, 'PENDING', 'تأیید صندوق دیگر کار را نمی‌بندد')
  assert.equal((await ackPrintJob(5, forFive.jobId)).status, 'DONE')
  assert.equal((await ackPrintJob(5, forFive.jobId)).status, 'DONE', 'تأیید تکراری idempotent است')
  assert.equal((await listPendingPrintJobs(5)).jobs.some((j) => j.jobId === forFive.jobId), false)
  await assert.rejects(() => listPendingPrintJobs(null), /فقط از صندوق فرعی/)
})

test('و) پمپ: چاپ ناموفق ⇒ تأیید نمی‌شود؛ تلاش بعدی نسخه‌های باقی‌مانده را چاپ می‌کند', async () => {
  // صندوق ۷ جدا از کارهای تست‌های قبلی است تا شمارش چاپ فقط همین کار را ببیند.
  const job = await enqueueCreditReprintToOrigin({ creditId: fromTerminal7.id, requestKey: K(7), copies: 2 })
  let calls = 0
  const printed = []
  const pump = createTerminalPrintPump({
    call: async (channel, payload) => {
      if (channel === 'print:jobs:pending') return listPendingPrintJobs(7)
      if (channel === 'print:job:ack') return ackPrintJob(7, payload.jobId)
      throw new Error(`کانال ناشناخته ${channel}`)
    },
    printHtml: async (html) => {
      calls++
      if (calls === 1) throw new Error('چاپگر خاموش است')
      printed.push(html)
    },
    log: () => {}
  })
  const first = await pump.tick()
  assert.equal(first.acked, 0)
  assert.equal(first.failed, 1)
  assert.equal(jobRow(job.jobId).status, 'PENDING', 'چاپ ناموفق تأیید نمی‌شود')

  const second = await pump.tick()
  assert.equal(second.acked, 1)
  assert.equal(printed.length, 2, 'دو نسخه: نسخهٔ اول در تلاش دوم و نسخهٔ دوم')
  assert.equal(jobRow(job.jobId).status, 'DONE')
  assert.equal((await pump.tick()).printed, 0, 'کار تأییدشده دوباره چاپ نمی‌شود')
})

test('ز) پمپ: چاپ انجام و تأیید ناموفق ⇒ دوباره چاپ نمی‌شود؛ فقط تأیید تکرار می‌شود', async () => {
  const job = await enqueueCreditReprintToOrigin({ creditId: fromTerminal7.id, requestKey: K(8), copies: 1 })
  let printCount = 0
  let ackFails = true
  const pump = createTerminalPrintPump({
    call: async (channel, payload) => {
      if (channel === 'print:jobs:pending') return listPendingPrintJobs(7)
      if (channel === 'print:job:ack') {
        if (ackFails) throw new Error('قطع شبکه')
        return ackPrintJob(7, payload.jobId)
      }
      throw new Error(channel)
    },
    printHtml: async () => {
      printCount++
    },
    log: () => {},
    ackAttempts: 2
  })
  const t1 = await pump.tick()
  assert.equal(t1.printed, 1)
  assert.equal(t1.acked, 0)
  assert.equal(printCount, 1)

  ackFails = false
  const t2 = await pump.tick()
  assert.equal(t2.acked, 1)
  assert.equal(printCount, 1, 'چاپ دوباره انجام نشود')
  assert.equal(jobRow(job.jobId).status, 'DONE')
})
