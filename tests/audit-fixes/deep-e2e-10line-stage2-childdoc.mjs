import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'ten-line-chain-repro-'))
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
const userId = seed.user('ten-line invoice chain check')
const shiftId = seed.insert('Shift', { name: 'ten-line chain', number: 100808, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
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
const rootVariants=Array.from({length:10},(_,i)=>variant(`T10-root-${i+1}`,300_000,cats[i%3]))
const rootLines=rootVariants.map((v,i)=>makeLine(v,1,i%3===0?10_000:i%3===1?5_000:0))
const rootGross=rootLines.reduce((s,l)=>s+l.unitPrice-l.discount,0)
assert.equal(rootGross,2_945_000)
const root=await at(7,()=>salesService.create({userId,shiftId,lines:rootLines,storeCredits:barcodeRows.map(r=>({code:r.code,requestedAmount:n(r.amount)})),payments:[{methodId:cash,amount:1_100_000,destination:'CASH'},{methodId:card,amount:1_245_000,destination:'CARD'}]}))
assert.equal(n(root.grandTotal),rootGross)
assert.equal(n(root.storeCreditApplied),600_000)
assert.equal(seed.rows('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?',root.id).length,10)
for(const r of barcodeRows) assert.equal(n(seed.one('SELECT usedAmount FROM "StoreCredit" WHERE id=?',r.id).usedAmount),n(r.amount),`root consumed voucher ${r.id} exact face value`)
await checkpoint('10-line sale, 8 barcode mix, cash+card')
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
 let ex;try{ex=await at(terminal,()=>salesService.createExchange(input))}catch(error){console.log('STAGE2_COMMIT_DIAG',JSON.stringify({label,error:error.message,sourceInvoice:seed.one('SELECT id,orderType,sourceInvoiceId,exchangeReturnId FROM "SaleInvoice" WHERE id=?',invoiceId),items:seed.rows('SELECT id,variantId,lineTotal FROM "SaleInvoiceItem" WHERE id IN ('+ids.map(()=>'?').join(',')+')',...ids),redemptions:seed.rows('SELECT r.id,r.creditId,r.amount,r.reversedAt,c.source,c.status,c.amount AS face,c.usedAmount,c.lineageId FROM "StoreCreditRedemption" r JOIN "StoreCredit" c ON c.id=r.creditId WHERE r.invoiceId=? ORDER BY r.id',invoiceId),allocations:seed.rows('SELECT a.redemptionId,a.sourceCreditId,a.restoredCreditId,a.amount,a.creditRestored,a.settlementAdjusted,c.source,c.status,c.lineageId FROM "CreditReturnAllocation" a JOIN "StoreCredit" c ON c.id=a.sourceCreditId WHERE a.invoiceId=? ORDER BY a.id',invoiceId),rootRedemptions:seed.rows('SELECT r.id,r.creditId,r.amount,c.source,c.status,c.lineageId,c.amount AS face,c.usedAmount FROM "StoreCreditRedemption" r JOIN "StoreCredit" c ON c.id=r.creditId WHERE r.invoiceId=? ORDER BY r.id',root.id),rootAllocations:seed.rows('SELECT a.redemptionId,a.sourceCreditId,a.restoredCreditId,a.amount,a.creditRestored,a.settlementAdjusted,c.source,c.status,c.lineageId FROM "CreditReturnAllocation" a JOIN "StoreCredit" c ON c.id=a.sourceCreditId WHERE a.invoiceId=? ORDER BY a.id',root.id),rewardGrant:seed.rows('SELECT id,invoiceId,rootInvoiceId,status,rewardAmount,storeCreditId,lineageId,voidedAt,voidReason,clawbackAmount FROM "SaleRewardGrant" WHERE storeCreditId=?',reward.id),rewardCredit:seed.one('SELECT id,source,status,amount,usedAmount,voidedAt,voidedReason,suspendedAt,deletedAt,expiresAt,lineageId,returnId,exchangeInvoiceId,sourceInvoiceId FROM "StoreCredit" WHERE id=?',reward.id),rewardLineage:seed.one('SELECT * FROM "StoreCreditLineage" WHERE id=?',seed.one('SELECT lineageId FROM "StoreCredit" WHERE id=?',reward.id).lineageId),preview:{effectiveDiff:p.effectiveDiff,returnTotal:p.returnTotal,sourceCreditRestoration:p.sourceCreditRestoration,fourLines:p.fourLines,keys:Object.keys(p)}}));throw error}
 assert.equal(n(ex.diff),n(p.effectiveDiff),`${label}: committed diff equals preview`)
 assert.equal(n(ex.returnTotal),n(p.returnTotal),`${label}: exchange source amount equals preview`)
 assert.equal(seed.rows('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=?',ex.exchangeInvoiceId).length,repl.length,`${label}: child count`)
 await checkpoint(label)
 return ex
}

const stage1Source=rootItems.slice(0,6)
const first=await doExchange(root.id,stage1Source.map(x=>n(x.id)),stage1Source.map((x,i)=>variant(`T10-s1-${i+1}`,n(x.lineTotal)+(i===0?30_000:0),cats[(i+1)%3])),8,'10-line stage1 exchange 6 items +30k card')
const returned=await previewReturn(root.id,rootItems.slice(6).map(x=>n(x.id)),'10-line stage1 return remaining 4 distinct items')
const child=seed.rows('SELECT id,variantId,lineTotal FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id',first.exchangeInvoiceId)
assert.equal(child.length,6)
const stage2Source=child.slice(0,5)
const next=await doExchange(first.exchangeInvoiceId,stage2Source.map(x=>n(x.id)),stage2Source.map((x,i)=>variant(`T10-s2-${i+1}`,n(x.lineTotal)-4_000,cats[i%3])),7,'10-line stage2 exchange 5 items from stage1 child')
const rewardSuccessors=seed.rows('SELECT id,amount,status,source,returnId,lineageId FROM "StoreCredit" WHERE lineageId=? AND id<>? ORDER BY id',n(reward.id),n(reward.id))
assert.equal(rewardSuccessors.length,1,'stage2 restores one reward successor, not duplicate codes')
assert.equal(n(rewardSuccessors[0].amount),20_000,'successor equals previewed stage2 reward-source restoration')
assert.equal(rewardSuccessors[0].status,'ACTIVE')
assert.equal(rewardSuccessors[0].source,'REWARD')
assert.equal(n(rewardSuccessors[0].lineageId),n(reward.id))
assert.equal(n(rewardSuccessors[0].returnId),n(next.returnId))
console.log(JSON.stringify({verdict:'PASS',rootLines:10,stage1Exchanged:6,stage1Returned:4,stage1ReturnTotal:n(returned.total),stage2SourceInvoice:first.exchangeInvoiceId,stage2SourceLines:5,stage2Diff:n(next.diff),cashboxes:snapshots},null,2))
await db.$disconnect?.()
