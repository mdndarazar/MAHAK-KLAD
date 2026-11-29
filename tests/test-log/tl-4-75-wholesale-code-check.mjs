/**
 * دفتر آزمون ۴-۷۵ — فاکتور فروش عمده: بارکد وسط تایپ بررسی نمی‌شود (`SalesInvoice.tsx`؛ با ۴-۶۹ در `guardCreditCode`).
 *
 *  - کد هم با اسکن و هم با تایپ وارد می‌شود؛ بررسی فقط با Enter (بارکدخوان خودش Enter می‌فرستد)، دکمهٔ «بررسی» یا پیش از
 *    «ثبت»: کدِ بررسی‌نشده اول بررسی و نتیجه‌اش دیده می‌شود (مثل پنل فروش تکی) و فقط کدی که «بررسی» پذیرفت فرستاده می‌شود.
 *  - کدِ ناموجودِ کوتاه‌تر از کوتاه‌ترین کد ممکن («کد کامل نیست») شمرده نمی‌شود؛ کد کوتاهِ موجود همچنان کار می‌کند؛
 *    سه کدِ کاملِ ساختگی همان قفل ۱۰ دقیقه.
 *  - خودِ خط‌های صفحه از متن پرونده برداشته، با esbuild ساخته و روی `lookup` واقعی اجرا می‌شوند.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-75-wholesale-code-check.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtempSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-75-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
const require = createRequire(import.meta.url)

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { storeCreditService, issueStoreCredit } = await import('../../src/main/services/StoreCreditService.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (v) => Number(v ?? 0)
const page = readFileSync(join(ROOT, 'src/renderer/src/pages/SalesInvoice.tsx'), 'utf8')
const userId = seed.user('آزمون ۴-۷۵')

const issue = async (amount) => {
  const safe = await storeCreditService.issueManual({ amount, multiUse: false, carryRemainder: true, userId, managerPassword: DEFAULT_MANAGER_PASSWORD })
  return { id: safe.id, code: seed.one('SELECT code FROM "StoreCredit" WHERE id=?', safe.id).code }
}
const gate = () => {
  const r = seed.one('SELECT failCount, lockedUntil FROM "AuthLockout" WHERE gate=?', '__credit_code__')
  return { fails: n(r?.failCount), locked: !!r?.lockedUntil }
}
const resetGate = () => sql.prepare('DELETE FROM "AuthLockout" WHERE gate = ?').run('__credit_code__')
const blocked = () => n(seed.one('SELECT COUNT(*) c FROM "AuditLog" WHERE action = ?', 'CREDIT_REDEEM_BLOCKED').c)
const INCOMPLETE = 'کد کامل نیست: کد اعتبار دست‌کم ۶ نویسه دارد. کد را کامل بنویسید یا بارکد را اسکن کنید.'

/* ---------------- خودِ خط‌های صفحه، ساخته و اجرا ---------------- */
const pick = (src, re, what) => {
  const m = src.match(re)
  assert.ok(m, `${what} not found`)
  return m[0]
}
const lookupFn = pick(page, /  const lookupCredit = useCallback\(async \(raw: string\) => \{\n[\s\S]*?\n  \}, \[\]\)\n/, 'lookupCredit')
const clearOnChange = pick(page, /  useEffect\(\(\) => \(setCreditInfo\(null\)[^\n]*\), \[creditCode[^\n]*\]\)\n/, 'clear-on-change effect')
const enterKey = pick(page, /onKeyDown=\{\(e\) => \{\n\s+if \(e\.key === 'Enter'\) \{\n\s+e\.preventDefault\(\)\n\s+void lookupCredit\(creditCode\)\n\s+\}\n\s+\}\}/, 'Enter on the barcode box').slice('onKeyDown={'.length, -1)
const button = pick(page, /onClick=\{\(\) => void lookupCredit\(creditCode\)\}\n\s+disabled=\{creditBusy \|\| !creditCode\.trim\(\) \|\| !!editId\}/, '«بررسی» button')
const preCheck = pick(page, /    \/\/ ۴-۷۵: [^\n]+\n    if \([^\n]+\)\n      return void \([^\n]+\)\n/, 'pre-save check')
const sentCode = pick(page, /        storeCreditCode: (.+), \/\/ ۴-۶۹ و ۴-۷۵: [^\n]+\n/, 'storeCreditCode').match(/storeCreditCode: (.+), \/\/ /)[1]
const save = page.slice(page.indexOf('  const save = useCallback(async'), page.indexOf('const MAX_STALE_RETRY'))

const entry = `
const useCallback = (f) => f
export function lookup({ call }) {
  const log = []
  const setCreditInfo = (v) => log.push(['info', v]), setCreditErr = (v) => log.push(['err', v])
  const setCreditBusy = (v) => log.push(['busy', v]), setCreditLooked = (v) => log.push(['looked', v])
  const CH = { storeCreditLookup: 'storeCredit:lookup' }
${lookupFn}  return { lookupCredit, log }
}
export function codeChanged({ creditCode }) {
  const calls = []
  const setCreditInfo = (v) => calls.push(['info', v]), setCreditErr = (v) => calls.push(['err', v]), setCreditLooked = (v) => calls.push(['looked', v])
  const lookupCredit = (c) => calls.push(['lookup', c])
  let deps = null
  const useEffect = (f, d) => { deps = d; f() }
${clearOnChange}  return { calls, deps }
}
export function enter({ key, creditCode }) {
  const calls = []
  const lookupCredit = (c) => calls.push(['lookup', c])
  const e = { key, preventDefault: () => calls.push(['preventDefault']) }
  ;(${enterKey})(e)
  return calls
}
export function preSave({ editId = null, creditCode, creditLooked, creditErr = null, creditBusy = false, lookupCredit, setErr }) {
${preCheck}  return 'continued'
}
export function sent({ editId = null, creditCode, creditLooked }) {
  return ${sentCode}
}
`
const OUT = mkdtempSync(join(tmpdir(), 'mahak-tl-4-75-build-'))
const bundle = join(OUT, 'bundle.cjs')
await build({ stdin: { contents: entry, resolveDir: ROOT, loader: 'tsx', sourcefile: 'tl-4-75-entry.tsx' }, outfile: bundle, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent' })
const ui = require(bundle)
const coreCall = async (ch, payload) => {
  assert.equal(ch, 'storeCredit:lookup')
  return storeCreditService.lookup({ ...payload, userId })
}
/** «بررسی» صفحه روی هستهٔ واقعی: آخرین نتیجه، خطا و کدِ پذیرفته */
const check = async (raw) => {
  const { lookupCredit, log } = ui.lookup({ call: coreCall })
  await lookupCredit(raw)
  const last = (k) => log.filter(([key]) => key === k).at(-1)?.[1] ?? null
  return { info: last('info'), err: last('err'), looked: last('looked') ?? '' }
}

test('half-typed codes are «کد کامل نیست» and never counted; three full made-up codes still lock; a short code that does exist still works', async () => {
  resetGate()
  const audits = blocked()
  for (const partial of ['E', 'E7M', 'E7M4Q', ' e7-m4 ']) {
    const r = await check(partial)
    assert.equal(r.info, null)
    assert.equal(r.err, INCOMPLETE, `«${partial}»`)
    assert.equal(r.looked, '', 'a rejected code is never remembered')
  }
  assert.deepEqual(gate(), { fails: 0, locked: false }, 'four half-typed codes: no attempt counted')
  assert.equal(blocked(), audits + 4, 'the «تلاش ناموفق» record stays, as today')
  assert.equal((await check('   ')).err, null, 'an empty box asks nothing')
  assert.equal(gate().fails, 0)

  const first = await check('ZQ0000001')
  assert.match(first.err, /پیدا نشد/)
  assert.match(first.err, /۲ تلاش دیگر باقی مانده است/)
  await check('ZQ0000002')
  const third = await check('ZQ0000003')
  assert.match(third.err, /^کد اعتبار ۳ بار پشت‌سرهم اشتباه وارد شد\./, 'three full made-up codes: the same 10-minute lock')
  assert.deepEqual(gate(), { fails: 0, locked: true })
  resetGate()

  await issueStoreCredit(db, { amount: 12000, source: 'MANUAL', code: 'AB12' })
  const short = await check('ab12')
  assert.equal(short.err, null)
  assert.equal(short.info.remaining, 12000, 'an existing short (legacy) code is found as before')
  assert.equal(short.looked, 'ab12'.trim())
})

test('typing never checks: a code change only clears the previous result; Enter (a scanner sends it) and «بررسی» check the whole code', async () => {
  assert.ok(!/setTimeout\(\(\) => void lookupCredit/.test(page), 'the 400 ms auto-check is gone')
  for (const code of ['E', 'E7M4', 'E7M4QP']) {
    const { calls, deps } = ui.codeChanged({ creditCode: code })
    assert.deepEqual(calls, [['info', null], ['err', null], ['looked', '']], `typing «${code}» only clears`)
    assert.deepEqual(deps, [code])
  }
  assert.deepEqual(ui.enter({ key: 'Enter', creditCode: 'E7M4QP' }), [['preventDefault'], ['lookup', 'E7M4QP']])
  assert.deepEqual(ui.enter({ key: 'P', creditCode: 'E7M4' }), [], 'any other key: no check')
  assert.ok(button, 'the «بررسی» button checks the box')

  const c = await issue(30000)
  const typed = await check(c.code.toLowerCase())
  assert.equal(typed.err, null)
  assert.equal(typed.info.remaining, 30000, 'a typed code + Enter: the barcode amount')
  assert.equal(typed.looked, c.code.toLowerCase())
})

test('a check under way or a failed re-check never leaves a code «accepted»: «ثبت» waits, and a barcode spent meanwhile is not sent', async () => {
  const c = await issue(20000)
  let release
  const slow = ui.lookup({ call: (ch, payload) => new Promise((res) => { release = () => res(coreCall(ch, payload)) }) })
  const pending = slow.lookupCredit(c.code)
  assert.deepEqual(slow.log, [['info', null], ['err', null], ['looked', ''], ['busy', true]], 'nothing is accepted while the check runs')
  const calls = []
  ui.preSave({ creditCode: c.code, creditLooked: '', creditBusy: true, lookupCredit: (x) => calls.push(x), setErr: (m) => calls.push(m) })
  assert.deepEqual(calls, [], '«ثبت» during the check does nothing (and sends nothing)')
  release()
  await pending
  assert.deepEqual(slow.log.slice(-3), [['info', slow.log.at(-3)[1]], ['looked', c.code], ['busy', false]])
  assert.equal(slow.log.at(-3)[1].remaining, 20000)

  sql.prepare('UPDATE "StoreCredit" SET usedAmount = amount, usedCount = 1, status = ? WHERE id = ?').run('USED', c.id)
  resetGate()
  const again = await check(c.code)
  assert.equal(again.info, null)
  assert.match(again.err, /مصرف شده/, 'the re-check speaks of the spent barcode')
  assert.equal(again.looked, '', 'no longer accepted')
  assert.equal(ui.sent({ creditCode: c.code, creditLooked: again.looked }), null, 'so it is not sent')
  assert.equal(gate().fails, 0, 'a real spent barcode is never a counted attempt (4-69)')
})

test('«ثبت» checks an unchecked code first and shows the result (like the POS panel); only the code «بررسی» accepted is sent', async () => {
  const run = async (p) => {
    const calls = []
    const lookupCredit = (code) => { calls.push(['lookup', code]); return Promise.resolve() }
    const setErr = (m) => calls.push(['err', m])
    const r = ui.preSave({ lookupCredit, setErr, ...p })
    await new Promise((res) => setImmediate(res))
    return { r, calls }
  }
  const unchecked = await run({ creditCode: 'E7M4QP', creditLooked: '' })
  assert.equal(unchecked.r, undefined, 'the save stops here')
  assert.deepEqual(unchecked.calls, [['lookup', 'E7M4QP'], ['err', 'بارکد اعتبار بررسی شد؛ نتیجه را کنار کادر بارکد ببینید و دوباره «ثبت» را بزنید.']])
  const busy = await run({ creditCode: 'E7M4QP', creditLooked: '', creditBusy: true })
  assert.deepEqual([busy.r, busy.calls], [undefined, []], 'a second click while the check runs: nothing more (no second attempt)')
  for (const p of [
    { creditCode: 'E7M4QP', creditLooked: 'E7M4QP' },
    { creditCode: ' E7M4QP ', creditLooked: 'E7M4QP' },
    { creditCode: 'E7M4QP', creditLooked: '', creditErr: 'پیدا نشد' },
    { creditCode: '', creditLooked: '' },
    { creditCode: 'E7M4QP', creditLooked: '', editId: 9 }
  ]) assert.deepEqual(await run(p), { r: 'continued', calls: [] }, JSON.stringify(p))
  assert.ok(save.indexOf(preCheck) > 0 && save.indexOf(preCheck) < save.indexOf('    // ۴-۵۶:'), 'before the cash + card and debtor checks (they use the barcode share)')

  assert.equal(ui.sent({ creditCode: 'E7M4QP', creditLooked: 'E7M4QP' }), 'E7M4QP')
  assert.equal(ui.sent({ creditCode: ' E7M4QP ', creditLooked: 'E7M4QP' }), 'E7M4QP')
  assert.equal(ui.sent({ creditCode: 'E7M4QX', creditLooked: 'E7M4QP' }), null, 'changed after the check: not sent')
  assert.equal(ui.sent({ creditCode: 'ZZZZZZ', creditLooked: '' }), null, 'rejected or unchecked: not sent (4-69)')
  assert.equal(ui.sent({ creditCode: '', creditLooked: '' }), null)
  assert.equal(ui.sent({ creditCode: 'E7M4QP', creditLooked: 'E7M4QP', editId: 9 }), null, 'editing never spends a barcode')
  assert.match(page, /یا کدش را بنویسید و Enter یا «بررسی» را بزنید تا مبلغش از این فاکتور کم شود\./, 'the box tells how to enter a typed code')
})
