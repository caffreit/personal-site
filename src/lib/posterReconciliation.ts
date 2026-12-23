import { neon } from "@neondatabase/serverless";
import { readProdigiOrder, orderKey } from "./prodigiOrders";
import { readV5Order } from "./prodigiV5";

// v5 metadata identifies v5 orders; v4 idempotency remains authoritative for legacy orders.
// Both APIs share the same order ID namespace; never accept an identity mismatch.
async function readVerifiedOrder(id: string, sessionId: string, readOrder = readProdigiOrder) {
  const matches = (snapshot: {merchantReference: unknown; idempotencyKey: unknown}) =>
    snapshot.merchantReference === sessionId && snapshot.idempotencyKey === orderKey(sessionId);
  if (process.env.PRODIGI_ENABLE_V5_SANDBOX === "true") {
    try {const snapshot=await readV5Order(id); if(matches(snapshot))return snapshot;} catch { /* legacy fallback */ }
  }
  try { const snapshot = await readOrder(id); if (matches(snapshot)) return snapshot; } catch { /* identity unavailable */ }
  throw new Error("Order identity mismatch or unavailable");
}

function database() {
  if (process.env.VERCEL_ENV !== "preview" || !process.env.DATABASE_URL) throw new Error("Sandbox only");
  return neon(process.env.DATABASE_URL);
}

// Invoke from a future authenticated worker, not a public endpoint.
export async function syncSubmittedOrders(readOrder = readProdigiOrder) {
  const sql = database();
  const rows = await sql`SELECT stripe_session_id, prodigi_order_id, status, updated_at::text AS updated_at FROM poster_orders
    WHERE prodigi_order_id IS NOT NULL AND status NOT IN ('completed','cancelled','failed')
    ORDER BY updated_at ASC LIMIT 3`;
  let updated = 0, errors = 0;
  for (const row of rows) {
    try {
      const snapshot = await readVerifiedOrder(row.prodigi_order_id,row.stripe_session_id,readOrder);
      const changed = await sql`UPDATE poster_orders SET status = ${snapshot.status}, tracking_url = COALESCE(${snapshot.trackingUrl}, tracking_url), updated_at = now()
        WHERE stripe_session_id = ${row.stripe_session_id} AND prodigi_order_id = ${row.prodigi_order_id}
        AND status = ${row.status} AND updated_at = ${row.updated_at}::timestamptz RETURNING stripe_session_id`;
      updated += changed.length;
    } catch {
      errors++;
      // Rotate failed lookups so one unavailable order cannot starve the queue.
      await sql`UPDATE poster_orders SET updated_at = now() WHERE stripe_session_id = ${row.stripe_session_id} AND status = ${row.status} AND prodigi_order_id = ${row.prodigi_order_id}`;
    }
  }
  return {updated,errors};
}

// Requires independent verification of the provider order and its original checkout.
// Not exposed via HTTP; do not attach a guessed or manually unverified order ID.
export async function attachVerifiedProviderOrder(sessionId: string, providerId: string) {
  if (!sessionId.startsWith("cs_test_") || !providerId) throw new Error("Invalid identifiers");
  const sql = database();
  const rows = await sql`UPDATE poster_orders SET prodigi_order_id = ${providerId}, status = 'submitted', updated_at = now()
    WHERE stripe_session_id = ${sessionId} AND prodigi_order_id IS NULL
    AND status IN ('submitting','needs_reconciliation') RETURNING stripe_session_id`;
  return rows.length === 1;
}

export async function syncProviderOrder(id: string) {
  const sql = database();
  const rows = await sql`SELECT stripe_session_id, status, updated_at::text AS updated_at FROM poster_orders
    WHERE prodigi_order_id = ${id} AND stripe_session_id LIKE 'cs_test_%' LIMIT 2`;
  if (rows.length === 0) return "ignored";
  if (rows.length !== 1) throw new Error("Ambiguous order");
  const row = rows[0];
  const snapshot = await readVerifiedOrder(id,row.stripe_session_id);
  const changed = await sql`UPDATE poster_orders SET status = ${snapshot.status}, tracking_url = COALESCE(${snapshot.trackingUrl}, tracking_url), updated_at = now()
    WHERE stripe_session_id = ${row.stripe_session_id} AND prodigi_order_id = ${id} AND status = ${row.status} AND updated_at = ${row.updated_at}::timestamptz RETURNING stripe_session_id`;
  if (!changed.length) throw new Error("Concurrent update; retry");
  return "updated";
}

 // Authenticated callbacks can carry distinct v4/v5 order IDs. Resolve only
 // one existing sandbox mapping, then fetch and verify the provider identity.
export async function syncProviderOrderCandidates(ids: string[]) {
  if(ids.length<1||ids.length>2||ids.some(id=>!/^ord_\d{1,30}$/.test(id)))throw new Error("Invalid candidates");
  const sql=database();
  const rows=await sql`SELECT prodigi_order_id,stripe_session_id FROM poster_orders
    WHERE prodigi_order_id IN (${ids[0]},${ids[1]??ids[0]}) AND left(stripe_session_id,8)='cs_test_' LIMIT 2`;
  if(!rows.length)return {outcome:"ignored",orderId:null,sessionId:undefined};
  if(rows.length!==1)throw new Error("Ambiguous callback order");
  const row=rows[0];
  const outcome=await syncProviderOrder(row.prodigi_order_id);
  return {outcome,orderId:row.prodigi_order_id,sessionId:row.stripe_session_id as string};
}
