import { listManagedArtwork, probeV5Sandbox, validateManagedArtwork } from "../src/lib/prodigiV5";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

async function main() {
  // Runs only in the target preview, never in production or unrelated branches.
  if (process.env.VERCEL_ENV !== "preview" ||
      process.env.VERCEL_GIT_COMMIT_REF !== "feat/stripe-poster-embedded-form") return;
  try {
    const result = await probeV5Sandbox();
    console.log("prodigi_v5_sandbox_probe", JSON.stringify(result));
    if (result.authenticated) {
      try {
        const assets=await listManagedArtwork();
        if (!Array.isArray(assets)) throw new Error("Unexpected asset list");
        // Only report our own deterministic provisioning names, no source URL or customer data.
        const provisioned=assets.filter(asset=>typeof asset.name==="string" && /^drdimg-(greek-theogony-translucent|transit-theogony-ring)-[a-f0-9]{24}\.png$/.test(asset.name))
          .map(asset=>({id:asset.id,name:asset.name,status:asset.status,dimensions:asset.dimensions}));
        console.log("prodigi_v5_artwork_probe",JSON.stringify({accessible:true,firstPageCount:assets.length,provisioned}));
        const masters=[
          {variant:"greek-theogony/translucent",path:"assets/poster-masters/greek-theogony/greek_theogony_frameless_A2_300dpi.png"},
          {variant:"transit-theogony/ring",path:"assets/poster-masters/transit-theogony/transit_theogony_ring_A2_300dpi.png"},
        ];
        for (const master of masters) {
          const bytes=await readFile(master.path);
          const sha=createHash("sha256").update(bytes).digest("hex");
          const matching=assets.filter(asset=>typeof asset.checksum==="string" &&
            asset.checksum.toLowerCase().replace(/^sha256:/,"")===sha &&
            asset.sizeBytes===bytes.length && asset.dimensions?.widthPx===bytes.readUInt32BE(16) &&
            asset.dimensions?.heightPx===bytes.readUInt32BE(20));
          const matches=[];
          for (const asset of matching) {
            if (typeof asset.id==="string") matches.push({id:asset.id,valid:await validateManagedArtwork(asset.id)});
          }
          console.log("prodigi_v5_existing_master_match",JSON.stringify({variant:master.variant,matches}));
        }
      } catch(error) {
        const message=error instanceof Error?error.message:"";
        console.log("prodigi_v5_artwork_probe",JSON.stringify({accessible:false,reason:/^Prodigi v5 HTTP [0-9]{3}$/.test(message)?message:"request_or_response_failed"}));
      }
    }
  } catch {
    console.log("prodigi_v5_sandbox_probe", JSON.stringify({authenticated:false,reason:"request_or_configuration_failed"}));
  }
}
void main();
