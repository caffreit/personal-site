# Poster shop release gates

Status: 30 December 2026. **Sandbox end-to-end and live read-only provider preflight passed. Sales remain disabled.**

## Verified sandbox evidence

- Stripe test checkout for Transit Theogony / Ring completed and paid €31.68 (poster €20, shipping €11.68).
- Stripe webhook persisted the order, matched the 4962 × 7017 PNG byte-for-byte, and submitted managed artwork via Prodigi v5.
- Prodigi order `ord_76712935409872384` returned authenticated status callbacks; confirmation email at 11:58 UTC, shipment email at 12:15 UTC. No manual fulfilment or reconciliation was used.
- Greek Theogony / Translucent was separately verified with a paid sandbox order and shipped email.
- The temporary automatic sandbox fulfilment flag is disabled. Preview-only keys and test email restrictions remain in place.
- Other editions (Greek Outlines and Transit Left-to-Right) are not offered for sale: no validated provider artwork/price mapping is configured for them.

## Release blockers

The owner requested a technical deployment while tax questions are resolved. A code-only release is permitted with checkout, fulfilment, webhook processing, email and configuration-verification gates false. Do not activate live sales or fulfilment until all launch gates are addressed and explicitly approved.

- [x] Verify final committed dependency lockfile and build: CI upgrade candidate (Next 16.5.3, Sharp 0.35.6, eslint-config-next 16.5.3) reported zero audit findings and passed provider tests, TypeScript and preview generation. Retain the high/critical audit gate.
- [x] Confirm intended launch destinations: IE, GB, DE, FR, US, CA, AU (owner confirmed 23 December). The owner reports no current VAT/sales tax registration.
- [ ] Verify tax treatment and any registration/collection obligations for those destinations before accepting live payments. Current checkout disables Stripe automatic tax; that is not a production tax decision.
- [x] Separate Frankfurt Neon production project connected only to Production as `POSTER_LIVE_DATABASE_URL`; explicit migration applied and both tables confirmed empty by operator. CI exercises unique constraints and concurrent claims. Never reuse sandbox database or test keys.
- [x] Production code paths and fail-closed controls implemented; restricted live Stripe keys supported and test keys rejected. Actual paid live flow remains untested and disabled.
- [x] Live read-only preflight returned ready=true for both editions, €20 EUR one-time prices, SKU validation and exact artwork byte hashes, zero orders created. Existing assets reused.
- [ ] Production-only provider, database and webhook secrets configured. Stripe live webhook created and disabled until public route verified. Prodigi callback URL, email activation time, live email verification and failure alerts still pending.
- [ ] Check duplicate callback/payment, declined payment, invalid artwork, timeout/reconciliation, email retry, and shipping-price failure handling. Avoid automatic resubmission when provider outcome is uncertain.
- [ ] Review privacy, delivery, returns and support information for the chosen regions.
- [ ] Stage production with sales disabled; review build, environment and logs. Explicit approval before enabling live checkout and fulfilment, followed by one controlled real purchase and monitoring.

No live orders or live keys were used to establish the sandbox result.

## Production implementation preparation

Live code paths use production-only `POSTER_LIVE_DATABASE_URL` and `PRODIGI_LIVE_API_KEY` (unprefixed dashboard key). Production values have been configured; only the authenticated live provider read flag is enabled. All sales/fulfilment/processing activation gates remain false. `POSTER_ENABLE_LIVE_PROVIDER_READS` enables the authenticated read-only preflight at `/api/internal/poster-live-preflight`; it checks both Stripe prices, provider validation and byte hashes, never creates orders. Scope all other credentials to production only. `POSTER_LIVE_CONFIG_VERIFIED` must remain false until database migration, live webhook routing, price/asset preflight and tax review are complete. Checkout additionally requires `STRIPE_ENABLE_LIVE_PAYMENTS`, `PRODIGI_ENABLE_LIVE_FULFILMENT`, `POSTER_ENABLE_LIVE_WEBHOOK`, `POSTER_ENABLE_LIVE_EMAILS`, and the approved `POSTER_LIVE_COUNTRIES` and `POSTER_LIVE_TAX_MODE`. `no_collection_confirmed` is only acceptable if independently confirmed for all enabled destinations; other tax configurations require further implementation. Disabling checkout alone leaves already-paid order processing enabled. Existing sandbox provider order creation and test-recipient email restrictions are unchanged.

## Tax decision

Owner is an Ireland-based individual/sole trader, not currently VAT/sales-tax registered. Stripe Tax settings active, no registrations configured and no threshold computation timestamp returned. Owner prefers Tax Basic (pay-as-you-go), no paid subscription. Do not infer a tax exemption from a missing registration or zero threshold flags. International print-on-demand ship-from locations require independent verification; Stripe ship-from support is via its standalone Tax API, not standard Checkout. If tax must be collected, implement and test the required tax calculation and receipt/accounting changes before launch. The technical deployment is separate from sales activation.
