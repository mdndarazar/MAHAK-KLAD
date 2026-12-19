/**
 * دفتر آزمون ۴-۱۰۶ — بکاپ ایمنی پیش از «جایگزینی کامل» در فهرست «بازگردانی از بکاپ»:
 * فهرست، پذیرش نام (فقط پوشهٔ بکاپ برنامه) و بازگردانی همان داده.
 *
 * TZ=Asia/Tehran node --import ./test/harness/register.mjs tests/test-log/tl-4-106-safety-backup-list.mjs
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-tl4106-'))
// مسیر باید با databaseFile() (userData/data/shop.db) یکی باشد تا «جایگزینی کامل»
// بتواند بکاپ ایمنی را از همان فایلی بسازد که هارنس می‌خواند.
mkdirSync(join(dir, 'data'), { recursive: true })
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'data', 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { DEFAULT_MANAGER_PASSWORD: PW, SETTING_KEYS } = await import('@shared/receipt')
const { backupService } = await import('../../src/main/services/BackupService.ts')
const electron = await import('electron')

const db = harnessClient()
makeSeeder(db)
db.$disconnect = async () => {}
db.$connect = async () => {}

let ok = 0
let bad = 0
const eq = (label, got, want) => {
  if (got === want) { ok++; console.log(`  ✓ ${label}`) }
  else { bad++; console.log(`  ✗ ${label} — دریافت ${JSON.stringify(got)}، انتظار ${JSON.stringify(want)}`) }
}
const messageOf = async (fn) => {
  try { await fn(); return 'NO_ERROR' }
  catch (error) { return String(error?.message ?? error) }
}

const userData = electron.app.getPath('userData')
const backupDir = join(userData, 'backups')
mkdirSync(backupDir, { recursive: true })

console.log('۱) ساخت بکاپ ایمنی مثل «جایگزینی کامل» و نشانهٔ داده')
const MARKER_KEY = 'tl4106.marker'
await db.setting.upsert({ where: { key: MARKER_KEY }, update: { value: 'before-replace' }, create: { key: MARKER_KEY, value: 'before-replace' } })
const safetyId = 'before-restore-1405-09-06_18-57-35.db'
const safetyPath = join(backupDir, safetyId)
copyFileSync(process.env.HARNESS_DB, safetyPath)
eq('فایل بکاپ ایمنی ساخته شد', existsSync(safetyPath), true)

console.log('۲) دادهٔ فعلی عوض می‌شود (شبیهٔ زندگی پس از جایگزینی)')
await db.setting.update({ where: { key: MARKER_KEY }, data: { value: 'after-replace' } })
eq('نشانه عوض شد', (await db.setting.findUnique({ where: { key: MARKER_KEY } }))?.value, 'after-replace')

console.log('۳) فهرست: بکاپ ایمنی با برچسب خودش هست')
const entries = await backupService.list()
const safety = entries.find((e) => e.id === safetyId)
eq('ردیف بکاپ ایمنی در فهرست هست', !!safety, true)
eq('source آن safety است', safety?.source, 'safety')

console.log('۴) پذیرش نام: فقط از پوشهٔ بکاپ برنامه')
const resolved = await backupService.resolve(safetyId)
eq('resolve به فایل داخل پوشهٔ بکاپ برنامه اشاره دارد', resolved, safetyPath)
eq('فایل روی دیسک هست', existsSync(resolved), true)
const evil = await messageOf(() => backupService.resolve('../outside-' + safetyId))
eq('شناسهٔ با مسیر بیرونی رد می‌شود', evil !== 'NO_ERROR', true)

console.log('۵) بازگردانی: همان بکاپ ایمنی دادهٔ قبلی را برمی‌گرداند')
const applied = await backupService.apply({ id: safetyId, mode: 'replace', managerPassword: PW })
eq('جایگزینی کامل پذیرفته شد', applied.mode, 'replace')
eq('نشانهٔ دادهٔ قبل از جایگزینی برگشت', (await db.setting.findUnique({ where: { key: MARKER_KEY } }))?.value, 'before-replace')

console.log('۶) بعد از بازگردانی، ردیف بکاپ ایمنی همچنان در فهرست است (پاک خودکار نمی‌شود)')
const after = await backupService.list()
eq('ردیف هنوز هست', after.some((e) => e.id === safetyId), true)

console.log(`\n${bad === 0 ? '✓' : '✗'} ${ok} بررسی موفق · ${bad} ناموفق`)
if (bad) process.exit(1)
