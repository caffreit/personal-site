# Poster shop release gates

Status: 23 December 2026. **Sandbox end-to-end passed; production is not enabled.**

## Verified sandbox evidence

- Stripe test checkout for Transit Theogony / Ring completed and paid €31.68 (poster €20, shipping €11.68).
- Stripe webhook persisted the order, matched the 4962 × 7017 PNG byte-for-byte, and submitted managed artwork via Prodigi v5.
- Prodigi order `ord_76712935409872384` returned authenticated status callbacks; confirmation email at 11:58 UTC, shipment email at 12:15 UTC. No manual fulfilment or reconciliation was used.
- Greek Theogony / Translucent was separately verified with a paid sandbox order and shipped email.
- The temporary automatic sandbox fulfilment flag is disabled. Preview-only keys and test email restrictions remain in place.
- Other editions (Greek Outlines and Transit Left-to-Right) are not offered for sale: no validated provider artwork/price mapping is configured for them.

## Release blockers

Do not merge to release or activate payment/fulfilment flags until these gates are addressed.

- [ ] Commit and verify reproducible dependency lockfile; resolve high/critical runtime audit findings. Review dev-only risks separately.
- [ ] Confirm intended countries, tax treatment, and whether displayed poster price includes applicable taxes. Current checkout disables Stripe automatic tax; this is not a production tax decision.
- [ ] Create separate production database; review and apply the explicit migration in `db/migrations/001_poster_orders.sql` only to a new production database. CI exercises unique constraints and concurrent order/email claims; reconciliation still needs production integration. Never reuse the sandbox database or test keys.
- [ ] Implement production checkout, shipping quotes, paid-session persistence, fulfilment / reconciliation and webhook mode checks with fail-closed controls. Today these deliberately accept sandbox only. A flag alone cannot launch the shop.
- [ ] Verify live Stripe prices for the two launch editions, currency and amounts, and validate managed artwork by exact byte hash and SKU compatibility using live account read-only calls. Do not upload duplicates simply because the environment changes.
- [ ] Configure production-only secrets for Stripe, Prodigi, database and Resend; do not copy sandbox secrets. Establish customer email defaults, tracking and failure alerts; verify correct origin and webhook authentication.
- [ ] Check duplicate callback/payment, declined payment, invalid artwork, timeout/reconciliation, email retry, and shipping-price failure handling. Avoid automatic resubmission when provider outcome is uncertain.
- [ ] Review privacy, delivery, returns and support information for the chosen regions.
- [ ] Stage production with sales disabled; review build, environment and logs. Explicit approval before enabling live checkout and fulfilment, followed by one controlled real purchase and monitoring.

No live orders or live keys were used to establish the sandbox result.
