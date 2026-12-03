import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { loadSfConfig, type SfConfig } from "../app/sf/config";
import {
  CONFIRMED_CARGO_OWNER_CODE,
  CONFIRMED_WAREHOUSE_CODE,
  INBOUND_RECEIPT_PUSH_PATH,
  SERVICE_CODES,
} from "../app/sf/constants";
import { dataDigest } from "../app/sf/sign";
import {
  handleInboundReceiptPush,
  inboundMethodNotAllowedResponse,
  type StoredInboundReceipt,
} from "../app/sf/receive-inbound";

function config(): SfConfig {
  return loadSfConfig({
    SF_ISSUED_ACCESS_CODE: "test-access",
    SF_ISSUED_PASS_CODE: "test-pass",
    SF_ISSUED_MD5_CHECKWORD: "test-md5-special",
    SF_LIVE_CALLS_ENABLED: "false",
  });
}

function signedBody(plaintext: string): string {
  return new URLSearchParams({
    logistics_interface: plaintext,
    data_digest: dataDigest(plaintext, "test-md5-special"),
  }).toString();
}

function receiptXml(): string {
  return (
    `<Request service="${SERVICE_CODES.inboundReceiptPush}" lang="zh-CN">` +
    `<Head><AccessCode>test-access</AccessCode><Checkword>test-pass</Checkword></Head>` +
    `<Body><PurchaseOrderInboundRequest>` +
    `<CompanyCode>${CONFIRMED_CARGO_OWNER_CODE}</CompanyCode>` +
    `<TransactionId>txn-1001</TransactionId>` +
    `<PurchaseOrders><PurchaseOrder>` +
    `<TransactionId>txn-1001</TransactionId>` +
    `<WarehouseCode>${CONFIRMED_WAREHOUSE_CODE}</WarehouseCode>` +
    `<ErpOrder>INB-1001</ErpOrder>` +
    `<ReceiptId>PO-1001</ReceiptId>` +
    `<Status>3900</Status>` +
    `<Items><Item><SkuNo>TEST-SKU</SkuNo><ActualQty>2</ActualQty><InventoryStatus>10</InventoryStatus></Item></Items>` +
    `</PurchaseOrder></PurchaseOrders>` +
    `</PurchaseOrderInboundRequest></Body></Request>`
  );
}

async function post(rawBody: string, save: (record: StoredInboundReceipt) => Promise<void>) {
  return handleInboundReceiptPush({
    config: config(),
    contentType: "application/x-www-form-urlencoded",
    headers: {
      sysSource: CONFIRMED_CARGO_OWNER_CODE,
      serviceCode: SERVICE_CODES.inboundReceiptPush,
    },
    rawBody,
    save,
  });
}

describe("3.9 inbound receipt push", () => {
  it("uses the inbound path and does not acknowledge a GET", async () => {
    assert.equal(INBOUND_RECEIPT_PUSH_PATH, "/api/sf/inbound-status");
    const response = inboundMethodNotAllowedResponse();
    assert.equal(response.status, 405);
    assert.equal(response.headers.get("Allow"), "POST");
    const text = await response.text();
    assert.match(text, /POST \/api\/sf\/inbound-status/);
    assert.equal(text.includes("<Result>1</Result>"), false);
  });

  it("records a valid push and returns Head OK Result 1", async () => {
    const saved: StoredInboundReceipt[] = [];
    const response = await post(signedBody(receiptXml()), async (record) => {
      saved.push(record);
    });
    const body = await response.text();
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /application\/xml/);
    assert.match(body, /service="PURCHASE_ORDER_INBOUND_PUSH_SERVICE"/);
    assert.match(body, /<Head>OK<\/Head>/);
    assert.match(body, /<PurchaseOrderInboundResponse>/);
    assert.match(body, /<Result>1<\/Result>/);
    assert.equal(saved.length, 1);
    assert.equal(saved[0]?.companyCode, CONFIRMED_CARGO_OWNER_CODE);
    assert.equal(saved[0]?.orders[0]?.erpOrder, "INB-1001");
    assert.equal(saved[0]?.orders[0]?.receiptId, "PO-1001");
    assert.equal(saved[0]?.orders[0]?.items[0]?.skuNo, "TEST-SKU");
    assert.equal(saved[0]?.orders[0]?.items[0]?.actualQty, "2");
    const stored = JSON.stringify(saved);
    assert.equal(stored.includes("test-access"), false);
    assert.equal(stored.includes("test-pass"), false);
    assert.equal(stored.includes("test-md5-special"), false);
    assert.equal(body.includes("test-access"), false);
  });

  it("rejects a bad digest and does not record it", async () => {
    let saved = 0;
    const response = await post(
      new URLSearchParams({
        logistics_interface: receiptXml(),
        data_digest: dataDigest("<order></order>", "other-special"),
      }).toString(),
      async () => {
        saved += 1;
      },
    );
    const body = await response.text();
    assert.match(body, /<Head>ERR<\/Head>/);
    assert.match(body, /data_digest does not match/);
    assert.equal(body.includes("<Result>1</Result>"), false);
    assert.equal(saved, 0);
  });

  it("returns Result 2 when the warehouse is not 852DCTZ and does not record it", async () => {
    const xml = receiptXml().replace(CONFIRMED_WAREHOUSE_CODE, "571DCF");
    let saved = 0;
    const response = await post(signedBody(xml), async () => {
      saved += 1;
    });
    const body = await response.text();
    assert.match(body, /<Head>OK<\/Head>/);
    assert.match(body, /<Result>2<\/Result>/);
    assert.match(body, /WarehouseCode must be 852DCTZ/);
    assert.equal(saved, 0);
  });

  it("accepts a JSON 3.9 body with the same success shape", async () => {
    const plaintext = JSON.stringify({
      ServiceCode: SERVICE_CODES.inboundReceiptPush,
      AccessCode: "test-access",
      Checkword: "test-pass",
      Body: {
        CompanyCode: CONFIRMED_CARGO_OWNER_CODE,
        TransactionId: "txn-1001",
        PurchaseOrders: [
          {
            WarehouseCode: CONFIRMED_WAREHOUSE_CODE,
            ErpOrder: "INB-1001",
            ReceiptId: "PO-1001",
            Status: "3900",
            Items: [{ SkuNo: "TEST-SKU", ActualQty: "2", InventoryStatus: "10" }],
          },
        ],
      },
    });
    const saved: StoredInboundReceipt[] = [];
    const response = await handleInboundReceiptPush({
      config: config(),
      contentType: "application/x-www-form-urlencoded; charset=utf-8",
      headers: {
        sysSource: CONFIRMED_CARGO_OWNER_CODE,
        serviceCode: SERVICE_CODES.inboundReceiptPush,
      },
      rawBody: signedBody(plaintext),
      save: async (record) => {
        saved.push(record);
      },
    });
    const body = (await response.json()) as {
      Head: string;
      PurchaseOrderInboundResponse: { Result: string; Note: string };
    };
    assert.equal(body.Head, "OK");
    assert.equal(body.PurchaseOrderInboundResponse.Result, "1");
    assert.equal(saved[0]?.orders[0]?.items[0]?.actualQty, "2");
  });

  it("does not touch Shopify from the route", () => {
    const source = readFileSync(new URL("../app/routes/api.sf.inbound-status.tsx", import.meta.url), "utf8");
    assert.equal(source.includes("authenticate.admin("), false);
    assert.equal(source.includes("unauthenticated.admin("), false);
    assert.equal(source.includes("inventoryAdjust"), false);
    assert.equal(source.includes("fulfillmentTrackingInfoUpdate"), false);
    assert.equal(source.includes("liveCallsEnabled"), false);
  });
});
