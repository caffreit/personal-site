import { liveFulfilmentReady, modeForDeployment, sessionMatchesMode } from "@/lib/posterMode";
import { createHash, timingSafeEqual } from "node:crypto";
import { fulfilPaidPoster } from "@/lib/posterFulfilment";
import { createProdigiV5Submit } from "@/lib/prodigiV5";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const hash = (value: string) => createHash("sha256").update(value).digest();

export async function POST(request: Request) {
  const secret = process.env.POSTER_WORKER_SECRET;
  const headers = {"Cache-Control":"no-store"};
  if (!(liveFulfilmentReady()||(process.env.VERCEL_ENV==="preview"&&process.env.PRODIGI_ENABLE_FULFILMENT==="true"&&process.env.PRODIGI_ENABLE_V5_SANDBOX==="true")) || !secret || secret.length < 32)
    return new Response("Not available",{status:404,headers});
  if (!timingSafeEqual(hash(request.headers.get("authorization") ?? ""),hash("Bearer "+secret)))
    return new Response("Unauthorized",{status:401,headers});
  try {
    const body = await request.json();
    if (!sessionMatchesMode(body?.sessionId,modeForDeployment()) || body.sessionId.length > 100)
      return new Response("Invalid session",{status:400,headers});
    // Only the existing atomic paid-order claim can initiate provider submission.
    const outcome = await fulfilPaidPoster(body.sessionId,createProdigiV5Submit());
    return Response.json({outcome},{headers});
  } catch {
    return new Response("Submission needs review",{status:503,headers});
  }
}
