import { posterListing } from "./posterCatalogue";

// Server-only environment boundary. No provider keys are returned to clients.
type Env = Record<string,string|undefined>;
export type PosterMode = "sandbox" | "live";
export const POSTER_COUNTRIES = ["IE","GB","DE","FR","US","CA","AU"] as const;
const envDefault=()=>process.env;
const flag=(e:Env,k:string)=>e[k]==="true";
const present=(v:string|undefined)=>typeof v==="string"&&v.trim().length>0;
const longSecret=(v:string|undefined)=>typeof v==="string"&&v.length>=32;
export const supportedPoster = (poster: unknown, variant: unknown) => Boolean(posterListing(poster, variant));
export function modeForDeployment(e:Env=envDefault()):PosterMode|null {
  if(e.VERCEL_ENV==="preview")return "sandbox";
  if(e.VERCEL_ENV==="production")return "live";
  return null;
}
export function sessionMatchesMode(id:unknown,mode:PosterMode|null):id is string {
  return typeof id==="string" && mode!==null && (mode==="sandbox"?/^cs_test_[A-Za-z0-9_]+$/:/^cs_live_[A-Za-z0-9_]+$/).test(id);
}
export function liveProviderKey(e:Env=envDefault()){
  // Exactly the dashboard's unprefixed live v4 key, stored separately from sandbox.
  const key=e.PRODIGI_LIVE_API_KEY;
  if(e.VERCEL_ENV!=="production" || !present(key) || /^(test_|sandbox_|live_)/i.test(key??"") ||
      !(flag(e,"POSTER_ENABLE_LIVE_PROVIDER_READS")||flag(e,"POSTER_LIVE_CONFIG_VERIFIED")))return undefined;
  return key;
}
export function posterDatabaseUrl(e:Env=envDefault()){
  if(e.VERCEL_ENV==="preview")return e.DATABASE_URL;
  // Never fall back to the preview database in production.
  if(e.VERCEL_ENV==="production"&&flag(e,"POSTER_LIVE_CONFIG_VERIFIED")&&present(e.POSTER_LIVE_DATABASE_URL)&&e.POSTER_LIVE_DATABASE_URL!==e.DATABASE_URL)return e.POSTER_LIVE_DATABASE_URL;
  return undefined;
}
// Restricted server-side Stripe keys are supported without relaxing the live/test boundary.
export function isLiveStripeKey(value:unknown):value is string {
  return typeof value==="string" && /^(?:sk|rk)_live_[A-Za-z0-9_]+$/.test(value);
}
export function liveFulfilmentReady(e:Env=envDefault()){
  return e.VERCEL_ENV==="production" && flag(e,"POSTER_LIVE_CONFIG_VERIFIED") && flag(e,"PRODIGI_ENABLE_LIVE_FULFILMENT") &&
    Boolean(liveProviderKey(e)&&posterDatabaseUrl(e)) && isLiveStripeKey(e.STRIPE_SECRET_KEY);
}
export function liveWebhookReady(e:Env=envDefault()){
  return e.VERCEL_ENV==="production"&&flag(e,"POSTER_LIVE_CONFIG_VERIFIED")&&flag(e,"POSTER_ENABLE_LIVE_WEBHOOK")&&
    Boolean(liveProviderKey(e)&&posterDatabaseUrl(e))&&longSecret(e.PRODIGI_WEBHOOK_SECRET);
}
export function liveEmailReady(e:Env=envDefault()){
  return e.VERCEL_ENV==="production"&&flag(e,"POSTER_LIVE_CONFIG_VERIFIED")&&flag(e,"POSTER_ENABLE_LIVE_EMAILS")&&
    Boolean(posterDatabaseUrl(e)&&present(e.RESEND_API_KEY))&&Number.isFinite(Date.parse(e.POSTER_EMAIL_START_AT??""));
}
export function allowedPosterCountry(country:unknown,e:Env=envDefault()){
  if(typeof country!=="string"||!POSTER_COUNTRIES.some(c=>c===country))return false;
  return e.VERCEL_ENV==="preview" || (e.VERCEL_ENV==="production"&&(e.POSTER_LIVE_COUNTRIES??"").split(",").map(c=>c.trim()).includes(country));
}
export function liveCheckoutReady(e:Env=envDefault()){
  // A separate tax decision is required; do not infer exemption from missing registrations.
  // This version supports only a confirmed no-collection configuration. Tax-inclusive or
  // automatic-tax checkout needs separate receipt/accounting changes before enablement.
  return flag(e,"STRIPE_ENABLE_LIVE_PAYMENTS")&&liveFulfilmentReady(e)&&liveWebhookReady(e)&&liveEmailReady(e)&&
    e.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.startsWith("pk_live_")===true&&longSecret(e.STRIPE_WEBHOOK_SECRET)&&longSecret(e.POSTER_WORKER_SECRET)&&
    e.POSTER_LIVE_TAX_MODE==="no_collection_confirmed"&&e.NEXT_PUBLIC_SITE_URL==="https://drdimg.com"&&
    POSTER_COUNTRIES.some(c=>allowedPosterCountry(c,e))&&
    [e.STRIPE_PRICE_GREEK_THEOGONY,e.STRIPE_PRICE_TRANSIT_THEOGONY_RING].every(v=>/^price_[A-Za-z0-9_]+$/.test(v??""))&&
    [e.PRODIGI_V5_ASSET_GREEK_THEOGONY,e.PRODIGI_V5_ASSET_TRANSIT_THEOGONY].every(v=>/^[A-Za-z0-9~_-]+$/.test(v??""))&&
    [e.PRODIGI_V5_HASH_GREEK_THEOGONY,e.PRODIGI_V5_HASH_TRANSIT_THEOGONY].every(v=>/^[a-f0-9]{64}$/.test(v??""));
}
