/**
 * عدد مرجع منفی — بازپرداخت بیش از پول موجود (مدیر صندوق روز قبل را خالی نکرده).
 *
 *  ۱) عدد مرجع منفی پذیرفته می‌شود و خطا نمی‌دهد؛ مغایرت با همان عدد منفی محاسبه می‌شود.
 *  ۲) شمارش فیزیکی منفی همچنان رد می‌شود (ورودی انسانی).
 *  ۳) مبلغ نظری قبلی منفی (زنجیرهٔ حضانت) پذیرفته می‌شود.
 *  ۴) مرجع صفر/مثبت رفتار قبلی را حفظ می‌کند.
 *
 *  node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-152-negative-reference.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reconcileCustodyAgainstReference, reconcileCustodyBoundary } from '../../src/shared/custodyReconciliation.ts'

test('۱) عدد مرجع منفی خطا نمی‌دهد و مغایرت را با همان عدد می‌سنجد', () => {
  const r = reconcileCustodyAgainstReference({ officialReferenceTotal: -200000, observedTotal: 0 })
  assert.equal(r.newDifference, 200000)
  assert.equal(r.theoreticalExpectedTotal, -200000)
})

test('۲) شمارش فیزیکی منفی همچنان رد می‌شود', () => {
  assert.throws(() => reconcileCustodyAgainstReference({ officialReferenceTotal: 0, observedTotal: -1 }), RangeError)
})

test('۳) مبلغ نظری قبلی منفی پذیرفته می‌شود', () => {
  assert.doesNotThrow(() =>
    reconcileCustodyBoundary({
      priorAcceptedObservedTotal: 0,
      priorTheoreticalTotal: -300000,
      movement: {},
      observedTotal: 0
    })
  )
})

test('۴) مرجع صفر و مثبت بدون تغییر کار می‌کند', () => {
  const r = reconcileCustodyAgainstReference({ officialReferenceTotal: 1000000, observedTotal: 900000 })
  assert.equal(r.newDifference, -100000)
})
