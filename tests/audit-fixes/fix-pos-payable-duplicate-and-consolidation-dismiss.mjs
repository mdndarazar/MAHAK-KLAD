import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import {
  autoConsolidateNoticeKey,
  shouldShowAutoConsolidateNotice
} from '../../src/shared/autoConsolidateUi.ts'

const pos = readFileSync(new URL('../../src/renderer/src/pages/Pos.tsx', import.meta.url), 'utf8')
const shell = readFileSync(new URL('../../src/renderer/src/components/Shell.tsx', import.meta.url), 'utf8')

test('POS top green summary shows net amount due after credit; lower breakdown remains intact', () => {
  const topIndex = pos.indexOf('data-testid="pos-payable-summary"')
  const sumIndex = pos.indexOf('<span>جمع کل</span>', pos.indexOf('<aside'))
  const discountGateIndex = pos.indexOf('{!discountBoxVisible ?', sumIndex)
  assert.ok(sumIndex >= 0 && topIndex > sumIndex && discountGateIndex > topIndex, 'net due appears under total and before discount controls')

  const topBlock = pos.slice(topIndex, topIndex + 320)
  assert.match(topBlock, /text-emerald-800/)
  assert.match(topBlock, /bg-emerald-50/)
  assert.match(topBlock, /<span>قابل پرداخت<\/span>/)
  assert.match(topBlock, /money\(cashDue\)/, 'top green amount is what the customer still owes after credit')
  assert.doesNotMatch(topBlock, /money\(totals\.payable\)/, 'gross payable must not be repeated at the top')
  assert.match(pos, /<span>قابل پرداخت<\/span>[\s\S]{0,100}<b>\{money\(totals\.payable\)\}<\/b>/, 'gross payable remains in the lower breakdown')
  assert.match(pos, /<span>بارکد اعتبار خرید بعدی<\/span>[\s\S]{0,100}<b>− \{money\(creditApplied\)\}<\/b>/, 'applied barcode remains visible')
  assert.match(pos, /<span>نقد قابل دریافت<\/span>[\s\S]{0,100}<b>\{money\(cashDue\)\}<\/b>/, 'the same final amount remains in the lower breakdown')
})

test('auto-consolidation notice dismissal is scoped to one event and a newer event is shown', () => {
  const first = { lastAutoAt: '2026-11-29T07:00:00.000Z', lastAutoDays: ['1405/09/08'], lastAutoIncludesYesterday: true }
  const firstKey = autoConsolidateNoticeKey(first)
  assert.ok(firstKey)
  assert.equal(shouldShowAutoConsolidateNotice(first, null), true)
  assert.equal(shouldShowAutoConsolidateNotice({ ...first }, firstKey), false, 'same event stays dismissed after a refresh')

  const next = { ...first, lastAutoAt: '2026-11-30T07:00:00.000Z', lastAutoDays: ['1405/09/09'] }
  assert.notEqual(autoConsolidateNoticeKey(next), firstKey)
  assert.equal(shouldShowAutoConsolidateNotice(next, firstKey), true, 'a new completed run can be announced')
  assert.equal(shouldShowAutoConsolidateNotice({ ...next, lastAutoIncludesYesterday: false }, firstKey), false)
})

test('a dismissed success notice does not hide the separate clock warning or acknowledge it', () => {
  assert.match(shell, /clockActive && beforeFirst && <span>⚠️ ساعت رایانه را درست کنید<\/span>/)
  assert.match(shell, /clockActive && !beforeFirst && \([\s\S]*?pressClockOk[\s\S]*?ساعت درست است/)

  const noticeStart = shell.indexOf('{showAutoNotice && (')
  const noticeEnd = shell.indexOf('\n      )}', noticeStart)
  assert.ok(noticeStart >= 0 && noticeEnd > noticeStart, 'dismiss button is inside the success-notice block')
  const noticeBlock = shell.slice(noticeStart, noticeEnd)
  assert.match(noticeBlock, /aria-label="بستن پیام تجمیع خودکار دیروز"/)
  assert.match(noticeBlock, /onClick=\{dismissAutoNotice\}/)
  assert.doesNotMatch(noticeBlock, /clock\.ack|settingsSet|pressClockOk/)
  assert.match(shell, /window\.localStorage\.setItem\(AUTO_CONSOLIDATE_DISMISSED_STORAGE_KEY, autoNoticeKey\)/)
})
