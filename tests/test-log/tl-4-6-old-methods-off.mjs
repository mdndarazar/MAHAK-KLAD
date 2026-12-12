/**
 * دفتر آزمون ۴-۶ (کامیت ۲) — «سپه» و «ملی» قدیمی (نوع «سایر») یک بار از دکمه‌ها کنار می‌روند؛ پاک نمی‌شوند.
 *
 *  - فروشگاهی با «سپه» و «ملی» قدیمیِ فعال و فروش‌های گذشته ⇐ نخستین شروع برنامهٔ تازه: دو روش قدیمی غیرفعال، دکمه‌های تازهٔ کارت
 *    با همان نام و جای؛ هیچ پرداخت گذشته‌ای عوض نمی‌شود و فاکتور قدیمی هنوز ویرایش می‌شود.
 *  - «یک بار»: شروع‌های بعدی تکرارش نمی‌کنند (اگر روزی کسی روش قدیمی را روشن کرد، دوباره خاموش نمی‌شود).
 *  - ادغام بکاپِ پیش از این تغییر: روش‌ها با کلید جفت می‌شوند، روش تازه‌ای ساخته نمی‌شود و دکمهٔ «سایر» برنمی‌گردد.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-6-old-methods-off.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { mkdirSync, readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

register('../audit-fixes/support/s129-hooks.mjs', import.meta.url)
const mock = await import('../audit-fixes/support/s129-electron-mock.mjs')
/** پایگاه آزمون همان فایلی است که برنامه می‌شناسد، تا بکاپ و ادغام روی همین فایل کار کنند (مثل ابزار بستن صندوق). */
const dir = mock.state.userData
mkdirSync(join(dir, 'data'), { recursive: true })
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'data', 'shop.db')
mock.app.relaunch = () => {}
mock.app.exit = () => {}

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { findMigrationsDir } = await import('../../src/main/db/migrator.ts')
const db = harnessClient()
{
  const migDir = findMigrationsDir()
  db.$harness.db.exec('CREATE TABLE IF NOT EXISTS "_prisma_migrations" ("id" TEXT PRIMARY KEY NOT NULL, "checksum" TEXT NOT NULL, "finished_at" DATETIME, "migration_name" TEXT NOT NULL, "logs" TEXT, "rolled_back_at" DATETIME, "started_at" DATETIME NOT NULL DEFAULT current_timestamp, "applied_steps_count" INTEGER UNSIGNED NOT NULL DEFAULT 0)')
  for (const name of readdirSync(migDir).filter((x) => existsSync(join(migDir, x, 'migration.sql'))).sort())
    db.$harness.db.prepare('INSERT INTO "_prisma_migrations" ("id","checksum","finished_at","migration_name","applied_steps_count") VALUES (?,?,current_timestamp,?,1)')
      .run(randomUUID(), createHash('sha256').update(readFileSync(join(migDir, name, 'migration.sql'))).digest('hex'), name)
}
const seed = makeSeeder(db)
const sql = db.$harness.db
const { seed: appSeed } = await import('../../src/main/db/seed.ts')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { backupService } = await import('../../src/main/services/BackupService.ts')
const { DEFAULT_MANAGER_PASSWORD: PW } = await import('../../src/shared/receipt.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

/* ---- فروشگاه پیش از این تغییر: همان روش‌های seed قدیمی، «سپه» و «ملی» فعال با نوع «سایر»، و یک فروش «سپه» ---- */
for (const [key, label, kind, order] of [['CASH', 'نقدی', 'CASH', 1], ['CARD', 'کارت', 'CARD', 2], ['SEPAH', 'سپه', 'CUSTOM', 3], ['MELLI', 'ملی', 'CUSTOM', 4], ['CREDIT', 'اعتباری', 'CREDIT', 5]])
  seed.insert('PaymentMethod', { key, label, kind, isActive: 1, sortOrder: order })
const userId = seed.user('مدیر ۴-۶')
const shiftId = seed.insert('Shift', { name: 'شیفت ۴-۶', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cat = seed.category('پوشاک ۴-۶ب')
const vid = seed.variant(seed.product('پیراهن ۴-۶', cat), 'پیراهن ۴-۶')
sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = 36000000 WHERE id = ?').run(vid)
const method = (key) => seed.one('SELECT id, kind, isActive, sortOrder, label FROM "PaymentMethod" WHERE key = ?', key)
const oldSepah = Number(method('SEPAH').id)
const past = await salesService.create({ userId, shiftId, lines: [{ variantId: vid, qty: 1, unitPrice: 36000000, discount: 0, tax: 0 }], payments: [{ methodId: oldSepah, amount: 36000000 }] })
const paymentsOf = (invoiceId) => seed.rows('SELECT id, methodId, amount, destination FROM "Payment" WHERE invoiceId = ? ORDER BY id', invoiceId)
const pastPayments = paymentsOf(Number(past.id))
/** همان فهرستی که پنل فروش، عمده، برگشت و پرداختی‌ها می‌گیرند (`IPC.paymentMethods`: فقط فعال‌ها به ترتیب) */
const buttons = () => seed.rows('SELECT label, kind FROM "PaymentMethod" WHERE isActive = 1 ORDER BY sortOrder, id').map((m) => `${m.label}:${m.kind}`)
const BUTTONS = ['نقدی:CASH', 'کارت:CARD', 'سپه:CARD', 'ملی:CARD', 'اعتباری:CREDIT']

await backupService.runNow({ userId, managerPassword: PW })
const backupBefore = (await backupService.list()).find((e) => e.source === 'auto')

test('the first start of the new version: the old «سپه» and «ملی» leave the buttons, the card ones take their places; nothing in the past changes (owner device test)', async () => {
  assert.deepEqual(buttons(), ['نقدی:CASH', 'کارت:CARD', 'سپه:CUSTOM', 'ملی:CUSTOM', 'اعتباری:CREDIT'], 'the store today')
  await appSeed()
  assert.deepEqual(buttons(), BUTTONS, 'one «سپه» and one «ملی», both the card reader, at places 3 and 4')
  assert.deepEqual([method('SEPAH').isActive, method('MELLI').isActive].map(Number), [0, 0])
  assert.deepEqual([method('SEPAH').kind, Number(method('SEPAH').id)], ['CUSTOM', oldSepah], 'not deleted and not changed: the past payments still point to it')
  assert.deepEqual(paymentsOf(Number(past.id)), pastPayments, 'the past payment is untouched')
})

test('an old invoice paid with the old «سپه» is still edited with its payments kept', async () => {
  const inv = await salesService.update({ id: Number(past.id), lines: [{ variantId: vid, qty: 1, unitPrice: 36000000, discount: 0, tax: 0 }], keepPayments: true, userId, shiftId, invoiceDiscount: 0, invoiceTax: 0, serviceCharge: 0, note: 'ویرایش پس از ۴-۶' })
  assert.ok(inv)
  assert.deepEqual(paymentsOf(Number(past.id)).map((p) => [p.methodId, Number(p.amount)]), pastPayments.map((p) => [p.methodId, Number(p.amount)]))
})

test('«once»: later starts repeat nothing, and an old method someone turned back on stays on', async () => {
  await appSeed()
  assert.deepEqual(buttons(), BUTTONS)
  sql.prepare('UPDATE "PaymentMethod" SET isActive = 1 WHERE key = ?').run('MELLI')
  await appSeed()
  assert.equal(Number(method('MELLI').isActive), 1, 'the one-time step does not come back')
  sql.prepare('UPDATE "PaymentMethod" SET isActive = 0 WHERE key = ?').run('MELLI')
})

test('merging a backup taken before the change pairs the methods by key: no new method, no «other» button comes back', async () => {
  assert.ok(backupBefore, 'a backup of the store before the change')
  const before = seed.rows('SELECT key, label, kind, isActive, sortOrder FROM "PaymentMethod" ORDER BY key')
  // دفتر آزمون ۴-۱۰۵: ادغامِ فاکتورِ همین‌حالا-در-برنامه رد می‌شود (فروش دوباره
  // شمرده می‌شد). این چک دربارهٔ جفت‌شدن روشها با کلید است؛ پس فاکتورِ برنامه
  // عمداً از کلیدِ بکاپ (زمانِ صدور + مبلغ) خارج می‌شود تا ادغام قانونی باشد.
  sql.prepare('UPDATE "SaleInvoice" SET issuedAt = ? WHERE id = ?').run('2000-01-01T00:00:00.000Z', Number(past.id))
  const r = await backupService.apply({ id: backupBefore.id, mode: 'merge', managerPassword: PW, userId })
  assert.equal(r.mode, 'merge')
  assert.equal(Number(r.report?.inserted?.PaymentMethod ?? 0), 0, 'every method of the backup found its key')
  assert.ok(Number(r.report?.matched?.PaymentMethod ?? 0) >= 5)
  assert.deepEqual(seed.rows('SELECT key, label, kind, isActive, sortOrder FROM "PaymentMethod" ORDER BY key'), before)
  assert.deepEqual(buttons(), BUTTONS)
})
