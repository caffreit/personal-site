import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createSandboxSmokeDraft, getManagedArtwork, listManagedArtwork, probeV5Sandbox, uploadManagedArtwork, validateManagedArtwork } from "../src/lib/prodigiV5";

const masters = [
  {variant:"greek-theogony/translucent",path:"assets/poster-masters/greek-theogony/greek_theogony_frameless_A2_300dpi.png"},
  {variant:"transit-theogony/ring",path:"assets/poster-masters/transit-theogony/transit_theogony_ring_A2_300dpi.png"},
];
async function main() {
  if (process.env.VERCEL_ENV !== "preview" || process.env.VERCEL_GIT_COMMIT_REF !== "feat/stripe-poster-embedded-form" ||
      !process.env.PRODIGI_V5_PROVISION_COMMIT || process.env.PRODIGI_V5_PROVISION_COMMIT !== process.env.VERCEL_GIT_COMMIT_SHA) return;
  if (!(await probeV5Sandbox()).authenticated) throw new Error("Sandbox authentication failed");
  // Process-local opt-in, not inherited by the deployed application.
  process.env.PRODIGI_ENABLE_ARTWORK_WRITES = "true";
  console.log("prodigi_v5_provision_stage", "list_assets");
  const assets = await listManagedArtwork();
  if (!Array.isArray(assets) || assets.length >= 100) throw new Error("Review existing assets before provisioning");
  const ids:string[]=[];
  for (const master of masters) {
    const bytes=await readFile(master.path);
    if (bytes.subarray(0,8).toString("hex") !== "89504e470d0a1a0a") throw new Error("Expected PNG master");
    const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20);
    const [short,long]=[width,height].sort((a,b)=>a-b);
    if (Math.abs(short-4961)>10 || Math.abs(long-7016)>10) throw new Error("Expected A2 at 300 DPI");
    const hash=createHash("sha256").update(bytes).digest("hex");
    const filename="drdimg-"+master.variant.replace("/","-")+"-"+hash.slice(0,24)+".png";
    const matches=assets.filter(asset=>asset.name===filename);
    if (matches.length>1) throw new Error("Ambiguous artwork");
    console.log("prodigi_v5_provision_stage", JSON.stringify({variant:master.variant,stage:matches.length===1?"reuse":"upload"}));
    const id=matches.length===1 ? matches[0].id : await uploadManagedArtwork(new Blob([bytes],{type:"image/png"}),filename);
    if (typeof id!=="string") throw new Error("Missing asset ID");
    console.log("prodigi_v5_artwork_uploaded",JSON.stringify({variant:master.variant,id,width,height}));
    let valid=false;
    for(let i=0;i<5;i++){
      try {
        const asset=await getManagedArtwork(id);
        if (asset.dimensions?.widthPx===width && asset.dimensions?.heightPx===height &&
            await validateManagedArtwork(id)) {valid=true;break;}
      } catch { /* wait for managed artwork processing */ }
      if(i<4) await new Promise(resolve=>setTimeout(resolve,3000));
    }
    console.log("prodigi_v5_artwork_validation",JSON.stringify({variant:master.variant,id,valid}));
    if (!valid) throw new Error("Artwork not validated");
    ids.push(id);
  }
  const dummyOrder={stripe_session_id:"cs_test_drdimg_v5_draft_smoke_20261222",poster_id:"greek-theogony",variant_id:"translucent",
    customer_email:"test@example.com",shipping_address:{name:"Sandbox Test",address:{line1:"1 Test Road",city:"Dublin",country:"IE",postal_code:"D01 TEST"}}};
  const id=await createSandboxSmokeDraft(dummyOrder,ids[0]);
  console.log("prodigi_v5_draft_smoke",JSON.stringify({id,status:"draft",submitted:false}));
}
main().catch(error=>{
  const message=error instanceof Error?error.message:"";
  const safe=/^(Prodigi v5 HTTP [0-9]{3}|Upload intent failed: [0-9]{3}|Unexpected upload destination: (?:https:\/\/api\.prodigi\.com|https:\/\/api\.sandbox\.prodigi\.com|unrecognized-host) (?:upload-route|unexpected-route)|Invalid asset response|Expected PNG master|Expected A2 at 300 DPI|Review existing assets before provisioning|Ambiguous artwork|Artwork not validated|Sandbox authentication failed|Unexpected draft response|Artwork validation failed)$/.test(message)?message:"request_or_configuration_failed";
  console.error("prodigi_v5_provision_failed",safe);
  process.exitCode=1;
});
