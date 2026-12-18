// بارکد پاداش دکمه‌ی چاپ گواهی یا چاپ دوباره ندارد (بخش ۱۲-۴): زنده‌ی آن روی سند برگشت/تعویض چاپ می‌شود،
// و جانشین‌های زنجیره‌ای هم همین‌طور. این تست فیلتر دو پنل را قفل می‌کند.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const panel = readFileSync('src/renderer/src/components/returns/ReturnCreditHandoffActions.tsx', 'utf8')
const mgmt = readFileSync('src/renderer/src/pages/CreditManagement.tsx', 'utf8')

assert.ok(/credit\.source !== 'REWARD' &&/.test(panel), 'پنل برگشت/تعویض REWARD را رد کند')
assert.ok(/credit\.source !== 'REWARD' && credit\.status === 'DRAFT'/.test(mgmt), 'مدیریت اعتبار REWARD را رد کند')
assert.ok(/source\?: string \| null/.test(panel), 'نوع HandoffCredit فیلد source داشته باشد')

console.log('reward-no-handoff-button: PASS')
