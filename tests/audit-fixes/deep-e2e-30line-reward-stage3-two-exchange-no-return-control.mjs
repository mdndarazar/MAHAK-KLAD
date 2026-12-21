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
const r3={total:0,sourceCreditRestoredAmount:0,refundAmount:0}; await checkpoint('stage3 exchange completed, no child returns control')

// Stage 4 deliberately branches across generated documents: exchange the stage-3 replacement,
// and return the one untouched stage-2 child line (not any previously exchanged/returned item).
const child3=seed.rows('SELECT id,variantId,lineTotal FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id',e3.exchangeInvoiceId)
assert.equal(child3.length,2)
const s4Replacements=child3.map((x,i)=>variant(`H30-s4-final-replacement-${i+1}`,n(x.lineTotal)+10_000,cats[(i+1)%3]))
const stage4Lines=[n(child3[1].id)]
const stage4Replacement=[s4Replacements[1]]
const p4=await salesService.previewExchangeFunding({invoiceId:e3.exchangeInvoiceId,lines:stage4Lines.map(saleItemId=>({saleItemId,qty:1})),replacements:stage4Replacement.map(v=>makeLine(v)),discountTransferOption:'NO'})
assert.equal(p4.ok,true,`stage4 preview unexpectedly blocked: ${p4.error??''}`)
const exchangeSnapshot=()=>({invoices:seed.count('SaleInvoice'),returns:seed.count('SaleReturn'),payments:seed.count('Payment'),cashMovements:seed.count('CashMovement'),credits:seed.count('StoreCredit'),redemptions:seed.rows('SELECT id,reversedAt FROM "StoreCreditRedemption" ORDER BY id'),allocations:seed.rows('SELECT id,returnId,redemptionId,amount,creditRestored FROM "CreditReturnAllocation" ORDER BY id'),stock:seed.rows('SELECT id,stock FROM "ProductVariant" ORDER BY id'),cashboxes:snapshots.at(-1)})
const beforeBlockedStage4=exchangeSnapshot()
await assert.rejects(()=>at(7,()=>salesService.createExchange({userId,shiftId,invoiceId:e3.exchangeInvoiceId,lines:stage4Lines.map(saleItemId=>({saleItemId,qty:1})),replacements:stage4Replacement.map(v=>makeLine(v)),discountTransferOption:'NO',expectedDiscountTransferAmount:n(p4.discountTransfer?.selectedAmount??0),expectedSettlementDiff:n(p4.effectiveDiff),expectedRewardClawback:n(p4.rewardClawback),...(n(p4.effectiveDiff)>0?{methodId:cash}:{})})),/مصرف تاریخی تعویض قبلاً معکوس شده است/)
assert.deepEqual(exchangeSnapshot(),beforeBlockedStage4,'failed stage4 commit must roll back all documents, money, credit lineage and stock')
await checkpoint('after rejected stage4 commit; official=MAIN+7+8')
const boxAfterRejected=snapshots.at(-1)
assert.equal(boxAfterRejected.official,beforeBlockedStage4.cashboxes.official,'rejected stage4 commit leaves official cash unchanged')

// Paired same-database control: direct-return the exact source line rejected above.
const target=child3[1],targetLine={saleItemId:n(target.id),qty:1}
const directPreview=await salesService.previewReturnFunding({invoiceId:e3.exchangeInvoiceId,lines:[targetLine]})
assert.equal(directPreview.ok,true,`same-line direct-return preview: ${directPreview.error??''}`)
assert.equal(n(directPreview.returnTotal),96_000)
assert.equal(n(directPreview.fourLines?.barcode),96_000)
assert.equal(n(directPreview.fourLines?.money),0)
const cashBeforeDirect=seed.count('CashMovement'),paymentBeforeDirect=seed.count('Payment'),stockBeforeDirect=n(seed.one('SELECT stock FROM "ProductVariant" WHERE id=?',n(target.variantId)).stock)
const direct=await at(7,()=>salesService.createReturn({userId,shiftId,invoiceId:e3.exchangeInvoiceId,full:false,lines:[targetLine],refundDecision:'METHOD',refundMethod:'STORE_CREDIT',refundAmount:0,refundNote:'paired proof: return same line whose exchange commit was blocked'}))
assert.equal(n(direct.total),96_000)
assert.equal(n(direct.sourceCreditRestoredAmount),96_000)
assert.equal(n(direct.refundAmount),0)
const issued=seed.rows('SELECT id,amount,source,lineageId FROM "StoreCredit" WHERE returnId=? ORDER BY id',n(direct.id))
assert.equal(issued.reduce((sum,x)=>sum+n(x.amount),0),96_000,'same source line returns exact 96k as credit')
assert.equal(seed.count('CashMovement'),cashBeforeDirect,'direct credit return creates no cash movement')
assert.equal(seed.count('Payment'),paymentBeforeDirect,'direct credit return creates no cash payment')
assert.equal(n(seed.one('SELECT stock FROM "ProductVariant" WHERE id=?',n(target.variantId)).stock),stockBeforeDirect+1,'direct return restocks the exact returned SKU')
const targetAlloc=seed.rows('SELECT redemptionId,amount,creditRestored,restoredCreditId FROM "CreditReturnAllocation" WHERE returnId=? AND creditRestored=1 ORDER BY id',n(direct.id))
assert.equal(targetAlloc.reduce((sum,x)=>sum+n(x.amount),0),96_000)
assert.ok(targetAlloc.some(x=>n(x.redemptionId)===1&&n(x.amount)===95_000&&x.restoredCreditId!=null),'95k MANUAL source allocation restored even though root redemption #1 is already reversed')
assert.ok(n(seed.one('SELECT reversedAt FROM "StoreCreditRedemption" WHERE id=1').reversedAt)>0,'root redemption remains historically reversed')
await checkpoint('after direct return of the same line; official=MAIN+7+8')
const boxAfterDirect=snapshots.at(-1)
assert.equal(boxAfterDirect.official,boxAfterRejected.official,'credit-only direct return leaves official cash unchanged')
console.log(JSON.stringify({control:'paired same-database: stage4 exchange rejected; direct return of same child line accepted',stage3ExchangeItems:2,stage3ReturnedItems:0,stage4:'PREVIEW_OK_COMMIT_REJECTED_MUTATION_FREE',stage4PreviewDiff:n(p4.effectiveDiff),directReturn:{total:n(direct.total),creditRestored:n(direct.sourceCreditRestoredAmount),cash:n(direct.refundAmount),method:direct.refundMethod,issuedCredits:issued.map(x=>({amount:n(x.amount),source:x.source,lineageId:n(x.lineageId)})),allocations:targetAlloc.map(x=>({redemptionId:n(x.redemptionId),amount:n(x.amount),creditRestored:!!x.creditRestored,restoredCreditId:n(x.restoredCreditId)}))},cashboxes:snapshots},null,2)); await db.$disconnect?.()
