/**
 * دفتر آزمون ۴-۱۴۵ — «حالت صندوق فرعی» در نوار بالا (گام ۱۰-۴ب).
 *
 * لایهٔ دید (مرزِ واقعی در درگاه است — TL-D47):
 *  • حالت اصلی ⇐ همان نوار و همان میان‌برها بدون تغییر («خاموش ⇐ ۰ تفاوت»)؛
 *  • حالت فرعی ⇐ فقط «پنل فروش»؛ F3..F11 رد می‌شوند؛
 *  • نشانِ نوار: «صندوق N» با رقم فارسی (۴-۱۴۵) و بدون شماره ⇐ «صندوق فرعی».
 *
 *     node --import ./test/harness/register.mjs tests/test-log/tl-4-145-secondary-shell.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

const {
  navForMode,
  routeAllowedForMode,
  shortcutAllowedForMode,
  secondaryChipTitle
} = await import('../../src/renderer/src/lib/secondaryMode.ts')

const NAV = [
  { title: 'پنل فروش', to: '/pos', key: 'F2' },
  { title: 'فاکتور خرید', to: '/purchase', key: 'F3' },
  { title: 'گزارشات فروش', to: '/sales-reports', key: 'F9' },
  { title: 'بستن صندوق', to: '/cash-close', key: 'F10' },
  { title: 'تنظیمات', to: '/settings', key: '' }
]

test('حالت اصلی ⇐ همان نوار و همان میان‌برها (۰ تفاوت)', () => {
  assert.deepEqual(navForMode('main', NAV), NAV)
  assert.equal(routeAllowedForMode('main', '/settings'), true)
  assert.equal(shortcutAllowedForMode('main', '/cash-close'), true)
})

test('حالت فرعی ⇐ فقط پنل فروش و فقط F2', () => {
  const visible = navForMode('terminal', NAV)
  assert.deepEqual(
    visible.map((i) => i.to),
    ['/pos']
  )
  assert.equal(routeAllowedForMode('terminal', '/pos'), true)
  for (const to of ['/purchase', '/sales-reports', '/cash-close', '/settings', '/sales-return', '/credit-management']) {
    assert.equal(routeAllowedForMode('terminal', to), false, to)
    assert.equal(shortcutAllowedForMode('terminal', to), false, to)
  }
})

test('نشان نوار: «صندوق N» با رقم فارسی (۴-۱۴۵)', () => {
  assert.equal(secondaryChipTitle(2), 'صندوق ۲')
  assert.equal(secondaryChipTitle(12), 'صندوق ۱۲')
  assert.equal(secondaryChipTitle(null), 'صندوق فرعی')
  assert.equal(secondaryChipTitle(undefined), 'صندوق فرعی')
})
