-- Durable replay identity for terminal-originated simple returns.
-- Timestamp follows the repository's current migration sequence; NULL remains
-- the legacy/default state and the existing return transaction writes all
-- fields atomically with financial effects.
ALTER TABLE "SaleReturn" ADD COLUMN "returnRequestKey" TEXT;
ALTER TABLE "SaleReturn" ADD COLUMN "returnRequestFingerprint" TEXT;
ALTER TABLE "SaleReturn" ADD COLUMN "returnRequestResultJson" TEXT;
CREATE UNIQUE INDEX "SaleReturn_returnRequestKey_key" ON "SaleReturn"("returnRequestKey");
