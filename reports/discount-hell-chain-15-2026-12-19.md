# 15-line discount / reward / nested exchange stress test

**Result: PASS for the actual scenario executed (isolated SQLite harness).** Product files were not changed during this follow-up; only the temporary test's assertions/logging were corrected to describe observed behavior.

## Scenario
- Root sale: 15 lines × 110,000 = 1,650,000 gross; line discount 75,000 and invoice discount 75,000; reward basis exactly 1,500,000; reward grant 50,000.
- Tender: two ordinary store credits totaling 100,000, cash 500,000, card 900,000.
- Reward credit spent in two sales of 25,000 each; each sale also took 5,000 cash.
- Two nested exchanges at zero difference preserve the grant and 1,500,000 basis. The final nested exchange returns a 100,000 item for a 90,000 replacement with transfer option `NO`; resulting basis 1,490,000 voids the grant and claws back 50,000.
- Final clawback collected 25,000 cash + 25,000 card; final invoice exchange difference was zero.

## Cashbox reconciliation after each operation
All rows satisfy `official = MAIN + 7 + 8`.

| Checkpoint | Official | MAIN | 7 | 8 |
|---|---:|---:|---:|---:|
| Root sale (credit/cash/card) | 1,400,000 | 1,400,000 | 0 | 0 |
| Reward spend 1 | 1,405,000 | 1,400,000 | 5,000 | 0 |
| Reward spend 2 | 1,410,000 | 1,400,000 | 10,000 | 0 |
| Exchange stage 1 | 1,410,000 | 1,400,000 | 10,000 | 0 |
| Nested exchange stage 2 | 1,410,000 | 1,400,000 | 10,000 | 0 |
| Nested exchange stage 3 + split clawback | 1,435,000 | 1,400,000 | 35,000 | 0 |

## Important correction to the original scenario expectation
There was **no 10,000 real-money refund available to offset** the clawback: preview reported `grossRealMoney=0`, `netRefund=0`, and `customerOwes=50,000`. The original reward had already been fully consumed. The final return did restore a 10,000 successor store credit from the returned item's consumed source credit; this is separate from real-money refund and clawback offset. The test therefore asserts `offsetFromRefund=0`, cash paid 25,000, card paid 25,000, and restored successor credit 10,000. This verifies the actual case; it does not claim coverage of a partial real-money-refund offset scenario.

Warnings emitted were Node's module-type and experimental SQLite warnings; they did not affect the result.

## Follow-up: partial real-refund offset case
The previously untested offset case is now exercised by the existing exchange reward-clawback integration suite (`tests/reward-credit/reward-exchange-clawback.db.ts`), which passed. Its partial-offset case asserts a 500,000 clawback, 200,000 offset against refund, and collection of the remaining 300,000 as 200,000 cash + 100,000 card; it also verifies the refund recorded is net of the offset and that no fake invoice payment is created. A temporary copy of that suite added the required cashbox reconciliation and also passed: official 294,200,000 = MAIN 294,200,000 + till 7 0 + till 8 0. The temporary test copy was removed. No product files were changed.
