-- بارکد اعتباری پاداش خرید (P3): دو جدول جدید و ایندکس‌هایشان.
-- افزایشی است؛ هیچ ستون موجودی تغییر نمی‌کند و هیچ داده‌ای بازنویسی نمی‌شود.
-- مرجع: docs/معماری-پیاده‌سازی-نهایی-پاداش.md بخش ۴.

CREATE TABLE "SaleRewardGrant" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "invoiceId" INTEGER NOT NULL,
  "rootInvoiceId" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'ISSUED',
  "thresholdSnapshot" BIGINT NOT NULL,
  "rewardPerStepSnapshot" BIGINT NOT NULL,
  "basisAtIssue" BIGINT NOT NULL,
  "rewardAmount" BIGINT NOT NULL,
  "storeCreditId" INTEGER NOT NULL,
  "lineageId" INTEGER NOT NULL,
  "issuedTerminalNumber" INTEGER,
  "issuedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "issuedByUserId" INTEGER,
  "issuedShiftId" INTEGER,
  "voidedAt" DATETIME,
  "voidedByUserId" INTEGER,
  "voidReason" TEXT,
  "voidReturnId" INTEGER,
  "voidBasisN" BIGINT,
  "clawbackAmount" BIGINT NOT NULL DEFAULT 0,
  "voidedUnusedAmount" BIGINT,
  "idempotencyKey" TEXT NOT NULL,
  "issuedAtJalali" TEXT,
  "voidedAtJalali" TEXT
);
CREATE UNIQUE INDEX "SaleRewardGrant_invoiceId_key" ON "SaleRewardGrant"("invoiceId");
CREATE UNIQUE INDEX "SaleRewardGrant_storeCreditId_key" ON "SaleRewardGrant"("storeCreditId");
CREATE UNIQUE INDEX "SaleRewardGrant_idempotencyKey_key" ON "SaleRewardGrant"("idempotencyKey");
CREATE INDEX "SaleRewardGrant_rootInvoiceId_idx" ON "SaleRewardGrant"("rootInvoiceId");
CREATE INDEX "SaleRewardGrant_lineageId_idx" ON "SaleRewardGrant"("lineageId");
CREATE INDEX "SaleRewardGrant_issuedTerminalNumber_idx" ON "SaleRewardGrant"("issuedTerminalNumber");

CREATE TABLE "RewardClawbackPayment" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "grantId" INTEGER NOT NULL,
  "returnId" INTEGER NOT NULL,
  "clawbackAmount" BIGINT NOT NULL,
  "offsetFromRefund" BIGINT NOT NULL DEFAULT 0,
  "previousBarcodeOffset" BIGINT NOT NULL DEFAULT 0,
  "customerCashPaid" BIGINT NOT NULL DEFAULT 0,
  "customerCardPaid" BIGINT NOT NULL DEFAULT 0,
  "storeRefundCash" BIGINT NOT NULL DEFAULT 0,
  "storeRefundCard" BIGINT NOT NULL DEFAULT 0,
  "method" TEXT NOT NULL,
  "userId" INTEGER,
  "shiftId" INTEGER,
  "originTerminalNumber" INTEGER,
  "paidAtJalali" TEXT,
  "paidAtTime" TEXT,
  "idempotencyKey" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "RewardClawbackPayment_idempotencyKey_key" ON "RewardClawbackPayment"("idempotencyKey");
CREATE UNIQUE INDEX "RewardClawbackPayment_grantId_returnId_key" ON "RewardClawbackPayment"("grantId", "returnId");
CREATE INDEX "RewardClawbackPayment_grantId_idx" ON "RewardClawbackPayment"("grantId");
CREATE INDEX "RewardClawbackPayment_returnId_idx" ON "RewardClawbackPayment"("returnId");
