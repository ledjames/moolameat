import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { saveInboundReceipt } from "../sf/inbound-store";
import { loadSfConfig } from "../sf/config";
import { handleInboundReceiptPush, inboundMethodNotAllowedResponse } from "../sf/receive-inbound";

/**
 * Public SCC-OMS 3.9 receiver. SF Express posts inbound receipts here.
 * There is no Shopify admin session on this request.
 * The handler records the receipt and does not change Shopify inventory.
 * SF_LIVE_CALLS_ENABLED does not apply: that flag gates calls we make to SF.
 */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  void request;
  return inboundMethodNotAllowedResponse();
};

export const action = async ({ request }: ActionFunctionArgs) => {
  return handleInboundReceiptPush({
    config: loadSfConfig(),
    contentType: request.headers.get("content-type"),
    headers: {
      sysSource: request.headers.get("syssource"),
      serviceCode: request.headers.get("servicecode"),
    },
    rawBody: await request.text(),
    save: saveInboundReceipt,
  });
};
