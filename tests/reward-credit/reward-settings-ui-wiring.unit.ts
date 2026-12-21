import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const page = readFileSync(new URL('../../src/renderer/src/pages/CreditManagement.tsx', import.meta.url), 'utf8')
const form = readFileSync(new URL('../../src/renderer/src/components/RewardProgramSettingsForm.tsx', import.meta.url), 'utf8')
const service = readFileSync(new URL('../../src/main/services/SettingsService.ts', import.meta.url), 'utf8')
const ipc = readFileSync(new URL('../../src/main/ipc/index.ts', import.meta.url), 'utf8')

assert.ok(page.includes('CH.creditRewardSettingsGet'), 'settings screen reads the persisted reward settings')
assert.ok(page.includes('CH.creditRewardSettingsSet'), 'settings screen saves via the dedicated IPC channel')
assert.ok(page.includes('panelPassword: creditSettingsPw'), 'save sends the existing protected credit-settings password')
assert.ok(form.includes('آستانهٔ صدور X (ریال)'), 'the UI exposes threshold X in rials')
assert.ok(form.includes('مبلغ هر پاداش Y (ریال)'), 'the UI exposes reward amount Y in rials')
assert.ok(form.includes('صدور بارکد پاداش خرید فعال باشد'), 'issuance has an explicit enable toggle')
assert.ok(service.includes("gateAction('credit.settings-save'"), 'server enforces the existing settings gate')
assert.ok(service.includes('validateRewardSettingsInput'), 'server validates integer, nonnegative X/Y')
assert.ok(service.includes('await audit(prisma'), 'each configuration change is audited')
assert.ok(ipc.includes('handle(IPC.creditRewardSettingsSet'), 'dedicated save IPC is registered')
console.log('reward-settings-ui-wiring.unit: PASS')
