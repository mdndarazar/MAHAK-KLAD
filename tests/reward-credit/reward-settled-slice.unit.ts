// تصمیم مالک (x تسویه‌شده، بخش ۲-۱۹): سهم تسویه‌شده از قدیمی‌ترین مصرف شروع می‌شود.
import assert from 'node:assert/strict'
import { settledSlices } from '../../src/shared/rewardCredit.ts'

const M = 1_000_000
const K = 1_000

// مثال تأییدشده: بارکد ۵۰۰ هزاری، مصرف ۳۰۰ هزاری (شناسه ۱) و ۲۰۰ هزاری (شناسه ۲)؛ x = ۴۰۰ هزار
{
  const s = settledSlices([{ id: 1, amount: 300 * K }, { id: 2, amount: 200 * K }], 400 * K)
  assert.equal(s.get(1), 300 * K, 'مصرف قدیمی‌تر کامل تسویه می‌شود')
  assert.equal(s.get(2), 100 * K, 'باقی‌مانده‌ی x از مصرف دوم کم می‌شود')
}

// x صفر: هیچ سهمی تسویه نشده است
{
  const s = settledSlices([{ id: 1, amount: 300 * K }], 0)
  assert.equal(s.get(1), 0)
}

// x بیشتر از کل مصرف‌ها: هر مصرف کامل تسویه می‌شود و باقی‌مانده جایی نمی‌رود
{
  const s = settledSlices([{ id: 1, amount: 100 * K }, { id: 2, amount: 50 * K }], 1 * M)
  assert.equal(s.get(1), 100 * K)
  assert.equal(s.get(2), 50 * K)
}

// مصرف دوم بدون سهم وقتی x با مصرف اول تمام می‌شود
{
  const s = settledSlices([{ id: 1, amount: 500 * K }, { id: 2, amount: 100 * K }], 500 * K)
  assert.equal(s.get(1), 500 * K)
  assert.equal(s.get(2), 0)
}

// ورودی‌های بد: منفی و NaN صفر در نظر گرفته می‌شوند
{
  const s = settledSlices([{ id: 1, amount: -5 }, { id: 2, amount: 10 }], -3)
  assert.equal(s.get(1), 0)
  assert.equal(s.get(2), 0)
  assert.equal(settledSlices([{ id: 1, amount: 10 }], Number.NaN).get(1), 0)
}

console.log('reward-settled-slice.unit: PASS')
