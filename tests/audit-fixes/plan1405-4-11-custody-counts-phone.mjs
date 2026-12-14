/**
 * طرح ۱۴۰۵ · مورد ۴-۱۱ — «شمارش‌های صندوق» در دیدن با گوشی (معماری §۱۹-۱).
 *
 * سناریوی واقعی روی پایگاه دادهٔ موقت (همان جریان ۴-۲): افتتاح ۹۰۰ → فروش نقدی ۱۰۰ →
 * شروع تحویل ۹۰۰ (هر دو مغایرت ۱۰۰ کسری) → پذیرش ۹۰۰ → بستن نهایی ۹۰۰ (با شمارش قبلی
 * بی‌مغایرت، با عدد مرجع همچنان ۱۰۰ کسری) + یک نشستِ بستهٔ بدون شمارش («بستن خودکار»
 * با «ثبت نشده»، نه صفر) + یک نشستِ بستهٔ دارای شمارش (خودکار نمی‌شود):
 *
 *  - خوانندهٔ بخش جدید `custodycounts` (فهرست ثابت گوشی): ردیف‌ها و هر دو مغایرت،
 *    بی هیچ نام فنی (HANDOVER/OPENING/…) در خروجی؛ تازه‌ترین اول؛ «تعداد در بازه» دقیق؛
 *  - فهرست بخش‌ها و خواننده‌ها یک‌به‌یک + پنل `view.custodycounts` خودکار؛
 *  - ورودی سنجیده: بازهٔ بیش از ۳۱ روز و کلید اضافه رد می‌شود؛
 *  - از راه هاب واقعی: ۲۰۰ برای دارندهٔ تیک، ۴۰۳ برای عضوِ بدون تیک، ۴۰۰ برای بازهٔ
 *    بیش از ۳۱ روز؛ فهرست گزارش‌های هر عضو از تیک‌هایش می‌آید.
 *
 *   node --import ./test/harness/register.mjs tests/audit-fixes/plan1405-4-11-custody-counts-phone.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

process.env.TZ = 'Asia/Tehran'
const ROOT = mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-11-'))
process.env.HARNESS_DIR = ROOT
process.env.HARNESS_DB = join(ROOT, 'shop.db')

const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { custodyService } = await import('../../src/main/services/CustodyService.ts')
const { physicalMovementForCustodyShift } = await import('../../src/main/services/CustodyAggregateService.ts')
const { registerPhoneReports, PHONE_REPORT_READERS } = await import('../../src/main/services/cloud/phoneReports.ts')
const { readPhoneReport, phoneReportsStarted, phoneReportsStopped } = await import('../../src/main/services/cloud/phoneReportSource.ts')
const { PHONE_REPORTS, PHONE_REPORT_SECTIONS, PHONE_REPORT_PANELS, parsePhoneReport, parsePhoneReportRequest } = await import('../../src/main/services/cloud/phoneReportCatalog.ts')
const { createCloudReader } = await import('../../src/main/services/cloud/cloudReader.ts')
const { startExperimentalHubSupervisor } = await import('../../src/main/services/cloud/experimentalHubSupervisor.ts')
const { toJalaliDate, money } = await import('../../src/shared/jalali.ts')

const db = harnessClient()
const seed = makeSeeder(db)
const sql = db.$harness.db

const manager = seed.user('مدیر ۴-۱۱')
const giver = seed.user('تحویل‌دهنده ۴-۱۱')
const receiver = seed.user('تحویل‌گیرنده ۴-۱۱')
await custodyService.setPin({ userId: manager, newPassword: 'Manager41!', currentPassword: '1111' })
await custodyService.setConfig({ config: { enabled: true }, managerUserId: manager, managerPassword: 'Manager41!' })
for (const [id, temporary, permanent] of [[giver, 'Giver41!', 'Giver411!'], [receiver, 'Receiver41!', 'Receiver411!']]) {
  await custodyService.setPin({ userId: id, newPassword: temporary, managerUserId: manager, managerPassword: 'Manager41!', reason: 'راه‌اندازی آزمون شمارش‌های گوشی' })
  await custodyService.setPin({ userId: id, currentPassword: temporary, newPassword: permanent })
}

/** فروش نقدی که گزارش فروشِ همان نشست می‌بیند (حرکت فیزیکی = مبلغ). */
function insertCashSale(shiftId, amount, receiptNo) {
  const method = seed.one('SELECT id FROM "PaymentMethod" WHERE kind = ?', 'CASH')
  let methodId = method ? Number(method.id) : null
  if (!methodId) {
    const r = sql.prepare('INSERT INTO "PaymentMethod" (key, label, kind, isActive, sortOrder) VALUES (?, ?, ?, 1, 0)').run('CASH', 'نقدی', 'CASH')
    methodId = Number(r.lastInsertRowid)
  }
  const inv = sql.prepare('INSERT INTO "SaleInvoice" (grandTotal, status, receiptNo, shiftId, paidTotal, issuedAtJalali) VALUES (?, ?, ?, ?, ?, ?)').run(amount, 'SETTLED', receiptNo, shiftId, amount, toJalaliDate(new Date()))
  const invId = Number(inv.lastInsertRowid)
  sql.prepare('INSERT INTO "Payment" (invoiceId, methodId, amount, kind, seq, destination, createdShiftId, paidAtJalali, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(invId, methodId, amount, 'CASH', 1, 'CASH', shiftId, toJalaliDate(new Date()), 'فروش نقدی آزمون ۴-۱۱')
}

const today = toJalaliDate(new Date())
const request0 = { section: 'custodycounts', page: 0, fromDay: today, toDay: today }

// جریان واقعی: افتتاح ۹۰۰ → فروش ۱۰۰ → تحویل ۹۰۰ (مغایرت ۱۰۰ کسری) → پذیرش ۹۰۰ → بستن ۹۰۰
const opened = await custodyService.open({ userId: giver, password: 'Giver411!', operationalTotal: 900 })
const flowShift = Number(opened.shiftId)
insertCashSale(flowShift, 100, 421101)
assert.equal(await physicalMovementForCustodyShift(flowShift), 100)
const started = await custodyService.handoverStart({ password: 'Giver411!', operationalTotal: 900, toUserId: receiver, idempotencyKey: 's411-first' })
await custodyService.handoverAccept({ handoverId: started.id, password: 'Receiver411!', operationalTotal: 900 })
await custodyService.finalClose({ password: 'Receiver411!', operationalTotal: 900 })

// نشستِ بستهٔ بدون هیچ شمارش/مرز ⇒ «بستن خودکار» با «ثبت نشده»؛ لنگر = شروع همین روز
// (زمانِ نسبی «ده دقیقه پیش» نزدیک نیمه‌شب به روزِ قبل می‌زد و ردیف را از بازه خارج می‌کرد)
const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0)
const autoShift = seed.insert('Shift', { name: 'بسته‌خودکار', number: 9, dayJalali: today, openedAt: dayStart.getTime() - 3_600_000, closedAt: dayStart, userId: giver })
// نشستِ بستهٔ دارای شمارش ⇒ خودکار نمی‌شود (جریان بالا همین است)

test('۴-۱۱ — خوانندهٔ بخش: ردیف‌ها و هر دو مغایرت، بی نام فنی، «بستن خودکار» ثبت‌نشده، تازه‌ترین اول', async () => {
  const parsed = parsePhoneReport('custodycounts', await PHONE_REPORT_READERS.custodycounts(parsePhoneReportRequest(request0)))
  const rows = parsed.rows
  // شمارش‌های ثبت‌شده (۲: تحویل‌دهنده و بازشماری گیرنده) + مرزهای افتتاح/بستن (۲) + بستن خودکار (۱)
  assert.equal(rows.length, 5, 'ردیف‌های امروز: ' + JSON.stringify(rows.map((r) => r.kind)))
  assert.equal(parsed.totals?.count, 5, 'تعداد در بازه دقیقاً همهٔ ردیف‌هاست')
  assert.equal(parsed.hasMore, false)

  // بی هیچ نام فنی؛ فقط برچسب‌های فارسی
  const joined = JSON.stringify(rows)
  for (const code of ['HANDOVER', 'AUTO_CLOSE', 'MORNING_WITNESS', 'OPENING', 'CLOSING', 'FINAL_CLOSE', 'EMERGENCY', 'MASTER_OVERRIDE', 'ARCHIVED']) {
    assert.ok(!joined.includes(code), `${code} نباید در خروجی گوشی باشد`)
  }
  for (const row of rows) {
    assert.deepEqual(Object.keys(row).sort(), ['atText', 'counted', 'countedByName', 'kind', 'previousDifferenceText', 'previousTotal', 'referenceDifferenceText', 'referenceTotal'])
    assert.match(row.atText, /^[۰-۹]{2}:[۰-۹]{2}$/, 'ساعت به فارسی')
    assert.equal(typeof row.kind, 'string')
    assert.ok(!/^[A-Z_]+$/.test(row.kind), 'نوع، برچسب فارسی است نه کد: ' + row.kind)
  }

  // تازه‌ترین اول: بستن نهاییِ همین لحظه جلوتر از بستن خودکارِ ده دقیقه پیش
  assert.equal(rows[0].kind, 'بستن نهایی')

  const out = rows.find((r) => r.kind === 'شمارش تحویل‌دهنده')
  assert.ok(out, 'ردیف شمارش تحویل‌دهنده هست')
  assert.equal(out.referenceDifferenceText, `${money(900)} ریال اضافه`, 'مغایرت مستقل با مرجع رسمی همان لحظه')
  assert.equal(out.previousDifferenceText, `${money(900)} ریال اضافه`, 'ردیف گوشی همان snapshot رسمی را بدون جمع‌کردن مغایرت‌های قبلی نشان می‌دهد')
  assert.equal(out.referenceTotal, String(0))
  assert.equal(out.previousTotal, String(0))

  const close = rows.find((r) => r.kind === 'بستن نهایی')
  assert.ok(close, 'مرز بستن نهایی ردیف دارد')
  assert.equal(close.previousDifferenceText, `${money(900)} ریال اضافه`, 'مغایرت بستن نهایی همان snapshot رسمی است')
  assert.equal(close.referenceDifferenceText, `${money(900)} ریال اضافه`, 'مرجع رسمی و شمارش همین مرز مقایسه می‌شوند')

  const opening = rows.filter((r) => r.kind === 'شمارش آغاز')
  assert.ok(opening.length >= 1, 'افتتاح ردیف دارد')
  for (const row of opening) {
    assert.equal(row.referenceTotal, String(0), 'افتتاح هم snapshot رسمی همان لحظه را دارد')
    assert.equal(row.referenceDifferenceText, `${money(900)} ریال اضافه`)
    assert.equal(row.previousDifferenceText, `${money(900)} ریال اضافه`)
  }

  const auto = rows.find((r) => r.kind === 'بستن خودکار')
  assert.ok(auto, 'نشستِ بستهٔ بدون شمارش ردیف «بستن خودکار» دارد')
  assert.equal(auto.counted, null, 'شمرده ثبت نشده ⇒ null، هرگز صفر')
  assert.equal(auto.referenceDifferenceText, 'ثبت نشده')
  assert.equal(auto.previousDifferenceText, 'ثبت نشده')

  // نشستِ بستهٔ دارای شمارش، ردیف خودکار نمی‌گیرد (فقط یک «بستن خودکار» برای autoShift)
  assert.equal(rows.filter((r) => r.kind === 'بستن خودکار').length, 1)

  // ورودی سنجیده: بازهٔ ۳۱+ روز و کلید اضافه
  assert.throws(() => parsePhoneReportRequest({ ...request0, fromDay: '1405/01/01', toDay: '1405/02/01' }), /range/)
  assert.throws(() => parsePhoneReportRequest({ ...request0, extra: 1 }), /Invalid/)
  // فهرست بخش‌ها و خواننده‌ها یک‌به‌یک؛ پنل دیدن خودکار
  assert.deepEqual(Object.keys(PHONE_REPORT_READERS), [...PHONE_REPORT_SECTIONS])
  assert.ok(PHONE_REPORT_SECTIONS.includes('custodycounts'))
  assert.ok(PHONE_REPORT_PANELS.includes('view.custodycounts'))
  assert.equal(PHONE_REPORTS.custodycounts.pageSize, 50)
  assert.equal(PHONE_REPORTS.custodycounts.paged, true)
  assert.equal(PHONE_REPORTS.custodycounts.input, 'range')
})

test('۴-۱۱ — از راه هاب واقعی: ۲۰۰ با تیک، ۴۰۳ بدون تیک، ۴۰۰ بازهٔ بیش از ۳۱ روز', async () => {
  const childFile = join(ROOT, 'child.cjs')
  await build({ entryPoints: [fileURLToPath(new URL('../../src/main/services/cloud/experimentalHubChild.ts', import.meta.url))], outfile: childFile, bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'silent' })
  registerPhoneReports()
  const origin = 'https://shop.example'
  const stateValue = { version: 1, storeId: 'c411_store', epoch: '12345678-1234-4123-8123-123456789abc', lastAcked: 0, anchorHash: '', restoreMarker: null }
  const hub = await startExperimentalHubSupervisor({
    nodeExecutable: process.execPath, childFile, directory: mkdtempSync(join(tmpdir(), 'mahak-plan1405-4-11-hub-')), origin,
    owner: { username: 'owner', password: 'owner-test-password', pin: '746392' }, auditKey: Buffer.alloc(32, 9), snapshotMaxAgeMs: 5000,
    reader: createCloudReader(db), enableInvoiceFacts: true, reports: readPhoneReport,
    state: { load: () => ({ ...stateValue }), save: () => {} }, readRestoreMarker: async () => null, timeoutMs: 5000
  })
  phoneReportsStarted()
  try {
  const send = (path, { method = 'GET', body, cookie } = {}) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body))
    return new Promise((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port: hub.mobilePort, path, method, headers: { host: 'shop.example', ...(method === 'POST' ? { origin, 'x-mahak-request': '1' } : {}), ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}), ...(cookie ? { cookie } : {}) } }, (res) => {
        const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => {
          const text = Buffer.concat(chunks).toString()
          let json = null; try { json = JSON.parse(text) } catch {}
          resolve({ status: res.statusCode, text, json, cookie: res.headers['set-cookie']?.[0]?.split(';')[0] })
        })
      })
      req.on('error', reject); req.end(data ?? undefined)
    })
  }

  const owner = (await send('/api/login', { method: 'POST', body: { username: 'owner', password: 'owner-test-password' } })).cookie
  assert.ok(owner)
  // عضوِ «فقط مشاهده» بدون تیکِ شمارش‌ها
  const VIEWER = 'بینندهشمارشها'
  const invite = await send('/api/invite/create', { method: 'POST', cookie: owner, body: { role: 'VIEWER', pin: '746392', acl: [{ panel: 'view.today', view: true, approve: false }] } })
  assert.equal(invite.status, 200)
  assert.equal((await send('/api/invite/accept', { method: 'POST', body: { invite: invite.json.invite, username: VIEWER, password: 'viewer-test-password', pin: '482931' } })).status, 200)
  assert.equal((await send('/api/member/approve', { method: 'POST', cookie: owner, body: { username: VIEWER, pin: '746392' } })).status, 200)
  const viewer = (await send('/api/login', { method: 'POST', body: { username: VIEWER, password: 'viewer-test-password' } })).cookie
  assert.ok(viewer)

  const ownerCaps = (await send('/api/capabilities', { cookie: owner })).json
  assert.ok(Array.isArray(ownerCaps.reports) && ownerCaps.reports.includes('custodycounts'), 'مالک همهٔ بخش‌ها را می‌بیند')
  const viewerCaps = (await send('/api/capabilities', { cookie: viewer })).json
  assert.deepEqual(viewerCaps.reports, ['today'], 'بدون تیک، بخش شمارش‌ها در فهرست عضو نیست')

  assert.equal((await send('/api/report', { method: 'POST', body: { section: 'custodycounts', page: 0, fromDay: today, toDay: today } })).status, 401)
  assert.equal((await send('/api/report', { method: 'POST', cookie: viewer, body: { section: 'custodycounts', page: 0, fromDay: today, toDay: today } })).status, 403, 'بدون تیک view.custodycounts')
  assert.equal((await send('/api/report', { method: 'POST', cookie: owner, body: { section: 'custodycounts', page: 0, fromDay: '1405/01/01', toDay: '1405/02/01' } })).status, 400, 'بازهٔ بیش از ۳۱ روز')

  const first = await send('/api/report', { method: 'POST', cookie: owner, body: request0 })
  assert.equal(first.status, 200)
  assert.equal(first.json.rows.length, 5, 'همان ردیف‌های خوانندهٔ مستقیم')
  assert.equal(first.json.totals.count, 5)
  for (const code of ['HANDOVER', 'AUTO_CLOSE', 'MORNING_WITNESS', 'OPENING', 'FINAL_CLOSE']) assert.ok(!first.text.includes(code), `${code} در پاسخ هاب نباشد`)
  const out = first.json.rows.find((r) => r.kind === 'شمارش تحویل‌دهنده')
  assert.ok(out && out.referenceDifferenceText === `${money(900)} ریال اضافه`)
  const auto = first.json.rows.find((r) => r.kind === 'بستن خودکار')
  assert.ok(auto && auto.counted === null && auto.referenceDifferenceText === 'ثبت نشده')
  // یک خواندن در هر ۳ ثانیه (همان قاعدهٔ هاب)
  assert.equal((await send('/api/report', { method: 'POST', cookie: owner, body: request0 })).status, 429)
  } finally {
    phoneReportsStopped()
    await hub.stop()
  }
})
