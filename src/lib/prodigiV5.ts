import { liveProviderKey, liveFulfilmentReady, modeForDeployment, type PosterMode } from "./posterMode";
import { posterListing } from "./posterCatalogue";
import { createHash } from "node:crypto";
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

function v5Key(){
  if(modeForDeployment()==="sandbox")return sandboxV5Key();
  const key=liveProviderKey();
  if(!key)throw new Error("Live Prodigi reads disabled");
  return "live_"+key;
}
async function call(path: string, request: typeof fetch, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("X-API-Key", v5Key());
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
  sandboxV5Key();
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
export async function createSandboxSmokeDraft(order: Order, assetId: string, request: typeof fetch = fetch, expectedHash?: string) {
  sandboxV5Key();
  if (!process.env.PRODIGI_V5_PROVISION_COMMIT || process.env.VERCEL_GIT_COMMIT_SHA !== process.env.PRODIGI_V5_PROVISION_COMMIT)
    throw new Error("Smoke draft disabled");
  if (!await validateManagedArtwork(assetId, request, expectedHash)) throw new Error("Artwork validation failed");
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

export async function resolvePosterProductArtwork(productId: string, request: typeof fetch = fetch) {
  if (!validId(productId)) throw new Error("Invalid product ID");
  const productPath = "/products/" + encodeURIComponent(productId);
  const readList = async (path: string): Promise<Record<string, unknown>[]> => {
    const result = await call(path + "?limit=100", request);
    if (!result.ok) throw new Error("Prodigi product lookup HTTP " + result.status);
    const body = await result.json();
    if (!Array.isArray(body?.data) || body.data.length >= 100 || body.total > body.data.length) {
      throw new Error("Incomplete Prodigi product configuration");
    }
    return body.data.filter((entry: unknown): entry is Record<string, unknown> =>
      typeof entry === "object" && entry !== null && !Array.isArray(entry));
  };
  const variants = await readList(productPath + "/variants");
  const matches = variants.filter(variant => variant?.enabled === true && variant.catalogueVariantId === SKU);
  const variantId = matches[0]?.id;
  if (matches.length !== 1 || !validId(variantId)) throw new Error("Expected one enabled A2 variant");

  const overrides = await readList(productPath + "/variants/" + encodeURIComponent(variantId) + "/asset-overrides");
  const bindings = overrides.length ? overrides : await readList(productPath + "/assets");
  const artwork = overrides.length ? bindings : bindings.filter(binding => binding?.printArea === PRINT_AREA);
  if (artwork.length !== 1 || !validId(artwork[0]?.assetId)) throw new Error("Expected one A2 artwork binding");
  return artwork[0].assetId;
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
  // Prodigi's authenticated API delegates the upload destination. Never forward
  // its account key to cloud storage, never follow redirects, and require HTTPS.
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash)
    throw new Error("Unsafe upload destination");
  const host=url.hostname.toLowerCase(), q=url.searchParams;
  const direct=["api.prodigi.com","api.sandbox.prodigi.com"].includes(host) &&
    /^\/v5\/assets\/uploads\/[^/]+$/.test(url.pathname);
  const firstParty=host.endsWith(".prodigi.com") || host==="prodigi.com";
  // Exact delegated Azure Functions host observed from the authenticated Prodigi API.
  // The shared artwork service has a live hostname; sandbox orders remain separately gated.
  const prodigiFunction=host==="prodigi-v5-func-live.azurewebsites.net" && url.pathname.startsWith("/api/");
  const azure=/^[a-z0-9]{3,24}\.blob\.core\.windows\.net$/.test(host) &&
    q.has("sig") && q.has("se") && q.has("sp") && /[cw]/.test(q.get("sp") ?? "");
  const s3=/^(?:[a-z0-9][a-z0-9.-]*\.)?s3(?:[.-][a-z0-9-]+)*\.amazonaws\.com$/.test(host) &&
    q.has("X-Amz-Signature") && q.has("X-Amz-Credential") && q.has("X-Amz-Expires");
  const gcs=(host==="storage.googleapis.com" || host.endsWith(".storage.googleapis.com")) &&
    q.has("X-Goog-Signature") && q.has("X-Goog-Credential") && q.has("X-Goog-Expires");
  if (!(direct || firstParty || prodigiFunction || azure || s3 || gcs)) {
    // Domain only, no path, query values, signed tokens, or response body in logs.
    const domain=host.split(".").slice(-3).join(".");
    const safeDomain=/^[a-z0-9.-]{1,80}$/.test(domain)?domain:"unrecognized";
    throw new Error("Unverified upload host: "+safeDomain);
  }
  const headers:Record<string,string>={"Content-Type":(direct||prodigiFunction)?"application/octet-stream":file.type};
  if (direct) headers["X-API-Key"]=sandboxV5Key();
  if (azure) headers["x-ms-blob-type"]="BlockBlob";
  console.log("prodigi_v5_upload_transport",direct?"prodigi-api":firstParty?"prodigi-delegated":prodigiFunction?"prodigi-azure-function":azure?"azure-sas":s3?"s3-presigned":"gcs-signed");
  const put=(uploadHeaders:Record<string,string>)=>request(url.href,{method:"PUT",headers:uploadHeaders,body:file,
    redirect:"error",cache:"no-store",signal:AbortSignal.timeout(120000)});
  let response=await put(headers);
  // Only for the exact provider-delegated function host and only after an
  // explicit authentication rejection. Prodigi documents its API key on PUT.
  // Never send the key to presigned cloud storage or arbitrary Azure Functions.
  if(prodigiFunction && (response.status===401 || response.status===403)){
    console.log("prodigi_v5_upload_auth_retry",response.status);
    response=await put({...headers,"X-API-Key":sandboxV5Key()});
  }
  if (!response.ok) throw new Error("Artwork PUT HTTP "+response.status);
  console.log("prodigi_v5_upload_http",response.status);
  // A signed object-store PUT normally returns an empty body. The asset must
  // subsequently appear in the authenticated Prodigi library, not be inferred
  // from a storage URL or an unrelated response.
  let uploaded;
  if (response.headers.get("content-type")?.includes("application/json")) {
    try {uploaded=await response.json();} catch { /* empty JSON response */ }
  }
  if ((direct||prodigiFunction) && validId(uploaded?.data?.id)) return uploaded.data.id as string;
  // A first-party delegated endpoint may return a resource ID too, but verify
  // it in the authenticated account and require the expected filename/size.
  const hintedId=uploaded?.data?.id ?? result.data?.id;
  for(let i=0;i<8;i++){
    try {
      if(validId(hintedId)){
        const asset=await getManagedArtwork(hintedId,request);
        if(asset.name===filename && asset.sizeBytes===file.size) return hintedId;
      }
      const assets=await listManagedArtwork(request);
      if(!Array.isArray(assets) || assets.length>=100) throw new Error("Review existing assets before provisioning");
      const matches=assets.filter(asset=>asset.name===filename && asset.sizeBytes===file.size && validId(asset.id));
      if(matches.length>1) throw new Error("Ambiguous artwork");
      if(matches.length===1)return matches[0].id as string;
    } catch(error) {
      if(error instanceof Error && ["Ambiguous artwork","Review existing assets before provisioning"].includes(error.message))throw error;
    }
    if(i<7)await new Promise(resolve=>setTimeout(resolve,2000));
  }
  throw new Error("Artwork uploaded but asset not yet visible");
}

// Independently prove the provider's stored bytes match the original A2 master.
export async function verifyManagedArtworkBytes(assetId: string, expectedHash: string, request: typeof fetch = fetch) {
  if (!/^[a-f0-9]{64}$/.test(expectedHash)) return false;
  const asset=await getManagedArtwork(assetId,request);
  if(asset.status!=="ready" || asset.mimeType!=="image/png" || typeof asset.url!=="string") return false;
  let url=new URL(asset.url);
  let response:Response|undefined;
  for(let hop=0;hop<4;hop++){
    if(url.protocol!=="https:" || url.port || url.username || url.password || url.hash) return false;
    const host=url.hostname;
    const api=["api.prodigi.com","api.sandbox.prodigi.com"].includes(host);
    // Pwinty is a Prodigi operating company; exact host returned by authenticated asset lookup.
    const known=api || host.endsWith(".prodigi.com") || host==="live-services.pwinty.com" ||
      host==="prodigi-v5-func-live.azurewebsites.net" ||
      /^[a-z0-9]{3,24}\.blob\.core\.windows\.net$/.test(host) ||
      /^(?:[a-z0-9][a-z0-9.-]*\.)?s3(?:[.-][a-z0-9-]+)*\.amazonaws\.com$/.test(host) ||
      host==="storage.googleapis.com" || host.endsWith(".storage.googleapis.com");
    if(!known){console.log("prodigi_v5_artwork_download_host",/^[a-z0-9.-]{1,100}$/.test(host)?host:"unrecognized");return false;}
    // Redirects are inspected individually; credentials are never forwarded.
    try{
      response=await request(url.href,{headers:api&&hop===0&&(modeForDeployment()==="sandbox"||host==="api.prodigi.com")?{"X-API-Key":v5Key()}:{},redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(60000)});
    }catch(error){console.log("prodigi_v5_artwork_download_network",error instanceof Error?error.name:"unknown");return false;}
    if(![301,302,303,307,308].includes(response.status))break;
    const location=response.headers.get("location");
    if(!location || hop===3)return false;
    console.log("prodigi_v5_artwork_download_redirect",response.status);
    await response.body?.cancel();
    url=new URL(location,url);
  }
  if(!response)return false;
  if(!response.ok || !response.body){console.log("prodigi_v5_artwork_download_http",response.status);return false;}
  const hash=createHash("sha256"), reader=response.body.getReader();
  let size=0, head=Buffer.alloc(0);
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>100_000_000){await reader.cancel();return false;}
      if(head.length<24)head=Buffer.concat([head,Buffer.from(value.subarray(0,24-head.length))]);
      hash.update(value);
    }
  }finally{reader.releaseLock();}
  if(head.length<24 || head.subarray(0,8).toString("hex")!=="89504e470d0a1a0a" || head.toString("ascii",12,16)!=="IHDR")return false;
  const [short,long]=[head.readUInt32BE(16),head.readUInt32BE(20)].sort((a,b)=>a-b);
  const matched=hash.digest("hex")===expectedHash && Math.abs(short-4961)<=10 && Math.abs(long-7016)<=10;
  console.log("prodigi_v5_artwork_byte_match",JSON.stringify({matched,width:head.readUInt32BE(16),height:head.readUInt32BE(20),size}));
  return matched;
}

export async function validateManagedArtwork(assetId: string, request: typeof fetch = fetch, expectedHash?: string) {
  if (!validId(assetId)) throw new Error("Invalid asset ID");
  const result = await data(await call("/assets/" + encodeURIComponent(assetId) + "/validate", request,
    json({catalogueVariantId:SKU,printArea:PRINT_AREA})));
  // Warnings, missing fields and unknown statuses are not approved.
  if(process.env.PRODIGI_V5_PROVISION_COMMIT===process.env.VERCEL_GIT_COMMIT_SHA && process.env.PRODIGI_V5_PROVISION_COMMIT){
    const safeText=(v:unknown)=>typeof v==="string" && /^[a-zA-Z0-9_-]{1,60}$/.test(v)?v:null;
    const safeMessage=(v:unknown)=>typeof v==="string"?v.replace(/https?:\/\/\S+/gi,"[url]").replace(/(?:sandbox_|live_|test_)[^\s]+/gi,"[redacted]").replace(/[A-Za-z0-9_=-]{24,}/g,"[redacted]").replace(/[\r\n]/g," ").slice(0,200):null;
    console.log("prodigi_v5_validation_shape",JSON.stringify({valid:typeof result.valid==="boolean"?result.valid:null,
      status:safeText(result.status),issues:Array.isArray(result.issues)?result.issues.map((i:Record<string,unknown>)=>({code:safeText(i?.code),severity:safeText(i?.severity),message:safeMessage(i?.message),field:safeText(i?.field),printArea:safeText(i?.printArea),keys:Object.keys(i).filter(k=>/^[a-zA-Z0-9_-]{1,40}$/.test(k))})):result.issues===null?"null":"absent",
      keys:Object.keys(result).filter(k=>/^[a-zA-Z0-9_-]{1,40}$/.test(k))}));
  }
  if (result.valid === true && result.status === "valid" && Array.isArray(result.issues) && result.issues.length === 0) return true;
  // Only this observed resolution-metadata warning can be independently resolved.
  // Never ignore actual format, aspect ratio, resolution or other warnings.
  const issue=Array.isArray(result.issues)&&result.issues.length===1?result.issues[0]:null;
  if(result.valid!==true || result.status!=="warning" || issue?.code!=="invalid_format" ||
     issue.severity!=="warning" || issue.printArea!==PRINT_AREA ||
     issue.message!=="The asset's pixel dimensions are not available, so print resolution cannot be verified." || !expectedHash) return false;
  return verifyManagedArtworkBytes(assetId,expectedHash,request);
}

export function configuredAsset(order: Order) {
  const listing = posterListing(order.poster_id, order.variant_id);
  return listing && process.env[listing.assetKey];
}

export function buildV5Request(order: Order, assetId: string, mode:PosterMode="sandbox") {
  if (!validId(assetId)) throw new Error("Invalid asset ID");
  // Reuse existing validated recipient and product constraints, but never send a URL in v5.
  const legacy = buildProdigiRequest(order, "https://example.invalid/",mode);
  if (order.stripe_session_id.length > 100) throw new Error("Merchant reference too long");
  return {submit:true, merchantReference:legacy.merchantReference, shippingMethod:"standard",
    recipient:legacy.recipient, metadata:{posterOrderKey:orderKey(order.stripe_session_id)},
    items:[{sku:SKU,quantity:1,sizing:"fillPrintArea",assets:[{printArea:PRINT_AREA,assetId}]}]};
}

// Called only after a paid order is claimed. Live mode has a separate explicit gate.
// No inline URL fallback or automatic create retries.
export function createProdigiV5Submit(request: typeof fetch = fetch): SubmitPoster {
  return async (order) => {
    const mode=modeForDeployment();
    if(mode==="sandbox") {
      sandboxV5Key();
      if(process.env.PRODIGI_ENABLE_FULFILMENT !== "true" || process.env.PRODIGI_ENABLE_V5_SANDBOX !== "true") throw new Error("V5 sandbox fulfilment disabled");
    } else if(mode!=="live" || !liveFulfilmentReady()) throw new Error("V5 live fulfilment disabled");
    const assetId = configuredAsset(order);
    if (!assetId) return {kind:"rejected"};
    let body;
    try {
      body = buildV5Request(order,assetId,mode);
      const listing = posterListing(order.poster_id, order.variant_id);
      const expectedHash = listing && process.env[listing.hashKey];
      if (!await validateManagedArtwork(assetId,request,expectedHash)) return {kind:"rejected"};
      if(mode==="live"&&(!expectedHash||!await verifyManagedArtworkBytes(assetId,expectedHash,request)))return {kind:"rejected"};
    } catch { return {kind:"rejected"}; } // no order request was made
    try {
      const init = json(body);
      const response = await call("/orders",request,{...init,headers:{...init.headers as Record<string,string>,"Idempotency-Key":orderKey(order.stripe_session_id)}});
      if (response.status === 400) return {kind:"rejected"};
      if (!response.ok) return {kind:"uncertain"};
      const created = await data(response);
      // Numeric IDs are strings, never JS numbers. Store the callback-compatible format.
      if (typeof created.id !== "string" || !/^\d+$/.test(created.id)) return {kind:"uncertain"};
      const orderId="ord_"+created.id;
      if (created.merchantReference !== undefined && created.merchantReference !== body.merchantReference) return {kind:"uncertain"};
      if (created.metadata?.posterOrderKey !== undefined && created.metadata.posterOrderKey !== body.metadata.posterOrderKey) return {kind:"uncertain"};
      // Creation returns a summary; the full GET includes the durable metadata.
      if(created.merchantReference===body.merchantReference && created.metadata?.posterOrderKey===body.metadata.posterOrderKey)
        return {kind:"accepted",orderId};
      for(let attempt=0;attempt<3;attempt++){
        try{
          const snapshot=await readV5Order(orderId,request);
          if(snapshot.merchantReference===body.merchantReference && snapshot.idempotencyKey===body.metadata.posterOrderKey)
            return {kind:"accepted",orderId};
          if(snapshot.merchantReference!==body.merchantReference || snapshot.idempotencyKey!==undefined) return {kind:"uncertain"};
        }catch{ /* read-only retry; never retry the create request */ }
        if(attempt<2)await new Promise(r=>setTimeout(r,500));
      }
      return {kind:"uncertain"};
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
      const tracking = shipment?.trackingUrl ?? shipment?.tracking?.url;
      if (typeof tracking !== "string") continue;
      try {const url = new URL(tracking); if (url.protocol === "https:" && !url.username && !url.password) {trackingUrl=url.href;break;}} catch { /* malformed URL */ }
    }
  }
  return {status, trackingUrl, merchantReference:order.merchantReference, idempotencyKey:order.metadata?.posterOrderKey};
}
