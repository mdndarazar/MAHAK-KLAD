import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import {
  autoConsolidateNoticeKey,
  shouldShowAutoConsolidateNotice
} from '../../src/shared/autoConsolidateUi.ts'

const pos = readFileSync(new URL('../../src/renderer/src/pages/Pos.tsx', import.meta.url), 'utf8')
const shell = readFileSync(new URL('../../src/renderer/src/components/Shell.tsx', import.meta.url), 'utf8')

test('POS renders the same full payable twice; top copy is green and independent of cash due', () => {
  const rows = [...pos.matchAll(/<span>قابل پرداخت<\/span>\s*<b>\{money\(totals\.payable\)\}<\/b>/g)]
  assert.equal(rows.length, 2, 'upper duplicate and original lower amount both render totals.payable')

  const topIndex = pos.indexOf('data-testid="pos-payable-summary"')
  const sumIndex = pos.indexOf('<span>جمع کل</span>', pos.indexOf('<aside'))
  const discountGateIndex = pos.indexOf('{!discountBoxVisible ?', sumIndex)
  assert.ok(sumIndex >= 0 && topIndex > sumIndex && discountGateIndex > topIndex, 'top payable appears under total and before discount controls')

  const topBlock = pos.slice(topIndex, topIndex + 320)
  assert.match(topBlock, /text-emerald-800/)
  assert.match(topBlock, /bg-emerald-50/)
  assert.match(topBlock, /money\(totals\.payable\)/)
  assert.doesNotMatch(topBlock, /cashDue|creditApplied|splitTotal/, 'display must not turn into a tender/debt remainder')
  assert.match(pos, /<span>نقد قابل دریافت<\/span>[\s\S]{0,100}<b>\{money\(cashDue\)\}<\/b>/, 'cash after credit remains a separate figure')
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
