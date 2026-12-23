import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";

// Disposable CI PostgreSQL only. All cs_live_ strings below are fabricated
// database fixtures, not Stripe sessions. No network request to a provider.
const url = "postgresql://poster:poster@127.0.0.1:5432/poster_test";
const args = [url,"-X","-v","ON_ERROR_STOP=1","-Atq"];
const sql = (query: string) => execFileSync("psql",[...args,"-c",query],{encoding:"utf8"}).trim();
const run = promisify(execFile);
const insert = (session: string, payment: string, variant="ring") => 
  "INSERT INTO poster_orders (stripe_session_id,stripe_payment_intent_id,poster_id,variant_id,customer_email,shipping_address,amount_paid,shipping_amount,currency) VALUES ('"+session+"','"+payment+"','transit-theogony','"+variant+"','fixture@example.test','{}',3168,1168,'eur')";
function rejected(query: string) {
  assert.throws(() => execFileSync("psql",[...args,"-c",query],{stdio:"pipe"}));
}
async function main() {
  execFileSync("psql",[...args,"-f","db/migrations/001_poster_orders.sql"],{stdio:"pipe"});
  sql(insert("cs_live_fixture","pi_fixture"));
  rejected(insert("cs_test_fixture","pi_test"));
  rejected(insert("cs_live_duplicate","pi_fixture"));
  rejected(insert("cs_live_wrong_variant","pi_other","left-to-right"));
  rejected("UPDATE poster_orders SET amount_paid=shipping_amount");
  rejected("UPDATE poster_orders SET status='unknown'");
  const claim = "UPDATE poster_orders SET status='submitting', updated_at=now() WHERE stripe_session_id='cs_live_fixture' AND status='paid' AND prodigi_order_id IS NULL RETURNING stripe_session_id";
  const results = await Promise.all(Array.from({length:12},()=>run("psql",[...args,"-c",claim])));
  assert.equal(results.filter(r=>r.stdout.trim()==="cs_live_fixture").length,1);
  // A crash after claiming must never cause automatic resubmission.
  assert.equal(sql(claim),"");
  assert.equal(sql("SELECT status FROM poster_orders"),"submitting");
  sql("UPDATE poster_orders SET prodigi_order_id='ord_123456789',status='submitted' WHERE stripe_session_id='cs_live_fixture' AND status='submitting' AND prodigi_order_id IS NULL");
  assert.equal(sql(claim),"");
  assert.equal(sql("SELECT status FROM poster_orders"),"submitted");
  // Same provider order cannot be attached to a second paid session.
  sql(insert("cs_live_second","pi_second"));
  rejected("UPDATE poster_orders SET prodigi_order_id='ord_123456789' WHERE stripe_session_id='cs_live_second'");
  const enqueue = "INSERT INTO poster_emails (stripe_session_id,kind,payload) VALUES ('cs_live_fixture','confirmation','{}') ON CONFLICT (stripe_session_id,kind) DO NOTHING RETURNING stripe_session_id";
  assert.equal(sql(enqueue),"cs_live_fixture");
  assert.equal(sql(enqueue),"");
  const emailClaim = "WITH next AS (SELECT stripe_session_id,kind FROM poster_emails WHERE status='pending' LIMIT 1 FOR UPDATE SKIP LOCKED) UPDATE poster_emails e SET status='sending' FROM next WHERE e.stripe_session_id=next.stripe_session_id AND e.kind=next.kind RETURNING e.stripe_session_id";
  const emails = await Promise.all(Array.from({length:12},()=>run("psql",[...args,"-c",emailClaim])));
  assert.equal(emails.filter(r=>r.stdout.trim()==="cs_live_fixture").length,1);
  assert.equal(sql(emailClaim),"");
  console.log("Production schema, unique payment/provider IDs, concurrent order and email claims passed");
}
main().catch(e=>{console.error(e);process.exitCode=1;});
