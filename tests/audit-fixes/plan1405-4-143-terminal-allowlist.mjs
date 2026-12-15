/**
 * طرح ۱۴۰۵ · مورد ۴-۱۴۳ (و ۷-۳/۷-۴) — فهرست مجازِ کانال/فیلد صندوق فرعی و
 * فرستندهٔ مجازی.
 *
 *  ۱) فقط کانال‌های ثبت‌شده؛ نوع کانال برای صف نوشتن؛ بقیه ⇒ CHANNEL. سه
 *     کانال فرم مشترک نیمه‌شب (وضعیت/ثبت/رد) فقط به مرز مرکزی صندوق وصل‌اند.
 *  ۲) فیلد ناشناخته ⇒ رد (`FIELD:<name>`)؛ payload غیرشیء ⇒ PAYLOAD.
 *  ۳) قواعد بند ۴-۱۴۳: بدون نسیه (`allowPartial`)، بدون `debtor`، بدون تاریخِ
 *     دلخواه (`issuedAtJalali`)، موجودی همیشه کم شود (`deductInventory`)، فقط
 *     داخلی/پیک، بدون عمده/`warehousePlan`، پول فقط کشو و کارتخوان (ردِ مقصد
 *     «به حساب مدیر» و ردِ روشِ ناکارتخوان با شاخص تزریقی).
 *  ۴) برگشت/تعویض (۴-۱۴۳ — «بدون نسیه و چک»): نرمال پذیرفته؛ `CARD_TO_CARD`
 *     (کارِ مدیر)، چکِ مابه‌التفاوت، رمزها و قدرتهای تأیید رد؛ methodIdِ
 *     ناکارتخوان با شاخص تزریقی رد.
 *  ۵) فرستنده: بدون ثبت ⇒ خطای روشن؛ کانال ثبت‌شده اجرا می‌شود؛ نوشتنِ
 *     کانالِ نوشتن از صفِ یکتای نوشتن عبور می‌کند (صف روشن/خاموش).
 *
 *     node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-143-terminal-allowlist.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-143-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')

const {
  validateTerminalRequest,
  terminalChannelKind,
  TERMINAL_CHANNELS
} = await import('../../src/main/services/terminal/terminalAllowlist.ts')
const {
  registerTerminalChannel,
  unregisterTerminalChannel,
  dispatchTerminal,
  terminalHandlerChannels
} = await import('../../src/main/services/terminal/terminalSender.ts')
const { setTerminalConnected, terminalConnectedCount } = await import(
  '../../src/main/services/terminal/terminalWriteQueue.ts'
)

const okSale = { lines: [], payments: [] }
const sale = (patch = {}) => ({ ...okSale, ...patch })
const err = (r) => {
  assert.equal(r.ok, false, `نباید پذیرفته می‌شد: ${JSON.stringify(r)}`)
  return r.error
}

test('فقط کانال‌های ثبت‌شده؛ نوع کانال برای صف نوشتن', async () => {
  // کانال‌های سابق + status/submit/skip نیمه‌شب = ۱۹؛ + جست‌وجوی فاکتور (sale:byReturnCode) = ۲۰ + صف چاپ صندوق مبدأ = ۲۲؛ بقیه CHANNEL.
  // + صف چاپ صندوق مبدأ (print:jobs:pending خواندنی، print:job:ack نوشتنی) = ۲۲ (معیار ۱۴).
  assert.equal(Object.keys(TERMINAL_CHANNELS).length, 22)
  assert.equal(terminalChannelKind('sale:byReturnCode'), 'read')
  assert.equal(terminalChannelKind('print:jobs:pending'), 'read')
  assert.equal(terminalChannelKind('print:job:ack'), 'write')
  assert.equal(terminalChannelKind('sale:create'), 'write')
  assert.equal(terminalChannelKind('sale:return'), 'write')
  assert.equal(terminalChannelKind('sale:exchange:create'), 'write')
  assert.equal(terminalChannelKind('print:invoice'), 'write')
  assert.equal(terminalChannelKind('credit:seller-reprint'), 'write')
  assert.equal(terminalChannelKind('sale:return:preview'), 'read')
  assert.equal(terminalChannelKind('variant:byBarcode'), 'read')
  assert.equal(terminalChannelKind('midnight-close:status'), 'read')
  assert.equal(terminalChannelKind('midnight-close:submit'), 'write')
  assert.equal(terminalChannelKind('midnight-close:skip'), 'write')
  assert.equal(terminalChannelKind('midnight-close:recount'), null)
  assert.equal((await validateTerminalRequest('midnight-close:status', {})).ok, true)
  assert.equal((await validateTerminalRequest('midnight-close:submit', { countedTotal: 2_500_000 })).ok, true)
  assert.equal((await validateTerminalRequest('midnight-close:skip', {})).ok, true)
  assert.equal(err(await validateTerminalRequest('midnight-close:skip', { managerPassword: 'x' })), 'FIELD:managerPassword')
  assert.equal(terminalChannelKind('sale:delete'), null)
  assert.equal(err(await validateTerminalRequest('sale:delete', {})), 'CHANNEL')
  assert.equal(err(await validateTerminalRequest('sale:create', null)), 'PAYLOAD')
  assert.equal(err(await validateTerminalRequest('sale:create', [1, 2])), 'PAYLOAD')
  assert.equal((await validateTerminalRequest('sale:create', okSale)).ok, true)
  // فهرستِ فیلدهای کانالهای چاپ (۴-۱۴۸).
  assert.equal(
    (await validateTerminalRequest('print:invoice', { invoiceId: 3, reprint: true, password: 'x' })).ok,
    true
  )
  assert.equal(
    err(await validateTerminalRequest('print:invoice', { invoiceId: 3, hack: 1 })),
    'FIELD:hack'
  )
  assert.equal(
    (await validateTerminalRequest('credit:seller-reprint', { id: 9, reasonCode: 'OTHER', explanation: 'کاغذ' })).ok,
    true
  )
  assert.equal(
    err(await validateTerminalRequest('credit:seller-reprint', { id: 9, managerPassword: 'x' })),
    'FIELD:managerPassword'
  )
})

test('فیلد ناشناخته در فروش ⇒ رد با نام فیلد', async () => {
  assert.equal(
    err(await validateTerminalRequest('sale:create', sale({ issuedAtJalaliHack: 1 }))),
    'FIELD:issuedAtJalaliHack'
  )
  assert.equal(
    err(await validateTerminalRequest('sale:create', sale({ panelPasswordX: 'x' }))),
    'FIELD:panelPasswordX'
  )
  assert.equal((await validateTerminalRequest('sale:create', sale({ note: 'قفسه ۳' }))).ok, true)
})

test('قواعد ۴-۱۴۳: نسیه/بدهکار/تاریخ/موجودی/عمده/انبار مرکزی', async () => {
  const v = (p, ctx) => validateTerminalRequest('sale:create', sale(p), ctx)
  assert.equal(err(await v({ allowPartial: true })), 'RULE:allowPartial')
  assert.equal((await v({ allowPartial: false })).ok, true)
  assert.equal(err(await v({ debtor: { firstName: 'x' } })), 'RULE:debtor')
  assert.equal((await v({ debtor: null })).ok, true)
  assert.equal(err(await v({ issuedAtJalali: '1405/09/06' })), 'RULE:issuedAtJalali')
  assert.equal((await v({ issuedAtJalali: '' })).ok, true)
  assert.equal(err(await v({ deductInventory: false })), 'RULE:deductInventory')
  assert.equal((await v({ deductInventory: true })).ok, true)
  assert.equal(err(await v({ orderType: 'WHOLESALE' })), 'RULE:orderType')
  assert.equal(err(await v({ orderType: 'PHONE' })), 'RULE:orderType')
  assert.equal((await v({ orderType: 'INTERNAL' })).ok, true)
  assert.equal((await v({ orderType: 'DELIVERY' })).ok, true)
  assert.equal(err(await v({ wholesaleDiscountPercent: 10 })), 'RULE:wholesaleDiscountPercent')
  assert.equal(err(await v({ warehousePlan: [{}] })), 'RULE:warehousePlan')
})

test('پول فقط کشو و کارتخوان: مقصد مدیر و روشِ ناکارتخوان', async () => {
  const paid = (pay, ctx) => validateTerminalRequest('sale:create', sale({ payments: [pay] }), ctx)
  assert.equal(
    err(await paid({ methodId: 1, amount: 1000, destination: 'MANAGER' })),
    'RULE:destination'
  )
  const noKindCheck = await paid({ methodId: 7, amount: 1000 })
  assert.equal(noKindCheck.ok, true, 'بدون شاخص تزریقی فقط ساختار سنجیده می‌شود')
  const cardOk = await paid(
    { methodId: 7, amount: 1000 },
    { isAllowedPaymentMethod: (id) => id === 7 || id === 2 }
  )
  assert.equal(cardOk.ok, true)
  const credit = await paid(
    { methodId: 9, amount: 1000 },
    { isAllowedPaymentMethod: (id) => id === 7 || id === 2 }
  )
  assert.equal(err(credit), 'RULE:paymentKind')
  const cheque = await paid(
    { methodId: 3, amount: 500 },
    { isAllowedPaymentMethod: (id) => id !== 3 }
  )
  assert.equal(err(cheque), 'RULE:paymentKind')
})

test('برگشت (۴-۱۴۳): حالتِ نرمال، بدون نسیه/چک و بدون قدرتهای مدیری', async () => {
  const v = (p, ctx) => validateTerminalRequest('sale:return', p, ctx)
  // حالتِ نرمالِ UI: فاکتور + قلمها + روشِ نقد/بارکد اعتبار.
  assert.equal(
    (await v({
      invoiceId: 12,
      full: false,
      lines: [{ saleItemId: 3, qty: 1 }],
      refundMethod: 'CASH',
      refundDecision: 'METHOD',
      refundAmount: 50000
    })).ok,
    true
  )
  assert.equal((await v({ invoiceId: 12, full: true, refundMethod: 'STORE_CREDIT' })).ok, true)
  assert.equal((await v({ invoiceId: 12, full: true, refundMethod: 'NONE', refundDecision: 'DECLINED' })).ok, true)
  // کارت‌به‌کارت بازپرداخت = کارِ مدیر.
  assert.equal(err(await v({ invoiceId: 1, refundMethod: 'CARD_TO_CARD' })), 'RULE:refundMethod')
  // قدرتهای تأیید و رمزها.
  assert.equal(err(await v({ invoiceId: 1, force: true })), 'RULE:force')
  assert.equal(err(await v({ invoiceId: 1, allowRemoved: true })), 'RULE:allowRemoved')
  assert.equal(err(await v({ invoiceId: 1, managerFullRefund: true })), 'RULE:managerFullRefund')
  assert.equal(err(await v({ invoiceId: 1, managerPassword: 'x' })), 'RULE:managerPassword')
  assert.equal(err(await v({ invoiceId: 1, afterDeadlineReason: 'دلیل' })), 'RULE:afterDeadlineReason')
  assert.equal(err(await v({ invoiceId: 1, confirmOverpay: true })), 'RULE:confirmOverpay')
  assert.equal(err(await v({ invoiceId: 1, cardPosOverride: {} })), 'RULE:cardPosOverride')
  // فیلدِ ناشناخته.
  assert.equal(err(await v({ invoiceId: 1, hack: 1 })), 'FIELD:hack')
  // پیش‌نمایش: فقط همان سه ورودی.
  assert.equal(
    (await validateTerminalRequest('sale:return:preview', { invoiceId: 5, full: true, lines: [] })).ok,
    true
  )
  assert.equal(
    err(await validateTerminalRequest('sale:return:preview', { invoiceId: 5, force: true })),
    'FIELD:force'
  )
})

test('تعویض (۴-۱۴۳): بدون چکِ مابه‌التفاوت و بدون رمزهای مدیری', async () => {
  const v = (p, ctx) => validateTerminalRequest('sale:exchange:create', p, ctx)
  // حالتِ نرمالِ UI.
  const normal = {
    invoiceId: 21,
    lines: [{ saleItemId: 4, qty: 1 }],
    replacements: [{ variantId: 9, qty: 1, unitPrice: 1000, discount: 0, tax: 0 }],
    invoiceTax: 0,
    serviceCharge: 0,
    expectedSettlementDiff: 0,
    idempotencyKey: 'k1',
    requestIdempotencyKey: 'r1',
    discountTransferOption: 'NO',
    expectedDiscountTransferAmount: 0,
    methodId: null
  }
  assert.equal((await v({ ...normal })).ok, true)
  // پرداختِ مابه‌التفاوت فقط با نقد/کارت (شاخص تزریقی).
  const withPay = { ...normal, methodId: 7 }
  assert.equal(
    (await v(withPay, { isAllowedPaymentMethod: (id) => id === 7 || id === 2 })).ok,
    true
  )
  assert.equal(
    err(await v(withPay, { isAllowedPaymentMethod: (id) => id !== 7 })),
    'RULE:paymentKind'
  )
  // چکِ مابه‌التفاوت و رمزها و قدرتها.
  assert.equal(err(await v({ ...normal, chequeNo: '123' })), 'RULE:chequeNo')
  assert.equal(err(await v({ ...normal, dueDateJalali: '1405/10/01' })), 'RULE:dueDateJalali')
  assert.equal(err(await v({ ...normal, managerPassword: 'x' })), 'RULE:managerPassword')
  assert.equal(err(await v({ ...normal, force: true })), 'RULE:force')
  assert.equal(err(await v({ ...normal, refundMode: 'CARD_TO_CARD' })), 'RULE:refundMode')
  assert.equal(
    err(await v({ ...normal, payments: [{ methodId: 7, amount: 100, destination: 'MANAGER' }] })),
    'RULE:destination'
  )
  assert.equal(err(await v({ ...normal, hack: 1 })), 'FIELD:hack')
  // پیش‌نمایشِ تعویض: فهرستِ خودش.
  assert.equal(
    (await validateTerminalRequest('sale:exchange:preview', {
      invoiceId: 21,
      lines: [],
      replacements: [],
      invoiceTax: 0,
      serviceCharge: 0,
      discountTransferOption: 'NO',
      refundAmount: 0
    })).ok,
    true
  )
  assert.equal(
    err(
      await validateTerminalRequest('sale:exchange:preview', { invoiceId: 21, chequeNo: '1' })
    ),
    'FIELD:chequeNo'
  )
})

test('فرستنده: ثبت/اجرا/خطا و عبورِ نوشتن از صف', async () => {
  assert.deepEqual(terminalHandlerChannels(), [])
  await assert.rejects(() => dispatchTerminal('sale:create', okSale), /ثبت‌نشده/)
  const seen = []
  registerTerminalChannel('sale:create', async (p) => {
    seen.push(p)
    return { id: 42 }
  })
  try {
    assert.deepEqual(terminalHandlerChannels(), ['sale:create'])
    const r = await dispatchTerminal('sale:create', okSale)
    assert.deepEqual(r, { id: 42 })
    // §۶ طرح: مسئول از Main خوانده می‌شود (بدون شیفت باز ⇒ null)؛ بقیهٔ payload دست‌نخورده.
    assert.deepEqual(seen, [{ ...okSale, userId: null }])

    // با روشن‌بودن صف: دو نوشتن پشت سر هم (ترتیبی) اجرا می‌شوند.
    setTerminalConnected(1)
    try {
      assert.equal(terminalConnectedCount(), 1)
      const order = []
      registerTerminalChannel('sale:create', async (p) => {
        order.push('start')
        await new Promise((res) => setTimeout(res, 15))
        order.push('end')
        return p
      })
      const a = dispatchTerminal('sale:create', { n: 1 })
      const b = dispatchTerminal('sale:create', { n: 2 })
      await Promise.all([a, b])
      assert.deepEqual(order, ['start', 'end', 'start', 'end'], 'کارها پشت سر هم، نه هم‌زمان')
    } finally {
      setTerminalConnected(-1)
    }
    await assert.rejects(() => dispatchTerminal('sale:delete', {}), /ناشناخته/)
  } finally {
    unregisterTerminalChannel('sale:create')
  }
  assert.deepEqual(terminalHandlerChannels(), [])
})
