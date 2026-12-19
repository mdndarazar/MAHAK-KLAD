// اتصال رابط تسویه‌ی پاداش در برگشت (بخش ۹-۱ و P9): کانال پیش‌نمایش، هندلر با گیت پنل،
// کادر تفاوت x و فیلدهای ارسال `rewardClawbackCash/Card` در صفحه‌ی برگشت.
// این آزمون اتصال کد را می‌سنجد؛ رندر مرورگری نیست.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-clawback-ui-wiring.unit.ts
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const ipc = readFileSync('src/shared/ipc.ts', 'utf8')
const main = readFileSync('src/main/ipc/index.ts', 'utf8')
const page = readFileSync('src/renderer/src/pages/SalesReturn.tsx', 'utf8')
const svc = readFileSync('src/main/services/SalesService.ts', 'utf8')

assert.match(ipc, /saleReturnRewardPreview:\s*'sale:return:reward-preview'/, 'کانال پیش‌نمایش در IPC')
assert.match(main, /handle\(IPC\.saleReturnRewardPreview[\s\S]{0,200}assertPanelUnlocked\(PANEL_KEYS\.salesReturn/, 'هندلر با گیت پنل برگشت')
assert.match(main, /previewRewardReturnClawback\(/, 'هندلر به سرویس فقط‌خواندنی وصل است')
assert.match(svc, /async previewRewardReturnClawback\(/, 'متد سرویس فقط‌خواندنی')
assert.match(page, /CH\.saleReturnRewardPreview/, 'صفحه از کانال پیش‌نمایش می‌خواند')
assert.match(page, /data-testid="reward-clawback-box"/, 'کادر تسویه‌ی پاداش نمایش داده می‌شود')
assert.match(page, /rewardClawbackCash:\s*rewardPreview/, 'نقد تفاوت x در ارسال ثبت است')
assert.match(page, /rewardClawbackCard:\s*rewardPreview/, 'کارت تفاوت x در ارسال ثبت است')
assert.match(page, /setRewardCashPay\(''\)/, 'فرم بعد از ثبت پاک می‌شود')
console.log('reward-clawback UI wiring OK')
