/**
 * Handover v2 safety contract:
 * - pending handover keeps the outgoing authenticated custodian as the writer;
 * - an intervening cash writer is included in the receiver's fresh watermark;
 * - aggregate contract: a non-zero recount continues neutrally — the reason is
 *   recorded when given but is mandatory only for legacy watermarks.
 *
 * node --import ./test/harness/register.mjs tests/audit-fixes/fix-s363-pending-handover-recount.mjs
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-handover-recount-s363-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { custodyService } = await import('../../src/main/services/CustodyService.ts')
const { cashMovementService } = await import('../../src/main/services/CashMovementService.ts')
const { CashMovementType } = await import('@shared/enums')

const db = harnessClient()
const seed = makeSeeder(db)
let ok = 0
let bad = 0
const eq = (label, got, want) => {
  if (got === want) { ok++; console.log(`  ✓ ${label}`) }
  else { bad++; console.log(`  ✗ ${label} — دریافت ${JSON.stringify(got)}، انتظار ${JSON.stringify(want)}`) }
}
const rejects = async (label, code, work) => {
  try { await work(); eq(label, true, false) }
  catch (error) { eq(label, error?.code, code) }
}

const manager = seed.user('مدیر S363')
const giver = seed.user('تحویل‌دهنده S363')
const receiver = seed.user('تحویل‌گیرنده S363')
await custodyService.setPin({ userId: manager, newPassword: 'مدیر123!', currentPassword: '1111' })
await custodyService.setConfig({ config: { enabled: true }, managerUserId: manager, managerPassword: 'مدیر123!' })
for (const [id, temporary, permanent] of [[giver, 'Giver363!', 'Giver3634!'], [receiver, 'Recv363!', 'Recv3634!']]) {
  await custodyService.setPin({ userId: id, newPassword: temporary, managerUserId: manager, managerPassword: 'مدیر123!', reason: 'راه‌اندازی آزمون شمارش' })
  await custodyService.setPin({ userId: id, currentPassword: temporary, newPassword: permanent })
}
const opened = await custodyService.open({ userId: giver, password: 'Giver3634!', countedCash: 0, operationalTotal: 0 })
const handover = await custodyService.handoverStart({ password: 'Giver3634!', countedCash: 0, operationalTotal: 0, toUserId: receiver, idempotencyKey: 's363-handover' })
eq('تحویل وارد وضعیت pending شد', handover.state, 'HANDOVER_PENDING')

const fence = await custodyService.actorForFinancialOperation()
eq('pending همچنان fence مسئول قبلی را می‌دهد', fence?.expectedActorUserId, giver)
eq('pending همان نشست خروجی را نگه می‌دارد', fence?.expectedShiftId, opened.shiftId)
await cashMovementService.add({ type: CashMovementType.DEPOSIT, amount: 100, description: 'فروش/گردش هنگام انتظار تحویل', userId: giver, custodyFence: fence })
eq('گردش مالی در انتظار تحویل روی نشست خروجی ثبت شد', seed.one('SELECT shiftId FROM "CashMovement" ORDER BY id DESC LIMIT 1')?.shiftId, opened.shiftId)

// نویسندهٔ نقدیِ در جریان (فروش POS) باید در بازپرداختِ تازهٔ گیرنده لحاظ شود.
const { salesService, attachVerifiedCustodySaleOperator } = await import('../../src/main/services/SalesService.ts')
const prod363 = seed.product('کالای فروش S363')
const variant363 = seed.variant(prod363, 'M')
db.$harness.db.prepare('UPDATE "ProductVariant" SET stock = 10, salePrice = 100 WHERE id = ?').run(variant363)
const cashMethod363 = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقد', kind: 'CASH' })
await salesService.create(attachVerifiedCustodySaleOperator({
  userId: giver, shiftId: opened.shiftId, custodyFence: fence,
  lines: [{ variantId: variant363, qty: 1, unitPrice: 100, discount: 0, tax: 0 }],
  payments: [{ methodId: cashMethod363, amount: 100, destination: 'CASH' }]
}, { custodyShiftId: opened.shiftId, custodianUserId: giver, operatorKind: 'OPERATOR_PIN', operatorUserId: giver, authMethod: 'CUSTODY_PIN' }))

// قاعدهٔ مصوبِ فعلی: در حالتِ aggregate، مغایرتِ شمارشِ گیرنده بدونِ دلیلِ اجباری
// بیوقفه و بیطرفانه ادامه می‌یابد (دلیل فقط برایِ واترمارکهای قدیمی الزامی است).
const accepted = await custodyService.handoverAccept({ handoverId: handover.id, password: 'Recv3634!', countedCash: 0, operationalTotal: 0 })
eq('پذیرش با مغایرت بدون دلیل، بیوقفه انجام می‌شود', accepted.state, 'ACTIVE')
eq('پس از پذیرش، صندوق به حالت فعال برمی‌گردد', (await custodyService.status()).state, 'ACTIVE')
eq('پذیرش مسئول را به گیرنده منتقل می‌کند', (await custodyService.status()).custodian?.id, receiver)
eq('سند شمارش مغایرت در سابقه append-only ثبت می‌شود', seed.one('SELECT kind FROM "CustodyCount" WHERE handoverId=? ORDER BY id DESC LIMIT 1', handover.id)?.kind, 'HANDOVER_AGGREGATE_RECOUNT')
const recorded363 = seed.one('SELECT differenceCash, resolutionKind FROM "CustodyHandover" WHERE id=?', handover.id)
eq('اختلاف با مرجع رسمی همان لحظه (۱۰۰ واریز + ۱۰۰ فروش نقدی) ثبت می‌شود', Number(recorded363?.differenceCash), -200)
eq('نتیجهٔ تحویل، پذیرش با مغایرت است', recorded363?.resolutionKind, 'RECEIVER_ACCEPTED_WITH_DIFFERENCE')
const watermark = JSON.parse(seed.one('SELECT ledgerWatermark FROM "CustodyHandover" WHERE id=?', handover.id)?.ledgerWatermark ?? '{}')
eq('watermark نهایی پذیرفته شده است', watermark.accepted, true)
eq('watermark نهایی همان مرجع رسمی شامل واریز و فروش را نگه می‌دارد', watermark.expectedCash, 200)
eq('watermark نهایی همان blind count را نگه می‌دارد', watermark.countedCash, 0)

console.log(`\n${bad === 0 ? '✓' : '✗'} ${ok} بررسی موفق · ${bad} ناموفق`)
process.exitCode = bad ? 1 : 0
