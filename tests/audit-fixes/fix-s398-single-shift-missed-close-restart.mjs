/**
 * Single-shift stale-close recovery after a cold restart. A missed prior-day
 * close must move to NO_SESSION, preserve an OPEN historical resolution, then
 * allow the configured custodian—or the manager's explicit emergency-open
 * path when the custodian is absent—to take responsibility with a fresh count.
 *
 * node --import ./test/harness/register.mjs tests/audit-fixes/fix-s398-single-shift-missed-close-restart.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-single-missed-close-s398-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { custodyService } = await import('../../src/main/services/CustodyService.ts')
const { SETTING_KEYS } = await import('@shared/receipt')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const manager = seed.user('مدیر بازیابی تک‌شیفت S398')
const dailyCustodian = seed.user('مسئول تک‌شیفت S398')
await db.$harness.db.prepare('UPDATE "User" SET role=? WHERE id=?').run('CASHIER', dailyCustodian)
seed.setting(SETTING_KEYS.shiftConfig, {
  byTime: false,
  custodyMode: 'SINGLE_SHIFT',
  custodyModeConfigured: true,
  singleShiftCustodianUserId: dailyCustodian,
  templates: []
})

await custodyService.setPin({ userId: manager, newPassword: 'Manager398!', currentPassword: '1111' })
await custodyService.setConfig({ config: { enabled: true }, managerUserId: manager, managerPassword: 'Manager398!' })
await custodyService.setPin({ userId: dailyCustodian, newPassword: 'DailyTemp398!', managerUserId: manager, managerPassword: 'Manager398!', reason: 'راه‌اندازی آزمون بستن جامانده تک‌شیفت' })
await custodyService.setPin({ userId: dailyCustodian, currentPassword: 'DailyTemp398!', newPassword: 'DailyFinal398!' })

async function openAndMissClose(openingAmount, suffix) {
  const opened = await custodyService.open({ userId: dailyCustodian, password: 'DailyFinal398!', operationalTotal: openingAmount })
  const yesterday = toJalaliDate(new Date(Date.now() - 24 * 60 * 60_000))
  await db.custodyShiftMeta.update({ where: { shiftId: opened.shiftId }, data: {
    operationalDay: yesterday,
    rolloverAt: new Date(Date.now() - 1_000)
  } })
  const rollover = await custodyService.ensureRolledOver(new Date())
  assert.ok(rollover?.resolutionId, `${suffix}: نشست جامانده باید پس از روزعوض‌شدن rollover شود`)
  assert.equal(rollover.shiftId, opened.shiftId)
  assert.equal((await custodyService.status()).state, 'NO_SESSION', `${suffix}: وضعیت به نیازمند ورود برسد`)
  const oldShift = await db.shift.findUnique({ where: { id: opened.shiftId } })
  assert.ok(oldShift.closedAt, `${suffix}: نشست مالی قبلی واقعاً بسته شود`)
  const resolution = await db.custodyResolution.findUnique({ where: { id: rollover.resolutionId } })
  assert.equal(resolution.status, 'OPEN', `${suffix}: اختلاف تاریخی برای مدیر باز بماند`)
  assert.equal(resolution.evidence, 'NONE', `${suffix}: شمارش واقعی جعل نشود`)
  assert.equal(await db.cashSession.count({ where: { shiftId: opened.shiftId } }), 0, `${suffix}: صفر فرضی به‌عنوان شمارش واقعی CashSession ثبت نشود`)
  assert.equal(await db.custodyCount.count({ where: { shiftId: opened.shiftId, kind: 'CLOSING' } }), 0, `${suffix}: بستنِ جاافتاده شمارش واقعی CLOSING نسازد`)
  return { opened, rollover }
}

const first = await openAndMissClose(500_000, 'ورود مسئول برنامه‌ریزی‌شده')
const reopened = await custodyService.open({ userId: dailyCustodian, password: 'DailyFinal398!', operationalTotal: 0 })
assert.equal(reopened.countStatus, 'COUNTED')
assert.notEqual(reopened.shiftId, first.opened.shiftId, 'مسئول برنامه‌ریزی‌شده نشست تازه می‌گیرد')
assert.equal((await custodyService.status()).custodian?.id, dailyCustodian)

await custodyService.finalClose({ password: 'DailyFinal398!', operationalTotal: 0, note: 'بستن برای آزمون مسیر مدیر' })
const second = await openAndMissClose(300_000, 'غیبت مسئول برنامه‌ریزی‌شده')
const managerOpened = await custodyService.managerEmergencyOpen({
  userId: manager,
  password: 'Manager398!',
  operationalTotal: 0,
  reason: 'مسئول تک‌شیفت امروز حاضر نشد و مدیر برای ادامه کار صندوق را تحویل گرفت.'
})
assert.equal(managerOpened.countStatus, 'COUNTED')
assert.notEqual(managerOpened.shiftId, second.opened.shiftId)
assert.equal((await custodyService.status()).custodian?.id, manager)
const managerMeta = await db.custodyShiftMeta.findUnique({ where: { shiftId: managerOpened.shiftId } })
assert.equal(managerMeta.openAuth, 'CUSTODY_PIN', 'مدیر با PIN حضانت خودش مسئول رسمی نشست می‌شود')
assert.equal(await db.custodyResolution.count({ where: { status: 'OPEN' } }), 2, 'هر نشست جامانده پرونده تاریخی مستقل دارد')

console.log('✓ تک‌شیفت جا‌مانده پس از restart؛ افتتاح مسئول با PIN و بازکردن اضطراری مدیر')
