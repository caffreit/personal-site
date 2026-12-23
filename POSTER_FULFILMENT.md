# Poster fulfilment (sandbox)

The webhook persists payment before invoking fulfilPaidPoster. The provider adapter is intentionally absent, so no external submission occurs even if PRODIGI_ENABLE_FULFILMENT=true.

## States
- paid: durable order awaiting claim.
- submitting: exclusive claim; never automatically reset, even after a crash.
- submitted: provider ID stored.
- submission_rejected: confirmed rejection only; review before retry.
- needs_reconciliation: ambiguous outcome; find provider order by merchant reference before any retry.

The stable merchant reference is the Stripe checkout session ID. Verify provider reference length and lookup semantics before implementing the adapter. A merchant reference alone is not proof of provider idempotency.

## Activation gates
- Verify artwork access and exact sandbox order API request/response contract.
- Validate supported variant, complete address, and sandbox credentials before claiming.
- Implement provider adapter with timeout and conservative classification of errors.
- Implement authenticated reconciliation and recovery for stuck submitting rows, including database failure after provider acceptance.
- Implement authenticated provider status retrieval or verified callbacks; never trust unsigned callback status directly.
- Test concurrent claims, rejected requests, ambiguous responses, accepted response followed by DB failure, and replay.
- Add a durable worker or scheduled reconciliation for unattended processing.
- Only then enable the sandbox flag. Production requires separate database, credentials, explicit migration and security review.

No print orders are submitted by this change.

## v5 managed artwork (opt-in sandbox only)

The v4 quote, order and callback paths remain available. Stripe still records paid
orders and sends confirmation email without initiating print fulfilment. v5 is
invoked deliberately through the authenticated preview-only
`POST /api/internal/poster-submit-v5` worker (JSON `{"sessionId":"cs_test_..."}`,
Bearer `POSTER_WORKER_SECRET`). The existing atomic paid-order claim prevents
replay and concurrent submission. No new flag is enabled by this PR.

Official reference: https://www.prodigi.com/print-api/docs/ and
https://www.prodigi.com/blog/how-to-migrate-from-api-v4-to-v5/.
v5 uses https://api.prodigi.com/v5 with the original sandbox key prefixed
with sandbox_ (sandbox_test_…). Never print or log the credential.
A read-only build probe reports HTTP status and whether the list-orders response
matches the documented shape on the target preview branch.

Artwork is shared with live account services even when using a sandbox
credential. Do not upload mockups or arbitrary test images. Obtain the actual
print-ready artwork for each variant and confirm the mapping before upload.
The server-side functions in src/lib/prodigiV5.ts support direct two-stage
upload, HTTPS ingest, listing, retrieving, and validating managed assets. Writes
require separate explicit PRODIGI_ENABLE_ARTWORK_WRITES=true authorization.
Validate against GLOBAL-FAP-A2/default; warnings are treated as blocking.
Store only the confirmed asset IDs in the matching preview env variables
PRODIGI_V5_ASSET_GREEK_THEOGONY and PRODIGI_V5_ASSET_TRANSIT_THEOGONY.
Never turn on artwork writes in a deployed checkout.

After real artwork and sandbox authentication have been verified, configure
a unique worker secret (at least 32 characters) and opt in to both
PRODIGI_ENABLE_FULFILMENT and PRODIGI_ENABLE_V5_SANDBOX **in preview only**.
Use the worker with an existing paid test Stripe session. The adapter validates
the configured artwork again before each order request; failures block creation.
v5 creates and submits using a stable Idempotency-Key header and string metadata.
Store IDs as ord_<numeric string> to match v4-format callbacks; never convert
the numeric string into a JS number. The reconciliation path can verify v5
identity through order metadata. Existing v4 identity checks are preserved.
If an ambiguous provider response occurs, review the provider record before
any retry; never automatically reset an atomic claim. Disable the flags when
testing is complete. No production activation is implemented.

Run npm run test:prodigi and npm run test:prodigi:v5 for mocked contracts.
Actual upload, order acceptance, callbacks, shipment and email still require
a validated artwork and explicit sandbox integration test.

Local operator CLI (do not put keys in command history; securely export the existing sandbox key as PRODIGI_API_KEY):

- `VERCEL_ENV=preview npm run prodigi:v5 -- probe`
- `VERCEL_ENV=preview npm run prodigi:v5 -- list` (read-only; first page)
- `VERCEL_ENV=preview PRODIGI_ENABLE_ARTWORK_WRITES=true npm run prodigi:v5 -- upload /path/to/print-ready.png`
- `VERCEL_ENV=preview npm run prodigi:v5 -- validate ASSET_ID`

Only use the explicit upload command for confirmed print originals. A successful upload alone does not constitute validation.

A one-off preview build can provision the two verified repository PNG masters and create a draft-only smoke order with synthetic details, only when PRODIGI_V5_PROVISION_COMMIT matches that exact build's Git SHA. It verifies A2 dimensions and provider validation before order creation, logs only IDs and status, and never submits the draft. Remove/clear the opt-in after use. Do not retry a partially successful run without checking the asset library.

2026-12-22 sandbox verification: prefixed existing preview key authenticated (HTTP 200); asset list also authenticated. The upload intent returned a URL outside the two documented API hosts and upload route. The client refused to send the API key or bytes there. One-time provisioning was disarmed; no order was created. Ask Prodigi to confirm the exact upload destination and whether a presigned URL requires an unauthenticated PUT. The build probe can also check existing assets by SHA-256, byte length, and dimensions without uploading anything. Never treat a matching filename alone as proof of artwork identity.
