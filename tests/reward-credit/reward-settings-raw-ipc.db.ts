// بخش ۳ — `credit.reward` از مسیر خام IPC (`settings:set`) هم اعتبارسنجی شود.
// قبل از رفع: `validateRewardSettingsInput` فقط در تست بود و مسیر ذخیرهٔ واقعی آن را اجرا
// نمی‌کرد؛ X منفی یا JSON خراب در دیتابیس نوشته می‌شد. این تست مسیر واقعی IPC را می‌سنجد:
// گیت رمز مدیر، اعتبارسنجی و نوشتن کانونیکال، و این‌که کلیدهای دیگر اعتبارها دست‌نخورده بمانند.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-settings-raw-ipc.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-reward-settings-ipc-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const electron: any = await import('electron')
const handlers = new Map<string, (event: unknown, payload: any) => any>()
electron.ipcMain.handle = (ch: string, fn: any) => handlers.set(ch, fn)
electron.BrowserWindow.fromWebContents = () => ({ isDestroyed: () => false })
const sender = { id: 15301, isDestroyed: () => false, once: () => {} }

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const db = harnessClient()
const seed = makeSeeder(db)
const sql = (db as any).$harness.db
const { registerIpcHandlers } = await import('../../src/main/ipc/index.ts')
const { IPC } = await import('@shared/ipc')
const { SETTING_KEYS, DEFAULT_MANAGER_PASSWORD: PW } = await import('@shared/receipt')
const { jalaliToday } = await import('@shared/jalali')
registerIpcHandlers()
const ipc = (ch: string, payload: any) => handlers.get(ch)!({ sender }, payload)

const actor = seed.user('مدیر تنظیم پاداش')
seed.insert('Shift', { name: 'صبح', number: 1, dayJalali: jalaliToday(), openedAt: Date.now() - 3_600_000, userId: actor, staffConfirmed: 1 })
const rawSetting = (key: string) => (sql.prepare('SELECT value FROM "Setting" WHERE key = ?').get(key) as any)?.value ?? null

const GOOD = JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
const key = SETTING_KEYS.creditReward

// ۱) بدون رمز مدیر: گیت رد می‌کند و چیزی نمی‌نویسد.
{
  const r = await ipc(IPC.settingsSet, { key, value: GOOD })
  assert.equal(r?.ok, false, 'بدون رمز مدیر نباید بپذیرد')
  assert.equal(rawSetting(key), null, 'هیچ نوشتنی بدون گیت')
}

// ۲) مقدار معتبر با رمز درست: ذخیره و کانونیکال.
{
  const r = await ipc(IPC.settingsSet, { key, value: GOOD, managerPassword: PW })
  assert.equal(r?.ok, true, `مقدار معتبر باید پذیرفته شود: ${r?.error ?? ''}`)
  assert.deepEqual(JSON.parse(rawSetting(key)), { enabled: true, thresholdX: 100_000_000, rewardY: 500_000 })
}

// ۳) X منفی: رد با پیام فارسی؛ مقدار قبلی دست‌نخورده.
{
  const before = rawSetting(key)
  const r = await ipc(IPC.settingsSet, { key, value: JSON.stringify({ enabled: true, thresholdX: -5, rewardY: 500_000 }), managerPassword: PW })
  assert.equal(r?.ok, false, 'X منفی نباید ذخیره شود')
  assert.match(String(r?.error), /منفی/, 'پیام فارسی درباره‌ی منفی بودن')
  assert.equal(rawSetting(key), before, 'مقدار قبلی نباید تغییر کند')
}

// ۴) Y کسری: رد.
{
  const r = await ipc(IPC.settingsSet, { key, value: JSON.stringify({ enabled: true, thresholdX: 100, rewardY: 1.5 }), managerPassword: PW })
  assert.equal(r?.ok, false)
  assert.match(String(r?.error), /عدد صحیح/)
}

// ۵) JSON خراب و شیء نامعتبر: رد.
for (const bad of ['{not json', '[1,2]', '"text"']) {
  const r = await ipc(IPC.settingsSet, { key, value: bad, managerPassword: PW })
  assert.equal(r?.ok, false, `ورودی ${bad} نباید پذیرفته شود`)
}

// ۶) روشن با X صفر مجاز است (فقط صدور صفر می‌شود)، و مقدار کانونیکال ذخیره می‌شود.
{
  const r = await ipc(IPC.settingsSet, { key, value: JSON.stringify({ enabled: true, thresholdX: 0, rewardY: 500_000, extra: 'x' }), managerPassword: PW })
  assert.equal(r?.ok, true)
  assert.deepEqual(JSON.parse(rawSetting(key)), { enabled: true, thresholdX: 0, rewardY: 500_000 }, 'فیلد اضافه حذف شود')
}

// ۷) دامنه‌ی تغییر: کلید دیگرِ اعتبار (`credit.settings`) با همان ورودیِ بد، رفتار قبلی را دارد.
{
  const r = await ipc(IPC.settingsSet, { key: SETTING_KEYS.creditSettings, value: '{not json', managerPassword: PW })
  assert.equal(r?.ok, true, 'اعتبارسنجی پاداش نباید روی کلید دیگر اثر بگذارد')
  assert.equal(rawSetting(SETTING_KEYS.creditSettings), '{not json')
}

console.log('reward-settings-raw-ipc: PASS')
