// بارکد پاداش گواهی جدا دارد (تصمیم مالک): چاپ نخست، چاپ دوباره با دلیل و ثبت تحویل مثل برگشت/تعویض.
// این تست قفل می‌کند که فیلترهای پنل و مدیریت اعتبار پاداش را رد نکنند و مسیر فروشنده با دلیل باز بماند.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const panel = readFileSync('src/renderer/src/components/returns/ReturnCreditHandoffActions.tsx', 'utf8')
const pos = readFileSync('src/renderer/src/pages/Pos.tsx', 'utf8')
const mgmt = readFileSync('src/renderer/src/pages/CreditManagement.tsx', 'utf8')
const ipc = readFileSync('src/main/ipc/index.ts', 'utf8')
const seller = readFileSync('src/main/services/storeCreditSellerReprint.ts', 'utf8')

assert.ok(/credit\.source === 'REWARD'\)/.test(panel), 'پنل: بارکد پاداش در فهرست تحویل باشد')
assert.ok(/last\.rewardCredit && \(/.test(pos) && /<ReturnCreditHandoffActions credits=\{\[\{ \.\.\.last\.rewardCredit \}\]\} \/>/.test(pos),
  'POS: پس از ثبت فروش، گواهی/تحویل پاداش در پنل قابل دسترسی باشد')
assert.ok(/گواهی جداگانه و خارج از رسید فروش/.test(pos), 'POS: به‌اشتباه ادعا نکند پاداش روی رسید فروش چاپ شده است')
assert.equal(/credit\.source !== 'REWARD'/.test(panel), false, 'پنل: فیلتر REWARD حذف شده باشد')
assert.ok(/credit\.source === 'REWARD' && \(credit\.status === 'ACTIVE'/.test(mgmt), 'مدیریت اعتبار: بارکد پاداش در فهرست باشد')
assert.equal(/credit\.source !== 'REWARD'/.test(mgmt), false)
assert.ok(/source\?: string \| null/.test(panel), 'نوع HandoffCredit فیلد source داشته باشد')

// چاپ دوباره‌ی فروشنده برای پاداش: رد نشود و بررسی دلیل همچنان اجرا شود
assert.equal(/بارکد پاداش چاپ مجدد فروشنده ندارد/.test(ipc), false, 'IPC: رد پاداش حذف شده باشد')
assert.ok(/assertCreditDeliveryGate\('چاپ دوباره/.test(ipc), 'IPC: چاپ دوباره از گیت گواهی عبور کند')
assert.ok(/source: true, returnId: true, exchangeInvoiceId: true/.test(seller), 'رزرو: source خوانده شود')
assert.ok(/const isReward = String\(credit\?\.source \?\? ''\) === 'REWARD'/.test(seller), 'رزرو: پاداش پذیرفته شود')

console.log('reward-no-handoff-button: PASS')
