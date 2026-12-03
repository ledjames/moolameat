import { INBOUND_RECEIPT_PUSH_PATH, SERVICE_CODES } from "./constants";
import { resolveSecrets, type SfConfig } from "./config";
import { dataDigest, secretEqual } from "./sign";
import { escapeXml, parseXml, textOf, type XmlNode } from "./xml";

const FORM_CONTENT_TYPE = "application/x-www-form-urlencoded";
const NOTE_LIMIT = 256;

export type InboundHeaders = {
  sysSource: string | null;
  serviceCode: string | null;
};

export type StoredInboundItem = {
  skuNo?: string;
  actualQty?: string;
  planQty?: string;
  inventoryStatus?: string;
  lot?: string;
};

export type StoredInboundOrder = {
  transactionId?: string;
  warehouseCode?: string;
  erpOrder?: string;
  receiptId?: string;
  status?: string;
  items: StoredInboundItem[];
};

export type StoredInboundReceipt = {
  serviceCode: typeof SERVICE_CODES.inboundReceiptPush;
  format: "xml" | "json";
  companyCode?: string;
  transactionId?: string;
  orders: StoredInboundOrder[];
};

type Envelope = {
  format: "xml" | "json";
  accessCode?: string;
  checkword?: string;
  service?: string;
  receipt: StoredInboundReceipt;
};

function clip(value: string): string {
  return value.length <= NOTE_LIMIT ? value : value.slice(0, NOTE_LIMIT);
}

function xmlResponse(body: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}

export function inboundOkResponse(format: "xml" | "json", note = "SUCCESS"): Response {
  if (format === "json") {
    return jsonResponse({
      Head: "OK",
      PurchaseOrderInboundResponse: { Result: "1", Note: note },
    });
  }
  return xmlResponse(
    `<Response service="${SERVICE_CODES.inboundReceiptPush}" lang="zh-CN">` +
      `<Head>OK</Head><Body><PurchaseOrderInboundResponse>` +
      `<Result>1</Result><Note>${escapeXml(note)}</Note>` +
      `</PurchaseOrderInboundResponse></Body></Response>`,
  );
}

export function inboundDataFailureResponse(format: "xml" | "json", note: string): Response {
  const text = clip(note);
  if (format === "json") {
    return jsonResponse({
      Head: "OK",
      PurchaseOrderInboundResponse: { Result: "2", Note: text },
    });
  }
  return xmlResponse(
    `<Response service="${SERVICE_CODES.inboundReceiptPush}" lang="zh-CN">` +
      `<Head>OK</Head><Body><PurchaseOrderInboundResponse>` +
      `<Result>2</Result><Note>${escapeXml(text)}</Note>` +
      `</PurchaseOrderInboundResponse></Body></Response>`,
  );
}

export function inboundSystemErrorResponse(format: "xml" | "json", message: string): Response {
  const text = clip(message);
  if (format === "json") {
    return jsonResponse({ Head: "ERR", Error: { code: "0", message: text } });
  }
  return xmlResponse(
    `<Response service="${SERVICE_CODES.inboundReceiptPush}" lang="zh-CN">` +
      `<Head>ERR</Head><Error code="0">${escapeXml(text)}</Error></Response>`,
  );
}

export function inboundMethodNotAllowedResponse(): Response {
  return new Response(
    `POST ${INBOUND_RECEIPT_PUSH_PATH} receives SCC-OMS 3.9 inbound receipts. ` +
      "This response is not a push acknowledgement.",
    {
      status: 405,
      headers: {
        Allow: "POST",
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex",
      },
    },
  );
}

function contentTypeAllowed(contentType: string | null): boolean {
  if (!contentType) return false;
  return contentType.split(";")[0]?.trim().toLowerCase() === FORM_CONTENT_TYPE;
}

function child(node: XmlNode | undefined, name: string): XmlNode | undefined {
  return node?.children.find((entry) => entry.name === name);
}

function childrenNamed(node: XmlNode | undefined, name: string): XmlNode[] {
  return node?.children.filter((entry) => entry.name === name) ?? [];
}

function asString(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

function itemFromXml(node: XmlNode): StoredInboundItem {
  return {
    skuNo: textOf(node, "SkuNo"),
    actualQty: textOf(node, "ActualQty"),
    planQty: textOf(node, "PlanQty"),
    inventoryStatus: textOf(node, "InventoryStatus"),
    lot: textOf(node, "Lot"),
  };
}

function orderFromXml(node: XmlNode): StoredInboundOrder {
  return {
    transactionId: textOf(node, "TransactionId"),
    warehouseCode: textOf(node, "WarehouseCode"),
    erpOrder: textOf(node, "ErpOrder"),
    receiptId: textOf(node, "ReceiptId"),
    status: textOf(node, "Status"),
    items: childrenNamed(child(node, "Items"), "Item").map(itemFromXml),
  };
}

function readXmlEnvelope(plaintext: string): Envelope {
  const root = parseXml(plaintext);
  const head = child(root, "Head");
  const request = child(child(root, "Body"), "PurchaseOrderInboundRequest") ?? root;
  const orders = childrenNamed(child(request, "PurchaseOrders"), "PurchaseOrder").map(orderFromXml);
  return {
    format: "xml",
    accessCode: textOf(head, "AccessCode"),
    checkword: textOf(head, "Checkword"),
    service: root.attributes.service,
    receipt: {
      serviceCode: SERVICE_CODES.inboundReceiptPush,
      format: "xml",
      companyCode: textOf(request, "CompanyCode"),
      transactionId: textOf(request, "TransactionId"),
      orders,
    },
  };
}

function itemFromJson(record: Record<string, unknown>): StoredInboundItem {
  return {
    skuNo: asString(record.SkuNo),
    actualQty: asString(record.ActualQty),
    planQty: asString(record.PlanQty),
    inventoryStatus: asString(record.InventoryStatus),
    lot: asString(record.Lot),
  };
}

function orderFromJson(record: Record<string, unknown>): StoredInboundOrder {
  const items = Array.isArray(record.Items) ? record.Items : [];
  return {
    transactionId: asString(record.TransactionId),
    warehouseCode: asString(record.WarehouseCode),
    erpOrder: asString(record.ErpOrder),
    receiptId: asString(record.ReceiptId),
    status: asString(record.Status),
    items: items
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .map(itemFromJson),
  };
}

function readJsonEnvelope(plaintext: string): Envelope {
  const parsed = JSON.parse(plaintext) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("JSON inbound push is not an object");
  }
  const root = parsed as Record<string, unknown>;
  const body =
    root.Body && typeof root.Body === "object" && !Array.isArray(root.Body)
      ? (root.Body as Record<string, unknown>)
      : root;
  const orders = Array.isArray(body.PurchaseOrders) ? body.PurchaseOrders : [];
  return {
    format: "json",
    accessCode: asString(root.AccessCode) ?? asString(body.AccessCode),
    checkword: asString(root.Checkword) ?? asString(body.Checkword),
    service: asString(root.ServiceCode) ?? asString(body.ServiceCode),
    receipt: {
      serviceCode: SERVICE_CODES.inboundReceiptPush,
      format: "json",
      companyCode: asString(body.CompanyCode) ?? asString(root.CompanyCode),
      transactionId: asString(body.TransactionId) ?? asString(root.TransactionId),
      orders: orders
        .filter((order): order is Record<string, unknown> => Boolean(order) && typeof order === "object")
        .map(orderFromJson),
    },
  };
}

function readEnvelope(plaintext: string): Envelope {
  const trimmed = plaintext.trim();
  if (trimmed.startsWith("<")) return readXmlEnvelope(trimmed);
  if (trimmed.startsWith("{")) return readJsonEnvelope(trimmed);
  throw new Error("Inbound payload is neither XML nor JSON");
}

function receiptProblems(config: SfConfig, receipt: StoredInboundReceipt): string | null {
  if (receipt.companyCode !== config.companyCode) {
    return "CompanyCode does not match the cargo owner code.";
  }
  if (!receipt.transactionId && receipt.orders.every((order) => !order.transactionId)) {
    return "TransactionId is missing.";
  }
  if (receipt.orders.length === 0) return "The push did not include a purchase order.";
  if (receipt.orders.length > 20) return "Batch size is above the spec limit of 20.";
  for (const order of receipt.orders) {
    if (order.warehouseCode !== config.warehouseCode) {
      return `WarehouseCode must be ${config.warehouseCode}.`;
    }
    if (!order.erpOrder || !order.receiptId) {
      return "ErpOrder and ReceiptId are required.";
    }
  }
  return null;
}

export async function handleInboundReceiptPush(input: {
  config: SfConfig;
  contentType: string | null;
  headers: InboundHeaders;
  rawBody: string;
  save: (record: StoredInboundReceipt) => Promise<void>;
}): Promise<Response> {
  if (!contentTypeAllowed(input.contentType)) {
    return inboundSystemErrorResponse("xml", "Content-Type must be application/x-www-form-urlencoded.");
  }
  if (input.headers.sysSource !== input.config.sysSource) {
    return inboundSystemErrorResponse("xml", "sysSource does not match the cargo owner code.");
  }
  if (input.headers.serviceCode !== SERVICE_CODES.inboundReceiptPush) {
    return inboundSystemErrorResponse("xml", "serviceCode must be PURCHASE_ORDER_INBOUND_PUSH_SERVICE.");
  }

  const params = new URLSearchParams(input.rawBody);
  const plaintext = params.get("logistics_interface");
  const digest = params.get("data_digest");
  if (!plaintext || !digest) {
    return inboundSystemErrorResponse("xml", "logistics_interface and data_digest are required.");
  }

  const format: "xml" | "json" = plaintext.trim().startsWith("{") ? "json" : "xml";
  const secrets = resolveSecrets(input.config);
  if (!secrets) {
    return inboundSystemErrorResponse(format, "SF receiver credentials are not configured.");
  }
  if (!secretEqual(dataDigest(plaintext, secrets.md5SpecialString), digest)) {
    return inboundSystemErrorResponse(format, "data_digest does not match.");
  }

  let envelope: Envelope;
  try {
    envelope = readEnvelope(plaintext);
  } catch {
    return inboundSystemErrorResponse(format, "The payload is not a 3.9 inbound receipt.");
  }
  if (envelope.service && envelope.service !== SERVICE_CODES.inboundReceiptPush) {
    return inboundSystemErrorResponse(envelope.format, "Service code in the payload is not 3.9.");
  }
  if (!envelope.accessCode || !secretEqual(envelope.accessCode, secrets.accessCode)) {
    return inboundSystemErrorResponse(envelope.format, "Access Code does not match.");
  }
  if (!envelope.checkword || !secretEqual(envelope.checkword, secrets.checkword)) {
    return inboundSystemErrorResponse(envelope.format, "Check Word does not match.");
  }

  const problem = receiptProblems(input.config, envelope.receipt);
  if (problem) return inboundDataFailureResponse(envelope.format, problem);

  try {
    await input.save(envelope.receipt);
  } catch {
    return inboundSystemErrorResponse(envelope.format, "The receipt could not be recorded.");
  }
  return inboundOkResponse(envelope.format);
}
