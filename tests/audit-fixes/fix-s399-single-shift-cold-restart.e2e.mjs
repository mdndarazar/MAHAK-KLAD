/**
 * Two-process cold-restart regression: a single-shift session left open on a
 * prior Tehran/Jalali day must recover to NO_SESSION on the next process boot,
 * retain an OPEN unattended case, and let the configured cashier open by PIN.
 *
 * node --import ./test/harness/register.mjs tests/audit-fixes/fix-s399-single-shift-cold-restart.e2e.mjs
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-single-cold-restart-s399-'))
const DB = join(DIR, 'shop.db')
const seedCode = `
const { harnessClient } = await import('./test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('./test/harness/seed.mjs')
const { custodyService } = await import('./src/main/services/CustodyService.ts')
const { SETTING_KEYS } = await import('@shared/receipt')
const { toJalaliDate } = await import('./src/shared/jalali.ts')
const db = harnessClient(), seed = makeSeeder(db)
const manager = seed.user('مدیر restart تک‌شیفت S399')
const custodian = seed.user('مسئول روزانه restart S399')
db.$harness.db.prepare('UPDATE "User" SET role=? WHERE id=?').run('MANAGER', manager)
db.$harness.db.prepare('UPDATE "User" SET role=? WHERE id=?').run('CASHIER', custodian)
seed.setting(SETTING_KEYS.shiftConfig, { byTime:false, custodyMode:'SINGLE_SHIFT', custodyModeConfigured:true, singleShiftCustodianUserId:custodian, templates:[] })
await custodyService.setPin({ userId:manager, newPassword:'Manager399!', currentPassword:'1111' })
await custodyService.setConfig({ config:{ enabled:true }, managerUserId:manager, managerPassword:'Manager399!' })
await custodyService.setPin({ userId:custodian, newPassword:'CashierTemp399!', managerUserId:manager, managerPassword:'Manager399!', reason:'cold restart fixture' })
await custodyService.setPin({ userId:custodian, currentPassword:'CashierTemp399!', newPassword:'CashierFinal399!' })
const opened = await custodyService.open({ userId:custodian, password:'CashierFinal399!', operationalTotal:345000 })
await db.custodyShiftMeta.update({ where:{ shiftId:opened.shiftId }, data:{ operationalDay:toJalaliDate(new Date(Date.now()-86400000)), rolloverAt:new Date(Date.now()-1000) } })
console.log(JSON.stringify({ custodian, oldShiftId:opened.shiftId }))
`
const recoveryCode = `
const { harnessClient } = await import('./test/harness/stubs/prismaClient.mjs')
const { custodyService } = await import('./src/main/services/CustodyService.ts')
const db = harnessClient()
// status() is the cold-start-facing path: it runs unattended rollover before
// returning the custody state to the renderer.
const afterBoot = await custodyService.status()
const userId = Number(process.env.S399_CUSTODIAN)
let opened = null, openError = null
try { opened = await custodyService.open({ userId, password:'CashierFinal399!', operationalTotal:0 }) }
catch (error) { openError = { code:error?.code ?? null, message:String(error?.message ?? error) } }
const result = {
  stateAfterBoot:afterBoot.state,
  unresolvedCount:afterBoot.unresolvedCount,
  oldShiftId:Number(process.env.S399_OLD_SHIFT),
  newShiftId:opened?.shiftId ?? null,
  openError,
  oldShiftClosed:(await db.shift.findUnique({ where:{ id:Number(process.env.S399_OLD_SHIFT) } }))?.closedAt != null,
  oldOpenResolution:(await db.custodyResolution.findFirst({ where:{ shiftId:Number(process.env.S399_OLD_SHIFT), status:'OPEN' } }))?.evidence ?? null,
  oldClosingCounts:await db.custodyCount.count({ where:{ shiftId:Number(process.env.S399_OLD_SHIFT), kind:'CLOSING' } }),
  managerlessOpenIsNotCountedAsActual:(await db.cashSession.count({ where:{ shiftId:Number(process.env.S399_OLD_SHIFT) } })) === 0,
  currentCustodian:(await custodyService.status()).custodian?.id ?? null
}
console.log(JSON.stringify(result))
`
function runChild(code, extra = {}) {
  const run = spawnSync(process.execPath, ['--import', './test/harness/register.mjs', '--input-type=module', '-e', code], {
    cwd: process.cwd(), encoding: 'utf8', env: {
      ...process.env, HARNESS_DIR: DIR, HARNESS_DB: DB, HARNESS_SAFE_STORAGE: '1', ...extra
    }
  })
  assert.equal(run.status, 0, `child process failed:\n${run.stderr}\n${run.stdout}`)
  return JSON.parse(run.stdout.trim().split('\n').at(-1))
}

const phase1 = runChild(seedCode)
const phase2 = runChild(recoveryCode, {
  HARNESS_ATTACH: '1', S399_CUSTODIAN: String(phase1.custodian), S399_OLD_SHIFT: String(phase1.oldShiftId)
})
assert.equal(phase2.stateAfterBoot, 'NO_SESSION', 'فرایند تازه باید صندوق روز قبل را ببندد و نیازمند ورود کند')
assert.equal(phase2.oldShiftClosed, true)
assert.equal(phase2.oldOpenResolution, 'NONE', 'پروندهٔ جاافتاده شمارش واقعی یا مقصر قطعی نمی‌سازد')
assert.equal(phase2.oldClosingCounts, 0)
assert.equal(phase2.managerlessOpenIsNotCountedAsActual, true)
assert.equal(phase2.openError, null, 'مسئول تک‌شیفت با PIN خودش صندوق تازه را می‌گیرد')
assert.notEqual(phase2.newShiftId, phase2.oldShiftId)
assert.equal(phase2.currentCustodian, phase1.custodian)
console.log('✓ cold restart واقعیِ دوفرایندی؛ نشست تک‌شیفت بسته و مسئول مجاز با PIN صندوق تازه را باز کرد')
