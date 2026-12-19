/**
 * طرح ۱۴۰۵ · مورد ۴-۲۵ — قفل «باز کردن صندوق بیرون از شیفت» (معماری §۲۰-۲).
 *
 * تک‌شیفت با مسئول روزانهٔ ثبت‌شده؛ کارمندِ بی‌اجازه می‌خواهد صندوقِ بسته را باز کند:
 *
 *  - بیرون از IPC (سرویس مستقیم): عیناً خطای امروز `NOT_DAILY_CUSTODIAN` (§۳-۸)؛
 *  - درون IPC بی مجوز: `GATE_REQUIRED:custody.open-outside-shift` تا پنجرهٔ قفل باز شود؛
 *  - هر راه مجوزِ موجود یک بار باز می‌کند — رمز مدیر، بلیت مجوز گوشی/ربات، کد یک‌بارمصرف — و پس از
 *    مصرف، مجوز دوم لازم است؛ در همهٔ راه‌ها فروشنده با رمز شخصیِ خودش و شمارش باز می‌کند؛
 *  - بلیتِ پنجرهٔ دیگر بی‌اثر است؛
 *  - ربات: پل دکمه‌ها همین قفل را می‌شناسد و تأیید می‌کند (`REMOTE_PANELS` خودکار)؛ پنلِ غیرراه دور GONE؛
 *  - خودِ باز کردن مثل هر افتتاح با شمارش و مرز ثبت می‌شود.
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-25-open-outside-shift-gate.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-25-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { custodyService } = await import('../../src/main/services/CustodyService.ts')
const { settingsService } = await import('../../src/main/services/SettingsService.ts')
const { parseShiftConfig, DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const sessions = await import('../../src/main/services/panelSession.ts')
const { runInGateCall } = await import('../../src/main/services/locks/callContext.ts')
const { unlockActionWithPassword } = await import('../../src/main/services/locks/gate.ts')
const tickets = await import('../../src/main/services/locks/tickets.ts')
const { redeemOneTimeCode } = await import('../../src/main/services/locks/codeRedeem.ts')
const lockIpc = await import('../../src/main/services/locks/lockIpc.ts')
const registry = await import('../../src/main/services/RemoteGrantRegistry.ts')
const { createBotRemoteBridge } = await import('../../src/main/services/cloud/botRemoteBridge.ts')
const { GATE_ACTION_IDS } = await import('../../src/shared/gateCatalog.ts')
const { REMOTE_PANELS } = await import('../../src/shared/enums.ts')

const GATE_ID = 'custody.open-outside-shift'
const db = harnessClient()
const seed = makeSeeder(db)

const manager = seed.user('مدیر ۴-۲۵')
const opener = seed.user('فروشنده ۴-۲۵')
const daily = seed.user('مسئول روزانه ۴-۲۵')
db.$harness.db.prepare('UPDATE "User" SET role=? WHERE id IN (?,?)').run('CASHIER', opener, daily)
db.$harness.db.prepare('UPDATE "User" SET role=? WHERE id=?').run('MANAGER', manager)

await custodyService.setPin({ userId: manager, newPassword: 'Manager425!', currentPassword: '1111' })
await custodyService.setConfig({ config: { enabled: true }, managerUserId: manager, managerPassword: 'Manager425!' })
for (const [id, temporary, permanent] of [[opener, 'Opener425!', 'Opener4251!'], [daily, 'Daily425!', 'Daily4251!']]) {
  await custodyService.setPin({ userId: id, newPassword: temporary, managerUserId: manager, managerPassword: 'Manager425!', reason: 'راه‌اندازی آزمون قفل باز کردن بیرون از شیفت' })
  await custodyService.setPin({ userId: id, currentPassword: temporary, newPassword: permanent })
}
const initial = parseShiftConfig(await settingsService.shiftConfig())
await settingsService.saveCustodySchedulingWorkflow({
  shift: { ...initial, custodyMode: 'SINGLE_SHIFT', custodyModeConfigured: true, singleShiftCustodianUserId: daily },
  reason: 'ثبت گردش‌کار آزمون ۴-۲۵'
})

const W1 = 7425, W2 = 7426
const inCall = (owner, fn) => sessions.runWithPanelSessionOwner(owner, () => runInGateCall(owner, fn))
const outcome = async (fn) => { try { return { ok: true, value: await fn() } } catch (err) { return { ok: false, err } } }
const required = (r, id = GATE_ID) => !r.ok && r.err?.code === `GATE_REQUIRED:${id}`
const openOpener = () => custodyService.open({ userId: opener, password: 'Opener4251!', operationalTotal: 900 })
const closeIt = async () => { await custodyService.finalClose({ password: 'Opener4251!', operationalTotal: 900 }) }

test('۴-۲۵ — بیرون IPC خطای امروز؛ درون IPC بی مجوز GATE_REQUIRED؛ راه عادی همچنان رد است', async () => {
  const direct = await outcome(() => openOpener())
  assert.equal(direct.ok, false)
  assert.equal(direct.err?.code, 'NOT_DAILY_CUSTODIAN', 'بیرون از IPC رفتار امروز (§۳-۸)')

  const noGrant = await outcome(() => inCall(W1, openOpener))
  assert.ok(required(noGrant), `GATE_REQUIRED:${GATE_ID} — دریافت ${noGrant.err?.code}`)
})

test('۴-۲۵ — رمز مدیر: یک بلیت، یک باز کردن؛ مجوز دوم لازم است', async () => {
  const unlocked = await outcome(() => inCall(W1, () => unlockActionWithPassword(GATE_ID, DEFAULT_MANAGER_PASSWORD)))
  assert.equal(unlocked.ok, true, unlocked.err?.message)

  const first = await outcome(() => inCall(W1, openOpener))
  assert.equal(first.ok, true, first.err?.message)
  assert.equal((await custodyService.status()).custodian?.id, opener, 'فروشنده با رمز شخصی خودش و شمارش باز کرد')
  const boundary = db.$harness.db.prepare('SELECT COUNT(*) AS n FROM "CustodyAggregateBoundary" WHERE boundaryKind = ?').get('OPENING')
  assert.ok(Number(boundary.n) >= 1, 'مثل هر افتتاح: مرز OPENING ثبت شد')
  await closeIt()

  const second = await outcome(() => inCall(W1, openOpener))
  assert.ok(required(second), 'پس از مصرف، بدون مجوز تازه دوباره GATE_REQUIRED')
})

test('۴-۲۵ — بلیت مجوز گوشی/ربات (REMOTE_GRANT) یک بار باز می‌کند؛ بلیت پنجرهٔ دیگر بی‌اثر است', async () => {
  tickets.addGateTicket(W1, GATE_ID, 60_000, 'REMOTE_GRANT')
  const first = await outcome(() => inCall(W1, openOpener))
  assert.equal(first.ok, true, first.err?.message)
  await closeIt()

  tickets.addGateTicket(W2, GATE_ID, 60_000, 'REMOTE_GRANT')
  const otherWindow = await outcome(() => inCall(W1, openOpener))
  assert.ok(required(otherWindow), 'مجوز پنجرهٔ دیگر برای این پنجره کار نمی‌کند')
  tickets.clearGateTickets()
})

test('۴-۲۵ — کد یک‌بارمصرف یک بار باز می‌کند', async () => {
  const created = await outcome(() => lockIpc.createCodes({ section: 'sensitive', managerPassword: DEFAULT_MANAGER_PASSWORD, mode: 'own', codes: ['48210937', '59302148', '60413259', '71524360', '82635471'] }))
  assert.equal(created.ok, true, created.err?.message)
  const redeemed = await outcome(() => inCall(W1, () => redeemOneTimeCode(GATE_ID, '48210937')))
  assert.equal(redeemed.ok, true, redeemed.err?.message)
  const opened = await outcome(() => inCall(W1, openOpener))
  assert.equal(opened.ok, true, opened.err?.message)
  await closeIt()
  const again = await outcome(() => inCall(W1, openOpener))
  assert.ok(required(again), 'کد مصرف‌شده دوباره کار نمی‌کند')
})

test('۴-۲۵ — ربات: پل دکمه‌ها همین قفل را تأیید می‌کند؛ پنلِ غیرراه دور GONE؛ سیم‌کشی خودکار', async () => {
  assert.ok(GATE_ACTION_IDS.includes(GATE_ID), 'شناسه در GATE_ACTION_IDS است')
  assert.ok(REMOTE_PANELS.includes(GATE_ID), 'REMOTE_PANELS از GATE_ACTION_IDS می‌آید ⇒ مجوز گوشی و پل ربات خودبه‌خود')

  registry.initRemoteGrantRegistry({ notePanelUnlocked: () => {}, clearPanelScope: () => {}, clearPanelSessions: () => {} })
  const remote = createBotRemoteBridge({ available: async () => true, closeAll: () => {}, note: () => {} })

  registry.requestCode(GATE_ID, W1)
  const req = remote.pending().find((p) => p.panel === GATE_ID)
  assert.ok(req, 'درخواست همین قفل در صف ربات هست')
  const approved = await remote.approve(req, 'bot-0123456789ab')
  assert.equal(approved, 'OK', 'دکمهٔ «✅ تأیید» ربات همین قفل را یک‌بار تأیید می‌کند')

  const denied = await remote.approve({ requestId: 'ghost-1', ownerWindowId: W1, panel: 'ghost.panel' }, 'bot-0123456789ab')
  assert.equal(denied, 'GONE', 'هر شناسهٔ بیرون از راه دور هرگز')
  registry.cancelForWindow(W1)
})
