import type { SubmitPoster } from "./posterFulfilment";
import { buildProdigiRequest, orderKey } from "./prodigiOrders";

const BASE = "https://api.prodigi.com/v5";
const SKU = "GLOBAL-FAP-A2";
const PRINT_AREA = "default";
const validId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9~_-]+$/.test(id);
type Order = Parameters<SubmitPoster>[0];

export function sandboxV5Key() {
  const key = process.env.PRODIGI_API_KEY;
  if (process.env.VERCEL_ENV !== "preview" || !key?.startsWith("test_") || key.length <= 5)
    throw new Error("Prodigi v5 sandbox credentials required");
  return "sandbox_" + key;
}

async function call(path: string, request: typeof fetch, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("X-API-Key", sandboxV5Key());
  return request(BASE + path, { ...init, headers, redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(init.method === "PUT" ? 120000 : 15000) });
}
function json(body: unknown): RequestInit {
  return {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)};
}
async function data(response: Response) {
  if (!response.ok) throw new Error("Prodigi v5 HTTP " + response.status);
  const payload = await response.json();
  if (!payload?.data || typeof payload.data !== "object") throw new Error("Invalid Prodigi v5 response");
  return payload.data;
}

export async function probeV5Sandbox(request: typeof fetch = fetch) {
  const response = await call("/orders?limit=1", request);
  if (!response.ok) return {authenticated:false, httpStatus:response.status};
  const payload = await response.json();
  return {authenticated:Array.isArray(payload.data), httpStatus:response.status};
}

export async function listManagedArtwork(request: typeof fetch = fetch) {
  return data(await call("/assets?limit=100", request));
}

// A draft-only smoke test exercises the same payload and idempotency contract
// without submission or personal customer details. Explicit build opt-in only.
export async function createSandboxSmokeDraft(order: Order, assetId: string, request: typeof fetch = fetch) {
  if (!process.env.PRODIGI_V5_PROVISION_COMMIT || process.env.VERCEL_GIT_COMMIT_SHA !== process.env.PRODIGI_V5_PROVISION_COMMIT)
    throw new Error("Smoke draft disabled");
  if (!await validateManagedArtwork(assetId, request)) throw new Error("Artwork validation failed");
  const body = {...buildV5Request(order,assetId),submit:false};
  const init = json(body);
  const draft = await data(await call("/orders",request,{...init,headers:{...init.headers as Record<string,string>,"Idempotency-Key":orderKey(order.stripe_session_id)}}));
  if (typeof draft.id !== "string" || !/^\d+$/.test(draft.id) || draft.status !== "draft" ||
      draft.merchantReference !== body.merchantReference) throw new Error("Unexpected draft response");
  return draft.id as string;
}
export async function getManagedArtwork(assetId: string, request: typeof fetch = fetch) {
  if (!validId(assetId)) throw new Error("Invalid asset ID");
  const asset = await data(await call("/assets/" + encodeURIComponent(assetId), request));
  if (asset.id !== assetId) throw new Error("Asset identity mismatch");
  return asset;
}

// Artwork resources are shared with the live account. Explicit operator opt-in is
// independent of the order-submission switch; no upload runs during checkout.
function allowArtworkWrite() {
  sandboxV5Key();
  if (process.env.PRODIGI_ENABLE_ARTWORK_WRITES !== "true") throw new Error("Artwork writes disabled");
}
export async function ingestManagedArtwork(url: string, name: string, request: typeof fetch = fetch) {
  allowArtworkWrite();
  const link = new URL(url);
  if (link.protocol !== "https:" || link.username || link.password || !name.trim()) throw new Error("Invalid artwork source");
  const asset = await data(await call("/assets:ingest", request, json({url:link.href,name})));
  if (!validId(asset.id)) throw new Error("Invalid asset response");
  return asset.id as string;
}
export async function uploadManagedArtwork(file: Blob, filename: string, request: typeof fetch = fetch) {
  allowArtworkWrite();
  if (!filename.trim() || filename.length > 255 || !["image/jpeg","image/png","application/pdf"].includes(file.type) ||
      file.size < 1 || file.size > 100_000_000) throw new Error("Invalid artwork file");
  const intent = await call("/assets", request, json({filename,mimeType:file.type,sizeBytes:file.size}));
  if (!intent.ok) throw new Error("Upload intent failed: " + intent.status);
  const result = await intent.json();
  const url = new URL(result.uploadUrl);
  // Never send the API credential to an unexpected host, protocol or redirect.
  const allowedOrigins = ["https://api.prodigi.com","https://api.sandbox.prodigi.com"];
  if (!allowedOrigins.includes(url.origin) || url.username || url.password ||
      !/^\/v5\/assets\/uploads\/[^/]+$/.test(url.pathname)) {
    // Only expose origin and route shape on a trusted Prodigi hostname; never the token.
    const host = allowedOrigins.includes(url.origin) ? url.origin : "unrecognized-host";
    const route = /^\/v5\/assets\/uploads\//.test(url.pathname) ? "upload-route" : "unexpected-route";
    throw new Error("Unexpected upload destination: " + host + " " + route);
  }
  const asset = await data(await request(url.href,{method:"PUT",headers:{"X-API-Key":sandboxV5Key(),"Content-Type":"application/octet-stream"},
    body:file,redirect:"error",cache:"no-store",signal:AbortSignal.timeout(120000)}));
  if (!validId(asset.id)) throw new Error("Invalid asset response");
  return asset.id as string;
}

export async function validateManagedArtwork(assetId: string, request: typeof fetch = fetch) {
  if (!validId(assetId)) throw new Error("Invalid asset ID");
  const result = await data(await call("/assets/" + encodeURIComponent(assetId) + "/validate", request,
    json({catalogueVariantId:SKU,printArea:PRINT_AREA})));
  // Warnings, missing fields and unknown statuses are not approved.
  return result.valid === true && result.status === "valid" && Array.isArray(result.issues) && result.issues.length === 0;
}

export function configuredAsset(order: Order) {
  if (order.poster_id === "greek-theogony" && order.variant_id === "translucent") return process.env.PRODIGI_V5_ASSET_GREEK_THEOGONY;
  if (order.poster_id === "transit-theogony" && order.variant_id === "ring") return process.env.PRODIGI_V5_ASSET_TRANSIT_THEOGONY;
  return undefined;
}

export function buildV5Request(order: Order, assetId: string) {
  if (!validId(assetId)) throw new Error("Invalid asset ID");
  // Reuse existing validated recipient and product constraints, but never send a URL in v5.
  const legacy = buildProdigiRequest(order, "https://example.invalid/");
  if (order.stripe_session_id.length > 100) throw new Error("Merchant reference too long");
  return {submit:true, merchantReference:legacy.merchantReference, shippingMethod:"standard",
    recipient:legacy.recipient, metadata:{posterOrderKey:orderKey(order.stripe_session_id)},
    items:[{sku:SKU,quantity:1,sizing:"fillPrintArea",assets:[{printArea:PRINT_AREA,assetId}]}]};
}

// Only called explicitly by the sandbox worker after a paid order is claimed.
// No live mode, no inline URL fallback, no automatic retries.
export function createProdigiV5Submit(request: typeof fetch = fetch): SubmitPoster {
  return async (order) => {
    sandboxV5Key();
    if (process.env.PRODIGI_ENABLE_FULFILMENT !== "true" || process.env.PRODIGI_ENABLE_V5_SANDBOX !== "true")
      throw new Error("V5 sandbox fulfilment disabled");
    const assetId = configuredAsset(order);
    if (!assetId) return {kind:"rejected"};
    let body;
    try {
      body = buildV5Request(order,assetId);
      if (!await validateManagedArtwork(assetId,request)) return {kind:"rejected"};
    } catch { return {kind:"rejected"}; } // no order request was made
    try {
      const init = json(body);
      const response = await call("/orders",request,{...init,headers:{...init.headers as Record<string,string>,"Idempotency-Key":orderKey(order.stripe_session_id)}});
      if (response.status === 400) return {kind:"rejected"};
      if (!response.ok) return {kind:"uncertain"};
      const created = await data(response);
      // Numeric IDs are strings, never JS numbers. Store the callback-compatible format.
      if (typeof created.id !== "string" || !/^\d+$/.test(created.id)) return {kind:"uncertain"};
      if (created.merchantReference !== body.merchantReference || created.metadata?.posterOrderKey !== body.metadata.posterOrderKey)
        return {kind:"uncertain"};
      return {kind:"accepted",orderId:"ord_"+created.id};
    } catch { return {kind:"uncertain"}; }
  };
}

export async function readV5Order(id: string, request: typeof fetch = fetch) {
  if (!/^ord_\d+$/.test(id)) throw new Error("Invalid order ID");
  const order = await data(await call("/orders/"+id.slice(4),request));
  if (order.id !== id.slice(4)) throw new Error("Order identity mismatch");
  const statusMap: Record<string,string> = {draft:"on_hold",pending_submission:"submitted",submitted:"submitted",
    in_production:"in_production",on_hold:"on_hold",paused:"on_hold",partially_shipped:"in_production",
    shipped:"shipped",completed:"completed",cancelled:"cancelled",failed:"failed"};
  const status = statusMap[order.status];
  if (!status || !Object.hasOwn(statusMap,order.status)) throw new Error("Unknown provider status");
  let trackingUrl: string | null = null;
  if (status === "shipped" || status === "completed") {
    for (const shipment of Array.isArray(order.shipments) ? order.shipments : []) {
      if (typeof shipment?.trackingUrl !== "string") continue;
      try {const url = new URL(shipment.trackingUrl); if (url.protocol === "https:" && !url.username && !url.password) {trackingUrl=url.href;break;}} catch { /* malformed URL */ }
    }
  }
  return {status, trackingUrl, merchantReference:order.merchantReference, idempotencyKey:order.metadata?.posterOrderKey};
}
