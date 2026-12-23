import assert from "node:assert/strict";
import { buildPosterEmail, sendPosterEmail } from "../src/lib/posterEmailTransport";

async function main() {
  const p = {recipient:"customer@example.com",posterId:"greek-theogony",variantId:"translucent",amountPaid:3168,shippingAmount:1168,currency:"eur",trackingUrl:"https://example.com/track"};
  const to = "tester@example.com";
  const confirmation = buildPosterEmail("confirmation",p,to);
  assert.deepEqual(confirmation.template?.variables,{PRODUCT:"Greek Theogony — Translucent",PRICE:"€20.00",SHIPPING:"€11.68",TOTAL:"€31.68"});
  assert.deepEqual(confirmation.to,[to]);
  assert.equal(buildPosterEmail("shipment",p,to).template?.variables.TRACKING_URL,p.trackingUrl);
  assert.throws(()=>buildPosterEmail("shipment",{...p,trackingUrl:"javascript:alert(1)"},to));
  const untracked=buildPosterEmail("shipment",{...p,trackingUrl:null},to);
  assert.equal(untracked.template,undefined);
  assert.equal(untracked.subject,"Your poster is on its way!");
  assert.match(untracked.text??"",/Tracking information is not available/);
  assert.throws(()=>buildPosterEmail("confirmation",{...p,amountPaid:0},to));
  Object.assign(process.env,{VERCEL_ENV:"preview",POSTER_ENABLE_EMAILS:"true",RESEND_API_KEY:"mock",POSTER_EMAIL_TEST_RECIPIENT:to});
  const keys:string[]=[];
  const mock:typeof fetch = async (_url,init)=>{
    keys.push(new Headers(init?.headers).get("Idempotency-Key") ?? "");
    assert.deepEqual(JSON.parse(String(init?.body)).to,[to]);
    return Response.json({id:"mock-email"});
  };
  assert.equal(await sendPosterEmail("cs_test_abc","confirmation",p,mock),"mock-email");
  await sendPosterEmail("cs_test_abc","confirmation",p,mock);
  await sendPosterEmail("cs_test_abc","shipment",p,mock);
  assert.ok(keys[0]);
  assert.equal(keys[0],keys[1]);
  assert.notEqual(keys[0],keys[2]);
  await assert.rejects(sendPosterEmail("cs_live_abc","confirmation",p,mock));
  process.env.VERCEL_ENV="production";
  await assert.rejects(sendPosterEmail("cs_test_abc","confirmation",p,mock));
  assert.equal(keys.length,3);
  console.log("Poster email transport tests passed");
}
main().catch(e=>{console.error(e);process.exitCode=1;});
