import { isLiveStripeKey, liveCheckoutReady } from './posterMode';
import { isAdditionalPosterVariant, posterListing, posterListings, type PosterId } from "./posterCatalogue";
export { isPosterId, type PosterId } from "./posterCatalogue";
export type PosterPrice = { amount: number; currency: string };

export const STRIPE_API_VERSION = "2026-11-18.endive";

// Default to sandbox; live payments require an explicit go-live switch.
export function stripeKeysReady(): boolean {
  const secret = process.env.STRIPE_SECRET_KEY ?? "";
  const publishable = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "";
  return (process.env.VERCEL_ENV === "preview" && secret.startsWith("sk_test_") && publishable.startsWith("pk_test_")) || liveCheckoutReady();
}


export async function getPosterPrice(
  posterId: PosterId,
  variantId: string,
): Promise<(PosterPrice & { id: string }) | null> {
  if (!stripeKeysReady()) return null;
  if (isAdditionalPosterVariant(variantId)) {
    const listing = posterListing(posterId, variantId);
    if (!listing || process.env.POSTER_ENABLE_ADDITIONAL_VARIANTS !== "true" ||
        !/^[A-Za-z0-9~_-]+$/.test(process.env[listing.assetKey] ?? "") ||
        !/^[a-f0-9]{64}$/.test(process.env[listing.hashKey] ?? "")) return null;
  }
  return readConfiguredPosterPrice(posterId,variantId);
}

// Read-only live preflight, independent of the public checkout switch.
export async function readConfiguredPosterPrice(posterId:PosterId,variantId:string,request:typeof fetch=fetch):Promise<(PosterPrice&{id:string})|null>{
  const listing = posterListing(posterId, variantId);
  const priceId = listing && process.env[listing.priceKey];
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!priceId || !/^price_[A-Za-z0-9_]+$/.test(priceId) || !(process.env.VERCEL_ENV==="preview"&&secret?.startsWith("sk_test_") || process.env.VERCEL_ENV==="production"&&process.env.POSTER_ENABLE_LIVE_PROVIDER_READS==="true"&&isLiveStripeKey(secret) || liveCheckoutReady())) return null;

  try {
    const response = await request(
      "https://api.stripe.com/v1/prices/" + encodeURIComponent(priceId),
      {
        headers: {
          Authorization: "Bearer " + secret,
          "Stripe-Version": STRIPE_API_VERSION,
        },
        cache: "no-store",
      },
    );
    if (!response.ok) {
      console.error("Unable to load configured Stripe poster price:", response.status);
      return null;
    }
    const price = (await response.json()) as {
      id?: string;
      active?: boolean;
      currency?: string;
      unit_amount?: number | null;
      type?: string;
      livemode?: boolean;
    };
    if (
      price.id !== priceId ||
      (process.env.VERCEL_ENV==="production"&&price.livemode!==true) ||
      price.active !== true ||
      price.type !== "one_time" ||
      price.currency !== "eur" ||
      !Number.isSafeInteger(price.unit_amount) ||
      (price.unit_amount ?? 0) <= 0
    ) return null;
    return { id: priceId, amount: price.unit_amount as number, currency: "EUR" };
  } catch (error) {
    console.error("Stripe price lookup failed:", error);
    return null;
  }
}

export async function getPosterPrices(posterId: PosterId): Promise<Record<string, PosterPrice>> {
  const entries = await Promise.all(
    Object.keys(posterListings(posterId)).map(async (variantId) => ({
      variantId,
      price: await getPosterPrice(posterId, variantId),
    })),
  );
  return Object.fromEntries(
    entries
      .filter(({ price }) => price !== null)
      .map(({ variantId, price }) => [variantId, { amount: price!.amount, currency: price!.currency }]),
  );
}
