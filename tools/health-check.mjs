#!/usr/bin/env node
// health-check.mjs — معاینهٔ صبحگاهیِ میز کار (ابزارِ توسعه؛ هیچ تأثیری روی محصول ندارد)
//
// مصرف:  node tools/health-check.mjs
// پیامها:
//   ✅ همگام                      → HEAD = آخرین نسخهٔ گیتهاب؛ شروع کن.
//   🔧 نیاز به وصلشدن             → اشارهگر عقبتر بود؛ خودکار به آخرین نسخه وصل شد (فایلها دستنخورده).
//   ⚠️ تفاوتِ کاریِ ثبتنشده        → فایل/کامیتِ بدون push داریم؛ فقط گزارش میدهد، دست نمیزند.
//
// قواعدِ ایمنی (طراحیشده اینطوری است، قابلِ بحث نیست):
//   • هرگز فایلی را حذف/بازنویسی نمیکند — reset فقط اشارهگرِ git را جابهجا میکند.
//   • هرگز push نمیکند و هرگز چیزی را به گیتهاب نمیفرستند.
//   • ترمیمِ خودکار «فقط وقتی» که HEAD صرفاً عقبتر از گیتهاب باشد (ahead = 0).
//     اگر کامیتِ محلیِ push نشده داشته باشیم (diverged/ahead) ⇒ فقط هشدار.
//
// خروجیِ exit: 0 = سالم/وصلشده · 1 = هشدار · 2 = خطای git

import { execFileSync } from 'node:child_process'

// چیزهایی که «تفاوت کاری» حساب نمیشوند (هر روز تازه میشوند یا جزء کارِ اصلی نیستند)
const EXCLUDE_PREFIXES = ['reports/']
const EXCLUDE_EXACT = ['docs/C-TOPIC-NOTES.md']

// فقط newlineهای انتهایی پاک میشوند — نه فاصلهٔ ابتدای خطِ اول
// (trim کامل، فاصلهٔ « M» در porcelain را میخورد و فایلها را از فهرست استثنا میانداخت)
const git = (args) =>
  execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).replace(
    /\s+$/,
    '',
  )

function main() {
  // ۰) کجاییم؟
  let branch
  try {
    branch = git(['rev-parse', '--abbrev-ref', 'HEAD'])
  } catch {
    console.log('⚠️ git جواب نمیدهد — این پوشه یک مخزنِ git نیست؟')
    return 2
  }
  if (branch === 'HEAD') {
    console.log('⚠️ حالتِ detached — اول شاخه را وصل کن: git switch arena/f47fc824-mahak-klad')
    return 1
  }

  // ۱) تازهکردنِ دانش از گیتهاب
  try {
    git(['fetch', 'origin', branch])
  } catch (e) {
    console.log('⚠️ fetch از گیتهاب شکست خورد (اینترنت/remote؟) — ' + String(e.message).split('\n')[0])
    return 2
  }

  const originRef = `origin/${branch}`
  const originTip = git(['rev-parse', '--short', originRef])
  const localTip = git(['rev-parse', '--short', 'HEAD'])
  const behind = Number(git(['rev-list', '--count', `HEAD..${originRef}`]))
  const ahead = Number(git(['rev-list', '--count', `${originRef}..HEAD`]))

  const notes = [] // پیامهای ⚠️
  let fixed = false

  // ۲) اشارهگر: فقط-عقبتر ⇒ وصلِ امن (بدون دستزدن به هیچ فایلی)
  if (behind > 0 && ahead === 0) {
    git(['reset', '--mixed', originRef])
    fixed = true
  } else if (ahead > 0) {
    notes.push(
      `⚠️ ${ahead} کامیتِ محلی هنوز push نشده است (${localTip} جلوتر از ${originTip}).`,
      '   → خودت push کن؛ اسکریپت در این حالت هرگز دست نمیزند.',
    )
  }

  // ۳) تفاوتهای کاریِ ثبتنشده (شاملِ فایلهای تازه/untracked)
  const status = git(['-c', 'core.quotepath=false', 'status', '--porcelain'])
  const dirty = status
    .split('\n')
    .map((l) => l.trimEnd())
    .filter(Boolean)
    .filter((line) => {
      const path = line.slice(3)
      if (EXCLUDE_EXACT.includes(path)) return false
      return !EXCLUDE_PREFIXES.some((p) => path.startsWith(p))
    })
  if (dirty.length > 0) {
    notes.push(`⚠️ تفاوتِ کاریِ ثبتنشده (${dirty.length} مورد):`)
    for (const line of dirty.slice(0, 20)) notes.push('   ' + line)
    if (dirty.length > 20) notes.push(`   ... و ${dirty.length - 20} موردِ دیگر`)
    notes.push('   → تصمیم با من است: کامیت/پوش یا بررسی. اسکریپت چیزی تغییر نداد.')
  }

  // ۴) گزارش
  if (fixed) console.log(`🔧 نیاز به وصلشدن: HEAD ${localTip} عقب بود ← به ${originTip} وصل شد (فایلها دستنخورده).`)
  for (const n of notes) console.log(n)
  if (notes.length === 0) {
    console.log(`✅ همگام — HEAD = ${originRef} = ${originTip}`)
  } else if (!fixed) {
    console.log(`( HEAD=${localTip} · origin=${originTip} · عقب=${behind} · جلو=${ahead} )`)
  }
  return notes.length > 0 ? 1 : 0
}

process.exit(main())
