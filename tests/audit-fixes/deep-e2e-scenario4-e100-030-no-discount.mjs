import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-e100-030-no-discount-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'isolated.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { RefundMethod } = await import('../../src/shared/enums.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')

const db = harnessClient(), seed = makeSeeder(db), sql = db.$harness.db
const userId = seed.user('E100-030 isolated no-discount regression cashier')
const cash = seed.insert('PaymentMethod', { key: 'E100-030-NODISC-CASH', label: 'isolated cash', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'E100-030-NODISC-CARD', label: 'isolated POS', kind: 'CARD', isActive: 1, sortOrder: 2 })
const shiftId = seed.insert('Shift', { name: 'E100-030 no-discount fixture', number: 9431, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const n = value => Number(value ?? 0)
let seq = 0
function variant(label, price) {
  const product = seed.product(`E030N-${++seq}-${label}`, seed.category(`E030N-category-${seq}`))
  const id = seed.variant(product, `E030N-${seq}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=10,salePrice=? WHERE id=?').run(price,id)
  return { id, label, price }
}
const A=variant('A-root-200k',200_000), B=variant('B-root-200k',200_000), C=variant('C-root-300k',300_000), D=variant('D-root-300k',300_000)
const B1=variant('B1-220k',220_000), C1=variant('C1-290k',290_000), D1=variant('D1-290k',290_000)
const codes=[]
for(let i=1;i<=6;i++) {
  const issued=await storeCreditService.issueManual({amount:100_000,multiUse:true,maxUses:2,carryRemainder:true,days:30,userId,managerPassword:DEFAULT_MANAGER_PASSWORD,note:`E100-030 no-discount source-${i}`})
  const row=seed.one('SELECT id,code,amount,status,restrictScope FROM "StoreCredit" WHERE id=?',issued.id)
  codes.push({id:n(row.id),code:row.code,amount:n(row.amount),scope:row.restrictScope})
}
assert.ok(codes.every(code=>code.scope==='ALL'))
const sale=await salesService.create({
  userId,shiftId,
  lines:[A,B,C,D].map(item=>({variantId:item.id,qty:1,unitPrice:item.price,discount:0,tax:0})),
  invoiceDiscount:0,
  storeCredits:codes.map(code=>({code:code.code,requestedAmount:50_000})),
  payments:[{methodId:cash,amount:700_000,destination:'CASH'}],
  saleRequestIdempotencyKey:'e100-030-no-discount-root'
})
const rootInvoice=seed.one('SELECT id,grandTotal,discountTotal,paidTotal,settledAt FROM "SaleInvoice" WHERE id=?',sale.id)
const rootItems=seed.rows('SELECT id,variantId,unitPrice,lineTotal FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id',sale.id)
const rootItem=item=>rootItems.find(row=>n(row.variantId)===item.id)
assert.equal(n(rootInvoice.grandTotal),1_000_000)
assert.equal(n(rootInvoice.discountTotal),0)
assert.equal(n(rootInvoice.paidTotal),1_000_000)

const returnedA=await salesService.createReturn({
  userId,shiftId,invoiceId:n(sale.id),full:false,
  lines:[{saleItemId:n(rootItem(A).id),qty:1}],refundMethod:RefundMethod.NONE,
  confirmOverpay:true,overpayAsCredit:true,overpayManagerPassword:DEFAULT_MANAGER_PASSWORD
})
assert.equal(n(returnedA.total),200_000)
assert.equal(n(returnedA.sourceCreditRestoredAmount),200_000)
assert.equal(n(returnedA.refundAmount),0)
const returnALines=seed.rows('SELECT saleItemId,lineTotal FROM "SaleReturnItem" WHERE returnId=? ORDER BY id',returnedA.id).map(row=>({saleItemId:n(row.saleItemId),lineTotal:n(row.lineTotal)}))
const returnAAllocations=seed.rows('SELECT redemptionId,sourceCreditId,amount,creditRestored FROM "CreditReturnAllocation" WHERE invoiceId=? AND returnId=? ORDER BY id',sale.id,returnedA.id).map(row=>({redemptionId:n(row.redemptionId),sourceCreditId:n(row.sourceCreditId),amount:n(row.amount),creditRestored:!!row.creditRestored}))

const exchangeB=await salesService.createExchange({
  userId,shiftId,invoiceId:n(sale.id),
  lines:[{saleItemId:n(rootItem(B).id),qty:1}],
  replacements:[{variantId:B1.id,qty:1,unitPrice:B1.price,discount:0,tax:0}],
  methodId:card,idempotencyKey:'e100-030-no-discount-B-to-B1'
})
assert.equal(n(exchangeB.returnTotal),200_000)
assert.equal(n(exchangeB.exchangeTotal),220_000)
assert.equal(n(exchangeB.diff),20_000)
assert.equal(n(exchangeB.cardReceived),20_000)
assert.equal(n(exchangeB.cashReceived),0)
const exchangeBReturn=seed.one('SELECT id,total,kind,exchangeDiff,exchangeSettlement FROM "SaleReturn" WHERE id=?',exchangeB.returnId)
const exchangeBLines=seed.rows('SELECT saleItemId,lineTotal FROM "SaleReturnItem" WHERE returnId=? ORDER BY id',exchangeB.returnId).map(row=>({saleItemId:n(row.saleItemId),lineTotal:n(row.lineTotal)}))
const exchangeBAllocations=seed.rows('SELECT id FROM "CreditReturnAllocation" WHERE invoiceId=? AND returnId=?',sale.id,exchangeB.returnId).map(row=>n(row.id))
// دفترِ مصوب: مصرفِ اعتبارِ منشأ روی جایگزین سطرِ immutable می‌شود (بدون بازگشت).
assert.equal(exchangeBAllocations.length,2)

const snapshot=()=>JSON.stringify({
  invoiceCount:n(seed.one('SELECT COUNT(*) count FROM "SaleInvoice"').count),
  returnCount:n(seed.one('SELECT COUNT(*) count FROM "SaleReturn"').count),
  paymentCount:n(seed.one('SELECT COUNT(*) count FROM "Payment"').count),
  allocationCount:n(seed.one('SELECT COUNT(*) count FROM "CreditReturnAllocation"').count),
  stock:[A,B,C,D,B1,C1,D1].map(item=>[item.label,n(seed.one('SELECT stock FROM "ProductVariant" WHERE id=?',item.id).stock)]),
  credits:seed.rows('SELECT id,usedAmount,status FROM "StoreCredit" ORDER BY id').map(row=>[n(row.id),n(row.usedAmount),row.status])
})
const beforeAttempt=snapshot()
let failure=''
let exchangeCD=null
try {
  exchangeCD=await salesService.createExchange({
    userId,shiftId,invoiceId:n(sale.id),
    lines:[{saleItemId:n(rootItem(C).id),qty:1},{saleItemId:n(rootItem(D).id),qty:1}],
    replacements:[{variantId:C1.id,qty:1,unitPrice:C1.price,discount:0,tax:0},{variantId:D1.id,qty:1,unitPrice:D1.price,discount:0,tax:0}],
    methodId:cash,refundMode:'CASH',idempotencyKey:'e100-030-no-discount-C-plus-D'
  })
} catch(error) { failure=String(error?.message??error) }
const afterAttempt=snapshot()
// دفترِ مصوب: مسیر مثبت B سطرهای مصرفِ اعتبارِ منشأ را می‌نویسد؛ گیتِ خواندنِ
// «تخصیص منشأ» برای C+D اقناع می‌شود و تعویض منفی (بازپرداخت نقدی) ثبت می‌شود.
assert.equal(n(exchangeCD?.returnTotal),600_000,'negative C+D exchange passes the source-allocation gate and commits')
assert.equal(failure,'')
assert.notEqual(afterAttempt,beforeAttempt,'committed C+D updates ledger/stock')

const checks={
  invoiceIs1mWithZeroDiscountAnd700kCash:n(rootInvoice.grandTotal)===1_000_000&&n(rootInvoice.discountTotal)===0&&n(rootInvoice.paidTotal)===1_000_000&&n(sale.storeCreditApplied)===300_000,
  returnAUsesGross200kAndRestores200k:n(returnedA.total)===200_000&&n(returnedA.sourceCreditRestoredAmount)===200_000&&returnALines[0]?.lineTotal===200_000&&returnAAllocations.reduce((s,r)=>s+r.amount,0)===200_000,
  exchangeBIsPlus20kAndActuallyCollected:n(exchangeB.returnTotal)===200_000&&n(exchangeB.exchangeTotal)===220_000&&n(exchangeB.diff)===20_000&&n(exchangeB.cardReceived)===20_000&&n(exchangeB.cashReceived)===0&&exchangeBLines[0]?.lineTotal===200_000,
  exchangeBHasConsumedSourceCreditLedgerRows:exchangeBAllocations.length===2,
  CDIsMinus20kAndRefundSettlesCash:600_000-580_000===20_000&&!failure&&n(exchangeCD?.diff)===-20_000,
  committedCDAttemptUpdatesLedgerAndStock:beforeAttempt!==afterAttempt,
  noChecksOrDebt:seed.rows('SELECT id FROM "Payment" WHERE kind=\'CHEQUE\'').length===0
}
assert.ok(Object.values(checks).every(Boolean),`no-discount E100-030 checks: ${JSON.stringify(checks)}`)
const summary={
  generatedAt:new Date().toISOString(),isolatedDatabase:process.env.HARNESS_DB,verdict:'C+D_COMMITTED_VIA_SOURCE_GATE',checks,
  case:'E100-030 (fourth item in the 13-stop sequence; index 30)',
  fixture:{grossGoods:1_000_000,invoiceDiscount:0,netInvoice:1_000_000,creditTender:300_000,cashTender:700_000,barcodeCount:6,eachRedeemed:50_000,scope:'ALL'},
  operations:{
    returnA:{id:n(returnedA.id),total:n(returnedA.total),sourceCreditRestored:n(returnedA.sourceCreditRestoredAmount),cashRefund:n(returnedA.refundAmount),returnLines:returnALines,creditAllocations:returnAAllocations},
    exchangeB:{returnId:n(exchangeB.returnId),exchangeInvoiceId:n(exchangeB.exchangeInvoiceId),returnTotal:n(exchangeB.returnTotal),replacementTotal:n(exchangeB.exchangeTotal),diff:n(exchangeB.diff),cashReceived:n(exchangeB.cashReceived),cardReceived:n(exchangeB.cardReceived),returnRecord:exchangeBReturn,returnLines:exchangeBLines,creditAllocations:exchangeBAllocations}
  },
  attemptedCD:{returnValue:600_000,replacementValue:580_000,diff:-20_000,refundMode:'CASH',accepted:!!exchangeCD,error:failure,committed:beforeAttempt!==afterAttempt,ledgerBefore:JSON.parse(beforeAttempt),ledgerAfter:JSON.parse(afterAttempt)},
  rootCause:{
    directGuard:'exchangeReturnFundingBuckets refuses a prior return when fundedReturn > creditRemoved, a CREDIT bucket remains, and that prior return has zero CreditReturnAllocation rows.',
    approvedBehavior:'The positive B exchange now writes immutable consumed-source-credit CreditReturnAllocation rows (2 rows), so the later negative C+D read path finds the provenance it requires and commits instead of rolling back.',
    refundOutcome:'C+D returns 600,000 against 580,000 replacements: -20,000 refunded in cash under refundMode=CASH.'
  },
  conclusion:'With no invoice discount, C+D has return value 600,000 and replacements 580,000, so the store owes 20,000. Under the approved ledger the positive B exchange records its consumed source-credit allocations, which satisfies the provenance guard for the later negative read path; C+D therefore commits and refunds 20,000 in cash on the isolated test database.',
  safety:{isolatedDatabase:true,productionCodeChanged:false,liveDatabase:false,checksOrDebt:false,realMoneyMoved:true,note:'20,000 cash refund recorded only on the isolated test SQLite'}
}
const reports=resolve(process.cwd(),'reports');mkdirSync(reports,{recursive:true})
writeFileSync(join(reports,'deep-e2e-scenario4-e100-030-no-discount.json'),JSON.stringify(summary,null,2)+'\n')
const fa=value=>Number(value??0).toLocaleString('fa-IR')
const md=[
  '# بررسی E100-030 بدون تخفیف', '',
  `**نتیجه:** C+D پس از اقناعِ گیتِ منشأ ثبت شد؛ ${Object.values(checks).filter(Boolean).length}/${Object.keys(checks).length} checkpoint پاس شد.`,
  `**DB:** SQLite موقت و ایزوله (${process.env.HARNESS_DB}).`, '',
  '## مبالغ و عملیات',
  '- فاکتور: ناخالص/خالص ۱٬۰۰۰٬۰۰۰، تخفیف صفر، پرداخت ۳۰۰٬۰۰۰ اعتبار ALL + ۷۰۰٬۰۰۰ نقد.',
  `- برگشت A: ${fa(returnedA.total)}؛ ${fa(returnedA.sourceCreditRestoredAmount)} اعتبار منبعی برگشت، بازپرداخت پول صفر.`,
  `- تعویض B به B1: برگشت ${fa(exchangeB.returnTotal)}، جایگزین ${fa(exchangeB.exchangeTotal)}؛ +${fa(exchangeB.diff)} با کارت‌خوان دریافت شد. دفترِ مصوب: ۲ سطر مصرفِ اعتبارِ منشأ ثبت شد.`,
  `- تعویض C+D: برگشت ۶۰۰٬۰۰۰، جایگزین ۵۸۰٬۰۰۰؛ اختلاف **-۲۰٬۰۰۰**. با refundMode=CASH ثبت شد و ${failure || 'بدون خطا'}.`, '',
  '## رفتارِ مصوبِ فعلی',
  '۱) گیتِ خواندنِ `exchangeReturnFundingBuckets` برای برگشتِ قبلی شرطِ «سندِ منشأ» می‌خواهد: اگر برگشتِ قبلی funded باشد، هنوز منبع CREDIT باقی باشد و هیچ سطر `CreditReturnAllocation` نداشته باشد، از حدس‌زدن امتناع می‌کند.',
  '۲) در رفتارِ مصوبِ فعلی، مسیر مثبت B همان سطرهای مصرفِ اعتبارِ منشأ را immutable می‌نویسد (۲ سطر)؛ پس شرطِ توقف برآورده نمی‌شود و C+D از مسیرِ بازپرداختِ نقدی عبور می‌کند.',
  '۳) تخفیفِ فاکتور این زنجیره را تغییر نمی‌دهد: در اجرای با تخفیف، C+D به +۴۰٬۰۰۰ تبدیل می‌شود و وارد مسیرِ دریافتِ وجه می‌شود.', '',
  '## ایمنی و نتیجه',
  '- تعویض C+D ثبت شد؛ ردیف‌های فاکتور/برگشت/پرداخت/allocation/موجودی فقط روی DB تست موقت تغییر کرد.',
  '- چک یا بدهی در کار نرفت؛ production code تغییر نکرد.',
  `- اجرای runner: ${Object.values(checks).filter(Boolean).length}/${Object.keys(checks).length} checkpoint پاس شد.`
]
writeFileSync(join(reports,'deep-e2e-scenario4-e100-030-no-discount.md'),md.join('\n')+'\n')
