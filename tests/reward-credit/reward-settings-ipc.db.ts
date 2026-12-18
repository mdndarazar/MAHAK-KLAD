// ذخیرهٔ تنظیم پاداش از IPC واقعی با گیت، اعتبارسنجی و Audit روی SQLite ایزوله.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-settings-ipc-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const electron = await import('electron')
const handlers = new Map<string, any>()
electron.ipcMain.handle = (channel: string, handler: any) => { handlers.set(channel, handler) }
;(electron.BrowserWindow as any).fromWebContents = () => ({ isDestroyed: () => false })
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { registerIpcHandlers } = await import('../../src/main/ipc/index.ts')
const { IPC } = await import('../../src/shared/ipc.ts')
const { SETTING_KEYS, DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const db = harnessClient()
const seed = makeSeeder(db)
const userId = seed.user('reward-settings-manager')
seed.insert('Shift', { name: 'reward-settings', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId, staffConfirmed: 1 })
registerIpcHandlers()
const sender = { id: 98541, isDestroyed: () => false, once: () => {} }
const invoke = (payload: unknown) => handlers.get(IPC.settingsSet)({ sender }, payload)
const raw = () => seed.one('SELECT value FROM "Setting" WHERE key=?', SETTING_KEYS.creditReward)?.value ?? null
const auditCount = () => seed.count('AuditLog', "action=? AND entity='Setting'", 'SETTINGS_UPDATE')
const valid = JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
const rejected = await invoke({ key: SETTING_KEYS.creditReward, value: valid, managerPassword: 'غلط' })
assert.equal(rejected.ok, false, 'رمز اشتباه نباید تنظیم را ذخیره کند')
assert.equal(raw(), null)
const initialAudit = auditCount()
for (const value of ['{', 'null', '[]', JSON.stringify({ enabled: true, thresholdX: -1, rewardY: 5 }), JSON.stringify({ enabled: true, thresholdX: 10, rewardY: 1.5 }), JSON.stringify({ enabled: 'true', thresholdX: 10, rewardY: 5 })]) {
  const result = await invoke({ key: SETTING_KEYS.creditReward, value, managerPassword: DEFAULT_MANAGER_PASSWORD })
  assert.equal(result.ok, false, `مقدار نامعتبر باید رد شود: ${value}`)
  assert.match(result.error, /[\u0600-\u06ff]/)
  assert.equal(raw(), null, 'مقدار نامعتبر نباید ثبت شود')
  assert.equal(auditCount(), initialAudit, 'درخواست ردشده نباید سابقه تغییر بسازد')
}
let result = await invoke({ key: SETTING_KEYS.creditReward, value: valid, managerPassword: DEFAULT_MANAGER_PASSWORD })
assert.equal(result.ok, true, JSON.stringify(result))
assert.deepEqual(JSON.parse(raw()), JSON.parse(valid))
assert.equal(auditCount(), initialAudit + 1)
const saved = raw()
result = await invoke({ key: SETTING_KEYS.creditReward, value: JSON.stringify({ enabled: true, thresholdX: -20, rewardY: 5 }), managerPassword: DEFAULT_MANAGER_PASSWORD })
assert.equal(result.ok, false)
assert.equal(raw(), saved, 'رد مقدار نامعتبر نباید تنظیم معتبر قبلی را تغییر دهد')
result = await invoke({ key: SETTING_KEYS.creditReward, value: JSON.stringify({ enabled: true, thresholdX: '', rewardY: 0 }), managerPassword: DEFAULT_MANAGER_PASSWORD })
assert.equal(result.ok, true, JSON.stringify(result))
assert.deepEqual(JSON.parse(raw()), { enabled: true, thresholdX: null, rewardY: 0 })
console.log('reward-settings-ipc.db: PASS')
