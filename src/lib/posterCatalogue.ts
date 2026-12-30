type PosterListing = {
  title: string;
  priceKey: string;
  assetKey: string;
  hashKey: string;
};

const catalogue = {
  "greek-theogony": {
    translucent: {
      title: "Greek Theogony — Translucent",
      priceKey: "STRIPE_PRICE_GREEK_THEOGONY",
      assetKey: "PRODIGI_V5_ASSET_GREEK_THEOGONY",
      hashKey: "PRODIGI_V5_HASH_GREEK_THEOGONY",
    },
    outlines: {
      title: "Greek Theogony — Frameless Outlines",
      priceKey: "STRIPE_PRICE_GREEK_THEOGONY_OUTLINES",
      assetKey: "PRODIGI_V5_ASSET_GREEK_THEOGONY_OUTLINES",
      hashKey: "PRODIGI_V5_HASH_GREEK_THEOGONY_OUTLINES",
    },
  },
  "transit-theogony": {
    ring: {
      title: "Transit Theogony — Ring",
      priceKey: "STRIPE_PRICE_TRANSIT_THEOGONY_RING",
      assetKey: "PRODIGI_V5_ASSET_TRANSIT_THEOGONY",
      hashKey: "PRODIGI_V5_HASH_TRANSIT_THEOGONY",
    },
    "left-to-right": {
      title: "Transit Theogony — Left to Right",
      priceKey: "STRIPE_PRICE_TRANSIT_THEOGONY_LEFT_TO_RIGHT",
      assetKey: "PRODIGI_V5_ASSET_TRANSIT_THEOGONY_LEFT_TO_RIGHT",
      hashKey: "PRODIGI_V5_HASH_TRANSIT_THEOGONY_LEFT_TO_RIGHT",
    },
  },
} satisfies Record<string, Record<string, PosterListing>>;

export type PosterId = keyof typeof catalogue;
export const posterIds: PosterId[] = ["greek-theogony", "transit-theogony"];

export function isPosterId(value: unknown): value is PosterId {
  return value === "greek-theogony" || value === "transit-theogony";
}

export function posterListings(poster: PosterId): Record<string, PosterListing> {
  return catalogue[poster];
}

export function posterListing(poster: unknown, variant: unknown): PosterListing | undefined {
  if (!isPosterId(poster) || typeof variant !== "string") return undefined;
  const listings = posterListings(poster);
  return Object.prototype.hasOwnProperty.call(listings, variant) ? listings[variant] : undefined;
}

export function isAdditionalPosterVariant(variant: string) {
  return variant === "outlines" || variant === "left-to-right";
}
