-- Additive snapshot for new settlements. Existing rows remain NULL and must
-- not be treated as an empty/zero settlement when allocation is implemented.
ALTER TABLE "RewardClawbackPayment" ADD COLUMN "settledSlicesJson" TEXT;
