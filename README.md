# Make A Tech Home Care

Responsive care-marketplace prototype for UCI SWE 117. The site is hosted at https://makeatechhomecare.org on Cloudflare Workers Static Assets.

Team setup and planning inputs are tracked in the [planning intake guide](docs/planning-intake.md) and [issue #1](https://github.com/r-bae/MakeATechHomeCare/issues/1). The [PRD draft](docs/PRD.md) uses the sponsor context supplied October 28 and proposes a caregiver/organization operations focus. Its detailed requirements await review; the current marketplace demo is an earlier concept.

## Implemented

- Supabase email/password client accounts, email confirmation, password recovery, and profile persistence.
- Separate client, caregiver, and administrator authorization, enforced in Postgres rather than browser state or user-editable JWT metadata.
- Public caregiver applications protected by Cloudflare Turnstile and server-side verification.
- Administrator review decisions with audit history. Approved caregivers receive invitations to set credentials and enter their workspace.
- Caregiver city and hourly-rate preferences. Revoking approval removes protected data access even with an existing session token.

Care search and booking screens are still fictional demonstrations. No booking transactions, payments, clinical records, document uploads, or messaging are implemented. Do not submit patient information.

## Development

Use Node 22.12 or newer. Dependencies are pinned in the lockfile.

```sh
npm ci
cp .env.example .env.local
# Supply this project's Supabase URL, publishable key, and Turnstile sitekey.
npm run dev
npm test
npm run build
```

Only `VITE_` configuration is embedded in the browser build. Never place database passwords, a service-role key, or the Turnstile secret in those variables. The local `.env.supabase.local` and `.env.functions.local` files are ignored by Git.

The public application endpoint accepts production Turnstile tokens for `makeatechhomecare.org` only. A local widget cannot bypass that hostname restriction. Use a separate project/function configuration and Turnstile test keys for local end-to-end form testing.

## Database and functions

The migration in `supabase/migrations/` constructs the schema and all access policies. `supabase/seed.sql` is deliberately empty; accounts and administrator rights are never implicitly recreated by a data reset.

```sh
supabase link --project-ref YOUR_PROJECT_REF
supabase db push
supabase secrets set --env-file .env.functions.local
supabase functions deploy caregiver-application caregiver-invitation --use-api
```

Run `supabase config diff` before pushing auth configuration. Production uses email confirmation, 12-character minimum passwords, and the explicit redirect URLs in `supabase/config.toml`. Supabase's default email service can restrict recipients and delivery volume. Configure a production SMTP provider before general public signup. Do not disable email confirmation as a workaround.

To bootstrap an administrator, an authorized operator with the service key and CLI access can run `node scripts/bootstrap-admin.mjs ADMIN_EMAIL`. This sends an invitation and assigns the private admin role. It is never available to browser code. Only use it for an explicitly approved administrator. If email delivery is unavailable, a one-time link is saved to the ignored owner-only `.env.admin-invite` file; never commit or share that file publicly.

## Verification

```sh
npm test
supabase db query --linked --file tests/database.sql
supabase db advisors --linked --type security --fail-on error
node scripts/test-integration.mjs
```

The SQL tests run in a rollback-only transaction. The API integration test creates disposable users and an application, tests real auth and RLS requests, then deletes its fixtures. Run it only in a dedicated development/test project with the required operator credentials.

Tests cover metadata forgery, self-approval denial, profile isolation, privileged-column denial, caregiver approval, approval-before-account-creation, direct application tampering, and revocation with an existing token. Keep these tests passing when changing authorization.

## Deployment

Build with `npm run build`, then deploy only `dist/` to Cloudflare. The initial deployment was performed using the Cloudflare connection and Workers direct asset-upload API. The Worker is `makeatechhomecare-demo`. The repository includes a compatible Wrangler configuration for later builds; authenticate to the intended account before deploying. Server-only secrets belong in Supabase, not the Worker asset bundle.

Course handouts, sponsor correspondence, recordings, graph exports, screenshots, and generated deliverable files are excluded from this repository. AI-assisted source has been reviewed and tested; the team should review and disclose its use according to course requirements.
