#!/usr/bin/env node
/** Schema-wide numeric-field inventory and money BigInt guard. */
import { readFileSync } from 'node:fs'
import { MONEY_FIELDS, parseIntFields, parseBigIntFields } from './money-fields.mjs'

const schema = readFileSync(new URL('../prisma/schema.prisma', import.meta.url), 'utf-8')
const intFields = parseIntFields(schema)
const bigIntFields = parseBigIntFields(schema)
const money = new Set(MONEY_FIELDS)
const numeric = new Map([
  ...intFields.map((f) => [f.key, 'Int']),
  ...bigIntFields.map((f) => [f.key, 'BigInt'])
])
const problems = []
if (MONEY_FIELDS.length !== money.size) {
  const seen = new Set()
  const duplicates = []
  for (const field of MONEY_FIELDS) {
    if (seen.has(field)) duplicates.push(field)
    else seen.add(field)
  }
  problems.push(`فیلد پولی تکراری: ${[...new Set(duplicates)].join(', ')}`)
}

for (const field of money) {
  if (!numeric.has(field)) problems.push(`فیلد پول «${field}» در اسکیما وجود ندارد`)
  else if (numeric.get(field) !== 'BigInt') problems.push(`فیلد پول «${field}» هنوز BigInt نشده`)
}
// The only BigInt columns that are not money are monotonic sync cursors.
const bigintNonMoney = new Set([
  'WooProductLink.pauseSeqFloor',
  'WooProductLink.relinkSeqFloor',
  'WooInboundEvent.seq'
])
for (const field of bigIntFields.map((f) => f.key)) {
  if (!money.has(field) && !bigintNonMoney.has(field)) {
    problems.push(`فیلد BigInt «${field}» نه در MONEY_FIELDS است و نه در allowlist شمارنده‌ها`)
  }
}


console.log(`فیلدهای عددی اسکیما: ${numeric.size} (Int: ${intFields.length} · BigInt: ${bigIntFields.length})`)
console.log(`فیلدهای پول طبقه‌بندی‌شده: ${money.size}`)
if (problems.length) {
  console.error(`\n✗ ${problems.length} مشکل:`)
  for (const problem of problems) console.error(`  • ${problem}`)
  process.exit(1)
}
console.log('\n✓ همه‌ی فیلدهای BigInt مالی‌اند یا در allowlist شمارنده‌های غیرمالی هستند؛ تمام ستون‌های پولی BigInt هستند')
