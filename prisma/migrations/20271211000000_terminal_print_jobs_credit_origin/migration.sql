-- طرح صندوق فرعی (معیار ۱۴): مبدأ صدور اعتبار و صف چاپ مجدد برای صندوق مبدأ.
-- افزایشی و سازگار با نصب‌های موجود: ستون nullable است و ردیف‌های قدیمی null می‌مانند.
ALTER TABLE "StoreCredit" ADD COLUMN "issuedTerminalNumber" INTEGER;
CREATE INDEX "StoreCredit_issuedTerminalNumber_idx" ON "StoreCredit"("issuedTerminalNumber");

CREATE TABLE "TerminalPrintJob" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "terminalNumber" INTEGER NOT NULL,
  "requestKey" TEXT NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'CREDIT_PRINT',
  "refId" INTEGER NOT NULL,
  "copies" INTEGER NOT NULL DEFAULT 1,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  "doneAt" DATETIME
);
CREATE UNIQUE INDEX "TerminalPrintJob_terminalNumber_requestKey_key" ON "TerminalPrintJob"("terminalNumber", "requestKey");
CREATE INDEX "TerminalPrintJob_terminalNumber_status_idx" ON "TerminalPrintJob"("terminalNumber", "status");
