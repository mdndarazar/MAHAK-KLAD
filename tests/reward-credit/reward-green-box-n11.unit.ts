// دفتر آزمون N11 (بخش ۱۵-۴): کادر سبز پس از برگشت (پنل «برگشت از فروش فاکتور … ثبت شد»)
// مبنای نمایش را تغییر نمی‌دهد: متن بلوک کادر سبز در SalesReturn.tsx با قبل از اولین کامیت پاداش یکی است.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-green-box-n11.unit.ts
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

const FILE = 'src/renderer/src/pages/SalesReturn.tsx'
// والد اولین کامیت پاداش (1f4a4f9): قبل از هر تغییر پاداش
const BASE = '29a2eda9a925c742b8dd5e332ecea8c1fa12ebee'
const GREEN_OPEN = '<div className="bg-emerald-50 border-2 border-emerald-400 rounded p-2 flex flex-wrap items-center gap-3">'

function greenBlock(text: string): string {
  const start = text.indexOf('{retResult && (')
  assert.ok(start >= 0, 'کادر سبز پیدا شد')
  const open = text.indexOf(GREEN_OPEN, start)
  assert.ok(open >= 0, 'کادر سبز پیدا شد (کلاس‌ها)')
  // پایان بلوک: اولین `)}` بعد از شروع کادر سبز که هم‌سطح `{retResult && (` است
  const end = text.indexOf('\n      )}', open)
  assert.ok(end > open, 'پایان کادر سبز پیدا شد')
  return text.slice(open, end)
}

const current = greenBlock(execFileSync('cat', [FILE], { encoding: 'utf8' }))
const base = greenBlock(execFileSync('git', ['show', `${BASE}:${FILE}`], { encoding: 'utf8' }))
assert.equal(current, base, 'N11: متن کادر سبز با پایه یکی است (مبنا تغییر نکرده)')
assert.ok(!/reward|clawback/i.test(current), 'N11: کادر سبز به پاداش وصل نشده')

console.log('N11 green box OK')
