-- Durable Main-side inbox and handoff state for authenticated terminal writes.
CREATE TABLE "TerminalOperation" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "terminalNumber" INTEGER NOT NULL,
  "requestKey" TEXT NOT NULL,
  "channel" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "payloadEncrypted" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "resultEncrypted" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "TerminalOperation_terminalNumber_requestKey_key" ON "TerminalOperation"("terminalNumber", "requestKey");
CREATE INDEX "TerminalOperation_status_updatedAt_idx" ON "TerminalOperation"("status", "updatedAt");
