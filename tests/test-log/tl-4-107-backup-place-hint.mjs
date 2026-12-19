/**
 * دفتر آزمون ۴-۱۰۷ — یادآوری جای بکاپ خودکار: تا وقتی مسیر بکاپ خودکار همان
 * پوشهٔ داخلی برنامه است (یا فلش جدا شده و به همان پوشه برگشتهایم؛ پرچم
 * fallback از بازبینی دو کلاد)، یک خط زردِ فقط‌آگاهی در «بکاپ خودکار»:
 * «بکاپ روی همان دیسکِ برنامه است؛ برای امنیت، پوشه‌ای روی فلش یا دیسک دیگر انتخاب کنید.»
 *
 * TZ=Asia/Tehran node --import ./test/harness/register.mjs tests/test-log/tl-4-107-backup-place-hint.mjs
 */
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../../src/renderer/src/pages/Settings.tsx', import.meta.url), 'utf8')

let ok = 0
let bad = 0
const eq = (label, got, want) => {
  if (got === want) { ok++; console.log(`  ✓ ${label}`) }
  else { bad++; console.log(`  ✗ ${label} — دریافت ${JSON.stringify(got)}، انتظار ${JSON.stringify(want)}`) }
}

console.log('۱) خط زرد در بخش «بکاپ خودکار»')
eq('نظر دفتر آزمون ۴-۱۰۷ روی خط هست', src.includes('دفتر آزمون ۴-۱۰۷'), true)
eq(
  'متن دقیق خواستهٔ مالک',
  src.includes('بکاپ روی همان دیسکِ برنامه است؛ برای امنیت، پوشه‌ای روی فلش یا دیسک دیگر انتخاب کنید.'),
  true
)

console.log('۲) شرط نمایش: مسیر خالی ⇐ خط زرد؛ مسیر دلخواه ⇐ بی خط (و پرچم fallback)')
eq(
  'شرط، هم مسیر داخلی خالی و هم پرچم fallback را می‌خواند',
  /!\s*backupCfg\?\.autoDir\s*\|\|\s*backupCfg\?\.fallback/.test(src),
  true
)

console.log('۳) فقط آگاهی — بی توقف و بی رمز تازه')
const hintAt = src.indexOf('بکاپ روی همان دیسکِ برنامه است')
const hintBlock = src.slice(src.lastIndexOf('{/* دفتر آزمون ۴-۱۰۷', hintAt), src.indexOf('</div>', hintAt))
eq('دکمه یا درخواست رمز در خط نیست', /<button|PasswordField|call\(/.test(hintBlock), false)

console.log(`\n${bad === 0 ? '✓' : '✗'} ${ok} بررسی موفق · ${bad} ناموفق`)
if (bad) process.exit(1)
