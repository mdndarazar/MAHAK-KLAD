/*
 * Zero-cash-share integration stress: 1-line and 10-line full store-credit
 * returns; a 30-line root funded by a REWARD voucher + manager-issued MANUAL
 * voucher; ten full child-to-child negative-delta exchanges; three forbidden
 * cash-like return/exchange methods at every generation; terminal STORE_CREDIT
 * and NONE returns. Each financial checkpoint asserts official=MAIN+7+8.
 * No check/debt is chained: those are tested only at generation 1 by the
 * existing zero-cash server-control suite.
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir=mkdtempSync(join(tmpdir(),'mahak-zero-cash-share-30line-chain-'))
process.env.HARNESS_DIR=dir;process.env.HARNESS_DB=join(dir,'isolated.sqlite')
const [{harnessClient},{makeSeeder},{salesService},{storeCreditService},{cashboxService},{physicalMovementForCustodyShift},{runWithTerminalNumber},{DEFAULT_MANAGER_PASSWORD},{RefundMethod},{guideReturn},{guideExchange},{toJalaliDate}]=await Promise.all([
 import('../../test/harness/stubs/prismaClient.mjs'),import('../../test/harness/seed.mjs'),import('../../src/main/services/SalesService.ts'),import('../../src/main/services/StoreCreditService.ts'),import('../../src/main/services/CashboxService.ts'),import('../../src/main/services/CustodyAggregateService.ts'),import('../../src/main/services/locks/callContext.ts'),import('../../src/shared/receipt.ts'),import('../../src/shared/enums.ts'),import('../../src/shared/returnGuidance.ts'),import('../../src/shared/returnGuidance.ts'),import('../../src/shared/jalali.ts')
])
const db=harnessClient(),seed=makeSeeder(db),sql=db.$harness.db,n=x=>Number(x??0)
const userId=seed.user('zero cash share 30 line chain'),shiftId=seed.insert('Shift',{name:'zero-cash-chain',number:88301,dayJalali:toJalaliDate(new Date()),openedAt:Date.now()-3_600_000,userId})
const cash=seed.insert('PaymentMethod',{key:'ZCS30-CASH',label:'cash',kind:'CASH',isActive:1,sortOrder:1})
const card=seed.insert('PaymentMethod',{key:'ZCS30-CARD',label:'card',kind:'CARD',isActive:1,sortOrder:2})
const category=seed.category('zero cash chain category')
const at=(terminal,fn)=>runWithTerminalNumber(terminal,fn)
const line=(variantId,unitPrice)=>({variantId,qty:1,unitPrice,discount:0,tax:0})
const log=[]
async function checkpoint(label){
 const official=await cashboxService.expectedPhysicalTotal({shiftId})
 const refs=await Promise.all(['MAIN',7,8].map(box=>cashboxService.expectedPhysicalTotal({shiftId,box})))
 assert.equal(refs.reduce((s,x)=>s+x.total,0),official.total,`${label}: official=MAIN+7+8`)
 const blue=n(await physicalMovementForCustodyShift(shiftId))
 log.push({label,official:official.total,main:refs[0].total,till7:refs[1].total,till8:refs[2].total,blue})
 return {official:official.total,main:refs[0].total,till7:refs[1].total,till8:refs[2].total,blue}
}
function variant(tag,price,stock=100){const p=seed.product(tag,category),id=seed.variant(p,tag);sql.prepare('UPDATE "ProductVariant" SET stock=?,salePrice=? WHERE id=?').run(stock,price,id);return id}
async function manualCredit(amount,label){const x=await storeCreditService.issueManual({amount,multiUse:true,maxUses:20,days:30,restrictScope:'ALL',userId,managerPassword:DEFAULT_MANAGER_PASSWORD,note:label});return seed.one('SELECT id,code,amount,source,restrictScope FROM "StoreCredit" WHERE id=?',x.id)}
const snapshot=()=>({invoices:seed.count('SaleInvoice'),returns:seed.count('SaleReturn'),payments:seed.count('Payment'),cashMovements:seed.count('CashMovement'),credits:seed.rows('SELECT id,amount,usedAmount,status FROM "StoreCredit" ORDER BY id'),stock:seed.rows('SELECT id,stock FROM "ProductVariant" ORDER BY id')})
async function verifyGuidance(invoiceId,label){
 const row=seed.one('SELECT returnCode FROM "SaleInvoice" WHERE id=?',invoiceId)
 assert.ok(row?.returnCode,`${label}: invoice return code exists`)
 const found=await salesService.findByReturnCode(row.returnCode)
 const g=guideReturn({profile:found.settlementProfile,isFullReturn:true})
 assert.equal(found.settlementProfile.cashLikeRefundableNow,0,`${label}: real cashlike refundable share is zero`)
 for(const m of ['CASH','CARD','CARD_TO_CARD'])assert.equal(g.methods[m].state,'BLOCKED',`${label}: UI ${m} off`)
 for(const m of ['STORE_CREDIT','NONE'])assert.notEqual(g.methods[m].state,'BLOCKED',`${label}: UI ${m} remains available`)
 return {profile:found.settlementProfile,g}
}
async function assertReturnCashMethodsBlocked(invoiceId,itemRows,qtyByIdx,label){
 await verifyGuidance(invoiceId,label)
 const before=snapshot()
 for(const method of [RefundMethod.CASH,RefundMethod.CARD,RefundMethod.CARD_TO_CARD]){
  const input={userId,shiftId,invoiceId,full:false,lines:qtyByIdx.map(i=>({saleItemId:n(itemRows[i].id),qty:1})),refundDecision:'METHOD',refundMethod:method,managerFullRefund:true,overrideReason:'manager override probe',managerPassword:DEFAULT_MANAGER_PASSWORD}
  await assert.rejects(()=>salesService.createReturn(input),new RegExp('سهم نقدی|وجه واقعی|اعتبار|نقدی|کارت'))
  assert.deepEqual(snapshot(),before,`${label}: rejected ${method} stays mutation-free`)
 }
}
async function sellCreditOnly(count,unitPrice,credits,label){
 const vs=Array.from({length:count},(_,i)=>variant(`${label}-sku-${i+1}`,unitPrice))
 const total=count*unitPrice
 const sale=await salesService.create({userId,shiftId,lines:vs.map(v=>line(v,unitPrice)),storeCredits:credits.map(c=>({code:c.code,requestedAmount:n(c.amount)})),payments:[],saleRequestIdempotencyKey:`zcs-${label}-${Date.now()}`})
 assert.equal(n(sale.grandTotal),total);assert.equal(n(sale.storeCreditApplied),total);assert.equal(n(sale.paidTotal),total)
 return {sale,vs,items:seed.rows('SELECT id,variantId,lineTotal FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id',sale.id),total}
}

// Baseline cash/card money exists in the shift, intentionally split across the
// two subsidiary drawers. These collections must stay unchanged throughout the
// zero-cash return/exchange chain.
seed.setting('credit.reward',{enabled:true,thresholdX:10_000_000,rewardY:50_000})
const qualifier=variant('reward qualifier',10_000_000)
await at(7,()=>salesService.create({userId,shiftId,lines:[line(qualifier,10_000_000)],payments:[{methodId:cash,amount:5_000_000,destination:'CASH'},{methodId:card,amount:5_000_000,destination:'CARD'}]}))
const grant=seed.one('SELECT storeCreditId,rewardAmount FROM "SaleRewardGrant" ORDER BY id DESC LIMIT 1')
assert.ok(grant,'qualifying sale issued a reward credit')
assert.equal(n(grant.rewardAmount),50_000)
const reward=seed.one('SELECT id,code,amount,source,restrictScope FROM "StoreCredit" WHERE id=?',grant.storeCreditId)
assert.equal(reward.source,'REWARD')
// A further card-only receipt populates drawer 8 independently of the qualifier.
const cardQualifier=variant('drawer8 card qualifier',1_000_000)
await at(8,()=>salesService.create({userId,shiftId,lines:[line(cardQualifier,1_000_000)],payments:[{methodId:card,amount:1_000_000,destination:'CARD'}]}))
seed.setting('credit.reward',{enabled:false,thresholdX:10_000_000,rewardY:50_000})
await checkpoint('real cash/card baseline: reward sale + drawer-8 card sale')

// 1-line fully credit-funded return: manual manager gift; verify all UI + server gates.
{
 const gift=await manualCredit(100_000,'manager gift single-line')
 const f=await sellCreditOnly(1,100_000,[gift],'single')
 await assertReturnCashMethodsBlocked(f.sale.id,f.items,[0],'single-line fully credit funded')
 const before=await checkpoint('before single-line STORE_CREDIT return')
 const ret=await salesService.createReturn({userId,shiftId,invoiceId:f.sale.id,full:true,lines:[{saleItemId:n(f.items[0].id),qty:1}],refundDecision:'METHOD',refundMethod:RefundMethod.STORE_CREDIT})
 assert.equal(n(ret.refundAmount),0);assert.equal(n(ret.total),100_000)
 assert.equal((await checkpoint('after single-line STORE_CREDIT return')).official,before.official)
}

// 10-line fully credit-funded sale; all cash-like modes rejected, then final
// return accepts NONE (declined refund) without money leaving any drawer.
{
 const gift=await manualCredit(1_000_000,'manager gift 10-line')
 const f=await sellCreditOnly(10,100_000,[gift],'tenline')
 await assertReturnCashMethodsBlocked(f.sale.id,f.items,[0,1,2,3,4,5,6,7,8,9],'10-line full return zero cash share')
 const before=await checkpoint('before 10-line NONE return')
 const ret=await salesService.createReturn({userId,shiftId,invoiceId:f.sale.id,full:true,lines:f.items.map(it=>({saleItemId:n(it.id),qty:1})),refundDecision:'DECLINED',refundMethod:RefundMethod.NONE,refundNote:'zero cashlike share; no reimbursement'})
 assert.equal(n(ret.refundAmount),0);assert.equal(n(ret.total),1_000_000)
 assert.equal((await checkpoint('after 10-line NONE return')).official,before.official)
}

// 30-line root uses both a real qualifying REWARD barcode and a manager-issued
// MANUAL gift barcode. Total funding is exact and cash/card tender on this root
// is zero. The root is then fully exchanged 10 generations in child invoices.
{
 const managerGift=await manualCredit(550_000,'manager gift 30-line chain')
 const f=await sellCreditOnly(30,20_000,[reward,managerGift],'thirtyline')
 assert.equal(n(f.sale.storeCreditApplied),600_000)
 assert.equal(reward.source,'REWARD');assert.equal(managerGift.source,'MANUAL')
 await assertReturnCashMethodsBlocked(f.sale.id,f.items,[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29],'30-line root: zero-cash method gating')
 let currentInvoiceId=n(f.sale.id),currentItems=f.items,price=20_000
 const generationSummaries=[]
 for(let generation=1;generation<=10;generation++){
  const replacementPrice=price-100
  const replacements=currentItems.map((_,i)=>variant(`chain-g${generation}-replacement-${i+1}`,replacementPrice))
  const lines=currentItems.map(it=>({saleItemId:n(it.id),qty:1}))
  const replacementLines=replacements.map(v=>line(v,replacementPrice))
  const preview=await salesService.previewExchangeFunding({invoiceId:currentInvoiceId,lines,replacements:replacementLines,discountTransferOption:'NO'})
  assert.equal(preview.ok,true,`generation ${generation} preview: ${preview.error??''}`)
  assert.equal(n(preview.nominalDiff),-currentItems.length*100,`generation ${generation} nominal price difference exact`)
  assert.equal(n(preview.sourceCreditRestoration),currentItems.length*100,`generation ${generation} surplus is restored as source credit, not cash`)
  assert.equal(n(preview.effectiveDiff),0,`generation ${generation} credit restoration absorbs the nominal negative difference` )
  const profile=await salesService.findByReturnCode(seed.one('SELECT returnCode FROM "SaleInvoice" WHERE id=?',currentInvoiceId).returnCode)
  assert.equal(n(profile.settlementProfile.cashLikeRefundableNow),0,`generation ${generation}: no received-money share`)
  const exchangeGuide=guideExchange({profile:profile.settlementProfile,diff:n(preview.nominalDiff)})
  for(const mode of ['CASH','CARD','CARD_TO_CARD'])assert.equal(exchangeGuide.options[mode].state,'BLOCKED',`generation ${generation} UI ${mode} blocked`)
  assert.notEqual(exchangeGuide.options.STORE_CREDIT.state,'BLOCKED',`generation ${generation} UI credit available`)
  const baseline=snapshot()
  for(const mode of [RefundMethod.CASH,RefundMethod.CARD,RefundMethod.CARD_TO_CARD]){
   const key=`zcs30-g${generation}-${mode}`
   await assert.rejects(()=>salesService.createExchange({userId,shiftId,invoiceId:currentInvoiceId,lines,replacements:replacementLines,discountTransferOption:'NO',expectedSettlementDiff:n(preview.effectiveDiff),expectedDiscountTransferAmount:n(preview.discountTransfer?.selectedAmount??0),expectedRewardClawback:n(preview.rewardClawback),refundMode:mode,idempotencyKey:key}),new RegExp('سهم نقدی|وجه واقعی|اعتبار|نقدی|کارت'))
   assert.deepEqual(snapshot(),baseline,`generation ${generation}: ${mode} rejection no mutation`)
  }
  const before=await checkpoint(`g${generation} before store-credit exchange`)
  const ex=await at(7,()=>salesService.createExchange({userId,shiftId,invoiceId:currentInvoiceId,lines,replacements:replacementLines,discountTransferOption:'NO',expectedSettlementDiff:n(preview.effectiveDiff),expectedDiscountTransferAmount:n(preview.discountTransfer?.selectedAmount??0),expectedRewardClawback:n(preview.rewardClawback),refundMode:RefundMethod.STORE_CREDIT,idempotencyKey:`zcs30-g${generation}-storecredit`}))
  assert.equal(n(ex.cashRefunded),0);assert.equal(n(ex.cardRefunded),0);assert.equal(n(ex.cashReceived),0)
  assert.equal(n(ex.diff),n(preview.effectiveDiff))
  const childId=n(ex.exchangeInvoiceId)
  assert.ok(childId>0)
  const after=await checkpoint(`g${generation} after store-credit exchange`)
  assert.equal(after.official,before.official,`g${generation}: cash/card official reference unchanged`)
  currentInvoiceId=childId
  currentItems=seed.rows('SELECT id,variantId,lineTotal FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id',childId)
  assert.equal(currentItems.length,30)
  price=replacementPrice
  generationSummaries.push({generation,invoiceId:childId,items:currentItems.length,sourcePrice:price+100,replacementPrice,previewDiff:n(preview.effectiveDiff),committedDiff:n(ex.diff),refundMethod:ex.refundMethod,cashRefund:n(ex.cashRefunded),cardRefund:n(ex.cardRefunded),officialAfter:after.official,main:after.main,till7:after.till7,till8:after.till8})
 }
 // On final generation, both allowed routes are executed on disjoint items:
 // STORE_CREDIT on first item, NONE on second; cash-like choices were already
 // rejected mutation-free for the complete 30-line final return.
 await assertReturnCashMethodsBlocked(currentInvoiceId,currentItems,[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29],'generation 10 child return')
 const preReturn=await checkpoint('before final child partial returns')
 const r1=await salesService.createReturn({userId,shiftId,invoiceId:currentInvoiceId,full:false,lines:[{saleItemId:n(currentItems[0].id),qty:1}],refundDecision:'METHOD',refundMethod:RefundMethod.STORE_CREDIT})
 assert.equal(n(r1.refundAmount),0)
 const r2=await salesService.createReturn({userId,shiftId,invoiceId:currentInvoiceId,full:false,lines:[{saleItemId:n(currentItems[1].id),qty:1}],refundDecision:'DECLINED',refundMethod:RefundMethod.NONE,refundNote:'zero cash share at final generation'})
 assert.equal(n(r2.refundAmount),0)
 const postReturn=await checkpoint('after final child STORE_CREDIT + NONE returns')
 assert.equal(postReturn.official,preReturn.official)
 log.push({chain:'30-line root with REWARD+MANUAL credits; ten full child exchanges',generations:generationSummaries,finalReturns:[{method:r1.refundMethod,total:n(r1.total),sourceCreditRestored:n(r1.sourceCreditRestoredAmount),cash:n(r1.refundAmount)},{method:r2.refundMethod,total:n(r2.total),sourceCreditRestored:n(r2.sourceCreditRestoredAmount),cash:n(r2.refundAmount)}]})
}

console.log(JSON.stringify({verdict:'PASS',isolatedDatabase:process.env.HARNESS_DB,policy:'when cashLikeRefundableNow=0, UI and server block CASH/CARD/CARD_TO_CARD; STORE_CREDIT and NONE remain accepted where policy permits',cashboxCheck:'every explicit checkpoint asserts official=MAIN+7+8',checks:log},null,2))
await db.$disconnect?.()
