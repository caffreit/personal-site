import { liveEmailReady, modeForDeployment, sessionMatchesMode } from "./posterMode";
import { createHash } from "node:crypto";

type Payload = { recipient: string; posterId: string; variantId: string; amountPaid: number; shippingAmount: number; currency: string; trackingUrl?: string | null };
export type EmailKind = "confirmation" | "shipment";
export function buildPosterEmail(kind: EmailKind, p: Payload, recipient: string) {
  const product = p.posterId === "greek-theogony" && p.variantId === "translucent" ? "Greek Theogony — Translucent" :
    p.posterId === "transit-theogony" && p.variantId === "ring" ? "Transit Theogony — Ring" : null;
  if (!product || p.currency !== "eur" || !Number.isSafeInteger(p.amountPaid) || !Number.isSafeInteger(p.shippingAmount) || p.shippingAmount < 0 || p.amountPaid <= p.shippingAmount) throw new Error("Invalid order");
  const money = (c: number) => new Intl.NumberFormat("en-IE",{style:"currency",currency:"EUR"}).format(c/100);
  let variables: Record<string,string>;
  if (kind === "confirmation") {
    variables = { PRODUCT: product, PRICE: money(p.amountPaid-p.shippingAmount), SHIPPING: money(p.shippingAmount), TOTAL: money(p.amountPaid) };
  } else {
    if(p.trackingUrl===null||p.trackingUrl===undefined||p.trackingUrl===""){
      // Standard delivery may be untracked. Send a truthful notification rather
      // than suppressing it or inserting a fabricated tracking link.
      return {from:"DRDIMG <orders@mail.drdimg.com>",to:[recipient],subject:"Your poster is on its way!",
        text:"Your order of "+product+" has been dispatched. Tracking information is not available for this shipment.\n\nI hope you enjoy your poster!\nDRDIMG\nhttps://drdimg.com"};
    }
    const url = new URL(p.trackingUrl);
    if (url.protocol !== "https:" || url.username || url.password) throw new Error("Invalid tracking URL");
    variables = { PRODUCT: product, TRACKING_URL: url.href };
  }
  return {from:"DRDIMG <orders@mail.drdimg.com>",to:[recipient],template:{id:kind === "confirmation" ? "20b92fd5-a2c3-4146-a0b8-33f04254da4d" : "02961679-9f2c-4ba2-a1ac-be796913ffba",variables}};
}
export async function sendPosterEmail(sessionId: string, kind: EmailKind, payload: Payload, request: typeof fetch = fetch) {
  const key = process.env.RESEND_API_KEY;
  const mode=modeForDeployment();
  const recipient=mode==="live"?payload.recipient:process.env.POSTER_EMAIL_TEST_RECIPIENT;
  const enabled=mode==="live"?liveEmailReady():mode==="sandbox"&&process.env.POSTER_ENABLE_EMAILS==="true";
  if(!enabled||!key||!recipient||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)||!sessionMatchesMode(sessionId,mode))throw new Error("Poster email disabled or mode mismatch");
  const body = buildPosterEmail(kind,payload,recipient);
  const idempotencyKey = createHash("sha256").update("poster-email:"+sessionId+":"+kind).digest("hex");
  const response = await request("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json","Idempotency-Key":idempotencyKey},body:JSON.stringify(body),signal:AbortSignal.timeout(10000),cache:"no-store"});
  if (!response.ok) throw new Error("Resend request failed: "+response.status);
  const result = await response.json();
  if (typeof result.id !== "string" || !result.id) throw new Error("Missing email ID");
  return result.id as string;
}
