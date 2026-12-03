-- CreateTable
CREATE TABLE "InboundReceipt" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "receivedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "serviceCode" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "companyCode" TEXT,
    "transactionId" TEXT,
    "warehouseCode" TEXT,
    "erpOrder" TEXT,
    "receiptId" TEXT,
    "status" TEXT,
    "summaryJson" TEXT NOT NULL
);
