import { neon } from "@neondatabase/serverless";

function database() {
  if (process.env.VERCEL_ENV !== "preview" || !process.env.DATABASE_URL) {
    throw new Error("Sandbox email database unavailable");
  }
  return neon(process.env.DATABASE_URL);
}

// Derive pending notifications from durable orders rather than relying on
// successful execution of a second write inside either provider webhook.
export async function enqueuePosterEmails() {
  const sql = database();
  await sql`CREATE TABLE IF NOT EXISTS poster_emails (
    stripe_session_id text NOT NULL REFERENCES poster_orders(stripe_session_id),
    kind text NOT NULL CHECK (kind IN ('confirmation','shipment')),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','needs_review')),
    payload jsonb NOT NULL,
    provider_email_id text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (stripe_session_id, kind)
  )`;
  const rows = await sql`INSERT INTO poster_emails (stripe_session_id, kind, payload)
    SELECT stripe_session_id, kind,
      jsonb_build_object('recipient',customer_email,'posterId',poster_id,
        'variantId',variant_id,'amountPaid',amount_paid,'shippingAmount',shipping_amount,
        'currency',currency,'trackingUrl',tracking_url)
    FROM poster_orders
    CROSS JOIN (VALUES ('confirmation'),('shipment')) AS kinds(kind)
    WHERE left(stripe_session_id,8) = 'cs_test_'
      AND currency = 'eur'
      AND ((poster_id = 'greek-theogony' AND variant_id = 'translucent')
        OR (poster_id = 'transit-theogony' AND variant_id = 'ring'))
      AND (kind = 'confirmation' OR
        (status IN ('shipped','completed') AND tracking_url IS NOT NULL AND prodigi_order_id IS NOT NULL))
    ON CONFLICT (stripe_session_id, kind) DO NOTHING
    RETURNING stripe_session_id`;
  return rows.length;
}

// No caller or email transport is wired yet. Historical sandbox orders must
// not be automatically sent to their original recipients during testing.
