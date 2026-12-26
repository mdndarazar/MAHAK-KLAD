import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), '30line-7manual-credit-hell-'))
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
const userId = seed.user('30 line eight barcode stress')
const shiftId = seed.insert('Shift', { name: '30line 8 barcode', number: 30808, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'H30-CASH', label: 'Cash', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'H30-CARD', label: 'Card', kind: 'CARD', isActive: 1, sortOrder: 2 })
const cats = [0,1,2].map(i => seed.category(`H30-cat-${i}`))
function variant(tag, price, cat) {
  const p = seed.product(tag, cat), id = seed.variant(p, tag)
  sql.prepare('UPDATE "ProductVariant" SET stock=50,salePrice=? WHERE id=?').run(price, id)
  return id
}
const makeLine = (variantId, qty=1, discount=0) => ({ variantId, qty, unitPrice: n(sql.prepare('SELECT salePrice FROM "ProductVariant" WHERE id=?').get(variantId).salePrice), discount, tax: 0 })
const snapshots=[]
async function checkpoint(label) {
  const official = await cashboxService.expectedPhysicalTotal({ shiftId })
  const refs = await Promise.all(['MAIN',7,8].map(box => cashboxService.expectedPhysicalTotal({ shiftId, box })))
  assert.equal(refs.reduce((sum,x)=>sum+x.total,0),official.total,`${label}: official = MAIN + 7 + 8`)
  snapshots.push({label,official:official.total,main:refs[0].total,till7:refs[1].total,till8:refs[2].total})
}
const at=(terminal,fn)=>runWithTerminalNumber(terminal,fn)
const issue = async ({amount,scope='ALL',categoryIds=[] ,note}) => {
  const out=await storeCreditService.issueManual({amount,multiUse:false,carryRemainder:true,restrictScope:scope,restrictCategoryIds:categoryIds,userId,managerPassword:DEFAULT_MANAGER_PASSWORD,note})
  return seed.one('SELECT id,code,amount,restrictScope,restrictCategoryIdsJson FROM "StoreCredit" WHERE id=?',out.id)
}
const restricted=[
  await issue({amount:300_000,scope:'CATEGORY',categoryIds:[cats[0]],note:'gift pants 300k'}),
  await issue({amount:100_000,scope:'CATEGORY',categoryIds:[cats[1]],note:'gift clothes 100k'}),
  await issue({amount:50_000,scope:'CATEGORY',categoryIds:[cats[2]],note:'gift underwear 50k'})
]
const allCodes=[]
for(let i=0;i<4;i++) allCodes.push(await issue({amount:25_000,note:`ALL-${i+1}`}))
const barcodeRows=[...restricted,...allCodes]
assert.equal(barcodeRows.length,7)
assert.equal(barcodeRows.reduce((s,x)=>s+n(x.amount),0),550_000)
// Thirty SKUs, ten per category, partial line discounts; root net = 2.85m.
const rootVariants=Array.from({length:30},(_,i)=>variant(`H30-root-${i+1}`,100_000,cats[Math.floor(i/10)]))
const rootLines=rootVariants.map((v,i)=>makeLine(v,1,i%3===0?10_000:i%3===1?5_000:0))
const rootGross=rootLines.reduce((s,l)=>s+l.unitPrice-l.discount,0)
assert.equal(rootGross,2_850_000)
const root=await at(7,()=>salesService.create({userId,shiftId,lines:rootLines,storeCredits:barcodeRows.map(r=>({code:r.code,requestedAmount:n(r.amount)})),payments:[{methodId:cash,amount:1_150_000,destination:'CASH'},{methodId:card,amount:1_150_000,destination:'CARD'}]}))
assert.equal(n(root.grandTotal),rootGross)
assert.equal(n(root.storeCreditApplied),550_000)
assert.equal(seed.rows('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?',root.id).length,30)
assert.equal(seed.count('StoreCredit','source=?','REWARD'),0,'fixture creates no reward credits')
assert.equal(n(seed.one('SELECT COUNT(*) AS n FROM StoreCreditRedemption r JOIN StoreCredit c ON c.id=r.creditId WHERE c.source=?','REWARD').n),0,'fixture consumes no reward barcode')
for(const r of barcodeRows) assert.equal(n(seed.one('SELECT usedAmount FROM "StoreCredit" WHERE id=?',r.id).usedAmount),n(r.amount),`root consumed voucher ${r.id} exact face value`)
await checkpoint('root 30-line sale, 8 barcode mix, cash+card')
const rootItems=seed.rows('SELECT id,variantId,lineTotal FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id',root.id)
const itemIds=idx=>idx.map(i=>n(rootItems[i].id))
const previewReturn=async(invoiceId,ids,label)=>{
 const lines=ids.map(saleItemId=>({saleItemId,qty:1}))
 const p=await salesService.previewReturnFunding({invoiceId,lines})
 assert.equal(p.ok,true,`${label}: ${p.error??''}`)
 const expectedCredit=n(p.fourLines?.barcode),expectedMoney=n(p.fourLines?.money)
 const ret=await at(7,()=>salesService.createReturn({userId,shiftId,invoiceId,full:false,lines,refundDecision:'METHOD',refundMethod:'STORE_CREDIT',refundAmount:expectedMoney,refundNote:`${label} precise barcode+money shares`}))
 assert.equal(n(ret.total),n(p.returnTotal),`${label}: returned total matches preview`)
 assert.equal(n(ret.sourceCreditRestoredAmount),expectedCredit,`${label}: source-credit share equals preview`)
 assert.equal(n(ret.refundAmount),expectedMoney,`${label}: real-money share equals preview`)
 assert.equal(n(ret.sourceCreditRestoredAmount)+n(ret.refundAmount),Math.max(0,n(ret.total)-n(p.debtBefore)),`${label}: no lost/doubled value for settled invoice`)
 await checkpoint(label)
 return ret
}
const doExchange=async(invoiceId,ids,repl,terminal,label,refundMode)=>{
 const lines=ids.map(saleItemId=>({saleItemId,qty:1}))
 const replacements=repl.map(v=>makeLine(v))
 const readState = () => ({
  invoices: seed.count('SaleInvoice'), returns: seed.count('SaleReturn'), payments: seed.count('Payment'),
  stock: rootVariants.map(v => n(seed.one('SELECT stock FROM "ProductVariant" WHERE id=?', v).stock)),
  credits: barcodeRows.map(v => ({ id: n(v.id), used: n(seed.one('SELECT usedAmount FROM "StoreCredit" WHERE id=?', v.id).usedAmount) }))
 })
 const pre = readState()
 const p = await salesService.previewExchangeFunding({ invoiceId, lines, replacements, discountTransferOption: 'NO' })
 if (!p.ok) {
  const post = readState()
  console.log('REPRODUCED_BLOCK', JSON.stringify({ label, error: p.error, priorStage1: { exchange: { returnId: e1?.returnId, diff: e1?.diff, sourceRestored: e1?.sourceCreditRestoredAmount }, return8: { id: r1?.id, total: r1?.total, creditRestored: r1?.sourceCreditRestoredAmount, refund: r1?.refundAmount }, cashboxes: snapshots }, pre, post }))
  assert.deepEqual(post, pre, `${label}: blocked preview must not mutate`)
 }
 assert.equal(p.ok, true, `${label}: ${p.error ?? ''}`)
 const input={userId,shiftId,invoiceId,lines,replacements,discountTransferOption:'NO',expectedDiscountTransferAmount:n(p.discountTransfer?.selectedAmount??0),expectedSettlementDiff:n(p.effectiveDiff),expectedRewardClawback:n(p.rewardClawback),...(refundMode?{refundMode}:{}),...(n(p.effectiveDiff)>0?{methodId:terminal===8?card:cash}:{})}
 let ex;try{ex=await at(terminal,()=>salesService.createExchange(input))}catch(error){console.log('STAGE2_COMMIT_DIAG',JSON.stringify({label,error:error.message,sourceInvoice:seed.one('SELECT id,orderType,sourceInvoiceId,exchangeReturnId FROM "SaleInvoice" WHERE id=?',invoiceId),items:seed.rows('SELECT id,variantId,lineTotal FROM "SaleInvoiceItem" WHERE id IN ('+ids.map(()=>'?').join(',')+')',...ids),redemptions:seed.rows('SELECT r.id,r.creditId,r.amount,r.reversedAt,c.source,c.status,c.amount AS face,c.usedAmount,c.lineageId FROM "StoreCreditRedemption" r JOIN "StoreCredit" c ON c.id=r.creditId WHERE r.invoiceId=? ORDER BY r.id',invoiceId),allocations:seed.rows('SELECT a.redemptionId,a.sourceCreditId,a.restoredCreditId,a.amount,a.creditRestored,a.settlementAdjusted,c.source,c.status,c.lineageId FROM "CreditReturnAllocation" a JOIN "StoreCredit" c ON c.id=a.sourceCreditId WHERE a.invoiceId=? ORDER BY a.id',invoiceId),rootRedemptions:seed.rows('SELECT r.id,r.creditId,r.amount,c.source,c.status,c.lineageId,c.amount AS face,c.usedAmount FROM "StoreCreditRedemption" r JOIN "StoreCredit" c ON c.id=r.creditId WHERE r.invoiceId=? ORDER BY r.id',root.id),rootAllocations:seed.rows('SELECT a.redemptionId,a.sourceCreditId,a.restoredCreditId,a.amount,a.creditRestored,a.settlementAdjusted,c.source,c.status,c.lineageId FROM "CreditReturnAllocation" a JOIN "StoreCredit" c ON c.id=a.sourceCreditId WHERE a.invoiceId=? ORDER BY a.id',root.id),preview:{effectiveDiff:p.effectiveDiff,returnTotal:p.returnTotal,keys:Object.keys(p)}}));throw error}
 assert.equal(n(ex.diff),n(p.effectiveDiff),`${label}: committed diff equals preview`)
 assert.equal(n(ex.returnTotal),n(p.returnTotal),`${label}: exchange source amount equals preview`)
 assert.equal(seed.rows('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?',ex.exchangeInvoiceId).length,repl.length,`${label}: child count`)
 await checkpoint(label)
 return ex
}
// Stage 1: 6 exchanges with +30k cash on terminal 8; 8 other root lines return with source/ALL shares separated.
const stage1Lines=[0,1,10,11,20,21].map(i=>rootItems[i])
const stage1Repl=stage1Lines.map((x,i)=>variant(`H30-s1-${i+1}`,n(x.lineTotal),cats[(i+1)%3]))
sql.prepare('UPDATE "ProductVariant" SET salePrice=? WHERE id=?').run(n(stage1Lines[0].lineTotal)+30_000,stage1Repl[0])
const e1=await doExchange(root.id,stage1Lines.map(x=>n(x.id)),stage1Repl,8,'stage1 exchange 6 lines +30k card')
assert.equal(n(e1.diff),30_000)
const r1=await previewReturn(n(root.id),itemIds([2,3,4,5,6,7,8,9]),'stage1 return 8 root lines')
assert.ok(n(r1.sourceCreditRestoredAmount)>0,'stage1 restores barcode shares')
const child1=seed.rows('SELECT id,variantId,lineTotal FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id',e1.exchangeInvoiceId)
assert.equal(child1.length,6)

// Stage 2: use the invoice generated by stage-1 exchange, not the original root invoice.
const stage2Lines=child1.slice(0,5)
const stage2Repl=stage2Lines.map((x,i)=>variant(`H30-s2-${i+1}`,Math.max(1,n(x.lineTotal)-4_000),cats[i%3]))
const e2=await doExchange(e1.exchangeInvoiceId,stage2Lines.map(x=>n(x.id)),stage2Repl,7,'stage2 exchange 5 items from stage1 exchange invoice -20k credit')
assert.equal(n(e2.diff),-20_000)
assert.ok(n(e2.storeCredit?.amount??e2.newStoreCreditAmount??0)>=0)
const r2=await previewReturn(n(root.id),itemIds([17,18,19,22,23,24,25,26,27]),'stage2 return 9 root lines')
assert.ok(n(r2.total)>0)
const child2=seed.rows('SELECT id,variantId,lineTotal FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id',e2.exchangeInvoiceId)
assert.equal(child2.length,5)

// Re-run the exact historical-credit stage-3 fixture without reward credit and trace its source.
const probeSource=child2[0]
assert.equal(n(probeSource.lineTotal),116_000,'the exact target must be child2[0] at 116,000 rial; never substitute another line')
const probeReplacement=variant('H30-stage3-replacement',n(probeSource.lineTotal)+10_000,cats[1])
const probeLines=[{saleItemId:n(probeSource.id),qty:1}]
const probeReplacements=[makeLine(probeReplacement)]
const probe=await salesService.previewExchangeFunding({invoiceId:e2.exchangeInvoiceId,lines:probeLines,replacements:probeReplacements,discountTransferOption:'NO'})
assert.equal(probe.ok,true,`stage3 preview must succeed for the exact target item: ${probe.error??''}`)
const snapshot=()=>({invoices:seed.count('SaleInvoice'),returns:seed.count('SaleReturn'),payments:seed.count('Payment'),credits:seed.count('StoreCredit'),redemptions:seed.rows('SELECT id,reversedAt FROM "StoreCreditRedemption" ORDER BY id'),allocations:seed.rows('SELECT id,returnId,redemptionId,amount,creditRestored FROM "CreditReturnAllocation" ORDER BY id'),stock:seed.rows('SELECT id,stock FROM "ProductVariant" ORDER BY id'),cashboxes:snapshots.at(-1)})
const before=snapshot()
const manualSourceCredit=seed.one('SELECT id,source,amount,usedAmount,lineageId,status FROM StoreCredit WHERE id=?',n(barcodeRows[0].id))
const originRedemption=seed.one('SELECT id,invoiceId,creditId,amount,reversedAt,reversedReason FROM StoreCreditRedemption WHERE creditId=? ORDER BY id LIMIT 1',n(barcodeRows[0].id))
assert.equal(String(manualSourceCredit.source),'MANUAL','the 300k source is a manual credit, not a reward')
assert.equal(n(originRedemption.amount),300_000,'trace the original 300k redemption')
const prior95kTransfer=seed.one('SELECT a.id,a.invoiceId,a.returnId,a.redemptionId,a.sourceCreditId,a.restoredCreditId,a.amount,a.creditRestored,a.settlementAdjusted,a.saleItemId,a.restrictScope,sr.exchangeInvoiceId FROM CreditReturnAllocation a JOIN SaleReturn sr ON sr.id=a.returnId WHERE a.redemptionId=? AND a.amount=75000 AND a.creditRestored=0 AND sr.exchangeInvoiceId=? ORDER BY a.id DESC LIMIT 1',n(originRedemption.id),n(e2.exchangeInvoiceId))
const prior20kRestoration=prior95kTransfer?seed.one('SELECT a.id,a.amount,a.creditRestored,a.restoredCreditId FROM CreditReturnAllocation a WHERE a.returnId=? AND a.redemptionId=? AND a.creditRestored=1 AND a.amount=20000 ORDER BY a.id DESC LIMIT 1',n(prior95kTransfer.returnId),n(originRedemption.id)):null
assert.ok(prior95kTransfer && prior20kRestoration && n(prior95kTransfer.amount)+n(prior20kRestoration.amount)===95_000,'the original 95k share is split into 75k continuing credit and 20k already-restored credit')
console.log('STAGE3_PREVIEW_TRACE',JSON.stringify({child2FirstItem:{saleItemId:n(probeSource.id),variantId:n(probeSource.variantId),lineTotal:n(probeSource.lineTotal)},sourceCredit:manualSourceCredit,originRedemption,prior95kTransfer,preview:{ok:probe.ok,returnTotal:probe.returnTotal,exchangeTotal:probe.exchangeTotal,nominalDiff:probe.nominalDiff,effectiveDiff:probe.effectiveDiff,sourceCreditRestoration:probe.sourceCreditRestoration,exchangeCreditApplied:probe.exchangeCreditApplied,realMoneySurplus:probe.realMoneySurplus,settlementSplit:probe.settlementSplit,payments:probe.payments,rewardClawback:probe.rewardClawback}}))
const stage3Input={userId,shiftId,invoiceId:e2.exchangeInvoiceId,lines:probeLines,replacements:probeReplacements,discountTransferOption:'NO',expectedDiscountTransferAmount:n(probe.discountTransfer?.selectedAmount??0),expectedSettlementDiff:n(probe.effectiveDiff),expectedRewardClawback:n(probe.rewardClawback),requestIdempotencyKey:'stage3-lineage-return-once',...(n(probe.effectiveDiff)>0?{methodId:cash}:{})}
const stage3 = await at(7,()=>salesService.createExchange(stage3Input))
assert.equal(n(stage3.diff),n(probe.effectiveDiff),'stage3 commit must use the exact previewed settlement')
assert.equal(n(stage3.returnTotal),n(probe.returnTotal),'stage3 commit must preserve the returned line value')
assert.equal(n(stage3.sourceCreditRestoredAmount),n(probe.sourceCreditRestoration),'stage3 restored source credit must match preview')
assert.equal(seed.count('SaleInvoice'),before.invoices+1,'stage3 creates exactly one replacement invoice')
assert.equal(seed.count('SaleReturn'),before.returns+1,'stage3 creates exactly one return')
assert.ok(seed.count('Payment')>before.payments,'stage3 records its planned settlement payment(s)')
assert.equal(seed.count('StoreCredit'),before.credits+1,'stage3 creates exactly one successor for the returned source-credit share')
const stage3Return=seed.one('SELECT id FROM SaleReturn ORDER BY id DESC LIMIT 1').id
const stage3Alloc=seed.rows('SELECT redemptionId,amount,creditRestored,restoredCreditId FROM CreditReturnAllocation WHERE returnId=? AND creditRestored=1',stage3Return)
assert.ok(stage3Alloc.length>0,'stage3 must append a source-credit restoration event')
assert.equal(stage3Alloc.reduce((sum,row)=>sum+n(row.amount),0),n(probe.sourceCreditRestoration),'stage3 restoration ledger conserves the previewed credit amount')
assert.ok(stage3Alloc.every(row=>row.restoredCreditId!=null),'each restored share points at its resulting credit')
const stage3SourceTrace=seed.one('SELECT a.id,a.invoiceId,a.returnId,a.redemptionId,a.sourceCreditId,a.restoredCreditId,a.amount,a.creditRestored,a.settlementAdjusted,a.saleItemId,a.restrictScope,sr.exchangeInvoiceId,source.source AS actualSource,source.amount AS sourceFace,restored.source AS restoredSource,restored.amount AS restoredFace FROM CreditReturnAllocation a JOIN SaleReturn sr ON sr.id=a.returnId JOIN StoreCredit source ON source.id=a.sourceCreditId LEFT JOIN StoreCredit restored ON restored.id=a.restoredCreditId WHERE a.returnId=? AND a.redemptionId=? AND a.amount=75000 AND a.creditRestored=1',Number(stage3Return),n(originRedemption.id))
assert.ok(stage3SourceTrace,'stage3 must restore the exact 75k source share still carried by the returned item')
assert.equal(n(stage3SourceTrace.saleItemId),n(probeSource.id),'the restored 95k belongs to the selected child2[0] item')
assert.equal(n(stage3SourceTrace.sourceCreditId),n(barcodeRows[0].id),'the 95k share came from the original 300k credit')
assert.equal(String(stage3SourceTrace.actualSource),'MANUAL','the original 95k source is manual, not REWARD')
assert.equal(String(stage3SourceTrace.restoredSource),'MANUAL','the successor remains non-reward credit')
assert.equal(n(stage3SourceTrace.restoredFace),75_000,'the newly issued successor face value is exactly the restored 75k share')
assert.equal(n(stage3SourceTrace.exchangeInvoiceId),n(stage3.exchangeInvoiceId),'the ledger event points at the committed stage3 exchange')
assert.equal(seed.count('StoreCredit','source=?','REWARD'),0,'no reward credit exists anywhere in this fixture')
await checkpoint('stage3 exchange from a previously reversed lineage source')
const retry = await at(7,()=>salesService.createExchange(stage3Input))
assert.equal(Number(retry.exchangeInvoiceId),Number(stage3.exchangeInvoiceId),'same idempotency key replays the committed exchange')
assert.equal(seed.count('SaleInvoice'),before.invoices+1,'idempotent retry does not create another invoice')
assert.equal(seed.count('SaleReturn'),before.returns+1,'idempotent retry does not create another return')
assert.equal(seed.count('StoreCredit'),before.credits+1,'idempotent retry does not issue another source-credit successor')
const sourceRedemption=seed.one('SELECT reversedAt,reversedReason FROM StoreCreditRedemption WHERE id=?',n(stage3Alloc[0].redemptionId))
assert.ok(sourceRedemption.reversedAt!=null,'the historical reversal marker remains intact')
assert.ok(String(sourceRedemption.reversedReason).includes('برگشت #2'),'later return must not rewrite the original reversal event')
console.log(JSON.stringify({verdict:'STAGE3_PREVIEW_COMMIT_MATCH',rewardBarcodeUsed:false,rootLines:30,manualBarcodes:7,sourceValue:n(probeSource.lineTotal),replacementValue:n(sql.prepare('SELECT salePrice FROM ProductVariant WHERE id=?').get(probeReplacement).salePrice),nominalDiff:n(probe.nominalDiff),sourceCreditRestoration:n(probe.sourceCreditRestoration),previewEffectiveDiff:n(probe.effectiveDiff),committedEffectiveDiff:n(stage3.diff),sourceTrace:{manualSourceCredit,originRedemption,prior95kTransfer,stage3Restoration:stage3SourceTrace},historicalReversalPreserved:true,transactionCommitted:true},null,2))
await db.$disconnect?.()
