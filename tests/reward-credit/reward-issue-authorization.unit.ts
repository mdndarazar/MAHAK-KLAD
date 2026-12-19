// گارد صدور پاداش (بخش ۶ و ۱۰): REWARD فقط با rewardIssueAuthorized صادر می‌شود.
// رفتاری: هر دو خطا پیش از هر دسترسی به دیتابیس پرتاب می‌شوند، پس کلاینت ساختگی کافی است.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// سرویس، کلاینت پریسمای harness را وارد می‌کند؛ مسیر پایگاه را پیش از import تعیین می‌کنیم
// تا اجرا با runner عمومی (بدون HARNESS_DB) هم کار کند. هیچ کوئری اجرا نمی‌شود.
process.env.HARNESS_DB ??= join(tmpdir(), 'reward-issue-authorization-harness.db')
const { issueStoreCredit } = await import('../../src/main/services/StoreCreditService')

const fakeClient: any = new Proxy({}, { get() { throw new Error('نباید به دیتابیس برسد') } })
const base = { amount: 100000, customerId: null, userId: null, days: null, multiUse: false, maxUses: 1 } as any

async function expectBusinessError(p: Promise<unknown>, pattern: RegExp) {
  await assert.rejects(p, (err: any) => {
    assert.match(String(err?.message ?? err), pattern)
    return true
  })
}

await expectBusinessError(
  issueStoreCredit(fakeClient, { ...base, source: 'REWARD', sourceInvoiceId: 5 }),
  /فقط از مسیر پاداش فروش/
)
await expectBusinessError(
  issueStoreCredit(fakeClient, { ...base, source: 'REWARD' }),
  /بدون فاکتور منبع/
)

// گارد باید پیش از هر کار دیگری در خود تابع باشد و ترتیبش درست باشد
const src = readFileSync(new URL('../../src/main/services/StoreCreditService.ts', import.meta.url), 'utf8')
const fnStart = src.indexOf('export async function issueStoreCredit(')
const guardAt = src.indexOf('rewardIssueAuthorized !== true', fnStart)
const dbAt = src.indexOf('readCreditSettings(client)', fnStart)
assert.ok(guardAt > fnStart && dbAt > guardAt, 'گارد پیش از خواندن تنظیمات/دیتابیس نیست')

// فراخوان‌های مجاز علامت خورده‌اند
const sales = readFileSync(new URL('../../src/main/services/SalesService.ts', import.meta.url), 'utf8')
assert.match(sales, /source: CreditSource\.REWARD,\s*\n\s*rewardIssueAuthorized: true/)
const ret = readFileSync(new URL('../../src/main/services/CreditReturnService.ts', import.meta.url), 'utf8')
assert.match(ret, /rewardIssueAuthorized: String\(credit\.source \?\? ''\) === 'REWARD'/)

console.log('reward-issue-authorization: PASS')
