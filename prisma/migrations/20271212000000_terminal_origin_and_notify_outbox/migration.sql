-- طرح صندوق فرعی §۶/§۷: برچسب صندوق مبدأ و outbox اعلان پیام‌رسان.
-- افزایشی است: ردیف‌های قدیمی null می‌مانند (صندوق اصلی)؛ هیچ داده‌ای بازنویسی نمی‌شود.

ALTER TABLE "SaleInvoice" ADD COLUMN "originTerminalNumber" INTEGER;
CREATE INDEX "SaleInvoice_originTerminalNumber_idx" ON "SaleInvoice"("originTerminalNumber");

ALTER TABLE "SaleReturn" ADD COLUMN "originTerminalNumber" INTEGER;
CREATE INDEX "SaleReturn_originTerminalNumber_idx" ON "SaleReturn"("originTerminalNumber");

ALTER TABLE "CardTransferRequest" ADD COLUMN "originTerminalNumber" INTEGER;
CREATE INDEX "CardTransferRequest_originTerminalNumber_idx" ON "CardTransferRequest"("originTerminalNumber");

CREATE TABLE "TerminalNotifyOutbox" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "eventKey" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "payloadJson" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" DATETIME NOT NULL,
    "lastError" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" DATETIME
);
CREATE UNIQUE INDEX "TerminalNotifyOutbox_eventKey_key" ON "TerminalNotifyOutbox"("eventKey");
CREATE INDEX "TerminalNotifyOutbox_status_nextAttemptAt_idx" ON "TerminalNotifyOutbox"("status", "nextAttemptAt");
