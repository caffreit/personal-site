import { createHash, timingSafeEqual } from "node:crypto";
import { liveProviderKey } from "@/lib/posterMode";
import { readConfiguredPosterPrice } from "@/lib/stripePosterCheckout";
import { validateManagedArtwork, verifyManagedArtworkBytes } from "@/lib/prodigiV5";

export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=120;
const hash=(v:string)=>createHash("sha256").update(v).digest();
export async function POST(request:Request){
  const headers={"Cache-Control":"no-store"};
  const secret=process.env.POSTER_WORKER_SECRET;
  if(process.env.VERCEL_ENV!=="production"||process.env.POSTER_ENABLE_LIVE_PROVIDER_READS!=="true"||!liveProviderKey()||!secret||secret.length<32)
    return new Response("Not available",{status:404,headers});
  if(!timingSafeEqual(hash(request.headers.get("authorization")??""),hash("Bearer "+secret)))return new Response("Unauthorized",{status:401,headers});
  const variants=[
    {poster:"greek-theogony",variant:"translucent",asset:process.env.PRODIGI_V5_ASSET_GREEK_THEOGONY,sha:process.env.PRODIGI_V5_HASH_GREEK_THEOGONY},
    {poster:"transit-theogony",variant:"ring",asset:process.env.PRODIGI_V5_ASSET_TRANSIT_THEOGONY,sha:process.env.PRODIGI_V5_HASH_TRANSIT_THEOGONY}
  ] as const;
  const results=await Promise.all(variants.map(async v=>{
    const price=await readConfiguredPosterPrice(v.poster,v.variant);
    let artwork=false;
    try{
      if(v.asset&&v.sha)artwork=await validateManagedArtwork(v.asset,fetch,v.sha)&&await verifyManagedArtworkBytes(v.asset,v.sha);
    }catch{ /* fail closed; no sensitive provider payload in response */ }
    return {poster:v.poster,variant:v.variant,priceVerified:Boolean(price),priceCents:price?.amount??null,artworkVerified:artwork};
  }));
  const ready=results.every(v=>v.priceVerified&&v.artworkVerified);
  return Response.json({ready,results,ordersCreated:0},{status:ready?200:409,headers});
}
