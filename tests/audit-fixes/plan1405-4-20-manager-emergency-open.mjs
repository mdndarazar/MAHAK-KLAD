/**
 * طرح ۱۴۰۵ · مورد ۴-۲۰ — «باز کردن اضطراری مدیر» (معماری §۲۰-۱).
 *
 * تک‌شیفت با مسئول روزانهٔ ثبت‌شدهٔ غیرمدیر + چندشیفتِ بدون شیفت برای مدیر:
 *
 *  - راه عادی عیناً همان خطاهای قبلی را می‌دهد (`NOT_DAILY_CUSTODIAN`، `NO_SCHEDULED_SHIFT`)؛
 *  - مدیر با «باز کردن اضطراری مدیر» (PIN غیرموقتِ خودش + شمارش + دلیل ≥۱۰ حرف) در هر دو حالت
 *    و هر ساعتی باز می‌کند، بی عوض کردن تنظیمات؛ از آن لحظه مسئول صندوق است؛
 *  - غیرمدیر، دلیل کوتاه و صندوقِ باز رد می‌شوند؛
 *  - رویداد `MANAGER_EMERGENCY_OPEN` با دلیل، شمارش با نوع `MANAGER_EMERGENCY_OPENING`
 *    و برچسب «باز کردن اضطراری مدیر» در دفتر و پیام (نام، زمان، دلیل، ⚠️).
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-20-manager-emergency-open.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-20-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { custodyService } = await import('../../src/main/services/CustodyService.ts')
const { settingsService } = await import('../../src/main/services/SettingsService.ts')
const { parseShiftConfig } = await import('../../src/shared/receipt.ts')
const { custodyCountKindFa } = await import('../../src/shared/custodyCountLedger.ts')
const { custodyEventToEvents, emptyLookups } = await import('../../src/main/services/cloud/messenger/messengerEvents.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db

const manager = seed.user('مدیر ۴-۲۰')
const opener = seed.user('کارمند ۴-۲۰')
const daily = seed.user('مسئول روزانه ۴-۲۰')
sql.prepare('UPDATE "User" SET role=? WHERE id IN (?,?)').run('CASHIER', opener, daily)
sql.prepare('UPDATE "User" SET role=? WHERE id=?').run('MANAGER', manager)

await custodyService.setPin({ userId: manager, newPassword: 'Manager420!', currentPassword: '1111' })
await custodyService.setConfig({ config: { enabled: true }, managerUserId: manager, managerPassword: 'Manager420!' })
for (const [id, temporary, permanent] of [[opener, 'Opener420!', 'Opener4201!'], [daily, 'Daily420!', 'Daily4201!']]) {
  await custodyService.setPin({ userId: id, newPassword: temporary, managerUserId: manager, managerPassword: 'Manager420!', reason: 'راه‌اندازی آزمون باز کردن اضطراری مدیر' })
  await custodyService.setPin({ userId: id, currentPassword: temporary, newPassword: permanent })
}

// تک‌شیفتِ پیکربندی‌شده با مسئول روزانهٔ غیرمدیر
const initial = parseShiftConfig(await settingsService.shiftConfig())
await settingsService.saveCustodySchedulingWorkflow({
  shift: { ...initial, custodyMode: 'SINGLE_SHIFT', custodyModeConfigured: true, singleShiftCustodianUserId: daily },
  reason: 'ثبت گردش‌کار آزمون ۴-۲۰'
})

const REASON = 'صندوق برای ادامهٔ فروش شبانه باز شد'
const countRows = () => sql.prepare('SELECT * FROM "CustodyCount" WHERE kind = ?').all('MANAGER_EMERGENCY_OPENING')
const eventRow = () => sql.prepare('SELECT * FROM "CustodyEvent" WHERE type = ? ORDER BY id DESC').get('MANAGER_EMERGENCY_OPEN')

test('۴-۲۰ — راه عادی عیناً خطاهای قبلی را می‌دهد (مسیر فروش و پول دست نمی‌خورد)', async () => {
  await assert.rejects(() => custodyService.open({ userId: manager, password: 'Manager420!', countedCash: 900 }), (e) => e.code === 'NOT_DAILY_CUSTODIAN')
  await assert.rejects(() => custodyService.open({ userId: opener, password: 'Opener4201!', countedCash: 900 }), (e) => e.code === 'NOT_DAILY_CUSTODIAN')
})

test('۴-۲۰ — مدیر در تک‌شیفت با این راه باز می‌کند؛ تنظیمات دست‌نخورده؛ رویداد و شمارش و پیام با نام درست', async () => {
  const opened = await custodyService.managerEmergencyOpen({ userId: manager, password: 'Manager420!', operationalTotal: 900, reason: REASON })
  assert.ok(opened.shiftId)

  const status = await custodyService.status()
  assert.equal(status.state, 'ACTIVE')
  assert.equal(status.custodian?.id, manager, 'مدیر از آن لحظه مسئول صندوق است')

  // تنظیمات (مسئول اصلی روزانه) دست نمی‌خورد
  const after = parseShiftConfig(await settingsService.shiftConfig())
  assert.equal(after.singleShiftCustodianUserId, daily)

  // شمارش با نوع و برچسب تازه
  const counts = countRows()
  assert.equal(counts.length, 1)
  assert.equal(Number(counts[0].countedCash), 900)
  assert.equal(custodyCountKindFa('MANAGER_EMERGENCY_OPENING'), 'باز کردن اضطراری مدیر')

  // رویداد با دلیل + پیام ⚠️ با نام، زمان و دلیل
  const ev = eventRow()
  assert.ok(ev, 'رویداد MANAGER_EMERGENCY_OPEN ثبت شده')
  const payload = JSON.parse(ev.payloadJson ?? '{}')
  assert.equal(payload.emergencyOpen, true)
  assert.equal(payload.reason, REASON)
  const lookups = emptyLookups()
  lookups.users.set(manager, 'مدیر ۴-۲۰')
  const messages = custodyEventToEvents(ev, { offsetHours: 0, threshold: 0, includeCustomerName: false, data: lookups })
  assert.equal(messages.length, 1)
  assert.ok(messages[0].title.startsWith('⚠️ باز کردن اضطراری مدیر'), messages[0].title)
  assert.equal(messages[0].important, true)
  const text = messages[0].lines.join(' · ')
  assert.ok(text.includes('مدیر: مدیر ۴-۲۰'), text)
  assert.ok(text.includes(`دلیل: ${REASON}`), text)

  // صندوقِ باز رد می‌شود
  await assert.rejects(() => custodyService.managerEmergencyOpen({ userId: manager, password: 'Manager420!', operationalTotal: 900, reason: REASON }), (e) => e.code === 'SESSION_ALREADY_OPEN')

  await custodyService.finalClose({ password: 'Manager420!', operationalTotal: 900 })
  assert.equal((await custodyService.status()).state, 'NO_SESSION')
})

test('۴-۲۰ — غیرمدیر، دلیل کوتاه و صندوقِ باز رد می‌شوند', async () => {
  await assert.rejects(() => custodyService.managerEmergencyOpen({ userId: opener, password: 'Opener4201!', operationalTotal: 900, reason: REASON }), (e) => e.code === 'NO_PERMISSION')
  await assert.rejects(() => custodyService.managerEmergencyOpen({ userId: manager, password: 'Manager420!', operationalTotal: 900, reason: 'کوتاه' }), (e) => e.code === 'REASON_REQUIRED')
  await assert.rejects(() => custodyService.managerEmergencyOpen({ userId: manager, password: 'Manager420!', operationalTotal: 900, reason: '' }), (e) => e.code === 'REASON_REQUIRED')
})

test('۴-۲۰ — چندشیفت: راه عادی NO_SCHEDULED_SHIFT، راه اضطراری مدیر هر ساعتی باز می‌کند', async () => {
  const current = parseShiftConfig(await settingsService.shiftConfig())
  const multi = parseShiftConfig(current)
  multi.custodyMode = 'MULTI_SHIFT'
  multi.custodyModeConfigured = true
  multi.singleShiftCustodianUserId = null
  multi.templates = multi.templates.map((template, index) => ({ ...template, staffIds: index === 0 ? [opener] : [] }))
  await settingsService.saveCustodySchedulingWorkflow({ shift: multi, reason: 'تغییر به چندشیفت برای آزمون ۴-۲۰' })

  await assert.rejects(() => custodyService.open({ userId: manager, password: 'Manager420!', countedCash: 900 }), (e) => e.code === 'NO_SCHEDULED_SHIFT')

  const opened = await custodyService.managerEmergencyOpen({ userId: manager, password: 'Manager420!', operationalTotal: 900, reason: REASON })
  assert.ok(opened.shiftId)
  assert.equal((await custodyService.status()).state, 'ACTIVE')
  assert.equal(countRows().length, 2, 'هر باز کردن اضطراری شمارش خودش را دارد')
  await custodyService.finalClose({ password: 'Manager420!', operationalTotal: 900 })
})
