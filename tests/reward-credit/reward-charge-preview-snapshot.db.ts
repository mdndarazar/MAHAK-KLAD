// Read-only transaction-scoped charge settings must match the existing charge
// migration's precedence without mutating settings or audit during preview.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-charge-preview-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { settingsService } = await import('../../src/main/services/SettingsService.ts')
const { SETTING_KEYS } = await import('../../src/shared/receipt.ts')
const db = harnessClient(), seed = makeSeeder(db), sql = db.$harness.db
const legacy = { enabled: true, rules: [{ categoryId: 7, mode: 'PERCENT', value: 13 }], fallback: { mode: 'FIXED', value: 0 } }
const scoped = { enabled: false, rules: [{ categoryId: 8, mode: 'FIXED', value: 17 }], fallback: null }
const clear = () => sql.prepare('DELETE FROM "Setting" WHERE key IN (?,?,?,?,?)').run('charges.tax.pos', 'charges.tax.wholesale', 'charges.tax', 'charges.service.pos', SETTING_KEYS.saleDefaults)
for (const scenario of ['default-pos', 'default-wholesale', 'sale-fallback', 'legacy', 'scoped'] as const) {
  clear()
  if (scenario === 'sale-fallback') seed.setting(SETTING_KEYS.saleDefaults, { taxPercent: 19 })
  if (scenario === 'legacy' || scenario === 'scoped') seed.setting('charges.tax', legacy)
  if (scenario === 'scoped') seed.setting('charges.tax.pos', scoped)
  const scope = scenario === 'default-wholesale' ? 'wholesale' : 'pos'
  const before = { settings: seed.count('Setting'), audits: seed.count('AuditLog') }
  const snapshot = await db.$transaction((tx: any) => settingsService.chargeSnapshot(tx, 'tax', scope))
  assert.deepEqual({ settings: seed.count('Setting'), audits: seed.count('AuditLog') }, before, `${scenario}: snapshot must not write`)
  const actual = await settingsService.charge('tax', scope)
  assert.deepEqual(snapshot, actual, `${scenario}: same configuration as ordinary path`)
}
console.log('reward-charge-preview-snapshot.db: PASS')
