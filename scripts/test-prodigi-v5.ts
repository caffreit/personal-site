import { isAuthorizedSandboxPosterTest } from "../src/lib/posterSandboxTest";
import { prodigiCallbackOrderId, prodigiCallbackOrderIds, parseProdigiCallback } from "../src/lib/prodigiCallback";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { buildV5Request, createProdigiV5Submit, createSandboxSmokeDraft, getManagedArtwork, ingestManagedArtwork, probeV5Sandbox,
  readV5Order, sandboxV5Key, uploadManagedArtwork, validateManagedArtwork } from "../src/lib/prodigiV5";
import { orderKey } from "../src/lib/prodigiOrders";

async function main() {
  const testEnv={VERCEL_ENV:"preview",PRODIGI_ENABLE_V5_SANDBOX:"true",PRODIGI_ENABLE_FULFILMENT:"true",
    PRODIGI_API_KEY:"test_mock",STRIPE_SECRET_KEY:"sk_test_mock",POSTER_EMAIL_TEST_RECIPIENT:"test@example.com",
    PRODIGI_SANDBOX_TEST_POSTER:"transit-theogony",PRODIGI_SANDBOX_TEST_VARIANT:"ring",PRODIGI_SANDBOX_TEST_START_AT:"2026-01-01T00:00:00Z"};
  const checkout={id:"cs_test_mock",payment_status:"paid",created:Date.parse("2026-01-01T00:01:00Z")/1000,
    customer_details:{email:"test@example.com"},metadata:{poster_id:"transit-theogony",variant_id:"ring"}};
  assert.equal(isAuthorizedSandboxPosterTest(checkout,testEnv),true);
  assert.equal(isAuthorizedSandboxPosterTest({...checkout,created:1},testEnv),false);
  assert.equal(isAuthorizedSandboxPosterTest({...checkout,customer_details:{email:"other@example.com"}},testEnv),false);
  assert.equal(isAuthorizedSandboxPosterTest({...checkout,metadata:{poster_id:"greek-theogony",variant_id:"translucent"}},testEnv),false);
  assert.equal(isAuthorizedSandboxPosterTest(checkout,{...testEnv,VERCEL_ENV:"production"}),false);
  assert.equal(isAuthorizedSandboxPosterTest(checkout,{...testEnv,PRODIGI_SANDBOX_TEST_START_AT:undefined}),false);
  assert.equal(isAuthorizedSandboxPosterTest(checkout,{...testEnv,STRIPE_SECRET_KEY:"sk_live_mock"}),false);
  const event={specversion:"1.0",type:"com.prodigi.order.status.stage.changed#InProgress",data:{order:{id:"ord_123456"}}};
  assert.equal(prodigiCallbackOrderId(event),"ord_123456");
  assert.equal(prodigiCallbackOrderId({...event,subject:"ord_123456"}),"ord_123456");
  assert.equal(prodigiCallbackOrderId({...event,subject:"ord_123457"}),null);
  assert.deepEqual(prodigiCallbackOrderIds({...event,subject:"ord_123457"}),["ord_123456","ord_123457"]);
  assert.deepEqual(prodigiCallbackOrderIds({...event,subject:"bad"}),[]);
  assert.equal(prodigiCallbackOrderId({...event,data:{id:"ord_123456"}}),"ord_123456");
  assert.equal(prodigiCallbackOrderId({...event,data:{order:{id:"ord_123456"},id:"ord_999"}}),null);
  assert.equal(prodigiCallbackOrderId({...event,data:{order:{id:123456}}}),null);
  assert.equal(prodigiCallbackOrderId({...event,data:{order:{id:"123456"}}}),"ord_123456");
  assert.equal(prodigiCallbackOrderId(parseProdigiCallback('{"specversion":"1.0","type":"com.prodigi.order.status.stage.changed","data":{"order":{"id":76710844260979712}}}')),"ord_76710844260979712");
  assert.equal(prodigiCallbackOrderId({...event,type:"other"}),null);
  Object.assign(process.env,{VERCEL_ENV:"preview",PRODIGI_API_KEY:"test_mock",
    PRODIGI_ENABLE_FULFILMENT:"true",PRODIGI_ENABLE_V5_SANDBOX:"true",PRODIGI_ENABLE_ARTWORK_WRITES:"true",
    PRODIGI_V5_ASSET_GREEK_THEOGONY:"asset-greek",PRODIGI_V5_ASSET_TRANSIT_THEOGONY:"asset-transit"});
  const order={stripe_session_id:"cs_test_mock",poster_id:"greek-theogony",variant_id:"translucent",
    customer_email:"test@example.com",shipping_address:{name:"Test",address:{line1:"1 Test Road",city:"Dublin",country:"IE",postal_code:"TEST"}}};
  const key=orderKey(order.stripe_session_id);
  const id="69117184988155392"; // exceeds JS safe integer
  const valid={data:{valid:true,status:"valid",issues:[]}};
  const created={data:{id,merchantReference:order.stripe_session_id,metadata:{posterOrderKey:key},status:"pending_submission"}};
  const body=buildV5Request(order,"asset-greek");
  assert.deepEqual(body.items,[{sku:"GLOBAL-FAP-A2",quantity:1,sizing:"fillPrintArea",assets:[{printArea:"default",assetId:"asset-greek"}]}]);
  assert.equal(body.shippingMethod,"standard");
  assert.throws(()=>buildV5Request({...order,stripe_session_id:"cs_live_mock"},"asset-greek"));
  assert.throws(()=>buildV5Request({...order,variant_id:"unknown"},"asset-greek"));
  assert.throws(()=>buildV5Request(order,"https://bad.example"));
  let submissions=0;
  const mock:typeof fetch=async (url,init)=>{
    assert.equal(new Headers(init?.headers).get("X-API-Key"),"sandbox_test_mock");
    assert.equal(init?.redirect,"error");
    if (String(url).endsWith("/validate")) {
      assert.equal(url,"https://api.prodigi.com/v5/assets/asset-greek/validate");
      assert.deepEqual(JSON.parse(String(init?.body)),{catalogueVariantId:"GLOBAL-FAP-A2",printArea:"default"});
      return Response.json(valid);
    }
    assert.equal(url,"https://api.prodigi.com/v5/orders");
    assert.equal(new Headers(init?.headers).get("Idempotency-Key"),key);
    assert.deepEqual(JSON.parse(String(init?.body)),JSON.parse(JSON.stringify(body)));
    submissions++;
    return Response.json(created,{status:202});
  };
  assert.deepEqual(await createProdigiV5Submit(mock)(order,order.stripe_session_id),{kind:"accepted",orderId:"ord_"+id});
  assert.equal(submissions,1);
  let createCalls=0,readCalls=0;
  assert.deepEqual(await createProdigiV5Submit(async(url)=>{
    if(String(url).endsWith("/validate"))return Response.json(valid);
    if(String(url).endsWith("/orders")){createCalls++;return Response.json({data:{id,merchantReference:order.stripe_session_id,status:"pending_submission"}},{status:202});}
    if(String(url).endsWith("/orders/"+id)){readCalls++;return Response.json(created);}
    throw new Error("Unexpected request");
  })(order,order.stripe_session_id),{kind:"accepted",orderId:"ord_"+id});
  assert.equal(createCalls,1);assert.equal(readCalls,1);
  for(const payload of [{data:{valid:false,status:"invalid",issues:[]}},{data:{valid:true,status:"valid",issues:[{severity:"warning"}]}},{data:{valid:true,status:"valid"}},{data:{valid:true,status:"unknown",issues:[]}}]){
    assert.deepEqual(await createProdigiV5Submit(async(url)=>{
      assert(String(url).endsWith("/validate"));return Response.json(payload);
    })(order,order.stripe_session_id),{kind:"rejected"});
  }
  for(const status of [429,503,401]){
    assert.deepEqual(await createProdigiV5Submit(async(url)=>String(url).endsWith("/validate")?Response.json(valid):new Response(null,{status}))(order,order.stripe_session_id),{kind:"uncertain"});
  }
  assert.deepEqual(await createProdigiV5Submit(async(url)=>String(url).endsWith("/validate")?Response.json(valid):new Response(null,{status:400}))(order,order.stripe_session_id),{kind:"rejected"});
  assert.deepEqual(await createProdigiV5Submit(async(url)=>String(url).endsWith("/validate")?Response.json(valid):Response.json({data:{...created.data,id:Number(id)}}))(order,order.stripe_session_id),{kind:"uncertain"});
  assert.deepEqual(await createProdigiV5Submit(async(url)=>String(url).endsWith("/validate")?Response.json(valid):Response.json({data:{...created.data,merchantReference:"other"}}))(order,order.stripe_session_id),{kind:"uncertain"});
  const snapshot=await readV5Order("ord_"+id,async(url)=>{
    assert.equal(url,"https://api.prodigi.com/v5/orders/"+id);
    return Response.json({data:{...created.data,status:"shipped",shipments:[{trackingUrl:"javascript:alert(1)"},{trackingUrl:"https://example.com/track"}]}});
  });
  assert.deepEqual(snapshot,{status:"shipped",trackingUrl:"https://example.com/track",merchantReference:order.stripe_session_id,idempotencyKey:key});
  await assert.rejects(readV5Order("ord_"+id,async()=>Response.json({data:{...created.data,status:"unrecognized"}})));
  assert.equal((await readV5Order("ord_"+id,async()=>Response.json({data:{...created.data,status:"shipped",shipments:[{tracking:{url:"https://example.com/nested"}}]}}))).trackingUrl,"https://example.com/nested");
  assert.deepEqual(await probeV5Sandbox(async()=>Response.json({data:[]})),{authenticated:true,httpStatus:200});
  assert.deepEqual(await probeV5Sandbox(async()=>new Response(null,{status:401})),{authenticated:false,httpStatus:401});
  assert.equal((await getManagedArtwork("asset-greek",async()=>Response.json({data:{id:"asset-greek"}}))).id,"asset-greek");
  assert.equal(await validateManagedArtwork("asset-greek",async()=>Response.json(valid)),true);
  assert.equal(await ingestManagedArtwork("https://example.com/art.png","Artwork",async(url,init)=>{
    assert.equal(url,"https://api.prodigi.com/v5/assets:ingest");
    assert.deepEqual(JSON.parse(String(init?.body)),{url:"https://example.com/art.png",name:"Artwork"});
    return Response.json({data:{id:"asset-greek"}},{status:201});
  }),"asset-greek");
  const file=new Blob(["test"],{type:"image/png"});
  assert.equal(await uploadManagedArtwork(file,"art.png",async(url,init)=>{
    if (init?.method==="POST"){
      assert.equal(url,"https://api.prodigi.com/v5/assets");
      assert.deepEqual(JSON.parse(String(init?.body)),{filename:"art.png",mimeType:"image/png",sizeBytes:4});
      return Response.json({data:null,uploadUrl:"https://api.prodigi.com/v5/assets/uploads/token"},{status:201});
    }
    assert.equal(url,"https://api.prodigi.com/v5/assets/uploads/token");
    assert.equal(init?.method,"PUT");assert.equal(init?.body,file);
    return Response.json({data:{id:"asset-greek"}},{status:201});
  }),"asset-greek");
  assert.equal(await uploadManagedArtwork(file,"art.png",async(url,init)=>{
    if(init?.method==="POST")return Response.json({uploadUrl:"https://api.sandbox.prodigi.com/v5/assets/uploads/token"},{status:201});
    assert.equal(url,"https://api.sandbox.prodigi.com/v5/assets/uploads/token");
    assert.equal(new Headers(init?.headers).get("X-API-Key"),"sandbox_test_mock");
    assert.equal(init?.redirect,"error");
    return Response.json({data:{id:"asset-greek"}},{status:201});
  }),"asset-greek");
  for(const [uploadUrl,transport] of [
    ["https://prodigiassets.blob.core.windows.net/prints/example?sig=fake&sp=w&se=2026-12-24","azure"],
    ["https://prodigi-assets.s3.eu-west-1.amazonaws.com/example?X-Amz-Signature=fake&X-Amz-Credential=fake&X-Amz-Expires=60","s3"],
    ["https://uploads.prodigi.com/v5/upload/token","prodigi"],
  ]){
    assert.equal(await uploadManagedArtwork(file,"art.png",async(url,init)=>{
      if(init?.method==="POST")return Response.json({uploadUrl,data:null},{status:201});
      if(init?.method==="PUT"){
        assert.equal(url,uploadUrl);
        const headers=new Headers(init.headers);
        assert.equal(headers.has("X-API-Key"),false);
        assert.equal(headers.has("Authorization"),false);
        assert.equal(headers.get("Content-Type"),"image/png");
        assert.equal(init.redirect,"error");
        if(transport==="azure")assert.equal(headers.get("x-ms-blob-type"),"BlockBlob");
        return new Response(null,{status:201});
      }
      assert.equal(url,"https://api.prodigi.com/v5/assets?limit=100");
      assert.equal(new Headers(init?.headers).get("X-API-Key"),"sandbox_test_mock");
      return Response.json({data:[{id:"asset-greek",name:"art.png",sizeBytes:4}]});
    }),"asset-greek");
  }
  let functionPuts=0;
  assert.equal(await uploadManagedArtwork(file,"art.png",async(url,init)=>{
    if(init?.method==="POST")return Response.json({uploadUrl:"https://prodigi-v5-func-live.azurewebsites.net/api/v5/assets/uploads/token"});
    assert.equal(url,"https://prodigi-v5-func-live.azurewebsites.net/api/v5/assets/uploads/token");
    assert.equal(init?.redirect,"error");
    const headers=new Headers(init?.headers);
    assert.equal(headers.get("Content-Type"),"application/octet-stream");
    if(++functionPuts===1){assert.equal(headers.has("X-API-Key"),false);return new Response(null,{status:401});}
    assert.equal(headers.get("X-API-Key"),"sandbox_test_mock");
    return Response.json({data:{id:"asset-greek"}},{status:201});
  }),"asset-greek");
  assert.equal(functionPuts,2);
  let unsafePut=false;
  await assert.rejects(uploadManagedArtwork(file,"art.png",async(_url,init)=>{
    if(init?.method==="PUT")unsafePut=true;
    return Response.json({uploadUrl:"https://evil.example/v5/assets/uploads/token"});
  }));
  assert.equal(unsafePut,false);
  const png=Buffer.alloc(24);Buffer.from("89504e470d0a1a0a","hex").copy(png);png.write("IHDR",12);png.writeUInt32BE(4961,16);png.writeUInt32BE(7016,20);
  const hash=createHash("sha256").update(png).digest("hex");
  const warning={data:{valid:true,status:"warning",issues:[{code:"invalid_format",printArea:"default",severity:"warning",message:"The asset's pixel dimensions are not available, so print resolution cannot be verified."}]}};
  const verifyMock:typeof fetch=async(url,init)=>{
    if(String(url).endsWith("/validate"))return Response.json(warning);
    if(String(url).endsWith("/assets/asset-greek"))return Response.json({data:{id:"asset-greek",status:"ready",mimeType:"image/png",url:"https://prodigiassets.blob.core.windows.net/test/image.png"}});
    assert.equal(new Headers(init?.headers).has("X-API-Key"),false);assert.equal(init?.redirect,"manual");
    return new Response(png);
  };
  assert.equal(await validateManagedArtwork("asset-greek",verifyMock,hash),true);
  assert.equal(await validateManagedArtwork("asset-greek",verifyMock,"0".repeat(64)),false);
  assert.equal(await validateManagedArtwork("asset-greek",verifyMock),false);
  assert.equal(await validateManagedArtwork("asset-greek",async(url,init)=>String(url).includes("blob.core.windows.net")?new Response(null,{status:302,headers:{location:"https://evil.example/asset"}}):verifyMock(url,init),hash),false);
  process.env.PRODIGI_V5_PROVISION_COMMIT="commit-test";
  process.env.VERCEL_GIT_COMMIT_SHA="commit-test";
  assert.equal(await createSandboxSmokeDraft(order,"asset-greek",async(url,init)=>{
    if(String(url).endsWith("/validate"))return Response.json(valid);
    assert.equal(JSON.parse(String(init?.body)).submit,false);
    return Response.json({data:{...created.data,status:"draft"}},{status:202});
  }),id);
  await assert.rejects(createSandboxSmokeDraft(order,"asset-greek",async(url)=>{
    assert(String(url).endsWith("/validate"));return Response.json({data:{valid:false,status:"invalid",issues:[]}});
  }));
  process.env.PRODIGI_ENABLE_ARTWORK_WRITES="false";
  await assert.rejects(uploadManagedArtwork(file,"art.png",mock));
  process.env.PRODIGI_ENABLE_V5_SANDBOX="false";
  await assert.rejects(createProdigiV5Submit(mock)(order,order.stripe_session_id));
  process.env.VERCEL_ENV="production";assert.throws(sandboxV5Key);
  process.env.VERCEL_ENV="preview";process.env.PRODIGI_API_KEY="live_mock";assert.throws(sandboxV5Key);
  console.log("Mock Prodigi v5 contracts passed");
}
main().catch(error=>{console.error(error);process.exitCode=1;});
