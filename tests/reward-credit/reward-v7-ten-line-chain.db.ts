// Scenario replay for the user's 10-line, mixed-tender, credit-restriction, 3-step exchange case.
// Isolated SQLite harness only; no product code changes.
// node --import ./test/harness/register.mjs tests/reward-credit/reward-v7-ten-line-chain.db.ts
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'mahak-reward-v7-10line-'))
process.env.HARNESS_DIR = dir
process.env.HARNESS_DB = join(dir, 'shop.db')
const { harnessClient } = await import('../../test/harness/stubs/prismaClient.mjs')
const { makeSeeder } = await import('../../test/harness/seed.mjs')
const { salesService } = await import('../../src/main/services/SalesService.ts')
const { storeCreditService } = await import('../../src/main/services/StoreCreditService.ts')
const { DEFAULT_MANAGER_PASSWORD } = await import('../../src/shared/receipt.ts')
const { toJalaliDate } = await import('../../src/shared/jalali.ts')
const db = harnessClient(), seed = makeSeeder(db), sql = db.$harness.db
const userId = seed.user('reward-v7-manager-cashier')
const shiftId = seed.insert('Shift', { name: 'reward-v7', number: 1, dayJalali: toJalaliDate(new Date()), openedAt: Date.now(), userId })
const cash = seed.insert('PaymentMethod', { key: 'RV7-CASH', label: 'نقدی', kind: 'CASH', isActive: 1, sortOrder: 1 })
const card = seed.insert('PaymentMethod', { key: 'RV7-CARD', label: 'کارت‌خوان', kind: 'CARD', isActive: 1, sortOrder: 2 })
sql.prepare("INSERT INTO \"Setting\"(key,value) VALUES('credit.reward',?)").run(JSON.stringify({ enabled: true, thresholdX: 100_000_000, rewardY: 1_000_000 }))
const cat = seed.category('reward-v7-category'), product = seed.product('reward-v7-product', cat)
let seq = 0
const item = (price: number) => { const id = seed.variant(product, `rv7-${++seq}`); sql.prepare('UPDATE "ProductVariant" SET stock=100, salePrice=? WHERE id=?').run(price,id); return id }
const lineId = (invoiceId:number, variantId:number) => Number((sql.prepare('SELECT id FROM "SaleInvoiceItem" WHERE invoiceId=? AND variantId=?').get(invoiceId,variantId) as any).id)
const grantFor = (invoiceId:number) => sql.prepare('SELECT * FROM "SaleRewardGrant" WHERE invoiceId=?').get(invoiceId) as any
const credit = async (amount:number, scope:'ALL'|'VARIANTS'='ALL', variants:number[] = []) => {
  const c:any = await storeCreditService.issueManual({ amount, multiUse:false, maxUses:1, carryRemainder:true, days:null, userId, managerPassword:DEFAULT_MANAGER_PASSWORD, restrictScope:scope, ...(scope==='VARIANTS'?{restrictVariantIds:variants}:{}), note:'V7 manager issued rehearsal' } as any)
  const row:any = sql.prepare('SELECT * FROM "StoreCredit" WHERE id=?').get(Number(c.id))
  assert.equal(row.expiresAt, null, 'manager credit must have no expiry')
  return { code:String(row.code), id:Number(row.id), amount }
}
const ref = async () => Number((await (await import('../../src/main/services/CashboxService.ts')).cashboxService.expectedPhysicalTotal({shiftId})).total)

// Stage 1: 10 distinct sale lines, 120m net. Two ALL credits (2m each), two
// variant-restricted split credits (1m each), plus 74m cash + 40m card.
const rootPrices = Array.from({length:10},()=>10_200_000)
const rootItems = rootPrices.map(price=>item(price))
const restrictedA = await credit(1_000_000,'VARIANTS',[rootItems[0]])
const restrictedB = await credit(1_000_000,'VARIANTS',[rootItems[1]])
const allA = await credit(2_000_000), allB = await credit(2_000_000)
const root:any = await salesService.create({userId,shiftId,lines:rootItems.map((variantId,i)=>({variantId,qty:1,unitPrice:rootPrices[i],discount:0,tax:0})),storeCredits:[
 {code:restrictedA.code,requestedAmount:1_000_000},{code:restrictedB.code,requestedAmount:1_000_000},{code:allA.code,requestedAmount:2_000_000},{code:allB.code,requestedAmount:2_000_000}
],payments:[{methodId:cash,amount:56_000_000,destination:'CASH'},{methodId:card,amount:40_000_000,destination:'CARD'}]} as any)
assert.equal(Number(root.grandTotal),102_000_000)
assert.equal(Number(root.storeCreditApplied),6_000_000)
for (const c of [restrictedA,restrictedB,allA,allB]) {
  const row:any=sql.prepare('SELECT amount,usedAmount,expiresAt,status,restrictScope,restrictVariantIdsJson FROM "StoreCredit" WHERE id=?').get(c.id)
  assert.equal(Number(row.amount),c.amount)
  assert.equal(Number(row.usedAmount),c.amount,'each of the four credit barcodes was actually applied to the 10-line invoice')
  assert.equal(row.expiresAt,null,'manager-issued credit remains non-expiring')
  assert.equal(row.status,'USED')
}
assert.equal(sql.prepare('SELECT COUNT(*) n FROM "StoreCreditRedemption" WHERE invoiceId=?').get(Number(root.id)).n,4,'four distinct barcode redemption rows are attached to the root invoice')
const grant = grantFor(Number(root.id))
assert.ok(grant,'10-line invoice over 100m threshold issues reward')
assert.equal(Number(grant.basisAtIssue),102_000_000)
assert.equal(Number(grant.rewardAmount),1_000_000)
const reward:any = sql.prepare('SELECT * FROM "StoreCredit" WHERE id=?').get(Number(grant.storeCreditId))
assert.equal(reward.expiresAt,null)
assert.equal(await ref(),96_000_000,'official physical reference includes cash+card (74m+40m); credit tenders are nonphysical')
console.log('S1 PASS',JSON.stringify({invoiceId:Number(root.id),lines:10,basis:102_000_000,reward:1_000_000,officialReference:await ref()}))

// Stage 2: return two root items and replace with same-valued goods; basis stays 120m.
const repl2=[item(9_250_000),item(9_250_000)]
const l2=[rootItems[2],rootItems[3]].map(v=>({saleItemId:lineId(Number(root.id),v),qty:1}))
const r2=repl2.map(variantId=>({variantId,qty:1,unitPrice:9_250_000,discount:0,tax:0}))
const p2:any=await salesService.previewExchangeFunding({invoiceId:Number(root.id),lines:l2,replacements:r2,discountTransferOption:'NO'} as any)
assert.equal(p2.ok,true,p2.error)
const e2:any=await salesService.createExchange({userId,shiftId,invoiceId:Number(root.id),lines:l2,replacements:r2,methodId:cash,discountTransferOption:'NO',refundMode:'CASH',expectedSettlementDiff:p2.effectiveDiff,expectedRewardClawback:p2.rewardClawback} as any)
assert.equal(grantFor(Number(root.id)).status,'ISSUED','after exchange stage 2, basis remains above threshold')
const ref2=await ref(); assert.equal(ref2,96_000_000,'official reference checkpoint after stage 2')
console.log('S2 PASS',JSON.stringify({childInvoiceId:Number(e2.exchangeInvoiceId),eligibleBasis:100_100_000,grant:grantFor(Number(root.id)).status,exchangeDiff:Number(p2.effectiveDiff),officialReference:ref2}))

// Stage 3: spend 200k on a 500k item, leaving 800k live on the same barcode.
const rewardItem=item(500_000)
await salesService.create({userId,shiftId,lines:[{variantId:rewardItem,qty:1,unitPrice:500_000,discount:0,tax:0}],storeCredits:[{code:String(reward.code),requestedAmount:200_000}],payments:[{methodId:cash,amount:300_000,destination:'CASH'}]} as any)
const afterSpend:any=sql.prepare('SELECT amount,usedAmount,status,expiresAt FROM "StoreCredit" WHERE id=?').get(Number(reward.id))
assert.equal(Number(afterSpend.usedAmount),200_000); assert.equal(afterSpend.status,'PARTIALLY_USED'); assert.equal(Number(afterSpend.amount)-Number(afterSpend.usedAmount),800_000)
assert.equal(await ref(),96_300_000,'observed official reference after stage-2 exchange and stage-3 cash payment')
console.log('S3 PASS',JSON.stringify({purchase:500_000,rewardSpent:200_000,rewardRemaining:800_000,rewardStatus:afterSpend.status,officialReference:await ref()}))

// Stage 4: exchange two lines on the stage-2 child document at equal value; still above X.
const child2=Number(e2.exchangeInvoiceId), stage2Replacements=repl2
const l4=stage2Replacements.map(v=>({saleItemId:lineId(child2,v),qty:1}))
const repl4=[item(9_250_000),item(9_250_000)].map(variantId=>({variantId,qty:1,unitPrice:9_250_000,discount:0,tax:0}))
const p4:any=await salesService.previewExchangeFunding({invoiceId:child2,lines:l4,replacements:repl4,discountTransferOption:'NO'} as any)
assert.equal(p4.ok,true,p4.error)
const e4:any=await salesService.createExchange({userId,shiftId,invoiceId:child2,lines:l4,replacements:repl4,methodId:cash,discountTransferOption:'NO',refundMode:'CASH',expectedSettlementDiff:p4.effectiveDiff,expectedRewardClawback:p4.rewardClawback} as any)
assert.equal(grantFor(Number(root.id)).status,'ISSUED','stage 4 remains above threshold')
const ref4=await ref(); assert.equal(ref4,96_300_000,'official reference checkpoint after stage 4')
console.log('S4 PASS',JSON.stringify({childInvoiceId:Number(e4.exchangeInvoiceId),eligibleBasis:100_100_000,grant:grantFor(Number(root.id)).status,exchangeDiff:Number(p4.effectiveDiff),officialReference:ref4}))

// Stage 5: on stage-4 document, return two 12m goods and replace with two 1m goods.
// Projected basis 99.95m; used 200k is clawed back; unused 800k is burned with no reward successor.
const child4=Number(e4.exchangeInvoiceId)
const l5=[{saleItemId:lineId(child4,repl4[0].variantId),qty:1}]
const repl5=[item(9_100_000)].map(variantId=>({variantId,qty:1,unitPrice:9_100_000,discount:0,tax:0}))
const p5:any=await salesService.previewExchangeFunding({invoiceId:child4,lines:l5,replacements:repl5,discountTransferOption:'NO'} as any)
assert.equal(p5.ok,true,p5.error)
assert.equal(Number(p5.rewardClawback),200_000,'used 200k is the clawback amount')
const e5:any=await salesService.createExchange({userId,shiftId,invoiceId:child4,lines:l5,replacements:repl5,methodId:cash,discountTransferOption:'NO',refundMode:'CASH',expectedSettlementDiff:p5.effectiveDiff,expectedRewardClawback:p5.rewardClawback,rewardClawbackCash:50_000} as any)
const finalGrant=grantFor(Number(root.id))
assert.equal(finalGrant.status,'VOIDED')
assert.equal(Number(finalGrant.voidBasisN),99_950_000)
assert.equal(Number(finalGrant.clawbackAmount),200_000)
assert.equal(Number(finalGrant.voidedUnusedAmount),800_000,'unused 800k reward is recorded as burned')
const old:any=sql.prepare('SELECT status FROM "StoreCredit" WHERE id=?').get(Number(reward.id)); assert.equal(old.status,'CANCELED')
const successors:any[]=sql.prepare("SELECT * FROM \"StoreCredit\" WHERE source='REWARD' AND returnId=?").all(Number(e5.returnId))
assert.equal(successors.length,0,'no reward successor barcode may be issued for the burned 800k')
assert.equal(Number(sql.prepare('SELECT COUNT(*) AS n FROM "StoreCredit" WHERE lineageId=? AND status IN (\'ACTIVE\',\'PARTIALLY_USED\')').get(Number(grant.lineageId)).n),0,'the reward lineage has no spendable successor after void')
const clawbackLedger:any=sql.prepare('SELECT clawbackAmount,offsetFromRefund,customerPaidCash,customerPaidCard FROM \"RewardClawbackPayment\" WHERE grantId=?').get(Number(grant.id))
assert.equal(Number(clawbackLedger.clawbackAmount),200_000); assert.equal(Number(clawbackLedger.offsetFromRefund),150_000); assert.equal(Number(clawbackLedger.customerPaidCash),50_000)
const finalPhysical = await ref()
assert.equal(finalPhysical,96_350_000,'official reference includes only the 50k net cash collected after 150k return value offsets the spent reward')
console.log('S5 PASS',JSON.stringify({basis:99_950_000,grant:finalGrant.status,eligibleReturnValueOffset:150_000,usedRewardClawbackCollectedCash:50_000,burnedUnusedReward:800_000,rewardSuccessorCount:successors.length,exchangeDiff:Number(p5.effectiveDiff),officialReference:finalPhysical}))
console.log('reward-v7-ten-line-chain: PASS — isolated DB scenario assertions all satisfied')
