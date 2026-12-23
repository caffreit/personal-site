import { neon } from "@neondatabase/serverless";
import { readV5Order, sandboxV5Key } from "../src/lib/prodigiV5";
import { orderKey } from "../src/lib/prodigiOrders";
import { syncProviderOrder } from "../src/lib/posterReconciliation";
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
  // This check is strictly read/reconcile only, even when armed.
  process.env.PRODIGI_ENABLE_V5_SANDBOX="true";
  if(process.env.POSTER_EMAIL_TEST_RECIPIENT?.toLowerCase()!=="ivan.caffrey@gmail.com")throw new Error("test_recipient_mismatch");
  const recovery=process.env.PRODIGI_V5_E2E_PROVIDER_ID;
  if(!recovery||row.prodigi_order_id!==recovery||!/^ord_\d+$/.test(recovery))throw new Error("recovery_guard");
  report("no_submission",{reason:"read_only_already_linked"});
  const [linked]=await sql`SELECT status,prodigi_order_id FROM poster_orders WHERE stripe_session_id=${sessionId}`;
  if(!linked?.prodigi_order_id){report("unlinked",{status:linked?.status??"missing"});return;}
  const id=linked.prodigi_order_id;
  if(typeof id!=="string"||!/^ord_\d+$/.test(id))throw new Error("invalid_provider_id");
  for(let attempt=0;attempt<1;attempt++){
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
    
  }
  report("awaiting_shipment",{id});
}
main().catch(error=>{
  const message=error instanceof Error?error.message:"";
  report("blocked",{reason:/^(session_configuration|sandbox_configuration|stripe_not_paid|order_missing|stripe_database_mismatch|test_recipient_mismatch|asset_configuration|artwork_not_verified|invalid_provider_id|recovery_guard)$/.test(message)?message:"request_or_configuration_failed"});
});
