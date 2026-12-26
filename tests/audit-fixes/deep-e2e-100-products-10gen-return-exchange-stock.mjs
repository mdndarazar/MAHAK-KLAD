import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), '100-products-10gen-hell-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'isolated.sqlite')
const [
  { harnessClient }, { makeSeeder }, { salesService }, { storeCreditService },
  { cashboxService }, { runWithTerminalNumber }, { toJalaliDate }, { DEFAULT_MANAGER_PASSWORD }
] = await Promise.all([
  import('../../test/harness/stubs/prismaClient.mjs'),
  import('../../test/harness/seed.mjs'),
  import('../../src/main/services/SalesService.ts'),
  import('../../src/main/services/StoreCreditService.ts'),
  import('../../src/main/services/CashboxService.ts'),
  import('../../src/main/services/locks/callContext.ts'),
  import('../../src/shared/jalali.ts'),
  import('../../src/shared/receipt.ts')
])
const db = harnessClient(), seed = makeSeeder(db), sql = db.$harness.db
const n = x => Number(x ?? 0)
const userId = seed.user('100 products, 10 exchange generations, return-to-shelf stress')
const shiftId = seed.insert('Shift', { name: '100 products 10 generation stress', number: 101010, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'H100-CASH', label: 'Cash', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'H100-CARD', label: 'Card', kind: 'CARD', isActive: 1, sortOrder: 2 })
const categories = Array.from({length:4},(_,i)=>seed.category(`H100-category-${i+1}`))
const variant = (label, price, categoryId) => {
  const product = seed.product(`H100-${label}`, categoryId)
  const id = seed.variant(product, `H100-${label}`)
  sql.prepare('UPDATE "ProductVariant" SET stock=100,salePrice=? WHERE id=?').run(price,id)
  return id
}
const line = (variantId, price, qty=1) => ({variantId,qty,unitPrice:price,discount:0,tax:0})
const at = (terminal, fn) => runWithTerminalNumber(terminal, fn)
const checkCashbox = async label => {
  const official = await cashboxService.expectedPhysicalTotal({shiftId})
  const boxes = await Promise.all(['MAIN',7,8].map(box=>cashboxService.expectedPhysicalTotal({shiftId,box})))
  assert.equal(boxes.reduce((sum,x)=>sum+x.total,0),official.total,`${label}: official = MAIN + 7 + 8`)
  return {label,official:official.total,main:boxes[0].total,till7:boxes[1].total,till8:boxes[2].total}
}
const cashboxCheckpoints=[]
const checkpoint=async label=>cashboxCheckpoints.push(await checkCashbox(label))
const stock = id => n(seed.one('SELECT stock FROM "ProductVariant" WHERE id=?',id)?.stock)
const makeItemLine = item => ({saleItemId:n(item.id),qty:1})
const invoiceItems = invoiceId => seed.rows('SELECT id,variantId,lineTotal,qty FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id',invoiceId)
const allStocks = ids => ids.map(id=>({id:n(id),stock:stock(id)}))
const creditsSnapshot = () => seed.rows('SELECT id,amount,usedAmount,status,source,lineageId,expiresAt FROM "StoreCredit" ORDER BY id').map(x=>({id:n(x.id),amount:n(x.amount),used:n(x.usedAmount),status:x.status,source:x.source,lineageId:x.lineageId==null?null:n(x.lineageId),expiresAt:x.expiresAt==null?null:n(x.expiresAt)}))
const mutationSnapshot = async variants => ({
  invoices:seed.rows('SELECT id,grandTotal,sourceInvoiceId,orderType FROM "SaleInvoice" ORDER BY id'),
  returns:seed.rows('SELECT id,invoiceId,total,exchangeInvoiceId,kind FROM "SaleReturn" ORDER BY id'),
  payments:seed.rows('SELECT id,invoiceId,amount,kind,voidedAt FROM "Payment" ORDER BY id'),
  redemptions:seed.rows('SELECT id,invoiceId,creditId,amount,reversedAt FROM "StoreCreditRedemption" ORDER BY id'),
  allocations:seed.rows('SELECT id,invoiceId,returnId,redemptionId,sourceCreditId,restoredCreditId,amount,creditRestored,settlementAdjusted FROM "CreditReturnAllocation" ORDER BY id'),
  credits:creditsSnapshot(),stocks:allStocks(variants),cashbox:await checkCashbox('mutation snapshot')
})

// One separate qualifying sale creates exactly one real REWARD barcode; disable reward before the 100-line sale.
sql.prepare('INSERT INTO "Setting"(key,value) VALUES(?,?)').run('credit.reward',JSON.stringify({enabled:true,thresholdX:10_000_000,rewardY:50_000}))
const qualifier = variant('reward-qualifier',10_000_000,categories[0])
const qualifyingSale = await at(7,()=>salesService.create({userId,shiftId,lines:[line(qualifier,10_000_000)],payments:[{methodId:cash,amount:10_000_000,destination:'CASH'}]}))
const grant = seed.one('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?',qualifyingSale.id)
assert.ok(grant,'qualifying sale should issue reward')
const reward = seed.one('SELECT id,code,amount,source,expiresAt FROM "StoreCredit" WHERE id=?',grant.storeCreditId)
assert.equal(reward.source,'REWARD');assert.equal(n(reward.amount),50_000)
sql.prepare('UPDATE "Setting" SET value=? WHERE key=?').run(JSON.stringify({enabled:false,thresholdX:10_000_000,rewardY:50_000}),'credit.reward')
await checkpoint('reward issued before root sale')

// 100 distinct products, 25 per category, each 100k. Specific-code scopes map to real root variants.
const roots=Array.from({length:100},(_,i)=>({index:i,categoryId:categories[Math.floor(i/25)],variantId:variant(`root-${String(i).padStart(3,'0')}`,100_000,categories[Math.floor(i/25)])}))
const categoryCreditRaw=await storeCreditService.issueManual({amount:200_000,multiUse:false,carryRemainder:true,restrictScope:'CATEGORY',restrictCategoryIds:[categories[0]],days:30,userId,managerPassword:DEFAULT_MANAGER_PASSWORD,note:'100-chain category scoped credit'})
const allCreditRaw=await storeCreditService.issueManual({amount:200_000,multiUse:false,carryRemainder:true,days:30,userId,managerPassword:DEFAULT_MANAGER_PASSWORD,note:'100-chain ALL credit'})
const variantCreditRaw=await storeCreditService.issueManual({amount:200_000,multiUse:false,carryRemainder:true,restrictScope:'VARIANTS',restrictVariantIds:[roots[20].variantId,roots[21].variantId],days:30,userId,managerPassword:DEFAULT_MANAGER_PASSWORD,note:'100-chain variant scoped credit'})
const expiryCreditRaw=await storeCreditService.issueManual({amount:350_000,multiUse:false,carryRemainder:true,restrictScope:'VARIANTS',restrictVariantIds:[roots[22].variantId,roots[23].variantId,roots[24].variantId,roots[25].variantId],days:30,userId,managerPassword:DEFAULT_MANAGER_PASSWORD,note:'100-chain expiring variant credit'})
const categoryCredit={...categoryCreditRaw,code:seed.one('SELECT code FROM "StoreCredit" WHERE id=?',categoryCreditRaw.id).code}
const allCredit={...allCreditRaw,code:seed.one('SELECT code FROM "StoreCredit" WHERE id=?',allCreditRaw.id).code}
const variantCredit={...variantCreditRaw,code:seed.one('SELECT code FROM "StoreCredit" WHERE id=?',variantCreditRaw.id).code}
const expiryCredit={...expiryCreditRaw,code:seed.one('SELECT code FROM "StoreCredit" WHERE id=?',expiryCreditRaw.id).code}
const issuedCodes=[
  {id:n(reward.id),code:reward.code,amount:50_000,source:'REWARD'},
  {id:n(allCredit.id),code:allCredit.code,amount:200_000,source:'MANUAL-ALL'},
  {id:n(categoryCredit.id),code:categoryCredit.code,amount:200_000,source:'MANUAL-CATEGORY'},
  {id:n(variantCredit.id),code:variantCredit.code,amount:200_000,source:'MANUAL-VARIANTS'},
  {id:n(expiryCredit.id),code:expiryCredit.code,amount:350_000,requested:300_000,source:'MANUAL-VARIANTS-EXPIRING'}
]
assert.ok(n(seed.one('SELECT expiresAt FROM "StoreCredit" WHERE id=?',expiryCredit.id).expiresAt),'expiry credit must have an actual expiration')
const root = await at(7,()=>salesService.create({
  userId,shiftId,lines:roots.map(x=>line(x.variantId,100_000)),
  storeCredits:[
    {code:reward.code,requestedAmount:50_000},
    {code:allCredit.code,requestedAmount:200_000},
    {code:categoryCredit.code,requestedAmount:200_000},
    {code:variantCredit.code,requestedAmount:200_000},
    {code:expiryCredit.code,requestedAmount:300_000}
  ],
  payments:[{methodId:cash,amount:4_525_000,destination:'CASH'},{methodId:card,amount:4_525_000,destination:'CARD'}]
}))
assert.equal(n(root.grandTotal),10_000_000)
assert.equal(n(root.storeCreditApplied),950_000)
assert.equal(invoiceItems(root.id).length,100)
assert.equal(seed.rows('SELECT id FROM "StoreCreditRedemption" WHERE invoiceId=?',root.id).length,5,'exactly five barcodes used on root invoice')
assert.equal(seed.count('StoreCredit','source=?','REWARD'),1,'exactly one reward barcode issued in the scenario')
assert.equal(seed.count('StoreCreditRedemption',`invoiceId=? AND creditId IN (SELECT id FROM "StoreCredit" WHERE source='REWARD')`,root.id),1,'one reward barcode actually used on root')
await checkpoint('root 100 products, 5 barcode sources, cash+card')

const actions=[]
async function exchangeRound(label, invoiceId, sourceItems, replacements, terminal, priceDeltaExpected) {
  const inputs=sourceItems.map(makeItemLine), replacementLines=replacements.map(x=>line(x.variantId,x.price))
  const before=allStocks([...new Set([...sourceItems.map(x=>n(x.variantId)),...replacements.map(x=>x.variantId)])])
  const preview=await salesService.previewExchangeFunding({invoiceId,lines:inputs,replacements:replacementLines,discountTransferOption:'NO'})
  assert.equal(preview.ok,true,`${label}: preview ${preview.error??''}`)
  const nominal= n(preview.nominalDiff)
  assert.equal(nominal,priceDeltaExpected,`${label}: nominal price difference`)
  const output=await at(terminal,()=>salesService.createExchange({
    userId,shiftId,invoiceId,lines:inputs,replacements:replacementLines,discountTransferOption:'NO',
    expectedDiscountTransferAmount:n(preview.discountTransfer?.selectedAmount??0),
    expectedSettlementDiff:n(preview.effectiveDiff),expectedRewardClawback:n(preview.rewardClawback),
    ...(n(preview.effectiveDiff)>0?{methodId:terminal===8?card:cash}:{}),
    ...(n(preview.realMoneySurplus)>0?{refundMode:'STORE_CREDIT'}:{})
  }))
  assert.equal(n(output.diff),n(preview.effectiveDiff),`${label}: commit diff equals preview`)
  assert.equal(n(output.returnTotal),n(preview.returnTotal),`${label}: source total equals preview`)
  for(const item of sourceItems)assert.equal(stock(item.variantId),before.find(x=>x.id===n(item.variantId)).stock+1,`${label}: exchanged source item returns to shelf stock`)
  for(const item of replacements)assert.equal(stock(item.variantId),before.find(x=>x.id===item.variantId).stock-1,`${label}: replacement leaves shelf`)
  await checkpoint(label)
  const child=invoiceItems(output.exchangeInvoiceId)
  assert.equal(child.length,replacements.length,`${label}: child invoice line count`)
  actions.push({label,type:'EXCHANGE',invoiceId:n(invoiceId),returnId:n(output.returnId),childInvoiceId:n(output.exchangeInvoiceId),items:sourceItems.length,diff:n(output.diff),nominalDiff:nominal,restored:n(output.sourceCreditRestoredAmount??0),childItems:child.map(x=>({id:n(x.id),variantId:n(x.variantId),value:n(x.lineTotal)}))})
  return {output,child}
}
async function returnRound(label, invoiceId, sourceItems, terminal=7) {
  const selected=sourceItems.map(makeItemLine)
  const before=allStocks([...new Set(sourceItems.map(x=>n(x.variantId)))])
  const preview=await salesService.previewReturnFunding({invoiceId,lines:selected})
  assert.equal(preview.ok,true,`${label}: preview ${preview.error??''}`)
  const returned=await at(terminal,()=>salesService.createReturn({userId,shiftId,invoiceId,full:false,lines:selected,refundDecision:'METHOD',refundMethod:'STORE_CREDIT',refundAmount:n(preview.fourLines?.money),refundNote:`${label} exact preview shares`}))
  assert.equal(n(returned.total),n(preview.returnTotal),`${label}: total equals preview`)
  assert.equal(n(returned.sourceCreditRestoredAmount),n(preview.fourLines?.barcode),`${label}: credit restoration equals preview`)
  assert.equal(n(returned.refundAmount),n(preview.fourLines?.money),`${label}: money share equals preview`)
  assert.equal(n(returned.sourceCreditRestoredAmount)+n(returned.refundAmount),Math.max(0,n(returned.total)-n(preview.debtBefore)),`${label}: no lost/doubled returned value`)
  for(const item of sourceItems)assert.equal(stock(item.variantId),before.find(x=>x.id===n(item.variantId)).stock+1,`${label}: returned merchandise is restocked`)
  await checkpoint(label)
  actions.push({label,type:'RETURN',invoiceId:n(invoiceId),returnId:n(returned.id),items:sourceItems.length,total:n(returned.total),creditRestored:n(returned.sourceCreditRestoredAmount),money:n(returned.refundAmount),successors:seed.rows('SELECT id,amount,source,returnId,exchangeInvoiceId,expiresAt FROM "StoreCredit" WHERE returnId=? ORDER BY id',returned.id).map(x=>({id:n(x.id),amount:n(x.amount),source:x.source,expiry:x.expiresAt==null?null:n(x.expiresAt)}))})
  return returned
}

// Stock/ownership probes after first exchange/return: old sale lines must not be reused; restocked SKU can be sold again as a NEW sale line.
const rootItems=invoiceItems(root.id)
const e1Sources=[0,1,2,3,4].map(i=>rootItems[i])
const e1Prices=[105_000,95_000,105_000,95_000,105_000]
const e1Variants=e1Prices.map((price,i)=>({variantId:variant(`g1-${i}`,price,categories[(i+1)%4]),price}))
const e1=await exchangeRound('stage 1: exchange five root items; mixed-category replacements',root.id,e1Sources,e1Variants,8,5_000)
const r1=await returnRound('stage 1: return five disjoint root items',root.id,[5,6,7,8,9].map(i=>rootItems[i]))

// Attempt to return the already-exchanged root SaleInvoiceItem and already-returned root line again; both must reject without mutation.
for(const [label,item] of [['duplicate return/exchange-source line',rootItems[0]],['duplicate original returned line',rootItems[5]]]){
  const before=await mutationSnapshot(roots.map(x=>x.variantId))
  let rejected=false,error=''
  try{await at(7,()=>salesService.createReturn({userId,shiftId,invoiceId:root.id,full:false,lines:[makeItemLine(item)],refundDecision:'METHOD',refundMethod:'CASH',refundAmount:n(item.lineTotal)}))}catch(e){rejected=true;error=e.message}
  assert.equal(rejected,true,`${label}: reused original SaleInvoiceItem must be rejected`)
  assert.deepEqual(await mutationSnapshot(roots.map(x=>x.variantId)),before,`${label}: failed duplicate request is mutation-free`)
  actions.push({label,result:'REJECTED_AS_EXPECTED',error})
}

// Explicitly try to exchange the same already-exchanged root SaleInvoiceItem a second time.
const duplicateReplacement={variantId:variant('duplicate-exchange-probe',105_000,categories[1]),price:105_000}
const duplicateExchangeTracked=[...roots.map(x=>x.variantId),duplicateReplacement.variantId]
const duplicateExchangeBefore=await mutationSnapshot(duplicateExchangeTracked)
const duplicatePreview=await salesService.previewExchangeFunding({invoiceId:root.id,lines:[makeItemLine(rootItems[0])],replacements:[line(duplicateReplacement.variantId,duplicateReplacement.price)],discountTransferOption:'NO'})
let duplicateExchangeRejected=!duplicatePreview.ok,duplicateExchangeError=duplicatePreview.error??''
if(duplicatePreview.ok){try{await at(7,()=>salesService.createExchange({userId,shiftId,invoiceId:root.id,lines:[makeItemLine(rootItems[0])],replacements:[line(duplicateReplacement.variantId,duplicateReplacement.price)],discountTransferOption:'NO',expectedDiscountTransferAmount:n(duplicatePreview.discountTransfer?.selectedAmount??0),expectedSettlementDiff:n(duplicatePreview.effectiveDiff),expectedRewardClawback:n(duplicatePreview.rewardClawback),...(n(duplicatePreview.effectiveDiff)>0?{methodId:cash}:{})}))}catch(e){duplicateExchangeRejected=true;duplicateExchangeError=e.message}}
assert.equal(duplicateExchangeRejected,true,'same already-exchanged original invoice line cannot be exchanged twice')
assert.deepEqual(await mutationSnapshot(duplicateExchangeTracked),duplicateExchangeBefore,'duplicate exchange attempt has no side effects')
actions.push({label:'duplicate exchange of already-exchanged original invoice line',result:'REJECTED_AS_EXPECTED',error:duplicateExchangeError})

// Resell one physically returned SKU under a NEW invoice/line; that new sale line may be returned once, while the old root line stays closed.
const resoldVariant=roots[0].variantId
const stockBeforeResale=stock(resoldVariant)
const resale=await at(7,()=>salesService.create({userId,shiftId,lines:[line(resoldVariant,100_000)],payments:[{methodId:cash,amount:100_000,destination:'CASH'}]}))
const resaleItem=invoiceItems(resale.id)[0]
assert.equal(stock(resoldVariant),stockBeforeResale-1,`resale consumes the one returned unit`)
assert.equal(stockBeforeResale,100,`exchange return restored the original root purchase to the shelf before resale`)
await checkpoint('resell returned root SKU on a new invoice')
const sideReplacement={variantId:variant('resale-exchange-child',105_000,categories[1]),price:105_000}
const sideExchange=await exchangeRound('shelf-resale branch: exchange newly resold returned SKU',resale.id,[resaleItem],[sideReplacement],7,5_000)
const sideReturn=await returnRound('shelf-resale branch: return newly issued exchange child item',sideExchange.output.exchangeInvoiceId,sideExchange.child)
const sideBefore=await mutationSnapshot([resoldVariant,sideReplacement.variantId])
let sideDuplicateRejected=false,sideDuplicateError=''
try{await at(7,()=>salesService.createReturn({userId,shiftId,invoiceId:sideExchange.output.exchangeInvoiceId,full:false,lines:[makeItemLine(sideExchange.child[0])],refundDecision:'METHOD',refundMethod:'CASH',refundAmount:n(sideExchange.child[0].lineTotal)}))}catch(e){sideDuplicateRejected=true;sideDuplicateError=e.message}
assert.equal(sideDuplicateRejected,true,'same child sale line cannot be returned twice after first return')
assert.deepEqual(await mutationSnapshot([resoldVariant,sideReplacement.variantId]),sideBefore,'duplicate child return leaves stock/ledgers unchanged')
actions.push({label:'same SKU resold under new invoice; its new sale/exchange child was eligible once',resaleInvoice:n(resale.id),resaleItemId:n(resaleItem.id),sideExchangeReturnId:n(sideExchange.output.returnId),sideReturnId:n(sideReturn.id),duplicateResult:'REJECTED_AS_EXPECTED',duplicateError:sideDuplicateError})

// Continue the 10-generation exchange chain. At each of the first four stages, disjoint child lines are returned to stock; later stages also return one untouched root item per generation.
const e2Sources=e1.child.slice(0,3)
const e2Prices=e2Sources.map((x,i)=>({variantId:variant(`g2-${i}`,n(x.lineTotal)-10_000,categories[i%4]),price:n(x.lineTotal)-10_000}))
const e2=await exchangeRound('stage 2: exchange three stage-1 child items at -10k each',e1.output.exchangeInvoiceId,e2Sources,e2Prices,7,-30_000)
await returnRound('stage 2: return two more disjoint untouched root items',root.id,[10,11].map(i=>rootItems[i]))

const e3Sources=e2.child.slice(0,2)
const e3Prices=e3Sources.map((x,i)=>({variantId:variant(`g3-${i}`,n(x.lineTotal)+10_000,categories[(i+1)%4]),price:n(x.lineTotal)+10_000}))
const e3=await exchangeRound('stage 3: exchange two stage-2 child items at +10k each',e2.output.exchangeInvoiceId,e3Sources,e3Prices,8,20_000)
await returnRound('stage 3: return one more disjoint untouched root item',root.id,[12].map(i=>rootItems[i]))

const e4Sources=[e3.child[0]]
const e4Prices=[{variantId:variant('g4-0',n(e3.child[0].lineTotal)-5_000,categories[2]),price:n(e3.child[0].lineTotal)-5_000}]
const e4=await exchangeRound('stage 4: re-exchange one stage-3 replacement at -5k',e3.output.exchangeInvoiceId,e4Sources,e4Prices,7,-5_000)
await returnRound('stage 4: return another disjoint untouched root item',root.id,[13].map(i=>rootItems[i]))

let current={output:e4.output,child:e4.child}
const laterDeltas=[5_000,-3_000,4_000,-2_000,6_000,-1_000]
for(let stage=5;stage<=10;stage++){
  const source=current.child[0]
  const delta=laterDeltas[stage-5]
  const replacementPrice=n(source.lineTotal)+delta
  const replacement={variantId:variant(`g${stage}-0`,replacementPrice,categories[(stage-1)%4]),price:replacementPrice}
  const ex=await exchangeRound(`stage ${stage}: re-exchange current descendant item at ${delta>0?'+':''}${delta}`,current.output.exchangeInvoiceId,[source],[replacement],stage%2===0?8:7,delta)
  await returnRound(`stage ${stage}: disjoint return from original 100-line invoice`,root.id,[rootItems[stage+9]])
  current={output:ex.output,child:ex.child}
}
assert.equal(actions.filter(x=>x.type==='EXCHANGE'&&/^stage \d+:/.test(x.label)).length,10,'exactly ten exchange generations were committed in the main chain')
assert.equal(actions.filter(x=>x.type==='EXCHANGE'&&/^stage \d+:/.test(x.label)).length,10,'ten main-chain exchange return documents exist')
assert.equal(seed.count('SaleInvoiceItem','invoiceId=?',current.output.exchangeInvoiceId),1,'generation 10 remains a one-line child that can be re-exchanged')

// First prove the fifth root barcode had a real future deadline and was partially consumed while valid.
const expiryBefore=seed.one('SELECT id,amount,usedAmount,status,expiresAt,lineageId FROM "StoreCredit" WHERE id=?',expiryCredit.id)
assert.ok(expiryBefore.expiresAt!=null,'expiring manual barcode must persist a deadline')
assert.equal(n(expiryBefore.usedAmount),300_000,'expiring barcode was consumed for the requested 300k while valid')
assert.equal(n(expiryBefore.amount)-n(expiryBefore.usedAmount),50_000,'expiring barcode retains 50k residual value for lifecycle audit')
actions.push({label:'expiring product-scoped barcode used while valid',result:'PARTIAL_USE_WITH_REMAINDER',amount:n(expiryBefore.amount),used:n(expiryBefore.usedAmount),expiresAt:n(expiryBefore.expiresAt),lineageId:n(expiryBefore.lineageId)})

// Then deterministically simulate the same kind of restricted manual code after its expiry.
const expiredProbeVariant=variant('expired-probe-product',100_000,categories[2])
const expiredProbeRaw=await storeCreditService.issueManual({amount:50_000,multiUse:false,carryRemainder:true,restrictScope:'VARIANTS',restrictVariantIds:[expiredProbeVariant],days:30,userId,managerPassword:DEFAULT_MANAGER_PASSWORD,note:'100-chain expired-code deterministic probe'})
const expiredProbe={...expiredProbeRaw,code:seed.one('SELECT code FROM "StoreCredit" WHERE id=?',expiredProbeRaw.id).code}
const expiredAt='2000-01-01T00:00:00.000Z'
sql.prepare('UPDATE "StoreCredit" SET expiresAt=? WHERE id=?').run(expiredAt,expiredProbe.id)
const expiredSale=await at(7,()=>salesService.create({userId,shiftId,lines:[line(expiredProbeVariant,100_000)],storeCredits:[{code:expiredProbe.code,requestedAmount:50_000}],payments:[{methodId:cash,amount:100_000,destination:'CASH'}]}))
const expiredOutcome=expiredSale.storeCreditOutcomes?.find(x=>x.code===expiredProbe.code)
assert.equal(n(expiredSale.storeCreditApplied),0,'expired credit must not be consumed on an eligible SKU')
assert.equal(n(seed.one('SELECT usedAmount FROM "StoreCredit" WHERE id=?',expiredProbe.id).usedAmount),0,'expired credit usage remains zero')
assert.equal(seed.count('StoreCreditRedemption','invoiceId=? AND creditId=?',expiredSale.id,expiredProbe.id),0,'expired barcode creates no redemption')
assert.equal(expiredOutcome?.status,'REJECTED','expired code should be explicitly rejected, not silently applied/unused')
await checkpoint('expired scoped barcode rejected; cash-paid sale completed')
actions.push({label:'expired product-scoped code after simulated deadline',result:expiredOutcome.status,applied:n(expiredSale.storeCreditApplied),used:n(seed.one('SELECT usedAmount FROM "StoreCredit" WHERE id=?',expiredProbe.id).usedAmount),expiry:expiredAt})

// Final lineage/stock audit and full cashbox identity.
for(const credit of seed.rows('SELECT id,amount,usedAmount,status,source,lineageId FROM "StoreCredit" ORDER BY id')){
  assert.ok(n(credit.usedAmount)>=0,`credit ${credit.id} usage nonnegative`)
  if(credit.lineageId!=null){const l=seed.one('SELECT issuedAmount,usedAmount FROM "StoreCreditLineage" WHERE id=?',credit.lineageId);if(l)assert.ok(n(l.usedAmount)>=0&&n(l.usedAmount)<=n(l.issuedAmount),`lineage ${credit.lineageId} inside allowance`)}
}
for(const red of seed.rows('SELECT id,amount FROM "StoreCreditRedemption" ORDER BY id')){
  const restored=seed.one('SELECT COALESCE(SUM(amount),0) AS amount FROM "CreditReturnAllocation" WHERE redemptionId=? AND creditRestored=1',red.id)
  assert.ok(n(restored.amount)<=n(red.amount),`redemption ${red.id} restored ${n(restored.amount)} > ${n(red.amount)}: ${JSON.stringify({red,allocations:seed.rows('SELECT invoiceId,returnId,amount,creditRestored,sourceCreditId,restoredCreditId FROM CreditReturnAllocation WHERE redemptionId=? ORDER BY id',red.id)})}`)
}
const finalCashbox=await checkCashbox('final 10-generation audit')
const report={verdict:'PASS',rootItems:100,rootTotal:n(root.grandTotal),initialBarcodeCount:5,initialBarcodes:issuedCodes,initialCreditsApplied:n(root.storeCreditApplied),cash:4_525_000,card:4_525_000,mainChainExchangeGenerations:10,returnAndExchangeActions:actions.length,actions,cashboxCheckpoints,finalCashbox,finalItem:{invoiceId:n(current.output.exchangeInvoiceId),itemId:n(current.child[0].id),variantId:n(current.child[0].variantId),lineTotal:n(current.child[0].lineTotal),stock:stock(current.child[0].variantId)},checks:{sameInvoiceItemDuplicateBlocked:true,sameInvoiceItemDuplicateExchangeBlocked:true,resoldSameSkuNewInvoiceEligible:true,exchangeChildCanReturnOnce:true,returnedProductsRestocked:true,expiringRestrictedCreditHasDeadlineAndPartialUse:true,stage10ChildCanContinue:true}}
console.log(JSON.stringify(report,null,2))
await db.$disconnect?.()
