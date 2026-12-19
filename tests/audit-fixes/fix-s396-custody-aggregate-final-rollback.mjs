/**
 * A failed aggregate final-close must roll the temporary freeze back to ACTIVE,
 * leaving the outgoing Shift usable rather than silently closing it.
 *
 * node --import ./test/harness/register.mjs tests/audit-fixes/fix-s396-custody-aggregate-final-rollback.mjs
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-custody-aggregate-s396-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { custodyService } = await import('../../src/main/services/CustodyService.ts')
const db = harnessClient()
const seed = makeSeeder(db)
let ok = 0, bad = 0
const eq = (label, got, want) => { if (got === want) { ok++; console.log(`  ✓ ${label}`) } else { bad++; console.log(`  ✗ ${label} — دریافت ${JSON.stringify(got)}، انتظار ${JSON.stringify(want)}`) } }

const manager = seed.user('مدیر S396')
const custodian = seed.user('مسئول S396')
await custodyService.setPin({ userId: manager, newPassword: 'Manager396!', currentPassword: '1111' })
await custodyService.setConfig({ config: { enabled: true }, managerUserId: manager, managerPassword: 'Manager396!' })
await custodyService.setPin({ userId: custodian, newPassword: 'Temp396!', managerUserId: manager, managerPassword: 'Manager396!', reason: 'راه‌اندازی آزمون rollback' })
await custodyService.setPin({ userId: custodian, currentPassword: 'Temp396!', newPassword: 'Custodian396!' })
const opening = await custodyService.open({ userId: custodian, password: 'Custodian396!', operationalTotal: 10_000_000 })
const discrepancyCountBeforeClose = Number(seed.one('SELECT COUNT(*) AS n FROM "CustodyDiscrepancyCase"')?.n ?? 0)

let rejectedWithoutCount = false
try { await custodyService.finalClose({ password: 'Custodian396!' }) } catch { rejectedWithoutCount = true }
eq('بستن نهایی بدون مجموع کور پذیرفته نیست', rejectedWithoutCount, true)

db.$harness.breakNext('CustodyAggregateBoundary', 'create')
let fault = ''
try { await custodyService.finalClose({ password: 'Custodian396!', operationalTotal: 10_000_000 }) } catch (error) { fault = error?.message ?? '' }
eq('خطای ثبت مدرک aggregate به فراخواننده برمی‌گردد', fault.includes('HARNESS-FAULT'), true)
const restored = await custodyService.status()
eq('پس از خطای close، وضعیت حضانت به ACTIVE برمی‌گردد', restored.state, 'ACTIVE')
eq('پس از خطای close، همان Shift همچنان فعال است', restored.activeShiftId, opening.shiftId)
eq('rollback، Shift را نیمه‌بسته باقی نمی‌گذارد', seed.one('SELECT closedAt FROM "Shift" WHERE id=?', opening.shiftId)?.closedAt, null)
eq('rollback مرز نهایی نیمه‌کاره ثبت نمی‌کند', Number(seed.one('SELECT COUNT(*) AS n FROM "CustodyAggregateBoundary" WHERE boundaryKind=?', 'FINAL_CLOSE')?.n ?? 0), 0)
eq('rollback پروندهٔ مغایرت نهایی نیمه‌کاره ثبت نمی‌کند', Number(seed.one('SELECT COUNT(*) AS n FROM "CustodyDiscrepancyCase" WHERE boundaryKind=?', 'FINAL_CLOSE')?.n ?? 0), 0)
eq('rollback شمار کل پرونده‌ها را دست‌نخورده می‌گذارد', Number(seed.one('SELECT COUNT(*) AS n FROM "CustodyDiscrepancyCase"')?.n ?? 0), discrepancyCountBeforeClose)

const retried = await custodyService.finalClose({ password: 'Custodian396!', operationalTotal: 10_000_000 })
eq('پس از rollback، تلاش دوباره با همان مسئول قابل انجام است', retried.state, 'NO_SESSION')
eq('تلاش دوباره دقیقاً یک مرز نهایی ثبت می‌کند', Number(seed.one('SELECT COUNT(*) AS n FROM "CustodyAggregateBoundary" WHERE boundaryKind=?', 'FINAL_CLOSE')?.n ?? 0), 1)
const finalBoundary = seed.one('SELECT previousBoundaryId, baselineSource, observedOperationalTotal, operationalExpectedTotal, newDifference, totalTheoreticalDifference, calculationVersion FROM "CustodyAggregateBoundary" WHERE boundaryKind=? ORDER BY id DESC LIMIT 1', 'FINAL_CLOSE')
eq('مرز نهایی به‌عنوان رویداد بعدی به مدرک افتتاحیه پیوند دارد', Number(finalBoundary?.previousBoundaryId) > 0, true)
eq('نسخهٔ محاسبه مرجع رسمی snapshot را مشخص می‌کند، نه مجموع زنجیره‌ای', finalBoundary?.calculationVersion, 'aggregate-v3-official-reference')
eq('مرجع رسمیِ snapshot نهایی از مبلغ افتتاحیه/شمارش پیشین مستقل است', Number(finalBoundary?.operationalExpectedTotal), 0)
eq('شمارش snapshot نهایی عیناً حفظ می‌شود', Number(finalBoundary?.observedOperationalTotal), 10_000_000)
eq('مغایرت فقط اختلاف همین snapshot با مرجع رسمی است', Number(finalBoundary?.newDifference), 10_000_000)
eq('جمع نظری هم فقط همین مرز مستقل را منعکس می‌کند', Number(finalBoundary?.totalTheoreticalDifference), 10_000_000)
eq('منشأ پیوند رکوردِ پیشین حفظ می‌شود بدون اینکه محاسبه را زنجیره‌ای کند', finalBoundary?.baselineSource, 'CHAINED')
eq('تلاش مجدد فقط یک پروندهٔ مستقل برای اختلاف همین snapshot می‌سازد', Number(seed.one('SELECT COUNT(*) AS n FROM "CustodyDiscrepancyCase" WHERE boundaryKind=?', 'FINAL_CLOSE')?.n ?? 0), 1)
eq('تلاش مجدد پرونده‌های مرز قبلی را تغییر نمی‌دهد', Number(seed.one('SELECT COUNT(*) AS n FROM "CustodyDiscrepancyCase"')?.n ?? 0), discrepancyCountBeforeClose + 1)

console.log(`\n${bad === 0 ? '✓' : '✗'} ${ok} بررسی موفق · ${bad} ناموفق`)
process.exitCode = bad ? 1 : 0
