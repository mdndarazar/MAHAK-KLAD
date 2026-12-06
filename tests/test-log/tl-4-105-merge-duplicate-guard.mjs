/**
 * دفتر آزمون ۴-۱۰۵ — «ادغام» بکاپ، فاکتورهای موجود را دوباره نیاورد:
 * سنجش فقط‌خواندنی پیش از ادغام در BackupService.apply:
 *   · بکاپ همان داده ⇐ رد با پیام «… فاکتور دارد که همین حالا در برنامه هست…» و هیچ تغییری؛
 *   · بایگانی با فاکتورهای متفاوت ⇐ مثل امروز (می‌نشیند)؛
 *   · ادغام دوبارهٔ همان بایگانی ⇐ رد (همان سنجش).
 *
 * TZ=Asia/Tehran node --import ./test/harness/register.mjs tests/test-log/tl-4-105-merge-duplicate-guard.mjs
 */
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-tl4105-'))
// مسیر باید با databaseFile() (userData/data/shop.db) یکی باشد.
mkdirSync(join(dir, 'data'), { recursive: true })
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'data', 'shop.db')

const { harnessClient, PrismaClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { buildDatabase } = await import('../../test/harness/schema.mjs')
const { DEFAULT_MANAGER_PASSWORD: PW, SETTING_KEYS } = await import('@shared/receipt')
const { backupService } = await import('../../src/main/services/BackupService.ts')
const electron = await import('electron')

const db = harnessClient()
const seed = makeSeeder(db)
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
const importRow = async (id, fileName) => {
  const rows = JSON.parse((await db.setting.findUnique({ where: { key: SETTING_KEYS.backupImports } }))?.value ?? '[]')
  rows.push({ id, fileName, size: 1, at: new Date().toISOString() })
  await db.setting.upsert({
    where: { key: SETTING_KEYS.backupImports },
    update: { value: JSON.stringify(rows) },
    create: { key: SETTING_KEYS.backupImports, value: JSON.stringify(rows) }
  })
  const importedDir = join(electron.app.getPath('userData'), 'backups', 'imported')
  mkdirSync(importedDir, { recursive: true })
  return join(importedDir, id)
}
/**
 * دیتابیس‌های هارنس با buildDatabase ساخته می‌شوند (ساختار نهایی بدون ledger)؛
 * mergeBackup روی کپی موقت applyMigrations می‌زند و بدون ledger همان مهاجرت‌ها
 * دوباره اجرا می‌شوند و می‌شکنند. برای بایگانیِ سالم، ledger را کامل پر می‌کنیم.
 */
const MIG_DIR = join(process.cwd(), 'prisma', 'migrations')
const markAllMigrationsApplied = (client) => {
  client.$executeRawUnsafe(
    `CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
      "id" TEXT PRIMARY KEY NOT NULL,
      "checksum" TEXT NOT NULL,
      "finished_at" DATETIME,
      "migration_name" TEXT NOT NULL,
      "logs" TEXT,
      "rolled_back_at" DATETIME,
      "started_at" DATETIME NOT NULL DEFAULT current_timestamp,
      "applied_steps_count" INTEGER UNSIGNED NOT NULL DEFAULT 0
    )`
  )
  const dirs = readdirSync(MIG_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(MIG_DIR, e.name, 'migration.sql')))
    .map((e) => e.name)
    .sort()
  for (const name of dirs) {
    const sql = readFileSync(join(MIG_DIR, name, 'migration.sql'))
    const checksum = createHash('sha256').update(sql).digest('hex')
    client.$executeRawUnsafe(
      `INSERT OR IGNORE INTO "_prisma_migrations"
         ("id", "checksum", "finished_at", "migration_name", "started_at", "applied_steps_count")
       VALUES (?, ?, current_timestamp, ?, current_timestamp, 1)`,
      `${name}-${checksum}`,
      checksum,
      name
    )
  }
}

console.log('۰) یک فاکتور در برنامهٔ فعلی')
const userId = seed.user('فروشنده هدف')
const shiftId = seed.insert('Shift', {
  name: 'شیفت هدف',
  number: 1,
  dayJalali: '1405/09/06',
  openedAt: new Date('2026-11-27T08:00:00.000Z'),
  userId
})
seed.insert('SaleInvoice', {
  receiptNo: 501,
  status: 'SETTLED',
  grandTotal: 5000,
  paidTotal: 5000,
  issuedAt: new Date('2026-11-27T09:00:00.000Z'),
  issuedAtJalali: '1405/09/06',
  userId,
  shiftId
})

console.log('۱) بکاپِ همان دادهٔ فعلی ⇐ ادغام رد می‌شود و هیچ چیز عوض نمی‌شود')
const sameId = 'same-data-001.db'
const samePath = await importRow(sameId, 'same-data-001.db')
copyFileSync(process.env.HARNESS_DB, samePath)
const invoicesBefore = await db.saleInvoice.count()
const sameErr = await messageOf(() => backupService.apply({ id: sameId, mode: 'merge', managerPassword: PW }))
eq('پیام ردِ ادغام', /همین حالا در برنامه هست/.test(sameErr), true)
eq('شمار فاکتورها در پیام هست', /[۰-۹0-9]/.test(sameErr), true)
eq('فاکتوری اضافه نشد', await db.saleInvoice.count(), invoicesBefore)

console.log('۲) بایگانی با فاکتورهای متفاوت ⇐ مثل امروز می‌نشیند')
const archiveFile = join(dir, 'archive-different.db')
buildDatabase(archiveFile)
const archive = new PrismaClient({ datasources: { db: { url: `file:${archiveFile}?connection_limit=1` } }, log: ['error'] })
markAllMigrationsApplied(archive)
const archiveSeed = makeSeeder(archive)
const archiveUserId = archiveSeed.user('فروشنده بایگانی')
const archiveShiftId = archiveSeed.insert('Shift', {
  name: 'شیفت بایگانی',
  number: 9,
  dayJalali: '1405/05/10',
  openedAt: new Date('2026-08-01T08:00:00.000Z'),
  userId: archiveUserId
})
archiveSeed.insert('SaleInvoice', {
  receiptNo: 901,
  status: 'SETTLED',
  grandTotal: 7000,
  paidTotal: 7000,
  issuedAt: new Date('2026-08-01T09:30:00.000Z'),
  issuedAtJalali: '1405/05/10',
  userId: archiveUserId,
  shiftId: archiveShiftId
})
await archive.$disconnect().catch(() => {})
const archId = 'archive-different-001.db'
const archPath = await importRow(archId, 'archive-different-001.db')
copyFileSync(archiveFile, archPath)
const beforeArchive = await db.saleInvoice.count()
const archErr = await messageOf(() => backupService.apply({ id: archId, mode: 'merge', managerPassword: PW }))
eq('ادغام بایگانی پذیرفته شد', archErr, 'NO_ERROR')
eq('فاکتور بایگانی اضافه شد', await db.saleInvoice.count(), beforeArchive + 1)

console.log('۳) ادغام دوبارهٔ همان بایگانی ⇐ رد با همان سنجش')
const reErr = await messageOf(() => backupService.apply({ id: archId, mode: 'merge', managerPassword: PW }))
eq('بار دوم رد می‌شود', /همین حالا در برنامه هست/.test(reErr), true)
eq('شمار فاکتورها ثابت می‌ماند', await db.saleInvoice.count(), beforeArchive + 1)

console.log(`\n${bad === 0 ? '✓' : '✗'} ${ok} بررسی موفق · ${bad} ناموفق`)
if (bad) process.exit(1)
