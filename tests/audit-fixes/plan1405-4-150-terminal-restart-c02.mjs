/**
 * طرح صندوق فرعی · یافتهٔ C-02 — Restart واقعی (دو فرایند) روی همان پایگاه داده.
 *
 *  الف) Main پیش از نوشتنِ فروش کشته شود ⇒ هیچ فاکتور/موجودی نمی‌ماند؛ ادامه با همان
 *     کلید یک فروش می‌سازد.
 *  ب) Main پس از commitِ فروش و پیش از ثبت دفتر کشته شود ⇒ ادامه با همان کلید همان
 *     فاکتور را برمی‌گرداند؛ فاکتور و کسر موجودی دوم ساخته نمی‌شود؛ بار دوم هم replay است.
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-150-terminal-restart-c02.mjs
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-150-restart-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
process.env.HARNESS_SAFE_STORAGE = '1'
process.env.TZ = 'Asia/Tehran'

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { toJalaliDate } = await import('@shared/jalali')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { registerTerminalChannel, unregisterTerminalChannel, dispatchTerminal } = await import(
  '../../src/main/services/terminal/terminalSender.ts'
)
const { getTerminalOperation } = await import(
  '../../src/main/services/terminal/terminalOperationLedger.ts'
)

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('مدیر تست Restart')
const cat = seed.category('پوشاک')
const product = seed.product('تی‌شرت', cat)
const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const shiftId = seed.insert('Shift', { name: 'صبح', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now() - 3600_000, userId })

const PRICE = 1_000_000
const newVariant = (label) => {
  const id = seed.variant(product, label)
  sql.prepare('UPDATE "ProductVariant" SET stock = 10, salePrice = ? WHERE id = ?').run(PRICE, id)
  return id
}
const payloadFor = (variantId) => ({
  userId,
  shiftId,
  lines: [{ variantId, qty: 1, unitPrice: PRICE, discount: 0, tax: 0 }],
  payments: [{ methodId: cash, amount: PRICE }]
})
const invoicesFor = (scopedKey) =>
  seed.rows('SELECT id FROM "SaleInvoice" WHERE "saleRequestKey" = ?', scopedKey)
const stockOf = (variantId) => Number(seed.one('SELECT stock FROM "ProductVariant" WHERE id = ?', variantId).stock)

const runChild = (crashAt, input) => {
  const file = join(DIR, `child-${crashAt}-${Math.random().toString(16).slice(2)}.json`)
  writeFileSync(file, JSON.stringify({ ...input, crashAt }))
  return spawnSync(process.execPath, ['--import', './test/harness/register.mjs', 'test/harness/fixtures/terminal-crash-child.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, CHILD_INPUT: file, HARNESS_ATTACH: '1' },
    encoding: 'utf8',
    timeout: 120_000
  })
}

const resumeInParent = async (input) => {
  registerTerminalChannel('sale:create', (p) => salesService.create(p))
  try {
    return await dispatchTerminal('sale:create', input.payload, input.terminalNumber, input.requestKey)
  } finally {
    unregisterTerminalChannel('sale:create')
  }
}

after(() => {
  try { db.$disconnect?.() } catch {}
})

test('الف) Restart پیش از نوشتن فروش: هیچ اثری نمی‌ماند؛ ادامه با همان کلید یک فروش می‌سازد', async () => {
  const variantId = newVariant('الف')
  const requestKey = 'a1'.repeat(32)
  const input = { payload: payloadFor(variantId), requestKey, terminalNumber: 1 }
  const child = runChild('before', input)
  assert.equal(child.status, 9, `کودک باید با کشته‌شدن تمام شود: ${child.stderr}`)

  assert.equal((await getTerminalOperation(1, requestKey)).status, 'PENDING', 'دفتر باید در انتظار بماند')
  assert.equal(invoicesFor(`terminal-1-${requestKey}`).length, 0, 'قبل از نوشتن فروش نباید فاکتوری باشد')
  assert.equal(stockOf(variantId), 10, 'موجودی نباید کم شده باشد')

  const first = await resumeInParent(input)
  const inv = invoicesFor(`terminal-1-${requestKey}`)
  assert.equal(inv.length, 1, 'ادامه باید دقیقاً یک فاکتور بسازد')
  assert.equal(stockOf(variantId), 9, 'کسر موجودی یک بار')
  assert.equal(Number(first.invoiceId ?? first.id), Number(inv[0].id))
  assert.equal((await getTerminalOperation(1, requestKey)).status, 'COMMITTED')
})

test('ب) Restart پس از commit فروش: ادامه همان فاکتور را برمی‌گرداند؛ فاکتور/موجودی دوم نمی‌شود', async () => {
  const variantId = newVariant('ب')
  const requestKey = 'b2'.repeat(32)
  const input = { payload: payloadFor(variantId), requestKey, terminalNumber: 1 }
  const child = runChild('after', input)
  assert.equal(child.status, 9, `کودک باید با کشته‌شدن تمام شود: ${child.stderr}`)

  const committedBeforeResume = invoicesFor(`terminal-1-${requestKey}`)
  assert.equal(committedBeforeResume.length, 1, 'فروش پیش از کشته‌شدن commit شده است')
  assert.equal(stockOf(variantId), 9)
  assert.equal((await getTerminalOperation(1, requestKey)).status, 'PENDING', 'دفتر هنوز نتیجه را ثبت نکرده')

  const first = await resumeInParent(input)
  assert.equal(invoicesFor(`terminal-1-${requestKey}`).length, 1, 'ادامه نباید فاکتور دوم بسازد')
  assert.equal(stockOf(variantId), 9, 'موجودی نباید دوباره کم شود')
  assert.equal(Number(first.invoiceId ?? first.id), Number(committedBeforeResume[0].id), 'همان فاکتور برگردد')

  const again = await resumeInParent(input)
  assert.deepEqual(again, first, 'retry بعدی همان نتیجه را می‌دهد')
  assert.equal(invoicesFor(`terminal-1-${requestKey}`).length, 1)
  assert.equal(stockOf(variantId), 9)
  assert.equal((await getTerminalOperation(1, requestKey)).status, 'COMMITTED')
})

test('ج) همان کلید روی صندوق دیگر فروش مستقل می‌سازد؛ کلید به صندوق مبدأ محدود است', async () => {
  const variantId = newVariant('ج')
  const requestKey = 'c3'.repeat(32)
  await resumeInParent({ payload: payloadFor(variantId), requestKey, terminalNumber: 2 })
  assert.equal(invoicesFor(`terminal-2-${requestKey}`).length, 1)
  assert.equal(invoicesFor(`terminal-9-${requestKey}`).length, 0)
})
