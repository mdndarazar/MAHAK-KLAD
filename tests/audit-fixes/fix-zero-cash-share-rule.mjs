/*
 * قاعدهٔ «سهم نقدی صفر» (طرح بارکد/بازپرداخت، دستور مالک):
 * وقتی پول نقدی/کارتی واقعیِ باقی‌مانده‌ی فاکتور (در کل زنجیره) صفر است،
 * «نقدی»، «کارتخان» و «کارت‌به‌کارت مدیر» خاموش‌اند؛ «بارکد اعتباری» و
 * «بدون بازپرداخت» می‌مانند. فقط نمایش است؛ محاسبهٔ مالی سرور دست‌نخورده است.
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/fix-zero-cash-share-rule.mjs
 */
import { readFileSync } from 'node:fs'
import { guideReturn, guideExchange, hasZeroCashShare, ZERO_CASH_SHARE_REASON } from '../../src/shared/returnGuidance.ts'

let pass = 0
let fail = 0
const check = (label, ok) => {
  if (ok) { pass++; console.log(`  ✓ ${label}`) } else { fail++; console.log(`  ✗ ${label}`) }
}
const eq = (label, got, want) => check(label, JSON.stringify(got) === JSON.stringify(want))

const profile = (kind, cashLikeRefundableNow, remainingDebt = 0, redemptions = 0, isExchangeDoc = false) => ({
  kind,
  cashLikeReceived: cashLikeRefundableNow,
  cashLikeRefundableNow,
  remainingDebt,
  creditRedemptions: Array.from({ length: redemptions }, (_, i) => ({ creditId: i + 1, code: '****', amount: 1, creditStatus: 'USED' })),
  isExchangeDoc,
  sourceReceiptNo: isExchangeDoc ? 1 : null
})
const states = (g) => Object.fromEntries(Object.entries(g.methods).map(([k, v]) => [k, v.state]))
const cashLikeBlocked = (g) => ['CASH', 'CARD', 'CARD_TO_CARD'].every((k) => g.methods[k].state === 'BLOCKED')
const keepsNoneAndBarcode = (g) => g.methods.NONE.state !== 'BLOCKED' && g.methods.STORE_CREDIT.state !== 'BLOCKED'

console.log('الف) تشخیص سهم نقدی صفر')
check('پروفایل خالی: سهم صفر تشخیص داده نمی‌شود', hasZeroCashShare(null) === false)
check('سهم نقدی ۰: صفر است', hasZeroCashShare(profile('STORE_CREDIT_FUNDED', 0, 0, 1)) === true)
check('سهم نقدی ۵۰۰٬۰۰۰: صفر نیست', hasZeroCashShare(profile('MIXED', 500_000, 500_000)) === false)

console.log('ب) فاکتور فقط بارکدی (سهم نقدی صفر، بدون بدهی)')
const gBarcode = guideReturn({ profile: profile('STORE_CREDIT_FUNDED', 0, 0, 1), isFullReturn: true })
check('نقد/کارت/کارت‌به‌کارت خاموش', cashLikeBlocked(gBarcode))
check('بارکد اعتباری روشن می‌ماند', gBarcode.methods.STORE_CREDIT.state !== 'BLOCKED')
check('«بدون بازپرداخت» روشن می‌ماند', gBarcode.methods.NONE.state !== 'BLOCKED')
eq('پیشنهاد سیستم بارکد است', gBarcode.recommended, 'STORE_CREDIT')
eq('فقط یک گزینه ستاره دارد', Object.values(gBarcode.methods).filter((m) => m.state === 'RECOMMENDED').length, 1)
check('علت خاموشی متن صریح دارد', gBarcode.methods.CASH.reason === ZERO_CASH_SHARE_REASON)
check('اعلان سهم نقدی صفر دارد', gBarcode.notices.some((n) => n.code === 'ZERO_CASH_SHARE'))

console.log('پ) نسیه محض (سهم نقدی صفر، بدهی باقی)')
const gDebt = guideReturn({ profile: profile('CREDIT_ONLY', 0, 1_000_000), isFullReturn: false })
check('نقد/کارت/کارت‌به‌کارت خاموش (حتی برای مدیر)', cashLikeBlocked(gDebt))
check('بارکد با بدهی باقی خاموش می‌ماند (قاعدهٔ قبلی)', gDebt.methods.STORE_CREDIT.state === 'BLOCKED')
eq('پیشنهاد بدون بازپرداخت است', gDebt.recommended, 'NONE')

console.log('ت) چک در جریان (در پروفایل: نسیه، سهم نقدی صفر)')
const gCheque = guideReturn({ profile: profile('CREDIT_ONLY', 0, 2_000_000), isFullReturn: true })
check('نقد و کارت‌به‌کارت خاموش', cashLikeBlocked(gCheque))
eq('پیشنهاد بدون بازپرداخت', gCheque.recommended, 'NONE')

console.log('ث) کنترل: پول واقعی باقی است، رفتار قبلی حفظ شود')
const gMixed = guideReturn({ profile: profile('MIXED', 500_000, 500_000), isFullReturn: false })
eq('ترکیبی نقد+نسیه: نقد روشن', gMixed.methods.CASH.state, 'ALLOWED')
eq('ترکیبی نقد+نسیه: کارت‌به‌کارت روشن', gMixed.methods.CARD_TO_CARD.state, 'ALLOWED')
check('ترکیبی نقد+نسیه: اعلان سهم صفر ندارد', !gMixed.notices.some((n) => n.code === 'ZERO_CASH_SHARE'))
const gPaid = guideReturn({ profile: profile('PAID_CASHLIKE', 1_000_000), isFullReturn: true })
eq('پرداخت نقدی کامل: نقد روشن', gPaid.methods.CASH.state, 'ALLOWED')
const gCashBarcode = guideReturn({ profile: profile('STORE_CREDIT_FUNDED', 500_000, 0, 1), isFullReturn: true })
eq('بارکد + نقد باقی: نقد روشن', gCashBarcode.methods.CASH.state, 'ALLOWED')
eq('بارکد + نقد باقی: کارت‌به‌کارت پیشنهادی بماند', gCashBarcode.recommended, 'CARD_TO_CARD')
const gNull = guideReturn({ profile: null, isFullReturn: true })
check('بدون پروفایل: رفتار قبلی (نقد MANAGER_ONLY یا NONE)', gNull.methods.CASH.state !== 'BLOCKED')

console.log('ج) زنجیره: مرحلهٔ بعد که سهم نقدی آن صفر شده')
const gExchangeDoc = guideReturn({ profile: profile('EXCHANGE_DOC', 0, 0, 0, true), isFullReturn: true })
check('تعویض با سهم نقدی صفر: نقد/کارت/کارت‌به‌کارت خاموش', cashLikeBlocked(gExchangeDoc))
check('تعویض با سهم نقدی صفر: بارکد و بدون بازپرداخت روشن', keepsNoneAndBarcode(gExchangeDoc))
const gExchangeDocCash = guideReturn({ profile: profile('EXCHANGE_DOC', 300_000, 0, 0, true), isFullReturn: true })
eq('تعویض با نقد باقی: نقد روشن', gExchangeDocCash.methods.CASH.state, 'ALLOWED')

console.log('چ) تعویض کالا: مابه‌التفاوت منفی')
const exZero = guideExchange({ profile: profile('STORE_CREDIT_FUNDED', 0, 0, 1), diff: -200_000 })
eq('مابه‌التفاوت منفی بارکدی: نقد BLOCKED', exZero.options.CASH.state, 'BLOCKED')
eq('مابه‌التفاوت منفی بارکدی: کارت‌به‌کارت BLOCKED', exZero.options.CARD_TO_CARD.state, 'BLOCKED')
eq('مابه‌التفاوت منفی بارکدی: بارکد پیشنهاد می‌شود', exZero.recommended, 'STORE_CREDIT')
eq('مابه‌التفاوت منفی بارکدی: کاهش بدهی روشن', exZero.options.DEBT_CUT.state, 'ALLOWED')
const exCash = guideExchange({ profile: profile('PAID_CASHLIKE', 1_000_000), diff: -200_000 })
eq('مابه‌التفاوت منفی نقدی: نقد روشن', exCash.options.CASH.state, 'ALLOWED')
const exNoProfile = guideExchange({ profile: null, diff: -200_000 })
eq('مابه‌التفاوت منفی بدون پروفایل: رفتار قبلی', exNoProfile.options.CASH.state, 'ALLOWED')

console.log('ح) ثبات متن و منطق')
check('متن خطای سهم صفر فارسی و قابل فهم است', /بارکد اعتباری/.test(ZERO_CASH_SHARE_REASON))
const src = readFileSync('src/shared/returnGuidance.ts', 'utf8')
check('بدون دسترسی به دیتابیس در فایل shared', !/prisma|sqlite/i.test(src))
check('بدون reduce حسابی روی مبالغ', !/\.reduce\s*\(/.test(src))

console.log(`\nنتیجه: ${pass} قبول، ${fail} رد`)
process.exit(fail ? 1 : 0)
