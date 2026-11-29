/**
 * دفتر آزمون ۴-۹۷ — تولید گروهی: دلیل استثنا و چهار فیلد دارنده (شناسهٔ ملی، نماینده، آدرس، توضیح دارنده)
 * مثل صدور تکی روی همهٔ کارت‌های دسته ذخیره می‌شوند؛ دلیل در سابقهٔ تولید گروهی (سند `CREDIT_BULK_GENERATE`) هم.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-97-bulk-holder-reason.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-97-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { buildBulkPayload, buildIssuePayload, EMPTY_BULK_DRAFT, EMPTY_ISSUE_DRAFT } = await import('../../src/shared/creditUi.ts')
const { DEFAULT_MANAGER_PASSWORD: PW } = await import('../../src/shared/receipt.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const userId = seed.user('مدیر ۴-۹۷')
const catM = seed.category('مردانه')
const HOLDER = { holderNationalId: '10101234567', holderAgent: 'واحد منابع انسانی', holderAddress: 'تهران، خیابان آزادی', holderNote: 'تحویل به خانم رضایی' }
const REASON = 'کارت هدیهٔ شرکت آرکاجین'
const COLS = 'overrideReason, holderNationalId, holderAgent, holderAddress, holderNote, holderCompany, holderPhone, settingsOverride'
const draft = (extra = {}) => ({
  ...EMPTY_BULK_DRAFT, amount: 500_000, count: 3, title: 'کارت هدیهٔ کارکنان آرکاجین', expiryMode: 'days', days: 60, usesMode: 'single',
  restrictScope: 'CATEGORY', restrictCategoryIds: [catM], holderCompany: 'آرکاجین', holderPhone: '021-88888888', ...HOLDER,
  note: 'هدیهٔ فروشگاه', overrideReason: REASON, ...extra
})
const issueBulk = async (payload) => {
  const r = await storeCreditService.bulkIssue({ ...payload, managerPassword: PW, userId })
  const batchId = Number(r.batchId ?? r.batch?.id)
  return { batchId, rows: seed.rows(`SELECT id, ${COLS} FROM "StoreCredit" WHERE batchId = ? ORDER BY id`, batchId) }
}
const bulkNote = (batchId) =>
  String(seed.one('SELECT note FROM "AuditLog" WHERE action = ? AND entityId = ? ORDER BY id DESC LIMIT 1', 'CREDIT_BULK_GENERATE', batchId)?.note ?? '')

test('فرم تولید گروهی دلیل استثنا و چهار فیلد دارنده را می‌فرستد و روی همهٔ کارت‌ها ذخیره می‌شوند', async () => {
  const settings = await storeCreditService.settings()
  const built = buildBulkPayload(draft(), settings)
  assert.equal(built.ok, true, built.error ?? '')
  assert.equal(built.override, true, 'دسته‌بندی و ۶۰ روز ⇐ استثنا')
  assert.deepEqual(
    [built.payload.overrideReason, built.payload.holderNationalId, built.payload.holderAgent, built.payload.holderAddress, built.payload.holderNote],
    [REASON, HOLDER.holderNationalId, HOLDER.holderAgent, HOLDER.holderAddress, HOLDER.holderNote]
  )
  const { batchId, rows } = await issueBulk(built.payload)
  assert.equal(rows.length, 3)
  for (const r of rows) {
    assert.deepEqual(
      [r.overrideReason, r.holderNationalId, r.holderAgent, r.holderAddress, r.holderNote, r.holderCompany, r.holderPhone, Number(r.settingsOverride)],
      [REASON, HOLDER.holderNationalId, HOLDER.holderAgent, HOLDER.holderAddress, HOLDER.holderNote, 'آرکاجین', '021-88888888', 1],
      `کارت #${r.id}`
    )
  }
  // «جزئیات» هر کارت (آزمون مالک)
  const d = (await storeCreditService.detail({ id: Number(rows[1].id) })).credit
  assert.deepEqual([d.overrideReason, d.holderNationalId, d.holderAgent, d.holderAddress, d.holderNote], [REASON, ...Object.values(HOLDER)])
  // سابقهٔ تولید گروهی
  assert.match(bulkNote(batchId), new RegExp(`^تولید گروهی ۳ اعتبار ۵۰۰٬۰۰۰ ریالی .* · با استثنا: ${REASON}$`))
})

test('دستهٔ بی استثنا: دلیل خالی و سابقه بی «با استثنا»؛ فیلدهای دارنده باز هم ذخیره می‌شوند', async () => {
  const settings = await storeCreditService.settings()
  const built = buildBulkPayload(draft({ restrictScope: 'ALL', restrictCategoryIds: [], expiryMode: 'default', overrideReason: 'نوشته ولی لازم نبود' }), settings)
  assert.equal(built.ok, true, built.error ?? '')
  assert.equal(built.override, false)
  assert.equal(built.payload.overrideReason, null, 'مثل صدور تکی: بی استثنا دلیلی فرستاده نمی‌شود')
  const { batchId, rows } = await issueBulk(built.payload)
  for (const r of rows) {
    assert.equal(r.overrideReason, null)
    assert.equal(Number(r.settingsOverride), 0)
    assert.equal(r.holderNationalId, HOLDER.holderNationalId)
  }
  assert.ok(!bulkNote(batchId).includes('با استثنا'), bulkNote(batchId))
})

test('بی دلیل: فرم مثل امروز رد می‌کند؛ سرویس چیزی را اجباری نمی‌کند و فقط همان را ذخیره می‌کند که آمده', async () => {
  const settings = await storeCreditService.settings()
  const refused = buildBulkPayload(draft({ overrideReason: '' }), settings)
  assert.equal(refused.ok, false)
  assert.match(refused.error ?? '', /دلیل استثنا/)
  const { batchId, rows } = await issueBulk({ count: 2, amountEach: 100_000, days: 90, restrictScope: 'CATEGORY', restrictCategoryIds: [catM] })
  assert.deepEqual(rows.map((r) => [r.overrideReason, r.holderNationalId, Number(r.settingsOverride)]), [[null, null, 1], [null, null, 1]])
  assert.match(bulkNote(batchId), / · با استثنا$/, 'استثنای بی دلیل همان نشان «با استثنا» را دارد')
})

test('برابری با صدور تکی: همان فرم و همان مقادیر ⇐ همان ستون‌ها روی کارت تکی و کارت گروهی', async () => {
  const settings = await storeCreditService.settings()
  const one = buildIssuePayload({ ...EMPTY_ISSUE_DRAFT, ...draft(), asDraft: false }, settings)
  assert.equal(one.ok, true, one.error ?? '')
  const single = await storeCreditService.issueManual({ ...one.payload, managerPassword: PW, userId })
  const { rows } = await issueBulk(buildBulkPayload(draft(), settings).payload)
  const pick = (r) => [r.overrideReason, r.holderNationalId, r.holderAgent, r.holderAddress, r.holderNote, r.holderCompany, r.holderPhone]
  assert.deepEqual(pick(seed.one(`SELECT ${COLS} FROM "StoreCredit" WHERE id = ?`, single.id)), pick(rows[0]))
})
