import { probeV5Sandbox } from "../src/lib/prodigiV5";

async function main() {
  // Runs only in the target preview, never in production or unrelated branches.
  if (process.env.VERCEL_ENV !== "preview" ||
      process.env.VERCEL_GIT_COMMIT_REF !== "feat/stripe-poster-embedded-form") return;
  try {
    const result = await probeV5Sandbox();
    console.log("prodigi_v5_sandbox_probe", JSON.stringify(result));
  } catch {
    console.log("prodigi_v5_sandbox_probe", JSON.stringify({authenticated:false,reason:"request_or_configuration_failed"}));
  }
}
void main();
