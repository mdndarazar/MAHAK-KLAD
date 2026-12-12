/**
 * دفتر آزمون ۴-۹۴ — قالب «کارت هدیه» برای کارت‌های صادرشده توسط مدیریت (تکی و گروهی).
 *
 *  - کارت گروهی دستهٔ «مردانه»: نام دسته، عنوان دسته و نام شرکت روی کارت؛ جملهٔ کارکنان، ساعت صدور، «وضعیت» و
 *    «استفاده‌شده ۰» نه؛ مبلغ درشت با سطر تومان؛ قاعدهٔ باقی‌مانده به زبان مشتری؛ «غیرقابل نقد شدن» (بند ۴-۳۲) می‌ماند.
 *  - چک‌باکس «مبلغ روی کارت هدیه چاپ شود» خاموش ⇐ نه مبلغ، نه تومان، نه مانده؛ عنوان خودکار دسته (که مبلغ دارد) هرگز.
 *  - اعتبار برگشت ⇐ همان برگهٔ امروز با مبلغ؛ نوارهای «نسخه‌ی مجدد» و «باطل شده» مثل امروز بالای برگه.
 *  - کالاهای مجاز با نام (تا ۳ و «و N مورد دیگر»)؛ بی محدودیت ⇐ «همهٔ کالاها»؛ بی انقضا ⇐ «بدون تاریخ انقضا».
 *  - اندازه‌های CSS برگهٔ امروز دست نمی‌خورند؛ کاغذ پهن ⇐ دو کارت کنار هم؛ پیش‌نمایش زندهٔ تنظیمات.
 *
 *   node --import ./test/harness/register.mjs tests/test-log/tl-4-94-gift-card.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = mkdtempSync(join(tmpdir(), 'mahak-tl-4-94-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
register('../audit-fixes/support/s129-hooks.mjs', import.meta.url)

await import('../audit-fixes/support/s129-electron-mock.mjs')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { printService } = await import('../../src/main/services/PrintService.ts')
const tplMod = await import('../../src/main/print/templates.ts')
const { creditTomanText, creditJalaliLong, creditGiftScopeText, creditGiftRemainderRule, creditGiftDedication } = tplMod
const { DEFAULT_MANAGER_PASSWORD: PW, SETTING_KEYS, DEFAULT_RECEIPT_TEMPLATE, parseReceiptTemplate } = await import('../../src/shared/receipt.ts')
const { DEFAULT_CREDIT_SETTINGS } = await import('../../src/shared/credit.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db
const BANNER = 'باطل شده — غیرقابل استفاده'
const MONTH = /^معتبر تا [۰-۹]{1,2} (فروردین|اردیبهشت|خرداد|تیر|مرداد|شهریور|مهر|آبان|آذر|دی|بهمن|اسفند) [۰-۹]{4}$/
/** همان استخراج سطرهای ابزار اعتبار خرید (`htmlLines`). */
const lines = (html) =>
  html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<br\s*\/?>/g, '\n').replace(/<\/(div|h1|tr|p|section)>/g, '\n')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').split('\n').map((x) => x.trim()).filter(Boolean)
const css = (html) => (html.match(/<style>([\s\S]*?)<\/style>/) ?? [])[1] ?? ''
const first = (html, re) => (css(html).match(re) ?? [])[1] ?? null
const useTemplate = (extra = {}) =>
  seed.setting(SETTING_KEYS.receiptTemplate, {
    ...DEFAULT_RECEIPT_TEMPLATE, shopName: 'پوشاک مهک', phone: '021-22334455', giftAddress: 'تهران، ولیعصر، پلاک 123', ...extra
  })
const useCreditPaper = (paper) => seed.setting(SETTING_KEYS.creditSettings, { ...DEFAULT_CREDIT_SETTINGS, paper })
const codeOf = (id) => String(seed.one('SELECT code FROM "StoreCredit" WHERE id = ?', id).code)

const userId = seed.user('مدیر ۴-۹۴')
const catM = seed.category('مردانه')
useTemplate()
useCreditPaper('A6')

const bulk = async (extra = {}) => {
  const r = await storeCreditService.bulkIssue({
    count: 2, amountEach: 5_000_000, days: 60, restrictScope: 'CATEGORY', restrictCategoryIds: [catM], holderCompany: 'آرکاجین',
    managerPassword: PW, userId, ...extra
  })
  return seed.rows('SELECT id FROM "StoreCredit" WHERE batchId = ? ORDER BY id', Number(r.batchId ?? r.batch?.id)).map((x) => Number(x.id))
}
const manual = async (extra = {}) =>
  (await storeCreditService.issueManual({ amount: 1_250_000, multiUse: false, carryRemainder: true, restrictScope: 'ALL', managerPassword: PW, userId, ...extra })).id

const [cardId, cardId2] = await bulk({ title: 'بن خرید نوروز آرکاجین', note: 'هدیهٔ فروشگاه به کارکنان' })

test('کارت گروهی «مردانه»: نام دسته، عنوان دسته و شرکت روی کارت؛ جملهٔ کارکنان و ردیف‌های داخلی نه', async () => {
  const html = await printService.creditHtml(cardId)
  const text = lines(html)
  assert.equal(html.split('<div class="doc">').length - 1, 1, 'قاب `.doc` همان برگهٔ امروز (شمارش سندها ثابت)')
  assert.ok(html.includes('<div class="doc"><div class="gc">'))
  assert.deepEqual(text.slice(0, 2), ['پوشاک مهک', 'بن خرید نوروز آرکاجین'], 'نام فروشگاه و سپس نوار عنوان دسته')
  assert.ok(text.includes('تقدیم به کارکنان گرامی شرکت آرکاجین'))
  assert.ok(text.includes('۵٬۰۰۰٬۰۰۰ ریال') && text.includes('(۵۰۰ هزار تومان)'))
  assert.ok(text.includes('قابل استفاده برای مردانه'), 'نام دسته، نه «(۱ دسته)»')
  assert.ok(text.some((l) => MONTH.test(l)), text.join(' | '))
  assert.ok(text.includes('هدیهٔ فروشگاه به کارکنان'), 'توضیح دسته پیام کارت است')
  assert.ok(text.includes(codeOf(cardId)) && html.includes(`alt="${codeOf(cardId)}"`), 'کد یکپارچه و بارکد همان کد')
  assert.ok(text.includes('• باقی‌ماندهٔ خرید روی همین کارت می‌ماند.'))
  assert.ok(text.includes('• غیرقابل نقد شدن: قابل تبدیل به وجه نقد نیست.'))
  assert.ok(text.includes('تهران، ولیعصر، پلاک ۱۲۳ · ۰۲۱-۲۲۳۳۴۴۵۵') && html.includes('<bdi dir="ltr">۰۲۱-۲۲۳۳۴۴۵۵</bdi>'))
  for (const gone of ['اعتبار از لحظه‌ی صدور', 'وضعیت', 'استفاده‌شده', 'تاریخ صدور', 'سند اعتبار خرید', 'یک‌بارمصرف', 'دسته)', 'صادرشده توسط مدیریت'])
    assert.ok(!html.includes(gone), `«${gone}» روی کارت هدیه نیست`)
  assert.ok(!/[۰-۹]{1,2}:[۰-۹]{2}/.test(text.join('\n')), 'ساعت صدور چاپ نمی‌شود')
  // چاپ گروهی همان بدنه
  const br = await printService.creditBatchRender({ ids: [cardId, cardId2] })
  assert.equal(br.html.split('<div class="doc"><div class="gc">').length - 1, 2)
  // پیام: توضیح خود کارت، وگرنه توضیح دسته
  sql.prepare('UPDATE "StoreCredit" SET note = ? WHERE id = ?').run('پیام خود کارت', cardId2)
  assert.ok(lines(await printService.creditHtml(cardId2)).includes('پیام خود کارت'))
  sql.prepare('UPDATE "StoreCredit" SET note = NULL WHERE id = ?').run(cardId2)
  assert.ok(lines(await printService.creditHtml(cardId2)).includes('هدیهٔ فروشگاه به کارکنان'), 'بی توضیح کارت ⇐ توضیح دسته')
})

test('چک‌باکس مبلغ خاموش ⇐ نه مبلغ، نه تومان، نه مانده؛ عنوان خودکار دسته (با مبلغ) هرگز چاپ نمی‌شود', async () => {
  try {
    useTemplate({ giftShowToman: false })
    const noToman = lines(await printService.creditHtml(cardId))
    assert.ok(noToman.includes('۵٬۰۰۰٬۰۰۰ ریال') && !noToman.some((l) => l.includes('تومان')), 'تیک تومان خاموش ⇐ فقط سطر تومان نیست')
    useTemplate({ giftShowAmount: false })
    const html = await printService.creditHtml(cardId)
    assert.ok(!html.includes('class="amount"') && !html.includes('تومان') && !html.includes('۵٬۰۰۰٬۰۰۰'))
    const text = lines(html)
    assert.ok(text.includes('بن خرید نوروز آرکاجین') && text.includes('قابل استفاده برای مردانه') && text.includes(codeOf(cardId)), 'بقیهٔ کارت همان')
    // کارت مصرف‌شده: مانده هم مبلغ است
    sql.prepare('UPDATE "StoreCredit" SET usedAmount = 2000000, usedCount = 1, status = ? WHERE id = ?').run('PARTIALLY_USED', cardId2)
    const used = await printService.creditHtml(cardId2)
    assert.ok(!lines(used).some((l) => l.startsWith('باقی‌مانده ')) && !used.includes('۳٬۰۰۰٬۰۰۰'), 'ردیف مانده نیست')
    useTemplate()
    const usedOn = lines(await printService.creditHtml(cardId2))
    assert.ok(usedOn.includes('باقی‌مانده ۳٬۰۰۰٬۰۰۰ ریال') && usedOn.includes('۵٬۰۰۰٬۰۰۰ ریال'), 'تیک روشن ⇐ مبلغ و مانده')
    assert.ok(!lines(await printService.creditHtml(cardId)).some((l) => l.startsWith('باقی‌مانده ')), 'کارت تازه ردیف مانده ندارد')
    // دستهٔ بی عنوان: عنوان خودکار «۲ اعتبار ۵۰۰٬۰۰۰ ریالی …» برای مدیریت است
    const [auto] = await bulk({ amountEach: 500_000 })
    assert.match(String(seed.one('SELECT b.title AS t FROM "StoreCreditBatch" b JOIN "StoreCredit" c ON c.batchId = b.id WHERE c.id = ?', auto).t), /اعتبار ۵۰۰٬۰۰۰ ریالی/)
    const autoHtml = await printService.creditHtml(auto)
    assert.ok(lines(autoHtml).includes('کارت هدیهٔ خرید') && !autoHtml.includes('ریالی'))
    useTemplate({ giftShowAmount: false, giftTitle: 'بن خرید' })
    const hidden = await printService.creditHtml(auto)
    assert.ok(lines(hidden).includes('بن خرید') && !hidden.includes('۵۰۰٬۰۰۰'), 'با تیک خاموش هیچ‌جای کارت مبلغ ندارد')
  } finally {
    useTemplate()
  }
})

test('اعتبار برگشت ⇐ همان برگهٔ امروز با مبلغ (تیک کارت هدیه اثری ندارد)', async () => {
  const shiftId = seed.insert('Shift', { name: 'صبح', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now() - 3600_000, userId })
  const cash = seed.insert('PaymentMethod', { key: 'CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
  const variantId = seed.variant(seed.product('پیراهن ۴-۹۴', catM), 'L')
  sql.prepare('UPDATE "ProductVariant" SET stock = 20, salePrice = 100000 WHERE id = ?').run(variantId)
  const sale = await salesService.create({
    userId, shiftId, lines: [{ variantId, qty: 1, unitPrice: 100000, discount: 0, tax: 0 }],
    payments: [{ methodId: cash, amount: 100000, destination: 'CASH' }], saleRequestIdempotencyKey: 'tl-4-94-sale'
  })
  const item = seed.one('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId = ?', sale.id)
  const ret = await salesService.createReturn({
    userId, shiftId, invoiceId: Number(sale.id), full: true, lines: [{ saleItemId: Number(item.id), qty: 1 }],
    refundMethod: 'STORE_CREDIT', refundAmount: 100000, creditDays: 30
  })
  const row = seed.one('SELECT id, source FROM "StoreCredit" WHERE returnId = ?', ret.return?.id ?? ret.id)
  assert.ok(row && row.source !== 'MANUAL')
  try {
    useTemplate({ giftShowAmount: false })
    const html = await printService.creditHtml(Number(row.id))
    assert.ok(html.includes('سند اعتبار خرید') && html.includes('۱۰۰٬۰۰۰ ریال') && html.includes('class="amount"'))
    assert.ok(!html.includes('class="gc"') && !css(html).includes('.gc'), 'نه بدنه و نه CSS کارت هدیه')
    assert.ok(html.includes('غیرقابل نقد شدن'))
    const linked = await manual()
    sql.prepare('UPDATE "StoreCredit" SET returnId = ? WHERE id = ?').run(Number(ret.return?.id ?? ret.id), linked)
    const viaExchange = await manual()
    sql.prepare('UPDATE "StoreCredit" SET exchangeInvoiceId = ? WHERE id = ?').run(Number(sale.id), viaExchange)
    for (const id of [linked, viaExchange]) {
      const h = await printService.creditHtml(id)
      assert.ok(h.includes('سند اعتبار خرید') && !h.includes('class="gc"'), 'دستی ولی گره‌خورده به برگشت یا تعویض ⇐ برگهٔ امروز')
    }
    // اضافه‌دریافت: نه برگشت دارد نه تعویض، ولی صادرشده توسط مدیریت هم نیست
    const overpay = seed.insert('StoreCredit', {
      code: 'TL494OVERPAY', amount: 200_000, usedAmount: 0, status: 'ACTIVE', source: 'OVERPAY', issuedAt: Date.now(),
      issuedAtJalali: '1405/09/01', issuedAtTime: '10:00', maxUses: 1, usedCount: 0
    })
    const op = await printService.creditHtml(Number(overpay))
    assert.ok(op.includes('سند اعتبار خرید') && op.includes('۲۰۰٬۰۰۰ ریال') && !op.includes('class="gc"'), 'اضافه‌دریافت ⇐ برگهٔ امروز')
  } finally {
    useTemplate()
  }
})

test('نوارهای «نسخه‌ی مجدد» و «باطل شده» مثل امروز بالای کارت هدیه', async () => {
  const id = await manual()
  sql.prepare('UPDATE "StoreCredit" SET printCount = 1 WHERE id = ?').run(id)
  const again = await printService.creditHtml(id)
  assert.ok(again.includes('<div class="reprint">نسخه‌ی مجدد (چاپ ۲)</div>'))
  assert.ok(again.indexOf('نسخه‌ی مجدد') < again.indexOf('class="amount"'))
  sql.prepare('UPDATE "StoreCredit" SET status = ? WHERE id = ?').run('CANCELED', id)
  const voided = await printService.creditHtml(id)
  assert.ok(voided.includes(`${BANNER} · این برگه هیچ ارزش خریدی ندارد`))
  assert.ok(voided.indexOf(BANNER) < voided.indexOf('class="amount"'), 'نوار باطل قبل از مبلغ')
  assert.ok(voided.includes('class="gc"'))
})

test('کارت تکی: نام کالاها تا ۳ تا، «همهٔ کالاها»، بی انقضا، نام دارنده و قاعدهٔ هر نوع کارت', async () => {
  const prod = seed.product('شلوار ۴-۹۴', catM)
  const vids = ['S', 'M', 'L', 'XL'].map((s) => seed.variant(prod, s))
  const scoped = lines(await printService.creditHtml(await manual({ restrictScope: 'VARIANTS', restrictVariantIds: vids })))
  const row = scoped.find((l) => l.startsWith('قابل استفاده برای ')) ?? ''
  assert.match(row, /شلوار ۴-۹۴.*، .*، .* و ۱ مورد دیگر$/)
  const plain = lines(await printService.creditHtml(await manual({ days: null, customerName: 'علی رضایی' })))
  assert.ok(plain.includes('قابل استفاده برای همهٔ کالاها') && plain.includes('مدت اعتبار بدون تاریخ انقضا'), plain.join(' | '))
  assert.ok(plain.includes('تقدیم به علی رضایی') && plain.includes('کارت هدیهٔ خرید'))
  assert.ok(plain.includes(DEFAULT_RECEIPT_TEMPLATE.giftMessage), 'بی توضیح ⇐ پیام پیش‌فرض')
  const burn = lines(await printService.creditHtml(await manual({ carryRemainder: false })))
  assert.ok(burn.includes('• یک‌بار قابل استفاده است؛ باقی‌مانده می‌سوزد.'))
  const multi = lines(await printService.creditHtml(await manual({ multiUse: true, maxUses: 3 })))
  assert.ok(multi.includes('• باقی‌ماندهٔ خرید روی همین کارت می‌ماند (تا ۳ بار خرید).'))
})

test('تابع‌های خالص: تومان، تاریخ، فهرست نام‌ها، قاعدهٔ باقی‌مانده و تقدیم', () => {
  assert.equal(creditTomanText(5_000_000), '۵۰۰ هزار تومان')
  assert.equal(creditTomanText(25_000_000), '۲ میلیون و ۵۰۰ هزار تومان')
  assert.equal(creditTomanText(12_345_670), '۱ میلیون و ۲۳۴ هزار و ۵۶۷ تومان')
  assert.equal(creditTomanText(10_000_000_000), '۱٬۰۰۰ میلیون تومان')
  assert.equal(creditTomanText(1_005), null, 'تومان تقریبی چاپ نمی‌شود')
  assert.equal(creditTomanText(0), null)
  assert.equal(creditJalaliLong('1405/11/05'), '۵ بهمن ۱۴۰۵')
  assert.equal(creditJalaliLong('۱۴۰۵/۰۱/۳۱'), '۳۱ فروردین ۱۴۰۵')
  assert.equal(creditJalaliLong('1405/13/01'), '۱۴۰۵/۱۳/۰۱')
  assert.equal(creditJalaliLong(null), null)
  assert.equal(creditGiftScopeText(null), 'همهٔ کالاها')
  assert.equal(creditGiftScopeText(['الف', 'ب', 'ج', 'د', 'ه']), 'الف، ب، ج و ۲ مورد دیگر')
  assert.equal(creditGiftScopeText(['الف', 'ب', 'ج']), 'الف، ب، ج')
  assert.equal(creditGiftScopeText(['الف', 'الف', ' ']), 'الف')
  assert.equal(creditGiftScopeText([], 'محدود به دسته‌بندی‌های انتخاب‌شده'), 'محدود به دسته‌بندی‌های انتخاب‌شده')
  const rule = (multiUse, maxUses, carryRemainder) => creditGiftRemainderRule({ multiUse, maxUses, carryRemainder })
  assert.equal(rule(false, 1, true), 'باقی‌ماندهٔ خرید روی همین کارت می‌ماند.')
  assert.equal(rule(false, 1, false), 'یک‌بار قابل استفاده است؛ باقی‌مانده می‌سوزد.')
  assert.equal(rule(true, 3, true), 'باقی‌ماندهٔ خرید روی همین کارت می‌ماند (تا ۳ بار خرید).')
  assert.equal(rule(true, 1000, true), 'باقی‌ماندهٔ خرید روی همین کارت می‌ماند.')
  assert.equal(rule(true, 1, true), 'یک‌بار قابل استفاده است؛ باقی‌مانده می‌سوزد.', 'همان سقف دفعات decideRedeem')
  assert.deepEqual(creditGiftDedication('آرکاجین', 'x'), { lead: 'تقدیم به کارکنان گرامی', name: 'شرکت آرکاجین' })
  assert.deepEqual(creditGiftDedication('شرکت آرکاجین', null), { lead: 'تقدیم به کارکنان گرامی', name: 'شرکت آرکاجین' })
  assert.equal(creditGiftDedication('بانک ملت', null)?.name, 'بانک ملت')
  assert.deepEqual(creditGiftDedication(' ', 'علی رضایی'), { lead: 'تقدیم به', name: 'علی رضایی' })
  assert.equal(creditGiftDedication(null, null), null)
})

test('CSS: اندازه‌های برگهٔ امروز دست نمی‌خورند؛ کاغذ پهن (A4) ⇐ دو کارت کنار هم', async () => {
  try {
    const a6 = await printService.creditHtml(cardId)
    assert.deepEqual(
      [first(a6, /body\s*\{[^}]*font-size:\s*([^;]+);/), first(a6, /h1\s*\{\s*font-size:\s*([^;]+);/), first(a6, /\.amount\s*\{[^}]*font-size:\s*([^;]+);/),
        first(a6, /\.code\s*\{[^}]*font-size:\s*([^;]+);/), first(a6, /\.rules\s*\{\s*font-size:\s*([^;]+);/)],
      ['11px', '14px', '17px', '15px', '9px'], 'نخستین قاعده‌ها همان CSS امروز'
    )
    assert.ok(css(a6).includes('.doc:has(> .gc)') && !css(a6).includes('display:inline-block'), 'A6 ⇐ یک کارت تمام‌عرض')
    useCreditPaper('A4')
    const ids = await bulk({ count: 5, title: 'بن خرید' })
    const br = await printService.creditBatchRender({ ids })
    assert.equal(br.perPage, 4)
    assert.equal((br.html.match(/<section/g) ?? []).length, 2, 'تعداد صفحه‌ها همان قاعدهٔ امروز')
    assert.ok(css(br.html).includes('.doc:has(> .gc) { display:inline-block;') && css(br.html).includes('width:calc(50% - 2mm)'))
    useCreditPaper('T58')
    assert.ok(!css(await printService.creditHtml(cardId)).includes('display:inline-block'), 'رول ۵۸ ⇐ تمام‌عرض')
  } finally {
    useCreditPaper('A6')
  }
})

test('پیش‌نمایش زندهٔ «قالب کارت هدیه» و سازگاری قالب ذخیره‌شدهٔ قدیمی', async () => {
  const tpl = { ...DEFAULT_RECEIPT_TEMPLATE, shopName: 'پوشاک مهک', giftTitle: 'بن خرید', giftMessage: 'پیام آزمون', giftAddress: 'تهران، پلاک 7' }
  const creditsBefore = seed.count('StoreCredit')
  const html = await printService.previewHtml({ template: tpl, gift: true })
  const text = lines(html)
  assert.ok(html.includes('<div class="gc">') && text.includes('بن خرید') && text.includes('پیام آزمون') && text.includes('SMPL-1404'))
  assert.ok(text.includes('تقدیم به کارکنان گرامی شرکت آرکاجین') && text.includes('قابل استفاده برای پوشاک مردانه'))
  assert.ok(text.some((l) => l.startsWith('تهران، پلاک ۷')))
  const off = await printService.previewHtml({ template: { ...tpl, giftShowAmount: false, giftShowContact: false }, gift: true })
  assert.ok(!off.includes('class="amount"') && !off.includes('class="gc-contact"'))
  assert.ok(!(await printService.previewHtml({ template: tpl })).includes('class="gc"'), 'پیش‌نمایش رسید همان رسید')
  assert.equal(seed.count('StoreCredit'), creditsBefore, 'پیش‌نمایش هیچ اعتباری نمی‌سازد')
  // قالب قدیمی بی کلیدهای تازه ⇐ پیش‌فرض‌ها؛ مقدار ذخیره‌شده می‌ماند
  const old = parseReceiptTemplate(JSON.stringify({ shopName: 'قدیمی' }))
  assert.deepEqual([old.giftShowAmount, old.giftShowToman, old.giftShowContact, old.giftTitle, old.giftAddress], [true, true, true, 'کارت هدیهٔ خرید', ''])
  assert.equal(parseReceiptTemplate(JSON.stringify({ giftShowAmount: false })).giftShowAmount, false)
  const page = readFileSync('src/renderer/src/pages/Settings.tsx', 'utf8')
  assert.ok(page.includes('قالب کارت هدیه') && page.includes("['giftShowAmount', 'مبلغ روی کارت هدیه چاپ شود']"))
  assert.ok(page.includes('call<string>(CH.printPreviewHtml, { template: receipt, gift: true })'))
})

test('تیک نشانی و تلفن خاموش ⇐ سطر تماس نیست؛ بی شرکت و بی دارنده ⇐ سطر تقدیم نیست', async () => {
  try {
    useTemplate({ giftShowContact: false })
    const html = await printService.creditHtml(cardId)
    assert.ok(!html.includes('class="gc-contact"') && !html.includes('۰۲۱-۲۲۳۳۴۴۵۵'))
    const nobody = lines(await printService.creditHtml(await manual()))
    assert.ok(!nobody.some((l) => l.startsWith('تقدیم به')))
    seed.setting(SETTING_KEYS.creditSettings, { ...DEFAULT_CREDIT_SETTINGS, paper: 'A6', showHolder: false })
    assert.ok(!lines(await printService.creditHtml(cardId)).some((l) => l.startsWith('تقدیم به')), '«نمایش دارنده» خاموش ⇐ سطر تقدیم نیست')
  } finally {
    useTemplate()
    useCreditPaper('A6')
  }
})
