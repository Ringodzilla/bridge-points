# BridgePoint production deployment

BridgePoint runs as one stateless Node web process in the repository Docker image. Keep the existing Shopify app identity and the existing verified Postgres data. Shopify configuration, app hosting, and database recovery are distinct changes. **Do not deploy or submit for review from these instructions without the corresponding approvals.**

## Hosting decision for this launch

Continue using Fly.io in Tokyo (`nrt`) and the existing Supabase Postgres project. The integration incorporates PR #50 (`auto_stop_machines = "suspend"`, `min_machines_running = 0`, auto-start enabled); validate wake latency, webhook delivery and exactly-once credit in a development store before merchant rollout. Enforce IP allowlist only after verifying real outgoing traffic against the chosen AS40509 + JP policy, with the internal target of 2027-01-07 morning JST (#49).

## Existing Production: Read-Only Triage

On 2026-12-18, the public app root, privacy policy, and terms all returned HTTP 503 over HTTPS. The 2026-05-16 record of `trial has ended` is historical, not a diagnosis of the current outage. A 503 alone does not distinguish billing restrictions, Machine problems, or database connectivity.

1. Open the existing [Supabase project](https://supabase.com/dashboard/project/djpauhwujzrpnvqfhyxv). Record whether the project is active, offers `Resume project`, or offers `Download backups`. Record the backup date only if shown. Do not resume, download, restore, or provision anything during the status check. See [Supabase project pausing](https://supabase.com/docs/guides/platform/free-project-pausing).
2. Open the [Fly.io app](https://fly.io/apps/bridgepoint-shopify-app). Check the organization's billing or trial status, the app's Machines and their state, and recent startup logs. If authenticated on the CLI, the following commands only read app status and logs:

   ```bash
   fly status --app bridgepoint-shopify-app
   fly logs --app bridgepoint-shopify-app --no-tail
   ```

3. Record the observed states and any redacted errors. No recent logs is not evidence of healthy startup. Do not include credentials, connection strings, or customer data in GitHub or chat.

Do not deploy, import secrets, or run migrations while the existing database and its recovery options are unverified. Shopify owns Store Credit balances, but BridgePoint's database holds sessions, merchant settings, grant records, and duplicate-grant protection. A blank database is not a substitute. Agree on the recovery path before making production changes.

### Postgres migration history

The exact initial migration applied on 2026-05-01 was recovered and verified against the recorded SHA-256 `ea22aec78d7d5c701c05f2529108162f39936816830e41f0c422e8faae3d5572`. Restore it byte-for-byte for historical consistency, retain the original two June migrations (not the `IF NOT EXISTS` patch), and apply the new forward migration removing only the actor defaults. Legacy InviteJob/InviteDelivery models and tables are retained; they are not an active feature. On 2026-12-31, read-only inspection found only the initial migration applied and all six app tables empty. Verify those facts again, ensure a recoverable backup, and compare the entire schema/checksums before any authorized deployment. Do not reset, edit migration history, mark an already successful migration resolved, or silently drop legacy tables.


## Staging, then cutover

1. Inspect/recover the existing database separately; confirm its latest usable backup before doing any migration. If useful, stage with a dedicated Shopify dev app, dev store, and isolated Postgres DB. Do not point a staging app at production.
2. Use the existing Fly.io app or an isolated staging app and verify its Machine sizing before use. Supply `SHOPIFY_APP_URL`, `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SCOPES`, `SHOPIFY_BILLING_TEST_MODE`, `SUPPORT_URL`, `DATABASE_URL`, and `DIRECT_URL` in the host's protected settings. The app uses the platform-provided `PORT` and binds to `0.0.0.0`.
3. For Postgres use TLS (`sslmode=require` or stronger). Use Supabase direct with IPv6 where available, or its Session pooler on port 5432 if the app host routes IPv4 only. Use a non-transaction connection for `DIRECT_URL`; the runtime and migration URLs must target the same database and schema. Verify region and connection limits before raising concurrency. The Fly.io release configuration uses the migration command, which fails closed unless `BRIDGEPOINT_MIGRATIONS_APPROVED=yes` is expressly enabled after verifying the target and recovery point. Remove the approval after the authorized release. It is a guard, not a substitute for inspecting real data and backups.
4. Verify `/healthz` (process), `/readyz` (readable session table), `/privacy-policy.html`, `/terms-of-service.html` and `/support` over HTTPS. Verify the support destination actually works. Do not use a personal mailbox without the owner's approval. A passing health check does not verify Shopify, billing, or a backup.
5. For the approved production origin, update only `application_url` and the exact `/auth/callback` in `shopify.app.bridgepoint.toml` and align the service environment with it. Keep the existing Shopify app ID, scopes and relative webhook routes; do not replace credentials during the cutover. Confirm both host and Shopify configuration are consistent before changing live traffic. Run the strict precheck and Shopify CLI validation. The current checked-in Fly.io URL is intentionally unchanged; verify actual app and Shopify settings before release.
6. Coordinate a rollback window before changing Shopify targets. Record the prior Shopify app version, origin, and release; the old origin currently fails and is not a usable rollback until verified healthy. Keep one writer against the verified production DB and do not roll back a DB migration blindly. After an approved deployment, run the real smoke test with test merchants, not real balances.

## App Store acceptance and launch gates

- **Billing:** [Shopify App Pricing](https://shopify.dev/docs/apps/launch/billing) is the current default for new public apps. BridgePoint uses Billing API recurring plus capped usage charges. Verify this app's billing mode and eligibility in Partner Dashboard; if Shopify App Pricing is required for this submission, implement and test that migration before submission. Do not opt in merely to inspect the UI.
- **Webhook:** Shopify recommends responding within [five seconds](https://shopify.dev/docs/apps/build/webhooks/verify-deliveries). Measure end-to-end staging p95/p99 for `orders/paid` and confirm no lost or doubled credit on retries, including failures/timeouts. This handler still does billing and credit work synchronously. If it cannot reliably meet the budget, use a durable queue before launch; never return success before persisting the event.
- **Review:** Use [Shopify's App Store guidance](https://shopify.dev/docs/apps/launch/shopify-app-store/best-practices). Confirm protected customer data, supported API version at submission, listing and pricing, privacy disclosures and contacts, screenshots, and review credentials. Use `docs/release-checklist.md` and #40–#48 for evidence. No legal text is deemed approved by linking the support page.
- **Daily retry:** The existing authenticated `POST /api/internal/order-paid-retries` endpoint is intended to be called with `Authorization: Bearer $ORDER_PAID_RETRY_JOB_SECRET` from a separately configured scheduler. No scheduler is enabled by this import; check due-row handling, no duplicate grants, and failed events before a retry row exists. A once-daily call is not a guarantee against Free-plan database pausing.
- **Smoke test:** Install, uninstall/reinstall, verify OAuth, embedded app, plan approval/cancellation/test usage, manual grant, automatic grant + retry idempotency, and legal/support pages. Record timings and redacted results; do not use live merchant orders for this check.

```bash
npm run ci:local
npm run release:precheck -- --env-file .env.production.local --strict-env
npm run release:validate-config
# With verified HTTPS hosting in place:
npm run release:smoke-http -- https://your-approved-host
```
