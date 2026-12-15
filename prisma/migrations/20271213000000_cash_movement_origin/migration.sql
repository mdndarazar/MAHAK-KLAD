-- طرح صندوق فرعی: برچسب صندوق روی گردش نقدی.
-- افزایشی است؛ ردیف‌های قدیمی null می‌مانند (صندوق اصلی). هیچ داده‌ای بازنویسی نمی‌شود.

ALTER TABLE "CashMovement" ADD COLUMN "originTerminalNumber" INTEGER;
CREATE INDEX "CashMovement_originTerminalNumber_idx" ON "CashMovement"("originTerminalNumber");
