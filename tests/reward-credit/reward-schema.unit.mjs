// P3 — اسکیما و migration جدول‌های پاداش (docs/معماری-پیاده‌سازی-نهایی-پاداش.md بخش ۴).
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { buildDatabase, ROOT } from '../../test/harness/schema.mjs'

const dir = mkdtempSync(join(tmpdir(), 'reward-schema-'))
const { db, applied } = buildDatabase(join(dir, 'shop.db'))
assert.ok(applied.includes('20271214000000_reward_credit_tables'), 'migration پاداش باید اجرا شود')
assert.ok(applied.includes('20271215000000_reward_settled_slices_snapshot'), 'migration snapshot سهم مصرف باید اجرا شود')

const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('SaleRewardGrant','RewardClawbackPayment')").all().map((r) => r.name).sort()
assert.deepEqual(tables, ['RewardClawbackPayment', 'SaleRewardGrant'])

const grantCols = db.prepare('PRAGMA table_info("SaleRewardGrant")').all().map((r) => r.name)
for (const c of ['invoiceId', 'rootInvoiceId', 'storeCreditId', 'lineageId', 'thresholdSnapshot', 'rewardPerStepSnapshot', 'basisAtIssue', 'rewardAmount', 'clawbackAmount', 'voidedUnusedAmount', 'idempotencyKey', 'issuedTerminalNumber'])
  assert.ok(grantCols.includes(c), `ستون ${c} باید در SaleRewardGrant باشد`)

const payCols = db.prepare('PRAGMA table_info("RewardClawbackPayment")').all().map((r) => r.name)
for (const c of ['grantId', 'returnId', 'clawbackAmount', 'offsetFromRefund', 'previousBarcodeOffset', 'settledSlicesJson', 'customerPaidCash', 'customerPaidCard', 'storeRefundCash', 'storeRefundCard', 'method', 'idempotencyKey'])
  assert.ok(payCols.includes(c), `ستون ${c} باید در RewardClawbackPayment باشد`)

// یکتایی‌ها واقعاً اعمال می‌شوند
db.exec(`INSERT INTO "SaleRewardGrant" ("invoiceId","rootInvoiceId","thresholdSnapshot","rewardPerStepSnapshot","basisAtIssue","rewardAmount","storeCreditId","lineageId","idempotencyKey")
  VALUES (1,1,100000000,500000,250000000,1000000,11,11,'k1')`)
assert.throws(() => db.exec(`INSERT INTO "SaleRewardGrant" ("invoiceId","rootInvoiceId","thresholdSnapshot","rewardPerStepSnapshot","basisAtIssue","rewardAmount","storeCreditId","lineageId","idempotencyKey")
  VALUES (1,2,1,1,1,1,12,12,'k2')`), /UNIQUE/, 'invoiceId یکتا است: یک grant برای هر فاکتور')
assert.throws(() => db.exec(`INSERT INTO "SaleRewardGrant" ("invoiceId","rootInvoiceId","thresholdSnapshot","rewardPerStepSnapshot","basisAtIssue","rewardAmount","storeCreditId","lineageId","idempotencyKey")
  VALUES (2,2,1,1,1,1,11,12,'k3')`), /UNIQUE/, 'storeCreditId یکتا است')

db.exec(`INSERT INTO "RewardClawbackPayment" ("grantId","returnId","clawbackAmount","customerPaidCash","method","idempotencyKey")
  VALUES (1,5,500000,200000,'CASH','p1')`)
assert.throws(() => db.exec(`INSERT INTO "RewardClawbackPayment" ("grantId","returnId","clawbackAmount","method","idempotencyKey")
  VALUES (1,5,500000,'CASH','p2')`), /UNIQUE/, 'هر تسویه برای یک برگشت یک ردیف است (grantId, returnId)')
const row = db.prepare('SELECT customerPaidCash, storeRefundCash FROM "RewardClawbackPayment" WHERE idempotencyKey = ?').get('p1')
assert.equal(Number(row.customerPaidCash), 200000)
assert.equal(Number(row.storeRefundCash), 0, 'مقدار پیش‌فرض صفر')

// Upgrade an existing nonempty ledger without rewriting historic money.
const legacy = new DatabaseSync(':memory:')
legacy.exec('CREATE TABLE "RewardClawbackPayment" (id INTEGER PRIMARY KEY, clawbackAmount BIGINT NOT NULL)')
legacy.exec('INSERT INTO "RewardClawbackPayment" (id, clawbackAmount) VALUES (1, 500000)')
legacy.exec(readFileSync(join(ROOT, 'prisma/migrations/20271215000000_reward_settled_slices_snapshot/migration.sql'), 'utf8'))
const legacyRow = legacy.prepare('SELECT clawbackAmount, settledSlicesJson FROM "RewardClawbackPayment" WHERE id=1').get()
assert.equal(Number(legacyRow.clawbackAmount), 500000)
assert.equal(legacyRow.settledSlicesJson, null, 'قدیمی بودن نباید به سهم صفر تعبیر شود')
legacy.close()

// اسکیمای Prisma همان مدل‌ها را دارد (همگام با migration)
const schemaText = readFileSync(join(ROOT, 'prisma', 'schema.prisma'), 'utf8')
assert.match(schemaText, /^model SaleRewardGrant \{/m, 'مدل SaleRewardGrant در schema.prisma')
assert.match(schemaText, /^model RewardClawbackPayment \{/m, 'مدل RewardClawbackPayment در schema.prisma')

db.close()
console.log('reward-schema.unit: PASS')
