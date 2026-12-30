import { liveWebhookReady } from "@/lib/posterMode";
import { processPosterEmails } from "@/lib/posterEmailQueue";
import { createHash, timingSafeEqual } from "node:crypto";
import { syncProviderOrderCandidates } from "@/lib/posterReconciliation";
import { prodigiCallbackOrderIds, describeProdigiCallback, parseProdigiCallback } from "@/lib/prodigiCallback";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const hash = (s: string) => createHash("sha256").update(s).digest();
export async function POST(request: Request) {
  console.info("prodigi_webhook_received");
  const headers = {"Cache-Control":"no-store"};
  const secret = process.env.PRODIGI_WEBHOOK_SECRET;
  if (!(liveWebhookReady()||(process.env.VERCEL_ENV === "preview" && process.env.PRODIGI_ENABLE_WEBHOOK === "true")) || !secret || secret.length < 32)
    { console.warn("prodigi_webhook_disabled"); return new Response("Not available",{status:404,headers}); }
  if (!timingSafeEqual(hash(new URL(request.url).searchParams.get("token") ?? ""),hash(secret)))
    { console.warn("prodigi_webhook_unauthorized"); return new Response("Unauthorized",{status:401,headers}); }
  console.info("prodigi_webhook_authenticated");
  try {
    const raw = await request.text();
    if (raw.length > 262144) return new Response("Too large",{status:413,headers});
    let event;
    try { event = parseProdigiCallback(raw); } catch { return new Response("Invalid JSON",{status:400,headers}); }
    const ids = prodigiCallbackOrderIds(event);
    if (!ids.length)
      { console.warn("prodigi_webhook_invalid_event", JSON.stringify(describeProdigiCallback(event))); return new Response("Invalid event",{status:400,headers}); }
    // Event body is never used as authoritative order state.
    const {outcome,orderId,sessionId} = await syncProviderOrderCandidates(ids);
    console.info("prodigi_webhook_processed", { outcome, orderId, candidateCount:ids.length });
    if (outcome === "updated" && sessionId) { try { await processPosterEmails(sessionId,"shipment"); } catch { console.error("poster_email_worker_failed"); } }
    return new Response(null,{status:204,headers});
  } catch { console.error("prodigi_webhook_processing_failed"); return new Response("Retry later",{status:503,headers}); }
}
