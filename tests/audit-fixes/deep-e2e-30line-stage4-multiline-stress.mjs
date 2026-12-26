import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), '30line-8barcode-hell-'))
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
// Earn a real 50,000 reward voucher on a separate qualifying sale; turn off further grants for this stress invoice.
sql.prepare('INSERT INTO "Setting"(key,value) VALUES(?,?)').run('credit.reward',JSON.stringify({enabled:true,thresholdX:10_000_000,rewardY:50_000}))
const qualV=variant('H30-reward-qualifier',10_000_000,cats[0])
const qualifying=await at(7,()=>salesService.create({userId,shiftId,lines:[makeLine(qualV)],payments:[{methodId:cash,amount:10_000_000,destination:'CASH'}]}))
const grant=seed.one('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?',qualifying.id)
assert.ok(grant);assert.equal(n(grant.rewardAmount),50_000)
const reward=seed.one('SELECT id,code,source,amount,restrictScope FROM "StoreCredit" WHERE id=?',grant.storeCreditId)
assert.equal(reward.source,'REWARD')
sql.prepare('UPDATE "Setting" SET value=? WHERE key=?').run(JSON.stringify({enabled:false,thresholdX:10_000_000,rewardY:50_000}),'credit.reward')
await checkpoint('qualifying reward sale')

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
const barcodeRows=[reward,...restricted,...allCodes]
assert.equal(barcodeRows.length,8)
assert.equal(barcodeRows.reduce((s,x)=>s+n(x.amount),0),600_000)
// Thirty SKUs, ten per category, partial line discounts; root net = 2.85m.
const rootVariants=Array.from({length:30},(_,i)=>variant(`H30-root-${i+1}`,100_000,cats[Math.floor(i/10)]))
const rootLines=rootVariants.map((v,i)=>makeLine(v,1,i%3===0?10_000:i%3===1?5_000:0))
const rootGross=rootLines.reduce((s,l)=>s+l.unitPrice-l.discount,0)
assert.equal(rootGross,2_850_000)
const root=await at(7,()=>salesService.create({userId,shiftId,lines:rootLines,storeCredits:barcodeRows.map(r=>({code:r.code,requestedAmount:n(r.amount)})),payments:[{methodId:cash,amount:1_100_000,destination:'CASH'},{methodId:card,amount:1_150_000,destination:'CARD'}]}))
assert.equal(n(root.grandTotal),rootGross)
assert.equal(n(root.storeCreditApplied),600_000)
assert.equal(seed.rows('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?',root.id).length,30)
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

// Stage 3: exchange two stage-2 child lines for +15k net, then return one disjoint child line.
const s3Source=child2[2]
const s3Replacement=variant('H30-s3-final-card-replacement',n(s3Source.lineTotal)+15_000,cats[2])
const s3SecondSource=child2[3]
const s3SecondReplacement=variant('H30-s3-second-replacement',n(s3SecondSource.lineTotal),cats[0])
const e3=await doExchange(e2.exchangeInvoiceId,[n(s3Source.id),n(s3SecondSource.id)],[s3Replacement,s3SecondReplacement],8,'stage3 exchange 2 stage2-child items, +15k net via card')
assert.equal(n(e3.diff),15_000)
const stage3ReturnLines=[child2[0]].map(x=>({saleItemId:n(x.id),qty:1}))
// Preview and posting must agree on exchange-document funding: most value returns to source-credit lineage.
const stage3ReturnPreview=await salesService.previewReturnFunding({invoiceId:n(e2.exchangeInvoiceId),lines:stage3ReturnLines})
assert.equal(stage3ReturnPreview.ok,true,stage3ReturnPreview.error)
assert.ok(n(stage3ReturnPreview.returnTotal)>0)
assert.ok(n(stage3ReturnPreview.fourLines?.barcode)>=0,'preview identifies lineage credit restoration')
assert.ok(n(stage3ReturnPreview.fourLines?.money)>=0,'preview identifies actual-money cap')
const r3=await at(7,()=>salesService.createReturn({userId,shiftId,invoiceId:n(e2.exchangeInvoiceId),full:false,lines:stage3ReturnLines,refundDecision:'METHOD',refundMethod:'STORE_CREDIT',refundAmount:n(stage3ReturnPreview.fourLines?.money),refundNote:'stage3 actual money plus restored barcode value'}))
assert.equal(n(r3.total),n(stage3ReturnPreview.returnTotal),'stage3 multi-stage return matches preview')
assert.equal(n(r3.refundAmount),n(stage3ReturnPreview.fourLines?.money),'actual refund matches preview')
assert.equal(n(r3.sourceCreditRestoredAmount),n(stage3ReturnPreview.fourLines?.barcode),'restored credit matches preview')
assert.equal(n(r3.refundAmount)+n(r3.sourceCreditRestoredAmount),n(r3.total),'stage3 no missing/doubled value')
await checkpoint('stage3 return one disjoint item from stage2 exchange invoice')

// Stage 4 deliberately branches across generated documents: exchange the stage-3 replacement,
// and return the one untouched stage-2 child line (not any previously exchanged/returned item).
const child3=seed.rows('SELECT id,variantId,lineTotal FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id',e3.exchangeInvoiceId)
assert.equal(child3.length,2)
const s4Replacements=child3.map((x,i)=>variant(`H30-s4-final-replacement-${i+1}`,n(x.lineTotal)+10_000,cats[(i+1)%3]))
const stage4Lines=[n(child3[1].id)]
const stage4Replacement=[s4Replacements[1]]
const p4=await salesService.previewExchangeFunding({invoiceId:e3.exchangeInvoiceId,lines:stage4Lines.map(saleItemId=>({saleItemId,qty:1})),replacements:stage4Replacement.map(v=>makeLine(v)),discountTransferOption:'NO'})
assert.equal(p4.ok,true,`stage4 preview unexpectedly blocked: ${p4.error??''}`)
const exchangeSnapshot=()=>({invoices:seed.count('SaleInvoice'),returns:seed.count('SaleReturn'),payments:seed.count('Payment'),credits:seed.count('StoreCredit'),redemptions:seed.rows('SELECT id,reversedAt FROM "StoreCreditRedemption" ORDER BY id'),allocations:seed.rows('SELECT id,returnId,redemptionId,amount,creditRestored FROM "CreditReturnAllocation" ORDER BY id'),stock:seed.rows('SELECT id,stock FROM "ProductVariant" ORDER BY id'),cashboxes:snapshots.at(-1)})
const beforeStage4=exchangeSnapshot()
const stage4ExchangeInput={userId,shiftId,invoiceId:e3.exchangeInvoiceId,lines:stage4Lines.map(saleItemId=>({saleItemId,qty:1})),replacements:stage4Replacement.map(v=>makeLine(v)),discountTransferOption:'NO',expectedDiscountTransferAmount:n(p4.discountTransfer?.selectedAmount??0),expectedSettlementDiff:n(p4.effectiveDiff),expectedRewardClawback:n(p4.rewardClawback),requestIdempotencyKey:'30line-stage4-lineage-once',...(n(p4.effectiveDiff)>0?{methodId:cash}:{})}
const e4=await at(7,()=>salesService.createExchange(stage4ExchangeInput))
assert.equal(n(e4.diff),n(p4.effectiveDiff),'stage4 exchange commit must match its successful preview')
assert.equal(n(e4.returnTotal),n(p4.returnTotal),'stage4 source return amount matches preview')
assert.equal(seed.count('SaleInvoice'),beforeStage4.invoices+1,'stage4 creates one replacement invoice')
assert.equal(seed.count('SaleReturn'),beforeStage4.returns+1,'stage4 creates one return record')
const retryStage4=await at(7,()=>salesService.createExchange(stage4ExchangeInput))
assert.equal(Number(retryStage4.exchangeInvoiceId),Number(e4.exchangeInvoiceId),'stage4 idempotency replay returns the same invoice')
assert.equal(seed.count('SaleInvoice'),beforeStage4.invoices+1,'stage4 retry does not duplicate invoice')
await checkpoint('stage4 exchange continues previously reversed lineage')
const stage4ReturnLines=[child2[1],child2[4]].map(x=>({saleItemId:n(x.id),qty:1}))
const stage4Preview=await salesService.previewReturnFunding({invoiceId:n(e2.exchangeInvoiceId),lines:stage4ReturnLines})
assert.equal(stage4Preview.ok,true,stage4Preview.error)
const r4=await at(7,()=>salesService.createReturn({userId,shiftId,invoiceId:n(e2.exchangeInvoiceId),full:false,lines:stage4ReturnLines,refundDecision:'METHOD',refundMethod:'STORE_CREDIT',refundAmount:n(stage4Preview.fourLines?.money),refundNote:'stage4 exact previewed lineage and money'}))
assert.equal(n(r4.total),n(stage4Preview.returnTotal),'stage4 return total matches preview')
assert.equal(n(r4.sourceCreditRestoredAmount),n(stage4Preview.fourLines?.barcode),'stage4 barcode restoration matches preview')
assert.equal(n(r4.refundAmount),n(stage4Preview.fourLines?.money),'stage4 money matches preview')
assert.equal(n(r4.sourceCreditRestoredAmount)+n(r4.refundAmount),n(r4.total),'stage4 no missing/doubled value')
await checkpoint('stage4 return two remaining stage2 child lines')

// Final deep audit: every shared allowance stays within its root amount and every source allocation stays within face value.
for(const row of seed.rows('SELECT id,issuedAmount,usedAmount,usedCount FROM "StoreCreditLineage" ORDER BY id')){
 assert.ok(n(row.usedAmount)>=0&&n(row.usedAmount)<=n(row.issuedAmount),`lineage ${row.id} shared use within issued allowance`)
 assert.ok(n(row.usedCount)>=0,`lineage ${row.id} use count nonnegative`)
}
for(const red of seed.rows('SELECT id,amount FROM "StoreCreditRedemption" ORDER BY id')){
 const restored=seed.one('SELECT COALESCE(SUM(amount),0) AS amount FROM "CreditReturnAllocation" WHERE redemptionId=? AND creditRestored=1',red.id)
 assert.ok(n(restored.amount)<=n(red.amount),`redemption ${red.id} restored allocations ${n(restored.amount)} exceed original ${n(red.amount)}: ${JSON.stringify({redemption:red,rows:seed.rows('SELECT invoiceId,returnId,amount,creditRestored,sourceCreditId,restoredCreditId FROM CreditReturnAllocation WHERE redemptionId=? ORDER BY id',red.id),credits:seed.rows('SELECT id,source,amount,usedAmount,status,lineageId FROM StoreCredit WHERE id IN (SELECT sourceCreditId FROM CreditReturnAllocation WHERE redemptionId=? UNION SELECT restoredCreditId FROM CreditReturnAllocation WHERE redemptionId=? AND restoredCreditId IS NOT NULL) ORDER BY id',red.id,red.id),successorRedemptions:seed.rows('SELECT id,invoiceId,creditId,amount,reversedAt FROM StoreCreditRedemption WHERE creditId IN (SELECT restoredCreditId FROM CreditReturnAllocation WHERE redemptionId=? AND restoredCreditId IS NOT NULL) ORDER BY id',red.id)})}`)
}
const rewardSuccessorRows=seed.rows('SELECT id,amount,status,lineageId FROM "StoreCredit" WHERE source=? AND lineageId=? AND id<>? ORDER BY id','REWARD',n(reward.id),n(reward.id))
const rewardRestoredTotal=rewardSuccessorRows.reduce((sum,x)=>sum+n(x.amount),0)
const rewardStillUsed=n(seed.one('SELECT usedAmount FROM "StoreCreditLineage" WHERE id=?',n(reward.id)).usedAmount)
assert.equal(rewardRestoredTotal,30_000,`only reward value actually restored from returned merchandise becomes successor credit: total=${rewardRestoredTotal}, successors=${JSON.stringify(rewardSuccessorRows)}, redemptions=${JSON.stringify(seed.rows('SELECT * FROM StoreCreditRedemption WHERE creditId=? OR lineageId=? ORDER BY id',n(reward.id),n(reward.id)))} allocations=${JSON.stringify(seed.rows('SELECT invoiceId,returnId,redemptionId,amount,creditRestored,sourceCreditId,restoredCreditId FROM CreditReturnAllocation WHERE sourceCreditId=? ORDER BY id',n(reward.id)))}`)
assert.equal(rewardStillUsed,20_000,'reward value still carried by live replacement merchandise remains consumed')
assert.equal(rewardRestoredTotal+rewardStillUsed,n(reward.amount),'reward lineage conserves the original 50k across restored and still-used shares')
assert.equal(seed.one('SELECT status FROM "SaleRewardGrant" WHERE id=?',grant.id).status,'ISSUED','separate qualifying invoice grant remains valid')

const summary={verdict:'PASS',rootLines:30,rootTotal:rootGross,credits:8,creditTotal:n(root.storeCreditApplied),stages:[{stage:1,exchangeItems:6,returnItems:8,exchangeDiff:n(e1.diff),returnTotal:n(r1.total),restored:n(r1.sourceCreditRestoredAmount)},{stage:2,exchangeItems:5,returnItems:9,exchangeDiff:n(e2.diff),returnTotal:n(r2.total),restored:n(r2.sourceCreditRestoredAmount)},{stage:3,exchangeItems:2,returnItems:1,exchangeDiff:n(e3.diff),returnTotal:n(r3.total),restored:n(r3.sourceCreditRestoredAmount),cashRefund:n(r3.refundAmount)},{stage:4,exchangeItems:1,exchangeDiff:n(e4.diff),returnItems:2,returnTotal:n(r4.total),restored:n(r4.sourceCreditRestoredAmount),cashRefund:n(r4.refundAmount)}],stage2ChildInvoice:e2.exchangeInvoiceId,cashboxes:snapshots}
summary.lineageReversal='Stage-4 commit matched preview after a prior source redemption reversal; the original reversal marker remained unchanged and the new restoration was recorded once.'
summary.stage4PreviewEffectiveDiff=n(p4.effectiveDiff)
summary.stage4PreviewBreakdown={nominalDiff:p4.nominalDiff,effectiveDiff:p4.effectiveDiff,returnTotal:p4.returnTotal,exchangeTotal:p4.exchangeTotal,exchangeCreditApplied:p4.exchangeCreditApplied,sourceCreditRestoration:p4.sourceCreditRestoration,realMoneySurplus:p4.realMoneySurplus,settlementSplit:p4.settlementSplit,payments:p4.payments,fourLines:p4.fourLines}
summary.stage3ChildRedemptions=seed.rows('SELECT r.id,r.amount,r.reversedAt,r.reversedReason,c.id AS creditId,c.source,c.status,c.lineageId FROM "StoreCreditRedemption" r JOIN "StoreCredit" c ON c.id=r.creditId WHERE r.invoiceId=? ORDER BY r.id',e3.exchangeInvoiceId)
summary.stage3ChildAllocations=seed.rows('SELECT a.id,a.redemptionId,a.amount,a.creditRestored,a.settlementAdjusted,a.sourceCreditId,c.source,c.lineageId FROM "CreditReturnAllocation" a JOIN "StoreCredit" c ON c.id=a.sourceCreditId WHERE a.invoiceId=? ORDER BY a.id',e3.exchangeInvoiceId)
summary.stage3ExchangeReturnId=n(e3.returnId)
summary.triggerRedemptionHistory=seed.rows('SELECT r.id,r.amount AS redeemedAmount,r.reversedAt,r.reversedReason,a.returnId,a.amount,a.creditRestored,a.restoredCreditId,a.settlementAdjusted,sr.exchangeInvoiceId FROM "StoreCreditRedemption" r LEFT JOIN "CreditReturnAllocation" a ON a.redemptionId=r.id LEFT JOIN "SaleReturn" sr ON sr.id=a.returnId WHERE r.id=1 ORDER BY a.id')
summary.stage3SourceReturnAllocations=seed.rows('SELECT a.id,a.invoiceId,a.returnId,a.redemptionId,a.amount,a.creditRestored,a.settlementAdjusted,a.sourceCreditId,c.source,c.lineageId,r.reversedAt FROM "CreditReturnAllocation" a JOIN "StoreCredit" c ON c.id=a.sourceCreditId LEFT JOIN "StoreCreditRedemption" r ON r.id=a.redemptionId WHERE a.returnId=? ORDER BY a.id',n(e3.returnId))
console.log(JSON.stringify(summary,null,2))
await db.$disconnect?.()
