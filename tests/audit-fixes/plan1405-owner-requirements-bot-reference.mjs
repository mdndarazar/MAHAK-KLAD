/** Regression: the manager's sales report in Telegram and Bale must display
 * the exact shared Cashbox physical reference separately from gross cash sales.
 * Run with: node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-owner-requirements-bot-reference.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const DIR = mkdtempSync(join(tmpdir(), 'mahak-owner-bot-reference-'))
process.env.HARNESS_DIR = DIR
process.env.HARNESS_DB = join(DIR, 'shop.db')
const { createBotController } = await import('../../src/main/services/cloud/messenger/messengerBot.ts')
const { cashboxService } = await import('../../src/main/services/CashboxService.ts')

function fakeApi() {
  const queue = []
  const sent = []
  let messageId = 0
  return {
    queue, sent,
    async getUpdates() { return { kind: 'ok', result: queue.splice(0) } },
    async sendMessage(chatId, text, keyboard) {
      const message_id = ++messageId
      sent.push({ chatId, text, keyboard, message_id })
      return { kind: 'ok', result: { message_id } }
    },
    async answerCallbackQuery() { return { kind: 'ok' } },
    async editMessageText(chatId, message_id, text) {
      sent.push({ chatId, text, message_id, edited: true })
      return { kind: 'ok' }
    }
  }
}

await test('فروش مدیر در تلگرام و بله مرجع رسمی واحد را جدا از نقد ناخالص نشان می‌دهد', async () => {
  let now = Date.parse('2026-11-29T10:00:00.000Z')
  const recipients = [
    { id: 'tg-owner', provider: 'telegram', chatId: 71001, name: 'مدیر تلگرام', active: true, canApprove: false, canViewReports: true },
    { id: 'bale-owner', provider: 'bale', chatId: 71002, name: 'مدیر بله', active: true, canApprove: false, canViewReports: true }
  ]
  const apis = { telegram: fakeApi(), bale: fakeApi() }
  const referenceReads = []
  const controller = createBotController({
    settings: () => ({ recipients }),
    active: () => true,
    remote: null,
    api: (provider) => apis[provider],
    pairingProvider: () => null,
    exclusive: (fn) => fn(),
    notifyAll: async () => {},
    conflict: async () => {},
    summary: async () => ({ title: 'خلاصهٔ امروز', lines: [] }),
    offsetHours: async () => 0,
    now: () => now,
    log: () => {},
    schedule: false,
    pollSeconds: 0,
    reports: {
      includeCustomerName: () => false,
      sales: async () => ({ count: 1, grandTotal: 90_000_000, cashTotal: 82_000_000, cardTotal: 6_000_000, otherTotal: 0, managerAccountTotal: 0, creditTotal: 2_000_000, rows: [] }),
      physicalReference: async (filter) => { referenceReads.push(filter); return 80_000_000 },
      phone: async () => ({ at: now, atText: '', rows: [], totals: null, lines: [], hasMore: false }),
      saleLines: async () => new Map(),
      debtorNames: async () => new Map(),
      returnDocs: async () => new Map(),
      cardTransfers: async () => ({ total: 0, rows: [] }),
      cardTransferPending: async () => ({ total: 0, rows: [] }),
      cardTransferById: async () => null,
      custodyNow: async () => ({})
    }
  })

  for (const recipient of recipients) {
    const api = apis[recipient.provider]
    api.queue.push({ update_id: 1, message: {
      message_id: 1, date: Math.floor(now / 1000), chat: { id: recipient.chatId, type: 'private' },
      from: { id: recipient.chatId }, text: '/sales'
    } })
    assert.equal(await controller.pollOnce(recipient.provider, 0), 'ok')
    assert.ok(api.sent.at(-1)?.text.includes('کدام روز؟'), 'the bot asks for the report day')

    now += 6_000
    api.queue.push({ update_id: 2, callback_query: {
      id: `query-${recipient.id}`, data: 'q:s:t', from: { id: recipient.chatId },
      message: { message_id: 2, chat: { id: recipient.chatId, type: 'private' }, text: 'فروش' }
    } })
    assert.equal(await controller.pollOnce(recipient.provider, 0), 'ok')
    const report = api.sent.filter((entry) => entry.text.includes('عدد مرجع کنترل صندوق و کشو/کارت‌خوان:'))
    assert.equal(report.length, 1, `${recipient.provider} gets one first-page physical reference`)
    assert.ok(report[0].text.includes('عدد مرجع کنترل صندوق و کشو/کارت‌خوان: ۸۰٬۰۰۰٬۰۰۰ ریال'), report[0].text)
    assert.ok(report[0].text.includes('نقد: ۸۲٬۰۰۰٬۰۰۰ ریال'), 'gross cash stays unchanged and separately labeled')
  }

  assert.equal(referenceReads.length, 2, 'each provider requests the reference from the same source once')
  assert.deepEqual(referenceReads[0], referenceReads[1], 'both provider reports use the exact same date filter')
})

await test('مرجع فیزیکی Cashbox از نقد خالص + کارت‌خوان − بازپرداخت کارت محاسبه می‌شود', async () => {
  const original = cashboxService.expected
  let seen = null
  cashboxService.expected = async (filter) => {
    seen = filter
    return {
      expectedCash: 74_000_000,
      components: { cardExpected: 8_000_000 },
      accounting: { returns: { cardRefunds: 2_000_000, exchangeCardRefunds: 0 } }
    }
  }
  try {
    const reference = await cashboxService.expectedPhysicalTotal({ fromJalali: '1405/09/08', toJalali: '1405/09/08' })
    assert.equal(reference.cash, 74_000_000)
    assert.equal(reference.card, 8_000_000)
    assert.equal(reference.cardRefunds, 2_000_000)
    assert.equal(reference.total, 80_000_000, '۷۴M نقد خالص + ۸M کارت − ۲M بازپرداخت کارت')
    assert.deepEqual(seen, { fromJalali: '1405/09/08', toJalali: '1405/09/08' }, 'همان فیلتر گزارش رسمی به Cashbox می‌رسد')
  } finally { cashboxService.expected = original }
})
