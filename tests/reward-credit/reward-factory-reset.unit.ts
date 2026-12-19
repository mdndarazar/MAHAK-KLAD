// دفتر آزمون ریست کارخانه برای جداول پاداش (تصمیم ۳ ضمیمه: طبقه‌بندی `clear` حفظ شود و هر دو حالت تست شوند).
// جداول پاداش در هر دو حالت «فقط تراکنش‌ها» و «کامل» پاک می‌شوند؛ هیچ جدول پاداشی بدون طبقه‌بندی نماند.
//
// node --import ./test/harness/register.mjs tests/reward-credit/reward-factory-reset.unit.ts
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const { RESET_TABLE_RULES, RESET_MODES } = await import('../../src/main/services/reset/resetModelClassification.ts')

const REWARD_TABLES = ['SaleRewardGrant', 'RewardClawbackPayment']
for (const table of REWARD_TABLES) {
  const rule = (RESET_TABLE_RULES as any)[table]
  assert.ok(rule, `${table} باید طبقه‌بندی شده باشد`)
  for (const mode of RESET_MODES) {
    assert.equal(rule[mode], 'clear', `${table} در حالت ${mode} باید clear باشد`)
  }
}

// هر مدل پاداش در schema باید طبقه‌بندی شده باشد (تازه‌اضافه‌شده‌ها جا نیفتند)
const schema = readFileSync(join(process.cwd(), 'prisma/schema.prisma'), 'utf8')
const models = [...schema.matchAll(/^model\s+(\w+)\s*\{/gm)].map((m) => m[1])
const rewardModels = models.filter((m) => /Reward|StoreCredit/.test(m))
for (const m of rewardModels) {
  assert.ok((RESET_TABLE_RULES as any)[m], `مدل ${m} در طبقه‌بندی ریست نیست`)
}

console.log(`reward factory reset classification OK (${REWARD_TABLES.length} جدول پاداش، ${rewardModels.length} مدل اعتباری/پاداش)`)
