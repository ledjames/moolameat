import type { StoredInboundReceipt } from "./receive-inbound";
import db from "../db.server";

export async function saveInboundReceipt(record: StoredInboundReceipt): Promise<void> {
  const first = record.orders[0];
  await db.inboundReceipt.create({
    data: {
      serviceCode: record.serviceCode,
      format: record.format,
      companyCode: record.companyCode,
      transactionId: record.transactionId,
      warehouseCode: first?.warehouseCode,
      erpOrder: first?.erpOrder,
      receiptId: first?.receiptId,
      status: first?.status,
      summaryJson: JSON.stringify({
        companyCode: record.companyCode,
        transactionId: record.transactionId,
        orders: record.orders,
      }),
    },
  });
}
