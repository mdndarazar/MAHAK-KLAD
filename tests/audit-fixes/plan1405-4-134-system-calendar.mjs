/**
 * ۴-۱۳۴ — تاریخ در نمایش‌ها با تقویم و قالب خود برنامه («۱۴۰۵/۰۹/۰۶ ساعت ۱۴:۳۰»)، نه تقویم ویندوز.
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-134-system-calendar.mjs
 *
 * داستان A2 ابزار سال: ۱۲ جا (BridgeDiagnosticsModal ۲، CustodyAdminChip ۵، CashClose ۳،
 * CreditManagement ۱، Settings ۱) با `new Date(…).toLocaleString('fa-IR')` تاریخ نشان می‌دادند؛
 * تقویم سیستم از ۲۱۲۴/۰۳/۲۰ تا ۲۱۲۵/۰۳/۲۰ یک روز با تقویم برنامه فرق دارد (۱۵۰۲/۱۲/۳۰ را
 * ۱۵۰۳/۰۱/۰۱ می‌داند). این آزمون ساختاری می‌سنجد هیچ‌جا آن الگو نمانده و پنج فایل داستان
 * از تابع‌های تاریخ خود برنامه استفاده می‌کنند. اعدادِ جداکنندهٔ هزارگان با `toLocaleString`
 * همان‌اند (الگو شامل `new Date` است). یافتهٔ `SYSTEM_CALENDAR_DIFF` در ابزار سال می‌ماند،
 * چون دربارهٔ خود تقویم سیستم (ICU) است، نه نمایش‌های برنامه.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

let ok = 0
let bad = 0
const check = (label, cond, detail = '') => {
  if (cond) { ok++; console.log(`  ✓ ${label}`) } else { bad++; console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`) }
}

const walk = (dir) => {
  const out = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...walk(p))
    else if (/\.(ts|tsx)$/.test(name)) out.push(p)
  }
  return out
}

console.log('\n۴-۱۳۴ — تقویم خود برنامه در همهٔ نمایش‌های تاریخ')

// ۱) هیچ `new Date(…).toLocaleString('fa-IR…')` در کل src/renderer (همان الگوی ابزار سال)
const DATE_SPOT = /new Date\([^)]*\)\.toLocaleString\('fa-IR(?:-u-ca-persian)?'\)/g
const files = walk(join(ROOT, 'src', 'renderer'))
const spots = []
for (const f of files) {
  const hits = readFileSync(f, 'utf8').match(DATE_SPOT)
  if (hits) spots.push([f.slice(ROOT.length + 1), hits.length])
}
check('هیچ نمایشِ تاریخ با toLocaleString(’fa-IR‘) در renderer نمانده', spots.length === 0, JSON.stringify(spots))

// ۲) پنج فایل داستان A2: نه «toLocale»، و از تابع‌های تاریخ خود برنامه
const STORY = [
  'src/renderer/src/components/BridgeDiagnosticsModal.tsx',
  'src/renderer/src/components/CustodyAdminChip.tsx',
  'src/renderer/src/pages/CashClose.tsx',
  'src/renderer/src/pages/CreditManagement.tsx',
  'src/renderer/src/pages/Settings.tsx'
]
for (const rel of STORY) {
  const text = readFileSync(join(ROOT, rel), 'utf8')
  check(`${rel.split('/').pop()}: بدون toLocale`, !/toLocale/.test(text))
  check(`${rel.split('/').pop()}: از توابع تاریخ برنامه (@shared/jalali)`, /from '@shared\/jalali'/.test(text))
}

console.log(`\nنتیجه: ${ok} PASS · ${bad} FAIL`)
if (bad) process.exit(1)
