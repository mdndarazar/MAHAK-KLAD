/**
 * عدد مرجع صندوق‌ها — قفل نشست پنل «بستن صندوق» (تصمیم مالک: مسئول شیفت با رمز دوم یک‌بار باز می‌کند).
 *  الف) بدون قفل باز، assertPanelUnlocked(cashClose) رد می‌کند (فروشنده عدد را نمی‌بیند).
 *  ب) با باز شدن قفل پنل (رمز دوم بستن صندوق)، همان گیت رد نمی‌کند و نشست تا TTL باز می‌ماند.
 *  ج) رمز مدیر (نشست MANAGER) هم همین پنل را باز می‌کند.
 *  د) نشست پنل «بستن صندوق» به پنل دیگری تعمیم داده نمی‌شود.
 *  هـ) کانال cashbox:boxReferences همین گیت را دارد (بررسی متن ipc).
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-156-box-refs-panel-gate.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-156-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
process.env.HARNESS_SAFE_STORAGE = '1'
process.env.TZ = 'Asia/Tehran'

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { SETTING_KEYS } = await import('../../src/shared/receipt.ts')
const panel = await import('../../src/main/services/panelSession.ts')
const { PANEL_KEYS } = await import('../../src/shared/panels.ts')

const db = harnessClient()
const seed = makeSeeder(db)
seed.setting(SETTING_KEYS.panelLocks, {}) // قفل پنل‌ها روشن (پیش‌فرض ایمن)

const gateErr = async () => {
  try { await panel.assertPanelUnlocked(PANEL_KEYS.cashClose, 'مشاهدهٔ عدد مرجع صندوق‌ها'); return null } catch (e) { return String(e?.message ?? e) }
}

test('الف) بدون قفل باز، گیت بستن صندوق رد می‌کند', async () => {
  const err = await gateErr()
  assert.ok(err, 'بدون رمز، دسترسی باید رد شود')
  assert.match(err, /قفل همین بخش/)
})

test('ب) پس از باز شدن با رمز دوم بستن صندوق، نشست باز است و تا TTL می‌ماند', async () => {
  panel.notePanelUnlocked(PANEL_KEYS.cashClose, 'PANEL')
  assert.equal(await gateErr(), null, 'با قفل باز، دسترسی باز است')
  assert.equal(panel.isPanelUnlocked(PANEL_KEYS.cashClose), true)
  // بار دوم هم بدون رمز تازه باز است (تا پایان نشست پنجره)
  assert.equal(await gateErr(), null)
})

test('ج) رمز مدیر (نشست MANAGER) همین پنل را هم باز می‌کند', () => {
  panel.clearPanelSessions()
  panel.notePanelUnlocked('یک-پنل-دیگر', 'MANAGER')
  assert.equal(panel.isPanelUnlocked(PANEL_KEYS.cashClose), true)
})

test('د) باز شدن یک پنل دیگر، پنل بستن صندوق را باز نمی‌کند', () => {
  panel.clearPanelSessions()
  panel.notePanelUnlocked(PANEL_KEYS.creditManagement, 'PANEL')
  assert.equal(panel.isPanelUnlocked(PANEL_KEYS.cashClose), false)
})

test('هـ) کانال cashbox:boxReferences همین گیت را پیش از خواندن دارد', () => {
  const ipc = readFileSync(new URL('../../src/main/ipc/index.ts', import.meta.url), 'utf8')
  const start = ipc.indexOf('handle(IPC.cashboxBoxReferences')
  assert.ok(start > 0)
  const end = ipc.indexOf('\n  handle(', start + 10)
  const body = ipc.slice(start, end > 0 ? end : start + 400)
  assert.ok(body.indexOf('assertPanelUnlocked(PANEL_KEYS.cashClose') < body.indexOf('cashboxService.boxReferences'))
})
