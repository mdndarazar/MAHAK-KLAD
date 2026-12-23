// Seller-facing disclosure must explain clawback in plain language and distinguish cash actually received.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const source = readFileSync('src/renderer/src/pages/SalesReturn.tsx', 'utf8')
assert.match(source, /از بازپرداختِ این برگشت، .* بابت پاداشی که قبلاً خرج شده کم شد/)
assert.match(source, /بازپرداختِ برآوردی: .* مبلغ پاداشِ خرج‌شده/)
assert.match(source, /ماندهٔ خرج‌نشدهٔ پاداش.*دیگر قابل استفاده نیست/)
assert.match(source, /فقط تفاوتِ .* را نقد یا با کارت بپردازد/)
assert.match(source, /مشتری .* ریال از پاداش خرج کرده است/)
assert.match(source, /پرداخت جداگانه لازم نیست/)
assert.match(source, /retResult\.rewardClawback\.netRefund/)
assert.doesNotMatch(source, /بارکد پاداشی که .* به‌صورت بارکد جانشین صادر می‌شود/)
console.log('plain-language reward clawback disclosure: PASS')
