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
assert.match(page, /این برگشت باعث می‌شود خریدِ پاداش‌دهنده دیگر به حد لازم نرسد/, 'علت باطل‌شدن پاداش به زبان ساده گفته می‌شود')
assert.match(page, /rewardClawbackCash:\s*rewardPreview/, 'نقد تفاوت x در ارسال ثبت است')
assert.match(page, /rewardClawbackCard:\s*rewardPreview/, 'کارت تفاوت x در ارسال ثبت است')
assert.match(page, /data-testid="return-reward-clawback-result"/, 'بعد از ثبت، دلیل و مبلغ خالص بازپرداخت به فروشنده نمایش داده می‌شود')
assert.match(page, /setRewardCashPay\(''\)/, 'فرم بعد از ثبت پاک می‌شود')
assert.match(page, /returnMoneyShareFromPreview\(returnPreview\)/, 'سقف انتخاب تسویه از سهم وجه واقعی پیش‌نمایش منبع‌دار می‌آید')
assert.match(page, /returnTotal=\{returnSettlementMoneyShare\}/, 'SmartSettlementPanel مبلغ خالص وجه را می‌گیرد، نه ارزش ناخالص برگشت')
assert.match(page, /placeholder=\{returnSettlementMoneyShare == null \? undefined : groupThousands\(String\(returnSettlementMoneyShare\)\)\}/, 'placeholder مبلغ قابل‌تسویه با پول را نشان می‌دهد')
assert.match(page, /data-testid="exchange-reward-clawback-box"/, 'تعویض مقدار x را به فروشنده نشان می‌دهد')
assert.match(page, /expectedRewardClawback:\s*Number\(exFundingPreview/, 'تعویض x را با مقدار preview قفل می‌کند')
assert.match(page, /rewardClawbackCash:\s*exRewardCashPay/, 'دریافت مستقیم نقدی x در تعویض ارسال می‌شود')
assert.match(page, /rewardClawbackCard:\s*exRewardCardPay/, 'دریافت مستقیم کارتی x در تعویض ارسال می‌شود')
assert.match(page, /const exchangeRewardOwed = exSettlementDiff < 0[\s\S]{0,180}rewardSettlement\?\.customerOwes/, 'اعتبارسنجی ثبت از مبلغ خالص بدهی preview استفاده می‌کند، شامل تهاتر اعتبار منبع‌دار')
assert.doesNotMatch(page, /exchangeRewardX - exchangeRewardGross/, 'اعتبارسنجی UI نباید فقط وجه نقد را از clawback کم کند')
assert.match(page, /بازپرداختِ برآوردی:/, 'مبلغ کسرشده و بازپرداخت برآوردی به زبان ساده نمایش داده می‌شود')
assert.match(page, /ماندهٔ خرج‌نشدهٔ پاداش[\s\S]{0,120}دیگر قابل استفاده نیست/, 'سوختن ماندهٔ استفاده‌نشده توضیح داده می‌شود')
assert.match(svc, /allowClawback:\s*true,[\s\S]{0,100}settlement:\s*rewardClawbackSettlement/, 'تعویض فقط با settlement محاسبه‌شده گارد را باز می‌کند')
console.log('reward-clawback return/exchange UI wiring OK')
