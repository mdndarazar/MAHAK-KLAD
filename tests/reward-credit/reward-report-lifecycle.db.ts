// اسکوپ صدور پاداش و ریزبین با دادهٔ ساختگی، نه مسیر کامل تسویه.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-lifecycle-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { financialInspectorService } = await import('../../src/main/services/financialInspectorService.ts')
const { SETTING_KEYS } = await import('../../src/shared/receipt.ts')
const { PANEL_KEYS } = await import('../../src/shared/panels.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const seed = makeSeeder(harnessClient()), now = Date.now(), day = toJalaliDate(new Date())
seed.setting(SETTING_KEYS.panelLocks, { [PANEL_KEYS.salesReports]: false })
const inv = seed.invoice({ grandTotal: 100_000_000 })
const ret = seed.insert('SaleReturn', { invoiceId: inv.id, kind: 'RETURN', total: 0, returnedAt: now - 1000 })
const root = seed.insert('StoreCredit', { code: 'PRIVATE-REWARD-R1', amount: 500_000, source: 'REWARD', sourceInvoiceId: inv.id, issuedAt: now - 1000, status: 'ACTIVE' })
const successor = seed.insert('StoreCredit', { code: 'PRIVATE-REWARD-R2', amount: 200_000, source: 'REWARD', sourceInvoiceId: inv.id, returnId: ret, issuedAt: now - 1000, status: 'ACTIVE' })
const scope = { fromJalali: day, toJalali: day }
const report = await salesService.reportRows(scope)
assert.ok(report.accounting, JSON.stringify(report.warnings))
const sc = report.accounting!.storeCredits
assert.equal(sc.issued, 700_000)
assert.equal(sc.issuedLifecycleReward, 500_000)
assert.equal(sc.issuedLifecycleReturn, 200_000)
assert.equal(sc.issuedLifecycleOther, 0)
assert.equal(sc.issuedBacked, 200_000, 'R1 بیرون و R2 در سهم سنددار پل است')
const sources = await financialInspectorService.sources({ scope, key: 'storeCreditIssuedReward', skip: 0, take: 20 })
assert.equal(sources.result!.totalAmount, 500_000)
assert.equal(sources.result!.sourceAmount, 500_000)
assert.equal(sources.result!.reconciles, true)
assert.deepEqual(sources.result!.sources.map((row: any) => row.ref.id), [root])
assert.ok(!JSON.stringify(sources).includes('PRIVATE-REWARD'), 'کد محرمانه در ریزبین نیست')
const returned = await financialInspectorService.sources({ scope, key: 'storeCreditIssuedReturn', skip: 0, take: 20 })
assert.deepEqual(returned.result!.sources.map((row: any) => row.ref.id), [successor])
assert.equal(returned.result!.reconciles, true)
console.log('reward-report-lifecycle.db: PASS')
