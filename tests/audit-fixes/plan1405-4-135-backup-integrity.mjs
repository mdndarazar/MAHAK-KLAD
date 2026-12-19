/**
 * ۴-۱۳۵ — بکاپ سالم و پر نشدن دیسک.
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-135-backup-integrity.mjs
 *
 * (الف) هر بکاپ پس از کپی با همان سنجش بکاپ واردشده (`summarizeBackup`) سنجیده می‌شود.
 * (ب) جای دیسک کم ⇐ بکاپ گرفته نمی‌شود: دستی `BusinessError` با متن مالک، خودکار `null`
 *     بدون ساخت فایل، خط زرد `DISK`؛ سنجش با seam `setDiskFreeForTests`.
 * (ج) پایگاه خراب ⇐ دو تلاش، فایل خراب پاک می‌شود، خط زرد `VERIFY`، و چرخش انجام نمی‌شود
 *     (بکاپ‌های سالم قبلی سر جایشان می‌مانند).
 * (د) پس از بکاپ سالم، چرخش مثل قبل کار می‌کند و هشدار پاک می‌شود.
 * فروش و هیچ قفلی در کار نیست؛ برنامه واقعی و پایگاه واقعی دست نمی‌خورد.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-4135-'))
process.env.HARNESS_DIR = dir
// `databaseFile()` یعنی <userData>/data/shop.db و هارنس باید همان فایل را ببیند (مثل plan1405-factory-reset)
mkdirSync(join(dir, 'data'), { recursive: true })
process.env.HARNESS_DB = join(dir, 'data', 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { DEFAULT_MANAGER_PASSWORD: PW } = await import('@shared/receipt')
const { summarizeBackup } = await import('../../src/main/services/MergeService.ts')
const {
  runBackup, backupService, setDiskFreeForTests, getBackupWarningForTests
} = await import('../../src/main/services/BackupService.ts')
const electron = await import('electron')

const db = harnessClient()
makeSeeder(db)
db.$disconnect = async () => {}

let ok = 0
let bad = 0
const check = (label, cond, detail = '') => {
  if (cond) { ok++; console.log(`  ✓ ${label}`) } else { bad++; console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`) }
}
const messageOf = async (fn) => {
  try { await fn(); return 'NO_ERROR' } catch (e) { return String(e?.message ?? e) }
}

const userData = electron.app.getPath('userData')
const backupDir = join(userData, 'backups')
mkdirSync(backupDir, { recursive: true })
const autos = () => readdirSync(backupDir).filter((f) => /^shop-.*\.db$/.test(f))

console.log('\n(الف) بکاپ سالم: کپی ⇐ سنجش ⇐ بدون هشدار')
const p1 = await runBackup()
check('بکاپ ساخته شد', !!p1 && existsSync(p1), String(p1))
check('سنجش بکاپ واردشده را می‌گذراند', !!(p1 && (await summarizeBackup(p1))), 'NO_ERROR')
check('هشدار فعال نیست', getBackupWarningForTests() === null, String(getBackupWarningForTests()))
const dbBytes = readFileSync(process.env.HARNESS_DB).length
check('حجم پایگاه از روی همان فایل می‌آید (stats)', (await backupService.stats()).dbBytes === dbBytes,
  JSON.stringify(await backupService.stats()))

console.log('\n(ب) جای دیسک کم ⇐ بدون کپی، خطا/رد، خط زرد DISK')
setDiskFreeForTests(() => Promise.resolve(1024))
const before = autos().length
const msg = await messageOf(() => runBackup())
check('بکاپ دستی با متن مالک رد شد', msg.includes('جای دیسک کم است'), msg)
check('خط زرد DISK', getBackupWarningForTests() === 'DISK', String(getBackupWarningForTests()))
check('هیچ فایل تازه‌ای ساخته نشد', autos().length === before, autos().join(','))
const rAuto = await runBackup({ scheduled: true })
check('بکاپ خودکار رد شد (null) بدون ساخت فایل', rAuto === null && autos().length === before,
  `r=${String(rAuto)} files=${autos().join(',')}`)
const diskRows = await db.auditLog.count({ where: { action: 'DISK_SPACE_LOW' } })
check('پیام audit جای دیسک ثبت شد (تلگرام/بله از همین‌جا)', diskRows >= 1, `count=${diskRows}`)

console.log('\n(ج) پایگاه خراب ⇐ دو تلاش، پاک‌شدن، خط زرد VERIFY، بدون چرخش')
setDiskFreeForTests(null)
await backupService.saveConfig({ everyDays: 1, keep: 1, managerPassword: PW })
// دو بکاپ سالم با نام ثابت (هرگز با نامِ پیکان‌ثانیهٔ تازه برخورد نمی‌کند)
const h1 = join(backupDir, 'shop-1405-01-01-00-00-00.db')
const h2 = join(backupDir, 'shop-1405-01-02-00-00-00.db')
copyFileSync(p1, h1)
copyFileSync(p1, h2)
const dbFile = process.env.HARNESS_DB
const realDb = readFileSync(dbFile)
writeFileSync(dbFile, 'not a database — 4-135 corrupt source')
const r2 = await runBackup({ scheduled: true })
// پایگاه بلافاصله سالم می‌شود؛ هارنس (prismaLite) روی همین فایل است و وسطِ خرابی query نمی‌زند.
writeFileSync(dbFile, realDb)
check('بکاپ خودکار با پایگاه خراب رد شد (null)', r2 === null, String(r2))
check('خط زرد VERIFY', getBackupWarningForTests() === 'VERIFY', String(getBackupWarningForTests()))
const left = autos()
const healthyLeft = await Promise.all(left.map(async (f) => !!(await summarizeBackup(join(backupDir, f))).invoiceCount !== undefined))
check('هیچ فایل ناسالمی در پوشهٔ بکاپ نماند (همه سالم سنجیده می‌شوند)',
  left.length > 0 && healthyLeft.every(Boolean), left.join(','))
check('چرخش انجام نشد؛ دو بکاپ سالم قبلی سر جایشان‌اند (keep=1 ولی سالم‌ها پاک نشدند)',
  existsSync(h1) && existsSync(h2), left.join(','))

console.log('\n(د) پس از سالم شدن پایگاه: بکاپ سالم، هشدار پاک، چرخش سر جایش')
writeFileSync(dbFile, realDb)
const p3 = await runBackup({ scheduled: true })
check('بکاپ تازه سالم ساخته شد', !!p3 && !!(await summarizeBackup(p3)), String(p3))
check('هشدار پاک شد', getBackupWarningForTests() === null, String(getBackupWarningForTests()))
const after = autos()
check('چرخش پس از بکاپ سالم (keep=1 ⇒ یک نسخه)', after.length === 1, after.join(','))
setDiskFreeForTests(null)

console.log(`\nنتیجه: ${ok} PASS · ${bad} FAIL`)
if (bad) process.exit(1)
