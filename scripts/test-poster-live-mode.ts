import assert from "node:assert/strict";
import { isLiveStripeKey, allowedPosterCountry, liveCheckoutReady, liveFulfilmentReady, liveProviderKey, liveWebhookReady, liveEmailReady, posterDatabaseUrl, sessionMatchesMode } from "../src/lib/posterMode";
import { buildV5Request, createProdigiV5Submit, sandboxV5Key, probeV5Sandbox } from "../src/lib/prodigiV5";
import { sendPosterEmail } from "../src/lib/posterEmailTransport";
import { createHash } from "node:crypto";

async function main(){
  // Entirely synthetic fixture; all provider requests intercepted.
  const e={VERCEL_ENV:"production",POSTER_LIVE_CONFIG_VERIFIED:"true",POSTER_ENABLE_LIVE_PROVIDER_READS:"true",
    POSTER_ENABLE_LIVE_WEBHOOK:"true",POSTER_ENABLE_LIVE_EMAILS:"true",PRODIGI_ENABLE_LIVE_FULFILMENT:"true",
    STRIPE_ENABLE_LIVE_PAYMENTS:"true",STRIPE_SECRET_KEY:"sk_live_fixture",NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY:"pk_live_fixture",
    STRIPE_WEBHOOK_SECRET:"whsec_"+"a".repeat(32),POSTER_WORKER_SECRET:"c".repeat(32),PRODIGI_WEBHOOK_SECRET:"b".repeat(32),POSTER_LIVE_DATABASE_URL:"postgresql://fixture/live",
    DATABASE_URL:"postgresql://fixture/sandbox",PRODIGI_LIVE_API_KEY:"fixture-live-key",RESEND_API_KEY:"fixture",
    POSTER_EMAIL_START_AT:"2026-01-01T00:00:00Z",POSTER_LIVE_TAX_MODE:"no_collection_confirmed",NEXT_PUBLIC_SITE_URL:"https://drdimg.com",
    POSTER_LIVE_COUNTRIES:"IE,GB,DE,FR,US,CA,AU",STRIPE_PRICE_GREEK_THEOGONY:"price_fixture1",STRIPE_PRICE_TRANSIT_THEOGONY_RING:"price_fixture2",
    PRODIGI_V5_ASSET_GREEK_THEOGONY:"fixture-asset1",PRODIGI_V5_ASSET_TRANSIT_THEOGONY:"fixture-asset2",
    PRODIGI_V5_HASH_GREEK_THEOGONY:"a".repeat(64),PRODIGI_V5_HASH_TRANSIT_THEOGONY:"b".repeat(64)};
  assert.ok(liveCheckoutReady(e));
  assert.ok(liveCheckoutReady({...e,STRIPE_SECRET_KEY:"rk_live_fixture"}));
  for(const key of ["rk_test_fixture","sk_test_fixture","pk_live_fixture","rk_live_","sk_live_",undefined]){
    assert.ok(!isLiveStripeKey(key));
    assert.ok(!liveCheckoutReady({...e,STRIPE_SECRET_KEY:key}));
  }
  for(const key of ["POSTER_LIVE_CONFIG_VERIFIED","STRIPE_ENABLE_LIVE_PAYMENTS","PRODIGI_ENABLE_LIVE_FULFILMENT","POSTER_ENABLE_LIVE_EMAILS","POSTER_ENABLE_LIVE_WEBHOOK","POSTER_LIVE_TAX_MODE","POSTER_LIVE_DATABASE_URL","PRODIGI_LIVE_API_KEY","PRODIGI_V5_HASH_GREEK_THEOGONY","POSTER_LIVE_COUNTRIES","STRIPE_WEBHOOK_SECRET"])assert.ok(!liveCheckoutReady({...e,[key]:undefined}),key);
  assert.ok(!liveCheckoutReady({...e,VERCEL_ENV:"preview"}));
  assert.ok(!liveCheckoutReady({...e,STRIPE_SECRET_KEY:"sk_test_fixture"}));
  assert.ok(!liveCheckoutReady({...e,PRODIGI_LIVE_API_KEY:"test_fixture"}));
  assert.ok(!liveCheckoutReady({...e,POSTER_LIVE_DATABASE_URL:e.DATABASE_URL}));
  assert.equal(posterDatabaseUrl({...e,VERCEL_ENV:"preview"}),e.DATABASE_URL);
  assert.equal(posterDatabaseUrl(e),e.POSTER_LIVE_DATABASE_URL);
  assert.equal(posterDatabaseUrl({...e,POSTER_LIVE_DATABASE_URL:undefined}),undefined);
  assert.equal(liveProviderKey({...e,VERCEL_ENV:"preview"}),undefined);
  assert.ok(liveFulfilmentReady({...e,STRIPE_ENABLE_LIVE_PAYMENTS:"false"}));
  assert.ok(liveWebhookReady({...e,STRIPE_ENABLE_LIVE_PAYMENTS:"false"}));
  assert.ok(liveEmailReady({...e,STRIPE_ENABLE_LIVE_PAYMENTS:"false"}));
  assert.ok(sessionMatchesMode("cs_live_fixture","live"));
  assert.ok(!sessionMatchesMode("cs_test_fixture","live"));
  assert.ok(!allowedPosterCountry("JP",e));
  assert.ok(!allowedPosterCountry("GB",{...e,POSTER_LIVE_COUNTRIES:"IE"}));
  Object.assign(process.env,e,{STRIPE_SECRET_KEY:"rk_live_fixture"});
  const {readConfiguredPosterPrice}=await import("../src/lib/stripePosterCheckout");
  let priceReads=0;
  const priceMock:typeof fetch=async(url,init)=>{
    priceReads++;
    assert.equal(String(url),"https://api.stripe.com/v1/prices/price_fixture1");
    assert.equal(new Headers(init?.headers).get("Authorization"),"Bearer rk_live_fixture");
    return Response.json({id:"price_fixture1",livemode:true,active:true,type:"one_time",currency:"eur",unit_amount:2000});
  };
  assert.deepEqual(await readConfiguredPosterPrice("greek-theogony","translucent",priceMock),{id:"price_fixture1",amount:2000,currency:"EUR"});
  assert.equal(priceReads,1);
  process.env.STRIPE_SECRET_KEY="rk_test_fixture";
  assert.equal(await readConfiguredPosterPrice("greek-theogony","translucent",priceMock),null);
  assert.equal(priceReads,1);
  process.env.STRIPE_SECRET_KEY="rk_live_fixture";
  assert.throws(sandboxV5Key);
  let calls=0;
  await assert.rejects(probeV5Sandbox(async()=>{calls++;throw Error("unexpected");}));
  assert.equal(calls,0);
  const order={stripe_session_id:"cs_live_fixture",poster_id:"greek-theogony",variant_id:"translucent",customer_email:"customer@example.test",shipping_address:{name:"Fixture",address:{line1:"Fixture",city:"Dublin",country:"IE",postal_code:"TEST"}}};
  assert.throws(()=>buildV5Request(order,"fixture-asset1"));
  assert.equal(buildV5Request(order,"fixture-asset1","live").merchantReference,order.stripe_session_id);
  const png=Buffer.alloc(24);Buffer.from("89504e470d0a1a0a","hex").copy(png);png.write("IHDR",12);png.writeUInt32BE(4962,16);png.writeUInt32BE(7017,20);
  process.env.PRODIGI_V5_HASH_GREEK_THEOGONY=createHash("sha256").update(png).digest("hex");
  let orders=0;
  const mock:typeof fetch=async(url,init)=>{
    const u=String(url);
    if(u==="https://fixture.blob.core.windows.net/art"){assert.equal(new Headers(init?.headers).get("X-API-Key"),null);return new Response(new Uint8Array(png));}
    assert.ok(u.startsWith("https://api.prodigi.com/v5/"));
    assert.equal(new Headers(init?.headers).get("X-API-Key"),"live_fixture-live-key");
    if(u.endsWith("/validate"))return Response.json({data:{valid:true,status:"valid",issues:[]}});
    if(u.endsWith("/assets/fixture-asset1"))return Response.json({data:{id:"fixture-asset1",status:"ready",mimeType:"image/png",url:"https://fixture.blob.core.windows.net/art"}});
    if(u.endsWith("/orders")){orders++;const b=JSON.parse(String(init?.body));return Response.json({data:{id:"123",merchantReference:b.merchantReference,metadata:b.metadata}});}
    throw Error("Unexpected request");
  };
  assert.deepEqual(await createProdigiV5Submit(mock)(order,order.stripe_session_id),{kind:"accepted",orderId:"ord_123"});
  assert.equal(orders,1);
  process.env.PRODIGI_V5_HASH_GREEK_THEOGONY="0".repeat(64);
  assert.deepEqual(await createProdigiV5Submit(mock)(order,order.stripe_session_id),{kind:"rejected"});
  assert.equal(orders,1);
  const editions = [
    {poster: "greek-theogony", variant: "outlines", key: "GREEK_THEOGONY_OUTLINES", asset: "outlines-artwork"},
    {poster: "transit-theogony", variant: "left-to-right", key: "TRANSIT_THEOGONY_LEFT_TO_RIGHT", asset: "left-to-right-artwork"},
  ];
  for (const edition of editions) {
    const variantOrder = {...order, poster_id: edition.poster, variant_id: edition.variant};
    process.env["PRODIGI_V5_ASSET_" + edition.key] = edition.asset;
    process.env["PRODIGI_V5_HASH_" + edition.key] = createHash("sha256").update(png).digest("hex");
    const requests: string[] = [];
    const submit = createProdigiV5Submit(async (url, init) => {
      const path = String(url);
      requests.push(path);
      if (path.endsWith("/assets/" + edition.asset)) {
        return Response.json({data:{id:edition.asset,status:"ready",mimeType:"image/png",url:"https://fixture.blob.core.windows.net/art"}});
      }
      if (path.endsWith("/orders")) {
        assert.equal(JSON.parse(String(init?.body)).items[0].assets[0].assetId, edition.asset);
      }
      return mock(url, init);
    });
    assert.equal((await submit(variantOrder, variantOrder.stripe_session_id)).kind, "accepted");
    assert.ok(requests.some(url => url.endsWith("/assets/" + edition.asset + "/validate")));
  }
  assert.equal(orders,3);
  process.env.PRODIGI_ENABLE_LIVE_FULFILMENT="false";
  await assert.rejects(createProdigiV5Submit(mock)(order,order.stripe_session_id));
  assert.equal(orders,3);
  const payload={recipient:"customer@example.test",posterId:"greek-theogony",variantId:"translucent",amountPaid:3168,shippingAmount:1168,currency:"eur"};
  const emailMock:typeof fetch=async(_u,init)=>{assert.deepEqual(JSON.parse(String(init?.body)).to,[payload.recipient]);return Response.json({id:"fixture-email"});};
  assert.equal(await sendPosterEmail("cs_live_fixture","confirmation",payload,emailMock),"fixture-email");
  await assert.rejects(sendPosterEmail("cs_test_fixture","confirmation",payload,emailMock));
  process.env.POSTER_ENABLE_LIVE_EMAILS="false";
  await assert.rejects(sendPosterEmail("cs_live_fixture","confirmation",payload,emailMock));
  console.log("Live configuration, mode isolation, verified artwork and email mock tests passed");
}
main().catch(e=>{console.error(e);process.exitCode=1;});
