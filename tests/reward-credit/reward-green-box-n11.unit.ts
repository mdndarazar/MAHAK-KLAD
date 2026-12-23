// N11: کادر برگشت پس از ثبت، مبلغ نهایی و دلیل netting پاداش را به فروشنده نشان می‌دهد.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-green-box-n11.unit.ts
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const FILE = 'src/renderer/src/pages/SalesReturn.tsx'
// در checkoutهای shallow این آزمون اتصال پیام راهنما را مستقیم قفل می‌کند.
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

const current = greenBlock(readFileSync(FILE, 'utf8'))
assert.match(current, /data-testid="return-reward-clawback-result"/, 'N11: نتیجهٔ ثبت‌شده دلیل و مبلغ x را نشان می‌دهد')
assert.match(current, /از \{money\(retResult\.rewardClawback\.gross\)\} ریال، \{money\(retResult\.rewardClawback\.netRefund\)\} ریال به مشتری برمی‌گردد/, 'N11: مبلغ دریافتی مشتری با زبان روشن نمایش داده می‌شود')

console.log('N11 green box OK')
