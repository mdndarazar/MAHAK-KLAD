/**
 * طرح ۱۴۰۵ · مورد ۴-۱۴۳ (و ۷-۳/۷-۴) — فهرست مجازِ کانال/فیلد صندوق فرعی و
 * فرستندهٔ مجازی.
 *
 *  ۱) فقط کانال‌های ثبت‌شده؛ `sale:create` از نوع نوشتن است؛ بقیه ⇒ CHANNEL.
 *  ۲) فیلد ناشناخته ⇒ رد (`FIELD:<name>`)؛ payload غیرشیء ⇒ PAYLOAD.
 *  ۳) قواعد بند ۴-۱۴۳: بدون نسیه (`allowPartial`)، بدون `debtor`، بدون تاریخِ
 *     دلخواه (`issuedAtJalali`)، موجودی همیشه کم شود (`deductInventory`)، فقط
 *     داخلی/پیک، بدون عمده/`warehousePlan`، پول فقط کشو و کارتخوان (ردِ مقصد
 *     «به حساب مدیر» و ردِ روشِ ناکارتخوان با شاخص تزریقی).
 *  ۴) فرستنده: بدون ثبت ⇒ خطای روشن؛ کانال ثبت‌شده اجرا می‌شود؛ نوشتنِ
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

test('فقط کانال‌های ثبت‌شده؛ نوع کانال برای صف نوشتن', () => {
  // فروش + خواندنی‌های پنل فروش (گام ۱۰-۴)؛ هر چیز دیگری CHANNEL.
  assert.equal(Object.keys(TERMINAL_CHANNELS).length, 9)
  assert.equal(terminalChannelKind('sale:create'), 'write')
  assert.equal(terminalChannelKind('variant:byBarcode'), 'read')
  assert.equal(terminalChannelKind('sale:delete'), null)
  assert.equal(err(validateTerminalRequest('sale:delete', {})), 'CHANNEL')
  assert.equal(err(validateTerminalRequest('sale:create', null)), 'PAYLOAD')
  assert.equal(err(validateTerminalRequest('sale:create', [1, 2])), 'PAYLOAD')
  assert.equal(validateTerminalRequest('sale:create', okSale).ok, true)
})

test('فیلد ناشناخته در فروش ⇒ رد با نام فیلد', () => {
  assert.equal(err(validateTerminalRequest('sale:create', sale({ issuedAtJalaliHack: 1 }))), 'FIELD:issuedAtJalaliHack')
  assert.equal(err(validateTerminalRequest('sale:create', sale({ panelPasswordX: 'x' }))), 'FIELD:panelPasswordX')
  assert.equal(validateTerminalRequest('sale:create', sale({ note: 'قفسه ۳' })).ok, true)
})

test('قواعد ۴-۱۴۳: نسیه/بدهکار/تاریخ/موجودی/عمده/انبار مرکزی', () => {
  assert.equal(err(validateTerminalRequest('sale:create', sale({ allowPartial: true }))), 'RULE:allowPartial')
  assert.equal(validateTerminalRequest('sale:create', sale({ allowPartial: false })).ok, true)
  assert.equal(err(validateTerminalRequest('sale:create', sale({ debtor: { firstName: 'x' } }))), 'RULE:debtor')
  assert.equal(validateTerminalRequest('sale:create', sale({ debtor: null })).ok, true)
  assert.equal(err(validateTerminalRequest('sale:create', sale({ issuedAtJalali: '1405/09/06' }))), 'RULE:issuedAtJalali')
  assert.equal(validateTerminalRequest('sale:create', sale({ issuedAtJalali: '' })).ok, true)
  assert.equal(err(validateTerminalRequest('sale:create', sale({ deductInventory: false }))), 'RULE:deductInventory')
  assert.equal(validateTerminalRequest('sale:create', sale({ deductInventory: true })).ok, true)
  assert.equal(err(validateTerminalRequest('sale:create', sale({ orderType: 'WHOLESALE' }))), 'RULE:orderType')
  assert.equal(err(validateTerminalRequest('sale:create', sale({ orderType: 'PHONE' }))), 'RULE:orderType')
  assert.equal(validateTerminalRequest('sale:create', sale({ orderType: 'INTERNAL' })).ok, true)
  assert.equal(validateTerminalRequest('sale:create', sale({ orderType: 'DELIVERY' })).ok, true)
  assert.equal(err(validateTerminalRequest('sale:create', sale({ wholesaleDiscountPercent: 10 }))), 'RULE:wholesaleDiscountPercent')
  assert.equal(err(validateTerminalRequest('sale:create', sale({ warehousePlan: [{}] }))), 'RULE:warehousePlan')
})

test('پول فقط کشو و کارتخوان: مقصد مدیر و روشِ ناکارتخوان', () => {
  const paid = (pay) => sale({ payments: [pay] })
  assert.equal(err(validateTerminalRequest('sale:create', paid({ methodId: 1, amount: 1000, destination: 'MANAGER' }))), 'RULE:destination')
  const noKindCheck = validateTerminalRequest('sale:create', paid({ methodId: 7, amount: 1000 }))
  assert.equal(noKindCheck.ok, true, 'بدون شاخص تزریقی فقط ساختار سنجیده می‌شود')
  const cardOk = validateTerminalRequest(
    'sale:create',
    paid({ methodId: 7, amount: 1000 }),
    { isAllowedPaymentMethod: (id) => id === 7 || id === 2 }
  )
  assert.equal(cardOk.ok, true)
  const credit = validateTerminalRequest(
    'sale:create',
    paid({ methodId: 9, amount: 1000 }),
    { isAllowedPaymentMethod: (id) => id === 7 || id === 2 }
  )
  assert.equal(err(credit), 'RULE:paymentKind')
  const cheque = validateTerminalRequest(
    'sale:create',
    sale({ payments: [{ methodId: 3, amount: 500 }] }),
    { isAllowedPaymentMethod: (id) => id !== 3 }
  )
  assert.equal(err(cheque), 'RULE:paymentKind')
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
    assert.deepEqual(seen, [okSale])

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
