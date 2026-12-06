# Make A Tech Home Care

Care Rounds, a home care operations app for UCI SWE 117. The site is hosted at https://makeatechhomecare.org on Cloudflare Workers Static Assets.

Team setup and planning inputs are tracked in the [planning intake guide](docs/planning-intake.md) and [issue #1](https://github.com/r-bae/MakeATechHomeCare/issues/1). The [PRD draft](docs/PRD.md) uses the sponsor context supplied October 28. The app now implements the 17 Must Have use cases from Sprint Deliverable v3.0; the earlier marketplace screens (search, clinician profiles, booking, My Care) were removed.

## Implemented

- Supabase email/password client accounts, email confirmation, password recovery, and profile persistence.
- Separate client, caregiver, and administrator authorization, enforced in Postgres rather than browser state or user-editable JWT metadata.
- Public caregiver applications protected by Cloudflare Turnstile and server-side verification.
- Administrator review decisions with audit history. Approved caregivers receive invitations to set credentials and enter their workspace.
- Revoking approval removes protected data access even with an existing session token.
- **Care Rounds (UC-30 to UC-39)**:
  - Care teams in Solo, Shared or Led mode, set up by an administrator; the lead adds members.
  - Patient profiles with versioned notes.
  - Recurring care tasks, generated in Pacific time and correct across DST.
  - Prioritized rounds: overdue tasks, then overdue check-ins, then open windows by priority, then work due within 2 hours; ties go to the shorter drive.
  - Drive times between homes. Mapbox is used when `VITE_MAPBOX_TOKEN` is set; otherwise a straight-line estimate at 25 mph, labelled "approx."
  - Offline task completion with an idempotent sync queue.
  - Due and overdue reminders.
  - Assign, claim and hand off work.
  - Team and direct chat.
  - Emergency alerts that suggest the nearest on-shift caregiver, time out after 2 minutes, and escalate to "call 911".
  - Families linked to a patient can request help.

Care Rounds is not an emergency service. Reminders arrive in the app while it is open (Realtime, or local checks when offline). Web Push to a closed app is not implemented. The offline copy of a team is kept in the browser's local storage and cleared at sign-out. Payments, clinical records and document uploads are not implemented. Use fictional patient data only.

## Development

Use Node 22.12 or newer. Dependencies are pinned in the lockfile.

```sh
npm ci
cp .env.example .env.local
# Supply this project's Supabase URL, publishable key, and Turnstile sitekey.
npm run dev
npm test
npm run build
./scripts/test-db-local.sh   # migrations + SQL tests against a throwaway local Postgres
```

With the dev server running, `http://127.0.0.1:5173/?preview=caregiver#rounds` shows Care Rounds with fictional fixtures and no Supabase connection (also `lead`, `admin`, `family`). Preview mode exists only in development builds.

Only `VITE_` configuration is embedded in the browser build. Never place database passwords, a service-role key, or the Turnstile secret in those variables. The local `.env.supabase.local` and `.env.functions.local` files are ignored by Git.

The public application endpoint accepts production Turnstile tokens for `makeatechhomecare.org` only. A local widget cannot bypass that hostname restriction. Use a separate project/function configuration and Turnstile test keys for local end-to-end form testing.

## Database and functions

The migrations in `supabase/migrations/` construct the schema and all access policies. Care Rounds tables are read-only to the API: every write is a security-definer function that checks team membership and the status transitions. The audit log is append-only. On Supabase, `pg_cron` runs `private.sweep()` every minute (reminders, overdue and missed tasks, alert timeouts) and `private.nightly()` to generate occurrences. Enable the `pg_cron` extension before `db push`; the migration skips scheduling where it is unavailable. `supabase/seed.sql` is deliberately empty; accounts and administrator rights are never implicitly recreated by a data reset.

```sh
supabase link --project-ref YOUR_PROJECT_REF
supabase db push
supabase secrets set --env-file .env.functions.local
supabase functions deploy caregiver-application caregiver-invitation team-invitation --use-api
```

Run `supabase config diff` before pushing auth configuration. Production uses email confirmation, 12-character minimum passwords, and the explicit redirect URLs in `supabase/config.toml`. Supabase's default email service can restrict recipients and delivery volume. Configure a production SMTP provider before general public signup. Do not disable email confirmation as a workaround.

To bootstrap an administrator, an authorized operator with the service key and CLI access can run `node scripts/bootstrap-admin.mjs ADMIN_EMAIL`. This sends an invitation and assigns the private admin role. It is never available to browser code. Only use it for an explicitly approved administrator. If email delivery is unavailable, a one-time link is saved to the ignored owner-only `.env.admin-invite` file; never commit or share that file publicly.

## Verification

```sh
npm test
supabase db query --linked --file tests/database.sql
supabase db query --linked --file tests/care_rounds.sql
supabase db advisors --linked --type security --fail-on error
node scripts/test-integration.mjs
```

The SQL tests run in a rollback-only transaction. The API integration test creates disposable users and an application, tests real auth and RLS requests, then deletes its fixtures. Run it only in a dedicated development/test project with the required operator credentials.

Tests cover metadata forgery, self-approval denial, profile isolation, privileged-column denial, caregiver approval, approval-before-account-creation, direct application tampering, and revocation with an existing token. Care Rounds tests cover cross-team isolation, first-claim-wins with 409, idempotent replays, server-time substitution for bad device clocks, the append-only audit log, the Solo one-caregiver rule, DST-correct generation, overdue reminders and their single repeat, location deletion at end of shift, and alert dispatch through timeout and escalation. Keep these tests passing when changing authorization.

## Deployment

Build with `npm run build`, then deploy only `dist/` to Cloudflare. The initial deployment was performed using the Cloudflare connection and Workers direct asset-upload API. The Worker is `makeatechhomecare-demo`. The repository includes a compatible Wrangler configuration for later builds; authenticate to the intended account before deploying. Server-only secrets belong in Supabase, not the Worker asset bundle.

Course handouts, sponsor correspondence, recordings, graph exports, screenshots, and generated deliverable files are excluded from this repository. AI-assisted source has been reviewed and tested; the team should review and disclose its use according to course requirements.
