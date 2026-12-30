import { liveEmailReady, modeForDeployment, posterDatabaseUrl } from "./posterMode";
import { posterIds, posterListings } from "./posterCatalogue";
import { neon } from "@neondatabase/serverless";
import { sendPosterEmail, type EmailKind } from "./posterEmailTransport";

const posterPairs = posterIds.flatMap((poster) =>
  Object.keys(posterListings(poster)).map((variant) => poster + "/" + variant),
);

function database() {
  const url=posterDatabaseUrl();
  if(!url)throw new Error("Email database unavailable");
  return neon(url);
}

// Derive pending notifications from durable orders rather than relying on
// successful execution of a second write inside either provider webhook.
export async function enqueuePosterEmails(sessionId?: string, onlyKind?: EmailKind) {
  const cutoff = process.env.POSTER_EMAIL_START_AT;
  if (!cutoff || !Number.isFinite(Date.parse(cutoff))) throw new Error("Email start time required");
  const sql = database();
  if(modeForDeployment()==="sandbox")await sql`CREATE TABLE IF NOT EXISTS poster_emails (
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
    WHERE left(stripe_session_id,8) = ${modeForDeployment()==="live"?"cs_live_":"cs_test_"}
      AND created_at >= ${cutoff}::timestamptz
      AND (${sessionId ?? null}::text IS NULL OR stripe_session_id = ${sessionId ?? null})
      AND (${onlyKind ?? null}::text IS NULL OR kind = ${onlyKind ?? null})
      AND currency = 'eur'
      AND (poster_id || '/' || variant_id) = ANY(${posterPairs}::text[])
      AND (kind = 'confirmation' OR
        (status IN ('shipped','completed') AND prodigi_order_id IS NOT NULL))
    ON CONFLICT (stripe_session_id, kind) DO NOTHING
    RETURNING stripe_session_id`;
  return rows.length;
}

// Historical sandbox orders must not be sent to original recipients during testing.

export async function processPosterEmails(sessionId?: string, onlyKind?: EmailKind) {
  const sandbox=modeForDeployment()==="sandbox"&&process.env.POSTER_ENABLE_EMAILS==="true"&&Boolean(process.env.POSTER_EMAIL_TEST_RECIPIENT&&process.env.RESEND_API_KEY);
  if(!sandbox&&!liveEmailReady())return {sent:0,review:0};
  await enqueuePosterEmails(sessionId, onlyKind);
  const sql = database();
  const rows = await sql`WITH next AS (
    SELECT stripe_session_id, kind FROM poster_emails WHERE status = 'pending'
      AND left(stripe_session_id,8)=${modeForDeployment()==="live"?"cs_live_":"cs_test_"}
      AND (${sessionId ?? null}::text IS NULL OR stripe_session_id = ${sessionId ?? null})
      AND (${onlyKind ?? null}::text IS NULL OR kind = ${onlyKind ?? null})
    ORDER BY created_at LIMIT 3 FOR UPDATE SKIP LOCKED
  ) UPDATE poster_emails e SET status = 'sending', updated_at = now()
    FROM next WHERE e.stripe_session_id = next.stripe_session_id AND e.kind = next.kind
    RETURNING e.stripe_session_id,e.kind,e.payload`;
  let sent = 0, review = 0;
  for (const row of rows) {
    try {
      const id = await sendPosterEmail(row.stripe_session_id, row.kind as EmailKind, row.payload);
      await sql`UPDATE poster_emails SET status='sent', provider_email_id=${id}, updated_at=now()
        WHERE stripe_session_id=${row.stripe_session_id} AND kind=${row.kind} AND status='sending'`;
      sent++;
    } catch {
      await sql`UPDATE poster_emails SET status='needs_review', updated_at=now()
        WHERE stripe_session_id=${row.stripe_session_id} AND kind=${row.kind} AND status='sending'`;
      review++;
    }
  }
  return {sent,review};
}
