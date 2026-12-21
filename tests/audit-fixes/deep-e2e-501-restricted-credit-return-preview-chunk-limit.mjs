/* Reproduce the direct, unchunked variant lookup in scoped-credit return preview. */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir=mkdtempSync(join(tmpdir(),'mahak-501-return-preview-chunk-'))
process.env.HARNESS_DIR=dir;process.env.HARNESS_DB=join(dir,'isolated.sqlite')
const {harnessClient}=await import('../../test/harness/stubs/prismaClient.mjs')
const {makeSeeder}=await import('../../test/harness/seed.mjs')
const {salesService}=await import('../../src/main/services/SalesService.ts')
const {storeCreditService}=await import('../../src/main/services/StoreCreditService.ts')
const {DEFAULT_MANAGER_PASSWORD}=await import('../../src/shared/receipt.ts')
const {DEFAULT_CREDIT_SETTINGS}=await import('../../src/shared/credit.ts')
const db=harnessClient(),seed=makeSeeder(db),sql=db.$harness.db,userId=seed.user('501 restricted return preview')
seed.creditSettings(DEFAULT_CREDIT_SETTINGS)
const category=seed.category('501 restricted return category'),product=seed.product('501 restricted return variants',category),variants=[]
for(let i=0;i<501;i++){const id=seed.variant(product,`return-${i+1}`);sql.prepare('UPDATE "ProductVariant" SET stock=5,salePrice=1000 WHERE id=?').run(id);variants.push(id)}
const issued=await storeCreditService.issueManual({amount:501_000,multiUse:true,maxUses:5,days:30,restrictScope:'CATEGORY',restrictCategoryIds:[category],userId,managerPassword:DEFAULT_MANAGER_PASSWORD,note:'501 restricted return preview'})
const code=seed.one('SELECT code FROM "StoreCredit" WHERE id=?',issued.id).code
const sale=await salesService.create({userId,lines:variants.map(variantId=>({variantId,qty:1,unitPrice:1000,discount:0,tax:0})),storeCredits:[{code,requestedAmount:501_000}],payments:[]})
const items=seed.rows('SELECT id,variantId FROM "SaleInvoiceItem" WHERE invoiceId=? ORDER BY id',sale.id)
assert.equal(items.length,501);assert.equal(Number(sale.storeCreditApplied),501_000)
const original=db.productVariant.findMany.bind(db)
db.productVariant.findMany=async(args={})=>{const ids=args?.where?.id?.in;if(Array.isArray(ids)&&ids.length>500)throw new Error(`HARNESS_IN_LIMIT_500:${ids.length}`);return original(args)}
const before={returns:seed.count('SaleReturn'),payments:seed.count('Payment'),credits:seed.count('StoreCredit'),stock:seed.rows('SELECT id,stock FROM "ProductVariant" ORDER BY id')}
const preview=await salesService.previewReturnFunding({invoiceId:Number(sale.id),lines:items.map(item=>({saleItemId:Number(item.id),qty:1}))})
const after={returns:seed.count('SaleReturn'),payments:seed.count('Payment'),credits:seed.count('StoreCredit'),stock:seed.rows('SELECT id,stock FROM "ProductVariant" ORDER BY id')}
assert.equal(preview.ok,false);assert.match(String(preview.error),/HARNESS_IN_LIMIT_500:501/);assert.deepEqual(after,before)
console.log(JSON.stringify({verdict:'FINDING_REPRODUCED',operation:'previewReturnFunding',scope:'CATEGORY',lineCount:items.length,creditApplied:Number(sale.storeCreditApplied),previewError:preview.error,noMutation:true,independentOfHistoricalRedemption:true},null,2))
await db.$disconnect?.()
