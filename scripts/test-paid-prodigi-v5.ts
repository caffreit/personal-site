import { neon } from "@neondatabase/serverless";
import { fulfilPaidPoster } from "../src/lib/posterFulfilment";
import { buildV5Request, configuredAsset, createProdigiV5Submit, readV5Order, validateManagedArtwork, sandboxV5Key } from "../src/lib/prodigiV5";
import { orderKey, readProdigiOrder } from "../src/lib/prodigiOrders";
import { syncProviderOrder, attachVerifiedProviderOrder } from "../src/lib/posterReconciliation";
import { processPosterEmails } from "../src/lib/posterEmailQueue";
import { STRIPE_API_VERSION } from "../src/lib/stripePosterCheckout";

const report = (stage: string, values: Record<string,unknown>) => console.log("prodigi_v5_e2e",JSON.stringify({stage,...values}));
async function main(){
  const sessionId=process.env.PRODIGI_V5_E2E_SESSION;
  if(process.env.VERCEL_ENV!=="preview" || process.env.VERCEL_GIT_COMMIT_REF!=="feat/stripe-poster-embedded-form" ||
    !process.env.PRODIGI_V5_E2E_COMMIT || process.env.PRODIGI_V5_E2E_COMMIT!==process.env.VERCEL_GIT_COMMIT_SHA) return;
  if(!sessionId || !/^cs_test_[A-Za-z0-9]+$/.test(sessionId) || sessionId.length>100)throw new Error("session_configuration");
  sandboxV5Key();
  const key=process.env.STRIPE_SECRET_KEY;
  if(!key?.startsWith("sk_test_") || !process.env.DATABASE_URL)throw new Error("sandbox_configuration");
  const res=await fetch("https://api.stripe.com/v1/checkout/sessions/"+encodeURIComponent(sessionId),{headers:{Authorization:"Bearer "+key,"Stripe-Version":STRIPE_API_VERSION},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000)});
  if(!res.ok){report("stripe_http",{status:res.status});return;}
  const session=await res.json();
  if(session.id!==sessionId || session.livemode!==false || session.payment_status!=="paid" || session.status!=="complete" || session.mode!=="payment")
    throw new Error("stripe_not_paid");
  const sql=neon(process.env.DATABASE_URL);
  const rows=await sql`SELECT stripe_session_id,stripe_payment_intent_id,poster_id,variant_id,customer_email,shipping_address,
    amount_paid,shipping_amount,currency,status,prodigi_order_id,tracking_url FROM poster_orders WHERE stripe_session_id=${sessionId}`;
  if(rows.length!==1)throw new Error("order_missing");
  const row=rows[0];
  const shipping=session.collected_information?.shipping_details??session.shipping_details;
  if(row.stripe_payment_intent_id!==session.payment_intent || row.amount_paid!==session.amount_total ||
     row.shipping_amount!==session.total_details?.amount_shipping || row.currency!=="eur" || session.currency!==row.currency ||
     row.poster_id!==session.metadata?.poster_id || row.variant_id!==session.metadata?.variant_id ||
     row.customer_email!==session.customer_details?.email ||
     row.shipping_address?.name!==shipping?.name ||
     !["line1","line2","city","state","postal_code","country"].every(field=>(row.shipping_address?.address?.[field]??null)===(shipping?.address?.[field]??null)))throw new Error("stripe_database_mismatch");
  report("stripe_verified",{paid:true,poster:row.poster_id,variant:row.variant_id,status:row.status,linked:Boolean(row.prodigi_order_id)});
  // Process-local flags only, scoped to this exact paid session. The deployment itself does not have submission enabled.
  process.env.PRODIGI_ENABLE_FULFILMENT="true";
  process.env.PRODIGI_ENABLE_V5_SANDBOX="true";
  // A test email is sent only to the owner's already-configured test inbox.
  if(process.env.POSTER_EMAIL_TEST_RECIPIENT?.toLowerCase()!=="ivan.caffrey@gmail.com")throw new Error("test_recipient_mismatch");
  const recovery=process.env.PRODIGI_V5_E2E_PROVIDER_ID;
  if(recovery && !row.prodigi_order_id){
    if(!/^ord_\d+$/.test(recovery) || row.status!=="needs_reconciliation")throw new Error("recovery_guard");
    const id=recovery.slice(4);
    const response=await fetch("https://api.prodigi.com/v5/orders/"+id,{headers:{"X-API-Key":sandboxV5Key()},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000)});
    if(!response.ok){report("recovery_http",{status:response.status});return;}
    const raw=(await response.json()).data;
    const safeKeys=(value:unknown)=>value&&typeof value==="object"?Object.keys(value).filter(k=>/^[a-zA-Z_]{1,40}$/.test(k)):[];
    const expected=buildV5Request({stripe_session_id:sessionId,poster_id:row.poster_id,variant_id:row.variant_id,customer_email:row.customer_email,shipping_address:row.shipping_address},configuredAsset(row as Parameters<typeof configuredAsset>[0])??"");
    const items=Array.isArray(raw?.items)?raw.items:[];
    const item=items[0],assets=Array.isArray(item?.assets)?item.assets:[];
    const recipient=raw?.recipient;
    const addr=recipient?.address;
    const expectedAddr=expected.recipient.address;
    const merchantMatches=raw?.merchantReference===sessionId;
    const metadataMatches=raw?.metadata?.posterOrderKey===orderKey(sessionId);
    const assetMatches=items.length===1 && item?.sku===expected.items[0].sku && item?.quantity===1 && assets.length===1 && assets[0]?.assetId===expected.items[0].assets[0].assetId;
    const recipientMatches=recipient?.name===expected.recipient.name && recipient?.email===expected.recipient.email &&
      addr?.line1===expectedAddr.line1 && addr?.townOrCity===expectedAddr.townOrCity && addr?.postalOrZipCode===expectedAddr.postalOrZipCode && addr?.countryCode===expectedAddr.countryCode;
    report("recovery_shape",{idMatches:raw?.id===id,merchantMatches,metadataMatches,assetMatches,recipientMatches,
      status:typeof raw?.status==="string"&&/^[a-z_]{1,40}$/.test(raw.status)?raw.status:null,
      keys:safeKeys(raw),metadataKeys:safeKeys(raw?.metadata),itemKeys:safeKeys(item),assetKeys:safeKeys(assets[0]),recipientKeys:safeKeys(recipient),addressKeys:safeKeys(addr),
      shipmentKeys:safeKeys(raw?.shipments?.[0]),shipments:Array.isArray(raw?.shipments)?raw.shipments.length:null});
    let v4Matches=false;
    try{const v4=await readProdigiOrder(recovery);v4Matches=v4.merchantReference===sessionId && v4.idempotencyKey===orderKey(sessionId);report("recovery_v4",{identityMatch:v4Matches,status:v4.status,tracking:Boolean(v4.trackingUrl)});}catch{report("recovery_v4",{identityMatch:false});}
    if(raw?.id!==id || !merchantMatches || (!metadataMatches&&!v4Matches)){report("recovery_blocked",{reason:"provider_identity_unverified"});return;}
    const attached=await attachVerifiedProviderOrder(sessionId,recovery);
    report("recovery_attached",{attached,id:recovery});
  }else if(!recovery&&row.status==="paid" && !row.prodigi_order_id){
    const order={stripe_session_id:sessionId,poster_id:row.poster_id,variant_id:row.variant_id,customer_email:row.customer_email,shipping_address:row.shipping_address};
    const asset=configuredAsset(order);
    const hash=order.poster_id==="greek-theogony"?process.env.PRODIGI_V5_HASH_GREEK_THEOGONY:process.env.PRODIGI_V5_HASH_TRANSIT_THEOGONY;
    if(!asset||!hash||!/^[a-f0-9]{64}$/.test(hash))throw new Error("asset_configuration");
    buildV5Request(order,asset);
    if(!await validateManagedArtwork(asset,fetch,hash))throw new Error("artwork_not_verified");
    report("artwork_verified",{asset});
    const observed:typeof fetch=async (url,init)=>{
      const response=await fetch(url,init);
      if(init?.method==="POST" && String(url)==="https://api.prodigi.com/v5/orders"){
        const body=await response.clone().json().catch(()=>null);
        const id=body?.data?.id, status=body?.data?.status;
        report("provider_response",{http:response.status,id:typeof id==="string"&&/^\d+$/.test(id)?id:null,
          status:typeof status==="string"&&/^[a-z_]{1,40}$/.test(status)?status:null,
          merchantMatches:body?.data?.merchantReference===sessionId,keyMatches:body?.data?.metadata?.posterOrderKey===orderKey(sessionId),
          errorKeys:!response.ok&&body&&typeof body==="object"?Object.keys(body).filter(k=>/^[a-zA-Z_]{1,30}$/.test(k)):[]});
      }
      return response;
    };
    const outcome=await fulfilPaidPoster(sessionId,createProdigiV5Submit(observed));
    report("submission",{outcome});
  }else report("no_submission",{reason:row.prodigi_order_id?"already_linked":"not_paid_state"});
  const [linked]=await sql`SELECT status,prodigi_order_id FROM poster_orders WHERE stripe_session_id=${sessionId}`;
  if(!linked?.prodigi_order_id){report("unlinked",{status:linked?.status??"missing"});return;}
  const id=linked.prodigi_order_id;
  if(typeof id!=="string"||!/^ord_\d+$/.test(id))throw new Error("invalid_provider_id");
  for(let attempt=0;attempt<7;attempt++){
    try{
      const inspect:typeof fetch=async(url,init)=>{
        const response=await fetch(url,init);
        if(String(url).includes("/orders/")&&response.ok){
          const order=(await response.clone().json()).data;
          const shipment=order?.shipments?.[0];
          const keys=(v:unknown)=>v&&typeof v==="object"?Object.keys(v).filter(k=>/^[a-zA-Z_]{1,40}$/.test(k)):[];
          report("provider_poll_shape",{status:typeof order?.status==="string"&&/^[a-z_]{1,40}$/.test(order.status)?order.status:null,
            shipments:Array.isArray(order?.shipments)?order.shipments.length:null,shipmentKeys:keys(shipment),trackingKeys:keys(shipment?.tracking),shipmentStatus:typeof shipment?.status==="string"&&/^[a-zA-Z_]{1,40}$/.test(shipment.status)?shipment.status:null});
        }
        return response;
      };
      const snapshot=await readV5Order(id,inspect);
      if(snapshot.merchantReference!==sessionId || snapshot.idempotencyKey!==orderKey(sessionId))throw new Error("identity_mismatch");
      report("provider_verified",{id,status:snapshot.status,tracking:Boolean(snapshot.trackingUrl)});
      const outcome=await syncProviderOrder(id);
      report("reconcile",{id,status:snapshot.status,tracking:Boolean(snapshot.trackingUrl),outcome});
      if(["shipped","completed"].includes(snapshot.status)){
        const result=await processPosterEmails(sessionId,"shipment");
        const [mail]=await sql`SELECT status,provider_email_id FROM poster_emails WHERE stripe_session_id=${sessionId} AND kind='shipment'`;
        report("shipment_email",{...result,status:mail?.status??"not_queued",providerAccepted:Boolean(mail?.provider_email_id)});
        return;
      }
      if(["cancelled","failed","completed","on_hold"].includes(snapshot.status))return;
    } catch (error){
      const message=error instanceof Error?error.message:"";
      report("reconcile_error",{reason:/^(Prodigi v5 HTTP \d{3}|Order identity mismatch|Order identity mismatch or unavailable|Unknown provider status|identity_mismatch|Concurrent update; retry|Ambiguous order|Sandbox only)$/.test(message)?message:"request_or_shape_failed",code:error&&typeof error==="object"&&"code" in error&&typeof error.code==="string"&&/^[A-Z0-9]{5}$/.test(error.code)?error.code:null});
    }
    if(attempt<6)await new Promise(r=>setTimeout(r,10000));
  }
  report("awaiting_shipment",{id});
}
main().catch(error=>{
  const message=error instanceof Error?error.message:"";
  report("blocked",{reason:/^(session_configuration|sandbox_configuration|stripe_not_paid|order_missing|stripe_database_mismatch|test_recipient_mismatch|asset_configuration|artwork_not_verified|invalid_provider_id|recovery_guard)$/.test(message)?message:"request_or_configuration_failed"});
});
