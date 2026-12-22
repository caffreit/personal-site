import { listManagedArtwork, probeV5Sandbox } from "../src/lib/prodigiV5";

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
