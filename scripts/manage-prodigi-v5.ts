import { readFile, stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import { createHash } from "node:crypto";
import { getManagedArtwork, ingestManagedArtwork, listManagedArtwork, probeV5Sandbox, resolvePosterProductArtwork, uploadManagedArtwork, validateManagedArtwork, verifyManagedArtworkBytes } from "../src/lib/prodigiV5";

async function main() {
  const [action,arg,name] = process.argv.slice(2);
  if (action === "resolve-product" && arg) {
    const assetId = await resolvePosterProductArtwork(arg);
    if (!name) {
      console.log({productId:arg,assetId});
      return;
    }
    const sha256 = createHash("sha256").update(await readFile(name)).digest("hex");
    const verified = await validateManagedArtwork(assetId, fetch, sha256) &&
      await verifyManagedArtworkBytes(assetId, sha256);
    console.log({productId:arg,assetId,sha256,verified});
    if (!verified) process.exitCode = 1;
    return;
  }
  if (action === "probe") { console.log(await probeV5Sandbox()); return; }
  if (action === "list") {
    const assets = await listManagedArtwork();
    if (!Array.isArray(assets)) throw new Error("Unexpected asset list");
    console.log(assets.map(asset=>({id:asset.id,name:asset.name,status:asset.status,dimensions:asset.dimensions})));
    return;
  }
  if (action === "validate" && arg) {
    const asset = await getManagedArtwork(arg);
    const valid = await validateManagedArtwork(arg);
    console.log({id:asset.id,name:asset.name,status:asset.status,dimensions:asset.dimensions,valid});
    if (!valid) process.exitCode=1;
    return;
  }
  if (action === "upload" && arg) {
    const mimeTypes: Record<string,string> = {".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".pdf":"application/pdf"};
    const mimeType = mimeTypes[extname(arg).toLowerCase()];
    if (!mimeType || (await stat(arg)).size > 100_000_000) throw new Error("Unsupported artwork file");
    const id = await uploadManagedArtwork(new Blob([await readFile(arg)],{type:mimeType}),basename(arg));
    console.log({id}); return;
  }
  if (action === "ingest" && arg && name) {
    console.log({id:await ingestManagedArtwork(arg,name)});return;
  }
  throw new Error("Usage: probe | list | resolve-product PRODUCT_ID [PNG_MASTER] | validate ASSET_ID | upload FILE | ingest HTTPS_URL NAME");
}
main().catch(()=>{console.error("Prodigi v5 command failed (check credentials, arguments and product configuration)");process.exitCode=1;});
