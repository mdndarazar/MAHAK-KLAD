/**
 * ===========================================================================
 * تستِ جامعِ چرخهٔ عمرِ تغییرِ قیمت (خواستهٔ مالک — ۲۰۲۶-۱۲-۰۸)
 *
 *  ۵۰۰ کالا با قیمت و موجودی و بهای تمام‌شده ⇒
 *  تغییرِ قیمت در حالت‌های مختلف: تکی (افزایشِ مبلغی / کاهشِ درصدی / رُند /
 *  کفِ قیمت) · گروهی (چند قلم) · دسته‌ای (کلِ یک دسته) · بعضی دست نخورند ⇒
 *  فروش با قیمتِ قدیمی ⇒ تغییرِ قیمت ⇒ فروش با قیمتِ جدید ⇒
 *  برگشتِ بعد از تغییرِ قیمت (کم و زیاد) ⇒ تعویض ⇒ تعویضِ زنجیره‌ای
 *  (با تغییرِ قیمت وسطِ زنجیره) ⇒ بازگردانیِ دسته ⇒
 *  سود و ضرر · عدد آبی · پل/عددِ مرجع — باید همه دقیق باشند.
 *
 *     node --import ./test/harness/register.mjs tests/deep-e2e-price-change-500-lifecycle.mjs
 * ===========================================================================
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-price-lifecycle-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')

const { harnessClient } = await import('../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../test/harness/seed.mjs')
const { salesService } = await import('../src/main/services/SalesService.ts')
const { priceAdjustService } = await import('../src/main/services/PriceAdjustService.ts')
const { profitService } = await import('../src/main/services/management/ProfitService.ts')
const { costEngine } = await import('../src/main/services/management/CostEngine.ts')
const { physicalMovementForCustodyShift } = await import('../src/main/services/CustodyAggregateService.ts')
const { roundToStep } = await import('../src/shared/priceAdjust.ts')
const { DEFAULT_MANAGER_PASSWORD: PW } = await import('../src/shared/receipt.ts')
const { toJalaliDate } = await import('../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const n = (x) => Number(x ?? 0)
const today = toJalaliDate(new Date())

let ok = 0
let bad = 0
const eq = (label, got, want) => {
  if (got === want) { ok++; console.log(`  ✓ ${label}`) }
  else { bad++; console.log(`  ✗ ${label} — انتظار ${JSON.stringify(want)}، دریافت ${JSON.stringify(got)}`) }
}
const truthy = (label, v) => (v ? (ok++, console.log(`  ✓ ${label}`)) : (bad++, console.log(`  ✗ ${label}`)))
const phase = (t) => console.log(`\n━━ ${t} ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`)

/* ------------------------------ زمینه‌سازی ------------------------------ */
const userId = seed.user('مالکِ تستِ قیمت')
const shiftId = seed.insert('Shift', {
  name: 'صبحِ تستِ قیمت', number: 9100, dayJalali: today,
  openedAt: Date.now() - 3600_000, userId, staffConfirmed: 1
})
const cash = seed.insert('PaymentMethod', { key: 'PLC-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'PLC-CARD', label: 'کارت‌خوان', kind: 'CARD', isActive: 1, sortOrder: 2 })
const debtor = { firstName: 'مشتری', lastName: 'تستِ قیمت', phone: '09120000000' }
const priceOf = (id) => n(sql.prepare('SELECT salePrice FROM "ProductVariant" WHERE id = ?').get(id).salePrice)
const costOfRow = (id) => n(sql.prepare('SELECT purchasePrice FROM "ProductVariant" WHERE id = ?').get(id).purchasePrice)
const stockOf = (id) => n(sql.prepare('SELECT stock FROM "ProductVariant" WHERE id = ?').get(id).stock)
const itemOf = (invoiceId, variantId) => {
  const r = sql.prepare('SELECT id, qty, unitPrice, discount, lineTotal FROM "SaleInvoiceItem" WHERE invoiceId = ? AND variantId = ?').get(invoiceId, variantId)
  if (!r) throw new Error(`SaleInvoiceItem پیدا نشد: invoice=${invoiceId} variant=${variantId}`)
  return r
}
const invoiceTotal = (id) => n(sql.prepare('SELECT grandTotal FROM "SaleInvoice" WHERE id = ?').get(id).grandTotal)

/* ------------------------- ۵۰۰ کالا + انبار ------------------------- */
phase('ساختِ ۵۰۰ کالا با قیمت، موجودی و بهای تمام‌شده')
const catA = seed.category('دسته A — پوشاک')
const catB = seed.category('دسته B — لوازم')
const catC = seed.category('دسته C — مواد')
const CAT_A_N = 160, CAT_B_N = 160, CAT_C_N = 180 // جمع ۵۰۰
const variants = [] // {i, id, cat, salePrice, purchasePrice}
const purchaseItems = []
let goodsTotal = 0
for (let i = 0; i < CAT_A_N + CAT_B_N + CAT_C_N; i++) {
  const cat = i < CAT_A_N ? catA : i < CAT_A_N + CAT_B_N ? catB : catC
  const p = seed.product(`کالای شماره ${i + 1}`, cat)
  const vId = seed.variant(p, `سایز ${i + 1}`)
  const salePrice = 100_000 + (i % 40) * 25_000        // ۱۰۰هزار تا ۱٬۰۷۵هزار، گام ۲۵هزار
  const purchasePrice = Math.floor((salePrice * 6) / 10) // بهای تمام‌شده ۶۰٪
  sql.prepare('UPDATE "ProductVariant" SET stock = 30, salePrice = ?, purchasePrice = ? WHERE id = ?')
    .run(salePrice, purchasePrice, vId)
  variants.push({ i, id: vId, cat, salePrice, purchasePrice })
  purchaseItems.push({ variantId: vId, qty: 30, unitPrice: purchasePrice, lineTotal: 30 * purchasePrice })
  goodsTotal += 30 * purchasePrice
}
eq('تعداد کالاها ۵۰۰ است', variants.length, 500)

const buy = seed.insert('PurchaseInvoice', {
  invoiceNo: 9100, issuedAtJalali: today, issuedAt: Date.now(),
  goodsTotal, discountTotal: 0, grandTotal: goodsTotal, status: 'CONFIRMED'
})
for (const it of purchaseItems) {
  seed.insert('PurchaseInvoiceItem', { invoiceId: buy, ...it })
  seed.insert('StockMovement', {
    variantId: it.variantId, delta: it.qty, reason: 'PURCHASE',
    refType: 'PurchaseInvoice', refId: buy, state: 'FINAL', createdAt: Date.now()
  })
}
await costEngine.run()
console.log(`  ✓ ۵۰۰ کالا + فاکتورِ خرید (${goodsTotal.toLocaleString('en-US')} ریال بهای تمام‌شده) ثبت شد`)

/* --------------------------- کوهورتِ موضوعی --------------------------- */
const byIdx = (i) => variants[i]
const S_up = byIdx(0)          // تکی: افزایشِ مبلغی
const S_down = byIdx(1)        // تکی: کاهشِ درصدی — موضوعِ برگشتِ جزئی
const S_round = byIdx(2)       // تکی: کاهشِ مبلغی با رُندِ ۱۰۰۰
const S_floor = byIdx(3)       // تکی: کفِ قیمت ⇒ نباید لمس شود
const G_cohort = variants.slice(10, 20)   // ۱۰ قلمِ گروهی (همه در دسته A)
const G0 = G_cohort[0], G2 = G_cohort[2]
const C_up = byIdx(160)        // عضوِ دسته B — موضوعِ دستهای
const C_chain = byIdx(161)     // عضوِ دسته B — حلقهٔ اولِ زنجیره
const U1 = byIdx(499)          // دستنخورده (کنترل)
const U2 = byIdx(498)          // دستنخورده تا بچهٔ بازگردانی
const U3 = byIdx(497)          // فقط تغییرِ قیمتِ خرید
const M1 = byIdx(50), M2 = byIdx(51), M3 = byIdx(200), M4 = byIdx(400) // فاکتورِ چندقلمی

const initialSale = new Map(variants.map((v) => [v.id, v.salePrice]))
const initialCost = new Map(variants.map((v) => [v.id, v.purchasePrice]))

/* ------------------- دفترِ انتظار (درآمد/بهای تمام‌شده/نقد) ------------------- */
let expRevenue = 0
let cashIn = 0, cardIn = 0, cashOut = 0, cardOut = 0
const netQty = new Map() // variantId ⇒ تعدادِ خالصِ فروش‌خورده
const trackSaleLines = (lines) => {
  let total = 0
  for (const l of lines) {
    const net = l.qty * l.unitPrice - (l.discount || 0)
    expRevenue += net
    total += net
    netQty.set(l.variantId, (netQty.get(l.variantId) || 0) + l.qty)
  }
  return total
}
const trackReturnLines = (lines) => {
  let total = 0
  for (const l of lines) {
    const net = l.qty * l.unitPrice - (l.discount || 0)
    expRevenue -= net
    total += net
    netQty.set(l.variantId, (netQty.get(l.variantId) || 0) - l.qty)
  }
  return total
}
const expFifo = () => [...netQty.entries()].reduce((s, [vId, q]) => s + q * (initialCost.get(vId) ?? costOfRow(vId)), 0)

/* --------------------- شمارنده‌های عدد آبی / پل --------------------- */
async function expectBlue(label) {
  const report = await salesService.reportRows({ shiftId })
  eq(`${label}: نقدِ دریافتی`, n(report.totals.cashTotal), cashIn)
  eq(`${label}: کارتِ دریافتی`, n(report.totals.cardTotal), cardIn)
  eq(`${label}: بازپرداختِ نقدی`, n(report.totals.refundCashTotal), cashOut)
  eq(`${label}: بازپرداختِ کارتی`, n(report.totals.refundCardTotal), cardOut)
  eq(`${label}: پل بدونِ مغایرت (unexplained=0)`, n(report.accounting.bridge.unexplained), 0)
  const expectedBlue = cashIn + cardIn - cashOut - cardOut
  eq(`${label}: عدد آبی`, n(await physicalMovementForCustodyShift(shiftId)), expectedBlue)
}

const sale = async (label, lines, { useCard = false, unitPriceOverride = null } = {}) => {
  const ls = lines.map((l) => ({
    variantId: l.variantId, qty: l.qty,
    unitPrice: unitPriceOverride ?? l.unitPrice, discount: l.discount || 0, tax: 0
  }))
  const total = trackSaleLines(ls)
  const inv = await salesService.create({
    debtor, userId, shiftId, lines: ls,
    payments: [{ methodId: useCard ? card : cash, amount: total, destination: useCard ? 'CARD' : 'CASH' }]
  })
  if (useCard) cardIn += total; else cashIn += total
  console.log(`  • فروشِ «${label}» = ${total.toLocaleString('en-US')} ریال`)
  return { id: n(inv.id), total, lines: ls }
}

/* ================================ فاز ۱ ================================ */
phase('فاز ۱ — فروش با قیمت‌های قدیمی (قبل از هر تغییری)')
const oldUp = priceOf(S_up.id), oldDown = priceOf(S_down.id), oldG0 = priceOf(G0.id)
const oldG2 = priceOf(G2.id), oldCup = priceOf(C_up.id), oldU1 = priceOf(U1.id)
const oldM1 = priceOf(M1.id), oldM2 = priceOf(M2.id), oldM3 = priceOf(M3.id), oldM4 = priceOf(M4.id)

const sale_oldUp = await sale('قدیمیِ S_up', [{ variantId: S_up.id, qty: 1, unitPrice: oldUp }])
const sale_oldG0 = await sale('قدیمیِ G0', [{ variantId: G0.id, qty: 1, unitPrice: oldG0 }])
const sale_oldCup = await sale('قدیمیِ C_up با کارت', [{ variantId: C_up.id, qty: 1, unitPrice: oldCup }], { useCard: true })
const sale_multi = await sale('چندقلمیِ مخلوط', [
  { variantId: S_down.id, qty: 2, unitPrice: oldDown },
  { variantId: M1.id, qty: 1, unitPrice: oldM1 },
  { variantId: M2.id, qty: 1, unitPrice: oldM2, discount: 50_000 },
  { variantId: M4.id, qty: 1, unitPrice: oldM4 }
])
const sale_srcExchange = await sale('مبدأِ تعویض', [{ variantId: G2.id, qty: 1, unitPrice: oldG2 }])
const sale_chainHop = await sale('حلقهٔ اولِ زنجیره', [{ variantId: C_chain.id, qty: 1, unitPrice: priceOf(C_chain.id) }])
await expectBlue('پس از فاز ۱')

/* ================================ فاز ۲ ================================ */
phase('فاز ۲ — تغییرِ قیمت در حالت‌های مختلف (تکی/گروهی/دسته‌ای)')

// ۱) تکی — افزایشِ مبلغی
const r1 = await priceAdjustService.apply({
  kind: 'INCREASE', mode: 'AMOUNT', value: 500_000, scope: 'VARIANTS',
  variantIds: [S_up.id], target: 'SALE', userId, password: PW, note: 'تکیِ افزایشی'
})
eq('افزایشِ تکی: ۱ قلم تغییر کرد', r1.changedCount, 1)
eq('S_up ۵۰۰هزار گران شد', priceOf(S_up.id), oldUp + 500_000)

// ۲) تکی — کاهشِ درصدی
const r2 = await priceAdjustService.apply({
  kind: 'DECREASE', mode: 'PERCENT', value: 10, scope: 'VARIANTS',
  variantIds: [S_down.id], target: 'SALE', userId, password: PW, note: 'تکیِ کاهشی'
})
eq('کاهشِ درصدیِ تکی: ۱ قلم', r2.changedCount, 1)
eq('S_down ۱۰٪ ارزان شد', priceOf(S_down.id), oldDown - Math.round(oldDown * 10 / 100))

// ۳) تکی — کاهشِ مبلغی با رُندِ ۱۰۰۰
const r3 = await priceAdjustService.apply({
  kind: 'DECREASE', mode: 'AMOUNT', value: 7_777, scope: 'VARIANTS',
  variantIds: [S_round.id], target: 'SALE', userId, password: PW, round: 1000, note: 'رُند'
})
const wantRoundPrice = roundToStep(initialSale.get(S_round.id) - 7_777, 1000)
eq('رُندِ ۱۰۰۰ اعمال شد', priceOf(S_round.id), wantRoundPrice)
eq('تغییرِ رُنددار: ۱ قلم', r3.changedCount, 1)

// ۴) تکی — کفِ قیمت: کالایی که زیرِ کف است با «کاهش» لمس نمی‌شود؛
//    اگر هیچ قیمتی عوض نشود، سیستم بچهٔ خالی نمی‌سازد و با پیامِ فارسی رد می‌کند.
let r4Err = null
try {
  await priceAdjustService.apply({
    kind: 'DECREASE', mode: 'AMOUNT', value: 100_000, scope: 'VARIANTS',
    variantIds: [S_floor.id], target: 'SALE', userId, password: PW,
    minPrice: initialSale.get(S_floor.id), note: 'کفِ قیمت'
  })
} catch (e) { r4Err = e }
truthy('کفِ قیمت: سیستم با پیامِ فارسیِ «هیچ کالایی عوض نمی‌شود» رد کرد',
  r4Err && String(r4Err.message).includes('هیچ کالایی عوض نمی‌شود'))
eq('کفِ قیمت: قیمت دست‌نخورده ماند', priceOf(S_floor.id), initialSale.get(S_floor.id))

// ۵) گروهی — ۱۰ قلم با هم
const r5 = await priceAdjustService.apply({
  kind: 'DECREASE', mode: 'AMOUNT', value: 30_000, scope: 'VARIANTS',
  variantIds: G_cohort.map((v) => v.id), target: 'SALE', userId, password: PW, note: 'گروهی'
})
eq('گروهی: ۱۰ قلم تغییر کرد', r5.changedCount, 10)
for (const g of G_cohort) eq(`گروهی: ${g.id} ۳۰هزار ارزان‌تر`, priceOf(g.id), initialSale.get(g.id) - 30_000)

// ۶) دسته‌ای — کلِ دسته B ۱۵٪ گران‌تر
const r6 = await priceAdjustService.apply({
  kind: 'INCREASE', mode: 'PERCENT', value: 15, scope: 'CATEGORY',
  categoryId: catB, target: 'SALE', userId, password: PW, note: 'دسته‌ای'
})
eq('دسته‌ای: ۱۶۰ قلمِ دسته B تغییر کرد', r6.changedCount, CAT_B_N)
eq('C_up ۱۵٪ گران شد', priceOf(C_up.id), initialSale.get(C_up.id) + Math.round(initialSale.get(C_up.id) * 15 / 100))

// ۷) بچهٔ بازگردانی (بعداً revert می‌شود)
const r7 = await priceAdjustService.apply({
  kind: 'DECREASE', mode: 'PERCENT', value: 20, scope: 'VARIANTS',
  variantIds: [U2.id], target: 'SALE', userId, password: PW, note: 'بچهٔ بازگردانی'
})
eq('بچهٔ بازگردانی: ۱ قلم', r7.changedCount, 1)
eq('U2 ۲۰٪ ارزان شد', priceOf(U2.id), roundToStep(initialSale.get(U2.id) * 0.8, 1))

// ۸) قیمتِ خرید با تغییرِ گروهی عمداً بسته است — بهای خرید فقط از فاکتورِ خریدِ واقعی می‌آید
let r8Err = null
try {
  await priceAdjustService.apply({
    kind: 'INCREASE', mode: 'AMOUNT', value: 5_000, scope: 'VARIANTS',
    variantIds: [U3.id], target: 'PURCHASE', userId, password: PW, note: 'خرید'
  })
} catch (e) { r8Err = e }
truthy('قیمتِ خرید با پیامِ «قیمت خرید بسته است» رد شد',
  r8Err && String(r8Err.message).includes('قیمت خرید') && String(r8Err.message).includes('بسته است'))
eq('قیمتِ خریدِ U3 دست‌نخورده ماند', costOfRow(U3.id), initialCost.get(U3.id))
eq('قیمتِ فروشِ U3 دست‌نخورده', priceOf(U3.id), initialSale.get(U3.id))

// — علامتِ اصلی: دقیقاً همین ۱۷۴ قلم عوض شد، بقیهٔ ۵۰۰ قلم نه —
const afterPrices = new Map(variants.map((v) => [v.id, priceOf(v.id)]))
const expectedChanged = new Set([
  S_up.id, S_down.id, S_round.id, U2.id,
  ...G_cohort.map((v) => v.id),
  ...variants.filter((v) => v.cat === catB).map((v) => v.id)
])
const reallyChanged = variants.filter((v) => afterPrices.get(v.id) !== initialSale.get(v.id)).map((v) => v.id)
eq('تعدادِ قلم‌هایِ تغییرکرده دقیقاً ۱۷۴ است', reallyChanged.length, 174)
eq('集合ِ قلم‌هایِ تغییرکرده دقیقاً همانِ خواسته‌شده است',
  JSON.stringify(reallyChanged.sort((a, b) => a - b)), JSON.stringify([...expectedChanged].sort((a, b) => a - b)))
eq('کنترلِ U1 دست‌نخورده', priceOf(U1.id), initialSale.get(U1.id))
eq('کنترلِ M1..M4 (غیرِ S_down) دست‌نخورده', priceOf(M1.id) + priceOf(M2.id) + priceOf(M4.id), oldM1 + oldM2 + oldM4)
eq('کنترلِ S_floor دست‌نخورده', priceOf(S_floor.id), initialSale.get(S_floor.id))

const newUp = priceOf(S_up.id), newDown = priceOf(S_down.id), newG0 = priceOf(G0.id)
const newG2 = priceOf(G2.id), newCup = priceOf(C_up.id)
console.log(`  • قیمت‌هایِ جدید: S_up ${newUp.toLocaleString('en-US')} · G0 ${newG0.toLocaleString('en-US')} · C_up ${newCup.toLocaleString('en-US')}`)

/* ================================ فاز ۳ ================================ */
phase('فاز ۳ — فروش با قیمت‌های جدید (و یک فروشِ دستی با قیمتِ قدیمی)')
const sale_newUp = await sale('جدیدِ S_up', [{ variantId: S_up.id, qty: 1, unitPrice: newUp }])
const sale_newG0 = await sale('جدیدِ G0', [{ variantId: G0.id, qty: 1, unitPrice: newG0 }])
const sale_newCup = await sale('جدیدِ C_up با کارت', [{ variantId: C_up.id, qty: 1, unitPrice: newCup }], { useCard: true })
const sale_newU1 = await sale('کنترلِ U1 (بدونِ تغییر)', [{ variantId: U1.id, qty: 1, unitPrice: oldU1 }])
// فروشنده دستی قیمتِ قدیمی (زیرِ قیمتِ مرجعِ ۶۰۰هزار) می‌زند:
// بدونِ رمزِ مدیر باید رد شود (گیتِ «قیمت مرجع») —
let belowRefErr = null
try {
  await salesService.create({
    debtor, userId, shiftId,
    lines: [{ variantId: S_up.id, qty: 1, unitPrice: oldUp, discount: 0, tax: 0 }],
    payments: [{ methodId: cash, amount: oldUp, destination: 'CASH' }]
  })
} catch (e) { belowRefErr = e }
truthy('فروشِ زیرِ قیمتِ مرجع بدونِ رمزِ مدیر رد شد',
  belowRefErr && String(belowRefErr.message).includes('قیمت مرجع'))
// با رمزِ مدیر پذیرفته می‌شود و همان قیمتِ تایپ‌شده (قدیمی) ثبت می‌شود
const manualLines = [{ variantId: S_up.id, qty: 1, unitPrice: oldUp, discount: 0, tax: 0 }]
const manualTotal = trackSaleLines(manualLines)
const invManual = await salesService.create({
  debtor, userId, shiftId, lines: manualLines, managerPassword: PW,
  payments: [{ methodId: cash, amount: manualTotal, destination: 'CASH' }]
})
cashIn += manualTotal
eq('فروشِ دستی با رمزِ مدیر دقیقاً با قیمتِ تایپ‌شدهِ قدیمی ثبت شد',
  n(itemOf(n(invManual.id), S_up.id).unitPrice), oldUp)
eq('فروشِ دستی = همان مبلغِ تایپ‌شده', invoiceTotal(n(invManual.id)), oldUp)
await expectBlue('پس از فاز ۳')

/* ================================ فاز ۴ ================================ */
phase('فاز ۴ — برگشتِ بعد از تغییرِ قیمت (قیمتِ فاکتور باید ملاک باشد)')

// ۴.۱ برگشتِ کاملِ فروشِ قدیمیِ S_up — قیمت ۵۰۰هزار گران‌تر شده
const ret1 = await salesService.createReturn({
  userId, shiftId, invoiceId: sale_oldUp.id, full: true, refundMethod: 'CASH'
})
const ret1Lines = trackReturnLines(sale_oldUp.lines)
eq('برگشتِ بعد از گران‌شدن = قیمتِ فاکتور (قدیمی)، نه قیمتِ جدید', n(ret1.refundAmount), ret1Lines)
const ret1Row = sql.prepare('SELECT refundAmount, total FROM "SaleReturn" ORDER BY id DESC LIMIT 1').get()
eq('ردیفِ SaleReturn هم همان مبلغ را دارد', n(ret1Row.refundAmount), ret1Lines)
eq('totalِ برگشت هم قیمتِ فاکتور است', n(ret1Row.total), ret1Lines)
cashOut += ret1Lines

// ۴.۲ برگشتِ کاملِ فروشِ قدیمیِ G0 — قیمت ۳۰هزار ارزان‌تر شده (برگشت باید گران‌تر از فعلی باشد)
const ret2 = await salesService.createReturn({
  userId, shiftId, invoiceId: sale_oldG0.id, full: true, refundMethod: 'CASH'
})
const ret2Lines = trackReturnLines(sale_oldG0.lines)
eq('برگشتِ بعد از ارزان‌شدن = قیمتِ فاکتور (قدیمی)', n(ret2.refundAmount), ret2Lines)
cashOut += ret2Lines

// ۴.۳ برگشتِ جزئی از فاکتورِ چندقلمی (۱ از ۲ عددِ S_down — با قیمتِ قدیمی)
const sdItem = itemOf(sale_multi.id, S_down.id)
const ret3 = await salesService.createReturn({
  userId, shiftId, invoiceId: sale_multi.id, full: false,
  lines: [{ saleItemId: n(sdItem.id), qty: 1 }], refundMethod: 'CASH'
})
const ret3Net = trackReturnLines([{ variantId: S_down.id, qty: 1, unitPrice: oldDown, discount: 0 }])
eq('برگشتِ جزئی = ۱×قیمتِ قدیمیِ S_down', n(ret3.refundAmount), ret3Net)
cashOut += ret3Net

// ۴.۴ برگشتِ کاملِ فروشِ کارتیِ قدیمیِ C_up (قیمت ۱۵٪ گران شده) —
// بازپرداختِ مستقیمِ کارتِ پوز قفل است و فقط با تأییدِ مدیر (رمز + دلیل) باز می‌شود
let cardLockedErr = null
try {
  await salesService.createReturn({
    userId, shiftId, invoiceId: sale_oldCup.id, full: true, refundMethod: 'CARD'
  })
} catch (e) { cardLockedErr = e }
truthy('بازپرداختِ کارتِ پوز بدونِ تأییدِ مدیر قفل است',
  cardLockedErr && String(cardLockedErr.message).includes('قفل است'))
const ret4 = await salesService.createReturn({
  userId, shiftId, invoiceId: sale_oldCup.id, full: true, refundMethod: 'CARD',
  cardPosOverride: { acknowledgedNoReverse: true, reason: 'برگشتِ تستِ چرخهٔ قیمت', managerPassword: PW }
})
const ret4Lines = trackReturnLines(sale_oldCup.lines)
eq('برگشتِ کارتیِ تأییدشده = قیمتِ فاکتورِ قدیمی', n(ret4.refundAmount), ret4Lines)
cardOut += ret4Lines

// ۴.۵ موجودیِ برگشت‌خورده برگشت + فروشِ دوباره با قیمتِ جدید
// S_up: ۳ فروش (قدیمی/جدید/دستی) −۳ ، برگشتِ فاکتورِ قدیمی +۱ ⇒ ۲۸
eq('موجودیِ S_up بعد از برگشت +۱ شد', stockOf(S_up.id), 28)
const sale_resell = await sale('فروشِ دوبارهٔ S_up با قیمتِ جدید', [{ variantId: S_up.id, qty: 1, unitPrice: newUp }])
await expectBlue('پس از فاز ۴')

/* ================================ فاز ۵ ================================ */
phase('فاز ۵ — تعویض و تعویضِ زنجیره‌ای با تغییرِ قیمت وسطِ زنجیره')

// ۵.۱ تعویض: منبعِ قدیمی (G2 که بعد از فروش ارزان‌تر شد) ⇒ جایگزینِ S_up با قیمتِ جدید
const srcItem = itemOf(sale_srcExchange.id, G2.id)
const linesE1 = [{ saleItemId: n(srcItem.id), qty: 1 }]
const replE1 = [{ variantId: S_up.id, qty: 1, unitPrice: priceOf(S_up.id), discount: 0, tax: 0 }]
const prevE1 = await salesService.previewExchangeFunding({ invoiceId: sale_srcExchange.id, lines: linesE1, replacements: replE1 })
eq('پیش‌نمایشِ تعویض ۱ در دسترس است', prevE1.ok, true)
const diffE1 = priceOf(S_up.id) - oldG2
eq('اختلافِ تعویض ۱ = قیمتِ جدیدِ جایگزین − قیمتِ فاکتورِ منبع', n(prevE1.effectiveDiff), diffE1)
const ex1 = await salesService.createExchange({
  userId, shiftId, invoiceId: sale_srcExchange.id, lines: linesE1, replacements: replE1,
  expectedSettlementDiff: n(prevE1.effectiveDiff), idempotencyKey: 'plc-ex-1',
  ...(diffE1 > 0 ? { methodId: cash } : { refundMode: 'CASH' })
})
// منبع برگشت می‌خورد (درآمدِ منبع برمی‌گردد + کالا به انبار) و فاکتورِ جایگزین فروشِ تازه است
trackReturnLines([{ variantId: G2.id, qty: 1, unitPrice: oldG2, discount: 0 }])
const child1 = n(ex1.exchangeInvoiceId)
trackSaleLines([{ variantId: S_up.id, qty: 1, unitPrice: priceOf(S_up.id), discount: 0 }])
if (diffE1 > 0) cashIn += diffE1; else cashOut += -diffE1
eq('تعویض ۱: درآمدِ منبع با قیمتِ فاکتورِ قدیمی برگشت', n(sql.prepare('SELECT total FROM "SaleReturn" ORDER BY id DESC LIMIT 1').get().total), oldG2)
eq('تعویض ۱: فاکتورِ جایگزین با قیمتِ جدیدِ S_up', invoiceTotal(child1), priceOf(S_up.id))
eq('تعویض ۱: نقدِ دریافتیِ اختلاف', n(ex1.cashReceived), Math.max(diffE1, 0))
eq('تعویض ۱: نقدِ بازگشتیِ اختلاف', n(ex1.cashRefunded), Math.max(-diffE1, 0))

// ۵.۲ تغییرِ قیمت وسطِ زنجیره: G0 باز هم ۴۰هزار گران‌تر می‌شود
const beforeMidBump = priceOf(G0.id)
await priceAdjustService.apply({
  kind: 'INCREASE', mode: 'AMOUNT', value: 40_000, scope: 'VARIANTS',
  variantIds: [G0.id], target: 'SALE', userId, password: PW, note: 'وسطِ زنجیره'
})
eq('G0 وسطِ زنجیره ۴۰هزار گران‌تر شد', priceOf(G0.id), beforeMidBump + 40_000)

// ۵.۳ تعویضِ حلقهٔ ۲: جایگزینیِ فاکتورِ جایگزینِ اول با G0 (قیمتِ تازه) — اختلافِ منفی ⇒ بازپرداخت نقدی
const child1Item = itemOf(child1, S_up.id)
const linesE2 = [{ saleItemId: n(child1Item.id), qty: 1 }]
const replE2 = [{ variantId: G0.id, qty: 1, unitPrice: priceOf(G0.id), discount: 0, tax: 0 }]
const prevE2 = await salesService.previewExchangeFunding({ invoiceId: child1, lines: linesE2, replacements: replE2 })
const diffE2 = priceOf(G0.id) - priceOf(S_up.id)
eq('اختلافِ تعویض ۲ (منفی)', n(prevE2.effectiveDiff), diffE2)
const ex2 = await salesService.createExchange({
  userId, shiftId, invoiceId: child1, lines: linesE2, replacements: replE2,
  expectedSettlementDiff: n(prevE2.effectiveDiff), idempotencyKey: 'plc-ex-2',
  ...(diffE2 > 0 ? { methodId: cash } : { refundMode: 'CASH' })
})
trackReturnLines([{ variantId: S_up.id, qty: 1, unitPrice: newUp, discount: 0 }])
const child2 = n(ex2.exchangeInvoiceId)
trackSaleLines([{ variantId: G0.id, qty: 1, unitPrice: priceOf(G0.id), discount: 0 }])
if (diffE2 > 0) cashIn += diffE2; else cashOut += -diffE2
eq('تعویض ۲: فاکتورِ جایگزین با قیمتِ تازهٔ G0', invoiceTotal(child2), priceOf(G0.id))
eq('تعویض ۲: بازپرداختِ نقدیِ اختلاف', n(ex2.cashRefunded), Math.max(-diffE2, 0))

// ۵.۴ حلقهٔ ۳ (زنجیرهٔ سه‌پله): جایگزینی با C_up به قیمتِ جدیدِ دسته‌ای
const child2Item = itemOf(child2, G0.id)
const linesE3 = [{ saleItemId: n(child2Item.id), qty: 1 }]
const replE3 = [{ variantId: C_up.id, qty: 1, unitPrice: priceOf(C_up.id), discount: 0, tax: 0 }]
const prevE3 = await salesService.previewExchangeFunding({ invoiceId: child2, lines: linesE3, replacements: replE3 })
const diffE3 = priceOf(C_up.id) - priceOf(G0.id)
const ex3 = await salesService.createExchange({
  userId, shiftId, invoiceId: child2, lines: linesE3, replacements: replE3,
  expectedSettlementDiff: n(prevE3.effectiveDiff), idempotencyKey: 'plc-ex-3',
  ...(diffE3 > 0 ? { methodId: cash } : { refundMode: 'CASH' })
})
trackReturnLines([{ variantId: G0.id, qty: 1, unitPrice: priceOf(G0.id), discount: 0 }])
const child3 = n(ex3.exchangeInvoiceId)
trackSaleLines([{ variantId: C_up.id, qty: 1, unitPrice: priceOf(C_up.id), discount: 0 }])
if (diffE3 > 0) cashIn += diffE3; else cashOut += -diffE3
eq('تعویض ۳ (حلقهٔ سوم): فاکتورِ جایگزین با قیمتِ جدیدِ C_up', invoiceTotal(child3), priceOf(C_up.id))
truthy('زنجیرهٔ سه‌پله کامل شد', child1 && child2 && child3)

// ۵.۵ برگشتِ کاملِ آخرین حلقهٔ زنجیره
const ret5 = await salesService.createReturn({
  userId, shiftId, invoiceId: child3, full: true, refundMethod: 'CASH'
})
const ret5Lines = trackReturnLines([{ variantId: C_up.id, qty: 1, unitPrice: priceOf(C_up.id), discount: 0 }])
eq('برگشتِ آخرین حلقه = قیمتِ همان فاکتور', n(ret5.refundAmount), ret5Lines)
cashOut += ret5Lines
await expectBlue('پس از فاز ۵')

/* ================================ فاز ۶ ================================ */
phase('فاز ۶ — بازگردانیِ دستهٔ قیمتِ U2')
const rev = await priceAdjustService.revert({ batchId: r7.batchId, userId, password: PW })
truthy('بازگردانی انجام شد', n(rev.restoredCount) >= 1)
eq('قیمتِ U2 دقیقاً به حالتِ اول برگشت', priceOf(U2.id), initialSale.get(U2.id))
eq('بقیهٔ تغییرها دست‌نخورده ماند (S_up)', priceOf(S_up.id), newUp)

/* ================================ فاز ۷ ================================ */
phase('فاز ۷ — سود و ضرر')
await costEngine.run()
const profit = await profitService.profit({ fromJalali: today, toJalali: today })
const wantRevenue = expRevenue
const wantFifo = expFifo()
const wantProfit = wantRevenue - wantFifo
eq('درآمد (سود) دقیقاً با دفترِ سناریو می‌خواند', n(profit.revenue), wantRevenue)
eq('بهای تمام‌شدهٔ FIFO دقیقاً با دفترِ سناریو می‌خواند', n(profit.fifoCost), wantFifo)
eq('سودِ خالص = درآمد − بهای تمام‌شده', n(profit.realProfit), wantProfit)

// صلیبِ مستقل از دیتابیس: Σ فاکتورها − Σ برگشت‌ها باید همان درآمد باشد
const sumInvoices = n(sql.prepare('SELECT COALESCE(SUM(grandTotal),0) s FROM "SaleInvoice"').get().s)
const sumReturns = n(sql.prepare('SELECT COALESCE(SUM(total),0) s FROM "SaleReturn"').get().s)
eq('صلیبِ دیتابیس: Σ فاکتور − Σ برگشت = درآمد', sumInvoices - sumReturns, wantRevenue)

// قیمت‌های فروش هرگز نباید روی بهای تمام‌شده اثر بگذارند (قیمتِ خرید هم عمداً بسته است)
truthy('سودِ خالص منطقی است (درآمد > 0 و سود = درآمد − هزینه)', wantProfit > 0 && wantProfit === wantRevenue - wantFifo)

/* ================================ فاز ۸ ================================ */
phase('فاز ۸ — تطابقِ موجودی با دفترِ انبار (برای همهٔ ۵۰۰ کالا)')
let stockMismatches = 0
for (const v of variants) {
  const actual = stockOf(v.id)
  const ledger = n(sql.prepare('SELECT COALESCE(SUM(delta),0) d FROM "StockMovement" WHERE variantId = ?').get(v.id).d)
  // موجودیِ اولیهٔ ۳۰ خودش از حرکتِ خرید (+۳۰) می‌آید ⇒ کش باید دقیقاً برابرِ دفتر باشد
  if (actual !== ledger) { stockMismatches++; console.log(`  ✗ کالا ${v.id}: کش=${actual} دفتر=${ledger}`) }
}
eq('موجودیِ کش = دفترِ حرکتِ انبار برای همهٔ ۵۰۰ کالا', stockMismatches, 0)

await expectBlue('نهايي')

/* ------------------------------ جمع‌بندی ------------------------------ */
console.log(`\n════════════════════════════════════════`)
console.log(`نتیجهٔ چرخهٔ تغییرِ قیمت: ${ok} PASS · ${bad} FAIL`)
console.log(`درآمد=${wantRevenue.toLocaleString('en-US')} · هزینه=${wantFifo.toLocaleString('en-US')} · سود=${wantProfit.toLocaleString('en-US')}`)
console.log(`عدد آبی=${(cashIn + cardIn - cashOut - cardOut).toLocaleString('en-US')} (نقد ${cashIn} + کارت ${cardIn} − بازپرداخت ${cashOut + cardOut})`)
if (bad > 0) process.exitCode = 1
