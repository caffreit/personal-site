import type { PaidPosterSession } from "./posterOrders";
// Temporary, fail-closed allowlist for a single preview checkout test.
// Do not automatically fulfil historical or unrelated sandbox purchases.
export function isAuthorizedSandboxPosterTest(session: PaidPosterSession, env: Record<string,string|undefined>=process.env) {
  const cutoff=Date.parse(env.PRODIGI_SANDBOX_TEST_START_AT??"");
  const email=env.POSTER_EMAIL_TEST_RECIPIENT?.trim().toLowerCase();
  return env.VERCEL_ENV==="preview" && env.PRODIGI_ENABLE_V5_SANDBOX==="true" &&
    env.PRODIGI_ENABLE_FULFILMENT==="true" && env.PRODIGI_API_KEY?.startsWith("test_")===true &&
    env.STRIPE_SECRET_KEY?.startsWith("sk_test_")===true &&
    session.id?.startsWith("cs_test_")===true && session.payment_status==="paid" &&
    session.metadata?.poster_id===env.PRODIGI_SANDBOX_TEST_POSTER &&
    session.metadata?.variant_id===env.PRODIGI_SANDBOX_TEST_VARIANT &&
    Boolean(email) && session.customer_details?.email?.trim().toLowerCase()===email &&
    Number.isFinite(cutoff) && Number.isSafeInteger(session.created) && (session.created??0)*1000>=cutoff;
}
