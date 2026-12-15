/** جلسه ۳۵ · هارنس — حداقلِ `electron` که `db/client.ts` و `PanelVault` لازم دارند. */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = process.env.HARNESS_DIR || mkdtempSync(join(tmpdir(), 'mahak-harness-'))

export const app = {
  getPath: () => DIR,
  getAppPath: () => process.cwd(),
  getVersion: () => '0.1.0-harness',
  getName: () => 'MahakPOS',
  isPackaged: false,
  on: () => {},
  whenReady: async () => {},
  quit: () => {},
  // مسیر «جایگزینی کامل» بکاپ (۴-۱۰۶) بعد از کپی، ری‌استارت را صدا می‌زند.
  relaunch: () => {},
  exit: () => {}
}
export const safeStorage = {
  // Harness-only reversible stand-in; production Electron provides OS-backed
  // encryption. Enable it only in tests explicitly exercising the terminal outbox.
  isEncryptionAvailable: () => process.env.HARNESS_SAFE_STORAGE === '1',
  encryptString: (s) => Buffer.from(String(s), 'utf8'),
  decryptString: (b) => Buffer.from(b).toString('utf8')
}
export const ipcMain = { handle: () => {}, on: () => {} }
export const BrowserWindow = class {}
export const dialog = { showSaveDialog: async () => ({ canceled: true }) }
export const shell = { openPath: async () => '' }
export default { app, safeStorage, ipcMain, BrowserWindow, dialog, shell }
