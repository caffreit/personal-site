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
  // Authenticated diagnostics contain only booleans, fixed labels and HTTP status codes.
  // Never include provider response bodies, URLs, credentials or exception messages.
  const stripeKeyKind=process.env.STRIPE_SECRET_KEY?.startsWith("sk_live_")?"live_secret":
    process.env.STRIPE_SECRET_KEY?.startsWith("rk_live_")?"live_restricted":
    process.env.STRIPE_SECRET_KEY?"other":"missing";
  const results=await Promise.all(variants.map(async v=>{
    const stripeHttp:number[]=[];
    const prodigiHttp:number[]=[];
    const tracked=(statuses:number[]):typeof fetch=>async(input,init)=>{
      try{
        const response=await fetch(input,init);
        statuses.push(response.status);
        return response;
      }catch{
        statuses.push(0); // network failure, not an HTTP status
        throw new Error("Provider network failure");
      }
    };
    const configuredPrice=v.poster==="greek-theogony"?process.env.STRIPE_PRICE_GREEK_THEOGONY:process.env.STRIPE_PRICE_TRANSIT_THEOGONY_RING;
    const priceConfigured=/^price_[A-Za-z0-9_]+$/.test(configuredPrice??"");
    const assetConfigured=/^[A-Za-z0-9~_-]+$/.test(v.asset??"");
    const hashConfigured=/^[a-f0-9]{64}$/.test(v.sha??"");
    const price=await readConfiguredPosterPrice(v.poster,v.variant,tracked(stripeHttp));
    let validation=false;
    let artwork=false;
    try{
      if(v.asset&&v.sha&&assetConfigured&&hashConfigured){
        const request=tracked(prodigiHttp);
        validation=await validateManagedArtwork(v.asset,request,v.sha);
        if(validation)artwork=await verifyManagedArtworkBytes(v.asset,v.sha,request);
      }
    }catch{ /* fail closed; no sensitive provider payload in response */ }
    return {poster:v.poster,variant:v.variant,priceVerified:Boolean(price),priceCents:price?.amount??null,artworkVerified:artwork,
      diagnostics:{priceConfigured,stripeHttp,assetConfigured,hashConfigured,validation,prodigiHttp}};
  }));
  const ready=results.every(v=>v.priceVerified&&v.artworkVerified);
  return Response.json({ready,stripeKeyKind,results,ordersCreated:0},{status:ready?200:409,headers});
}
