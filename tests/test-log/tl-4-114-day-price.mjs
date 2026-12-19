/**
 * دفتر آزمون ۴-۱۱۴ — قیمت روز در سبد باز: بی رمز مدیر، با خط زرد (TL-D28).
 *
 *  - پیش از «پرداخت» پنل فروش قیمت روز همهٔ ردیف‌ها را با همان بارکد دوباره می‌خواند (پنل فروش قیمت دستی ندارد) و فاکتور
 *    عمده فقط ردیف‌های بی قیمت دستی را؛ ردیف عوض‌شده یکی می‌شود و خط زرد می‌آید، و فروشنده دوباره «پرداخت» می‌زند.
 *  - سرور (`SalesService.ts`) دست نخورده: سبد کهنه همان رد امروز را می‌گیرد؛ سبد یکی‌شده بی رمز ثبت می‌شود.
 * - `call` گزینهٔ `quietGates` دارد تا رد «قیمت کمتر از قیمت مرجع» پنجرهٔ سراسری قفل را باز نکند (پنل فروش همیشه، عمده بی ردیف دستی)؛
 *   از۴-۵۲ `sales.discount-over-cap` هم همین‌طور quiet است و پنجره را خودِ صفحهٔ POS با همان پیامِ گیت باز می‌کند.
 *  - کد خودِ صفحه‌ها (همان متن پرونده) با esbuild ساخته و روی سرویس‌های واقعی اجرا می‌شود.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-114-day-price.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { build } from 'esbuild'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const require = createRequire(import.meta.url)
const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-114-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { productService } = await import('../../src/main/services/ProductService.ts')
const { priceAdjustService } = await import('../../src/main/services/PriceAdjustService.ts')
const { IPC } = await import('../../src/shared/ipc.ts')
const { DEFAULT_MANAGER_PASSWORD: PW, SETTING_KEYS } = await import('../../src/shared/receipt.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const userId = seed.user('فروشنده ۴-۱۱۴')
const shiftId = seed.insert('Shift', { name: 'شیفت ۴-۱۱۴', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'TL4114-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const cat = seed.category('مردانه ۴-۱۱۴')
let seq = 0
const variantOf = (name, price) => {
  const id = seed.variant(seed.product(name, cat), name)
  const barcode = `TL4114${String(++seq).padStart(4, '0')}`
  sql.prepare('UPDATE "ProductVariant" SET stock = 50, salePrice = ?, barcode = ? WHERE id = ?').run(price, barcode, id)
  return { id, barcode, name, price }
}
const priceOf = (v) => Number(seed.one('SELECT salePrice FROM "ProductVariant" WHERE id = ?', v.id).salePrice)

/* ---------------- کد خودِ دو صفحه، ساخته و اجرا ---------------- */
const pos = readFileSync(join(ROOT, 'src/renderer/src/pages/Pos.tsx'), 'utf8')
const wsale = readFileSync(join(ROOT, 'src/renderer/src/pages/SalesInvoice.tsx'), 'utf8')
const pick = (src, re, what) => { const m = src.match(re); assert.ok(m, `${what} not found`); return m[0] }
const helper = pick(pos, /const PRICE_GATE = [^\n]*\nconst priceChangeNote = [^\n]*\n[^\n]*\n/, 'POS helper')
assert.equal(pick(wsale, /const PRICE_GATE = [^\n]*\nconst priceChangeNote = [^\n]*\n[^\n]*\n/, 'wholesale helper'), helper, 'one text on both pages')
const posRefresh = pick(pos, /  const refreshCartPrices = useCallback\(async \(\): Promise<string\[\]> => \{\n[\s\S]*?\n  \}, \[lines\]\)\n/, 'refreshCartPrices')
const wsRefresh = pick(wsale, /  const refreshListPrices = useCallback\(async \(\): Promise<string\[\]> => \{\n[\s\S]*?\n  \}, \[lines\]\)\n/, 'refreshListPrices')
const entry = `
import { money } from '@shared/jalali'
const useCallback = (f) => f
${helper}
export { PRICE_GATE, priceChangeNote }
export function posPage({ lines, call, CH }) {
  let next = lines
  const setLines = (fn) => { next = fn(next) }
${posRefresh}  return { refreshCartPrices, lines: () => next }
}
export function wsalePage({ lines, call, CH }) {
  let next = lines
  const setLines = (fn) => { next = fn(next) }
${wsRefresh}  return { refreshListPrices, lines: () => next }
}
`
const OUT = mkdtempSync(join(tmpdir(), 'mahak-tl-4-114-build-'))
await build({
  stdin: { contents: entry, resolveDir: ROOT, loader: 'tsx', sourcefile: 'tl-4-114-entry.tsx' }, outfile: join(OUT, 'bundle.cjs'), bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
  alias: { '@shared': join(ROOT, 'src/shared') }
})
const page = require(join(OUT, 'bundle.cjs'))
/** کانال‌های واقعی پشت `call` صفحه */
const CH = { variantByBarcode: IPC.variantByBarcode, priceAdjustActiveDiscounts: IPC.priceAdjustActiveDiscounts }
const calls = []
const call = async (ch, payload) => {
  calls.push(ch)
  if (ch === IPC.variantByBarcode) return productService.byBarcode(payload.barcode)
  if (ch === IPC.priceAdjustActiveDiscounts) return priceAdjustService.activeDiscounts(payload)
  throw new Error(`unexpected channel ${ch}`)
}
const posLine = (v, unitPrice) => ({ variantId: v.id, code: 'C', barcode: v.barcode, name: v.name, qty: 1, unitPrice, discount: 0, tax: 0, discountMode: 'AMOUNT', discountValue: 0 })
const sell = (v, unitPrice) => salesService.create({ userId, shiftId, lines: [{ variantId: v.id, qty: 1, unitPrice, discount: 0, tax: 0 }], payments: [{ methodId: cash, amount: unitPrice }] })
const isPriceGate = (e) => /قیمت کمتر از قیمت مرجع/.test(String(e?.message)) || assert.fail(String(e?.message))

test('«shirt» 800,000 in the cart, then +10% for «men» ⇒ the cart takes 880,000 with the yellow line and saves without a password; the stale cart is refused as today (owner device test)', async () => {
  const shirt = variantOf('پیراهن', 800000)
  await priceAdjustService.apply({ kind: 'INCREASE', mode: 'PERCENT', value: 10, scope: 'VARIANTS', variantIds: [shirt.id], target: 'SALE', round: 1000, note: 'گرانی', password: PW, userId })
  assert.equal(priceOf(shirt), 880000)
  await assert.rejects(sell(shirt, 800000), isPriceGate, 'the server is unchanged: a stale cart still needs the manager')
  const p = page.posPage({ lines: [posLine(shirt, 800000)], call, CH })
  assert.deepEqual(await p.refreshCartPrices(), ['قیمت «پیراهن» از ۸۰۰٬۰۰۰ به ۸۸۰٬۰۰۰ ریال تغییر کرد؛ مبلغ تازه را از مشتری بگیرید.'])
  assert.equal(p.lines()[0].unitPrice, 880000)
  const inv = await sell(shirt, p.lines()[0].unitPrice)
  assert.equal(Number(inv.grandTotal ?? inv.total ?? 880000), 880000)
  assert.deepEqual(await page.posPage({ lines: p.lines(), call, CH }).refreshCartPrices(), [], 'the second press finds nothing new and goes on')
})

test('a scheduled sale starts while the cart is open ⇒ 2,000,000 «with the start of the sale»; it ends while the cart is open ⇒ 2,500,000 and the yellow line', async () => {
  const manto = variantOf('مانتو', 2500000)
  const startAt = new Date(Date.now() + 3600_000), endAt = new Date(Date.now() + 3 * 3600_000)
  const hm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  await priceAdjustService.apply({ kind: 'DISCOUNT', mode: 'PERCENT', value: 20, scope: 'VARIANTS', variantIds: [manto.id], target: 'SALE', round: 1000,
    startDate: toJalaliDate(startAt), startTime: hm(startAt), endDate: toJalaliDate(endAt), endTime: hm(endAt), note: 'حراج آزمایشی', password: PW, userId })
  await priceAdjustService.runDueSchedules(new Date(startAt.getTime() + 60_000))
  assert.equal(priceOf(manto), 2000000)
  const during = page.posPage({ lines: [posLine(manto, 2500000)], call, CH })
  assert.deepEqual(await during.refreshCartPrices(), ['قیمت «مانتو» با شروع حراج از ۲٬۵۰۰٬۰۰۰ به ۲٬۰۰۰٬۰۰۰ ریال رسید.'])
  await sell(manto, during.lines()[0].unitPrice)
  await priceAdjustService.runDueSchedules(new Date(endAt.getTime() + 60_000))
  assert.equal(priceOf(manto), 2500000)
  await assert.rejects(sell(manto, 2000000), isPriceGate, 'today: a cart filled during the sale and paid after it needs the manager')
  const after = page.posPage({ lines: [posLine(manto, 2000000)], call, CH })
  assert.deepEqual(await after.refreshCartPrices(), ['قیمت «مانتو» از ۲٬۰۰۰٬۰۰۰ به ۲٬۵۰۰٬۰۰۰ ریال تغییر کرد؛ مبلغ تازه را از مشتری بگیرید.'])
  await sell(manto, after.lines()[0].unitPrice)
})

test('discount policy «off»: the untouched row is synced and saved; the stale one is refused as today', async () => {
  const tie = variantOf('کراوات', 300000)
  await priceAdjustService.apply({ kind: 'INCREASE', mode: 'PERCENT', value: 10, scope: 'VARIANTS', variantIds: [tie.id], target: 'SALE', round: 1000, note: 'گرانی', password: PW, userId })
  seed.setting(SETTING_KEYS.discountPolicy, { mode: 'OFF', fixedMode: 'PERCENT', fixedValue: 0, allowLine: false, allowInvoice: false, maxPercent: 0, maxAmount: 0 })
  try {
    await assert.rejects(sell(tie, 300000), (e) => /غیرفعال/.test(String(e?.message)) || assert.fail(String(e?.message)))
    const p = page.posPage({ lines: [posLine(tie, 300000)], call, CH })
    assert.equal((await p.refreshCartPrices()).length, 1)
    await sell(tie, p.lines()[0].unitPrice)
  } finally {
    sql.prepare('DELETE FROM "Setting" WHERE key = ?').run(SETTING_KEYS.discountPolicy)
  }
})

test('wholesale: only rows without a manual price follow the day price; a manual row keeps today\'s rule', async () => {
  const coat = variantOf('کت', 1000000)
  const belt = variantOf('کمربند', 400000)
  await priceAdjustService.apply({ kind: 'INCREASE', mode: 'PERCENT', value: 10, scope: 'VARIANTS', variantIds: [coat.id, belt.id], target: 'SALE', round: 1000, note: 'گرانی', password: PW, userId })
  const w = page.wsalePage({ lines: [
    { key: 'a', variantId: coat.id, code: 'C', barcode: coat.barcode, name: coat.name, unit: '', stock: 50, qty: 1, listPrice: 1000000, manualPrice: null, categoryId: cat },
    { key: 'b', variantId: belt.id, code: 'B', barcode: belt.barcode, name: belt.name, unit: '', stock: 50, qty: 1, listPrice: 400000, manualPrice: 350000, categoryId: cat }
  ], call, CH })
  assert.deepEqual(await w.refreshListPrices(), ['قیمت «کت» از ۱٬۰۰۰٬۰۰۰ به ۱٬۱۰۰٬۰۰۰ ریال تغییر کرد؛ مبلغ تازه را از مشتری بگیرید.'])
  assert.deepEqual(w.lines().map((l) => [l.key, l.listPrice, l.manualPrice]), [['a', 1100000, null], ['b', 400000, 350000]], 'the manual row is untouched')
})

test('nothing to read or nothing changed ⇒ no line and no write: unknown barcode, an inactive item, an unchanged price', async () => {
  const sock = variantOf('جوراب', 50000)
  const gone = variantOf('کالای غیرفعال', 70000)
  sql.prepare('UPDATE "ProductVariant" SET isActive = 0, salePrice = 90000 WHERE id = ?').run(gone.id)
  const free = variantOf('هدیهٔ رایگان', 0)
  const lines = [posLine(sock, 50000), posLine(gone, 70000), { ...posLine(sock, 1), variantId: 999999, barcode: 'NO-SUCH' }, { ...posLine(sock, 1), barcode: '' },
    { ...posLine(sock, 1), variantId: 999998 }, posLine(free, 1000)]
  calls.length = 0
  const p = page.posPage({ lines, call, CH })
  assert.deepEqual(await p.refreshCartPrices(), [])
  assert.deepEqual(p.lines(), lines)
  assert.ok(!calls.includes(IPC.priceAdjustActiveDiscounts), 'the discounts are read only when a price changed')
  assert.equal(calls.filter((c) => c === IPC.variantByBarcode).length, 5, 'a row without a barcode is not read; a barcode that now belongs to another item and a zero price change nothing')
})

test('the wording: «with the start of the sale» only for a price that fell into an active discount', async () => {
  const fake = (price, onSale) => async (ch) => (ch === IPC.variantByBarcode ? { id: 5, salePrice: price } : onSale ? [{ variantId: 5 }] : [])
  const line = { variantId: 5, code: 'X', barcode: 'X', name: 'شال', qty: 1, unitPrice: 1000, discount: 0, tax: 0 }
  const run = (price, onSale) => page.posPage({ lines: [line], call: fake(price, onSale), CH }).refreshCartPrices()
  assert.deepEqual(await run(800, true), ['قیمت «شال» با شروع حراج از ۱٬۰۰۰ به ۸۰۰ ریال رسید.'])
  assert.deepEqual(await run(800, false), ['قیمت «شال» از ۱٬۰۰۰ به ۸۰۰ ریال تغییر کرد؛ مبلغ تازه را از مشتری بگیرید.'])
  assert.deepEqual(await run(1200, true), ['قیمت «شال» از ۱٬۰۰۰ به ۱٬۲۰۰ ریال تغییر کرد؛ مبلغ تازه را از مشتری بگیرید.'], 'a rise during a sale is not «the start of the sale»')
  const w = page.wsalePage({ lines: [{ key: 'k', variantId: 5, code: 'X', barcode: 'X', name: 'شال', unit: '', stock: 1, qty: 1, listPrice: 1000, manualPrice: null, categoryId: null }], call: fake(800, true), CH })
  assert.deepEqual(await w.refreshListPrices(), ['قیمت «شال» با شروع حراج از ۱٬۰۰۰ به ۸۰۰ ریال رسید.'], 'the same words on the wholesale page')
})

test('call(): «quietGates» keeps the global lock window shut for the listed action only; the error still reaches the page', async () => {
  const events = []
  let reply = { ok: false, code: 'GATE_REQUIRED:sales.price-below-reference', error: 'قیمت کمتر از قیمت مرجع' }
  globalThis.window = { api: { invoke: async () => reply, channels: {} }, dispatchEvent: (e) => events.push(e.detail) }
  const api = await import(pathToFileURL(join(ROOT, 'src/renderer/src/lib/api.ts')).href)
  await assert.rejects(api.call('sale:create', {}, { quietGates: ['sales.price-below-reference'] }), (e) => e.code === reply.code)
  assert.deepEqual(events, [], 'quiet')
  await assert.rejects(api.call('sale:create', {}), (e) => e.code === reply.code)
  assert.deepEqual(events, [{ id: 'sales.price-below-reference', message: 'قیمت کمتر از قیمت مرجع' }], 'without the option: today\'s window')
  reply = { ok: false, code: 'GATE_REQUIRED:sales.invoice-edit', error: 'x' }
  await assert.rejects(api.call('sale:update', {}, { quietGates: ['sales.price-below-reference'] }))
  assert.equal(events.length, 2, 'any other action still opens the window')
  reply = { ok: true, data: 7 }
  assert.equal(await api.call('x', {}, { quietGates: ['sales.price-below-reference'] }), 7)
})

test('the pages: refresh before the credit checks and the save, quiet only where the page handles it, the window as today otherwise', () => {
  assert.match(pos, /      try \{\n        \/\/ دفتر آزمون ۴-۱۱۴[^\n]*\n        const repriced = await refreshCartPrices\(\)\n        setPriceNotes\(repriced\)\n        if \(repriced\.length\) return\n        const pendingCreditLookups = \[/)
  assert.match(pos, /inv = await call<any>\(CH\.saleCreate, payload, \{ quietGates: \[PRICE_GATE, OVERCAP_GATE\] \}\)/)
  assert.match(pos, /if \(e\?\.code === `GATE_REQUIRED:\$\{PRICE_GATE\}`\) \{\n\s+const notes = await refreshCartPrices\(\)\n\s+if \(notes\.length\) return void setPriceNotes\(notes\)\n\s+window\.dispatchEvent\(new CustomEvent\(GATE_REQUIRED_EVENT, \{ detail: \{ id: PRICE_GATE, message: e\.message \} \}\)\)\n\s+\}\n\s+throw e/)
  assert.match(pos, /\{priceNotes\.length > 0 && <div className="rounded px-3 py-2 border bg-amber-100 border-amber-300[^"]*">\{priceNotes\.join\('\\n'\)\}<\/div>\}/)
  assert.match(pos, /settings\.receipt\.autoPrint,\n\s+refreshCartPrices\n\s+\]/)
  assert.match(wsale, /const repriced = editId \? \[\] : await refreshListPrices\(\)\n\s+setPriceNotes\(repriced\)\n\s+if \(repriced\.length\) return/)
  assert.match(wsale, /: await call<any>\(CH\.saleCreate, payload, lines\.some\(\(l\) => l\.manualPrice != null\) \? undefined : \{ quietGates: \[PRICE_GATE\] \}\)/)
  assert.match(wsale, /const repriced = e\?\.code === `GATE_REQUIRED:\$\{PRICE_GATE\}` && !editId \? await refreshListPrices\(\) : \[\]\n\s+if \(repriced\.length\) return void setPriceNotes\(repriced\)\n\s+if \(e\?\.code === `GATE_REQUIRED:\$\{PRICE_GATE\}` && !lines\.some\(\(l\) => l\.manualPrice != null\)\) window\.dispatchEvent/)
  assert.match(wsale, /if \(needsManagerPassword\(message\)\) setPriceNeedPw\(message\)\n\s+setErr\(message\)/, 'the manual-price box of session 167 stays')
  assert.match(wsale, /\{priceNotes\.length > 0 && <div className="rounded px-3 py-2 border bg-amber-100 border-amber-300[^"]*">\{priceNotes\.join\('\\n'\)\}<\/div>\}/)
  assert.match(wsale, /settings\.sale\.wholesaleReturnCodeDaysRemote,\n\s+refreshListPrices\n\s+\]\)/)
  assert.doesNotMatch(pos + wsale, /managerPassword:[^\n]*priceNotes/, 'the warning never adds a password')
  // ۴-۵۲ (با اجازهٔ مالک،۲۰۲۶-۱۱-۲۹): over-cap هم quiet می‌شود و پنجره را خودِ صفحه با پیامِ گیت باز می‌کند؛
  // هیچ گیت دیگری نباید هرگز quiet شود.
  const quieted = [...(pos + wsale).matchAll(/quietGates: \[([^\]]*)\]/g)].flatMap((m) => m[1].split(',').map((s) => s.trim()))
  assert.deepEqual([...new Set(quieted)].sort(), ['OVERCAP_GATE', 'PRICE_GATE'], 'only the price gate and the over-cap gate are ever quieted')
})
