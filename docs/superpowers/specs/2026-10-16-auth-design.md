# Authentication and caregiver approval

This increment connects the existing responsive website to a dedicated free Supabase project. It implements client email/password signup, confirmation, login, logout, recovery, and profile persistence. Client, caregiver, and admin privileges are stored in a private database table, never in user-editable metadata.

Caregiver applicants submit professional profile information through a bot-protected public Edge Function. Their application creates no authenticated caregiver account. An authenticated admin reviews the application, records an approval or rejection with an audit entry, and can send an invitation after approval. The invited account can set a password and access its workspace. Approval checks also apply in database policies, so editing a URL or JavaScript cannot grant access. Revoking approval takes effect for the next database request, including existing sessions.

Only basic account and professional application data are persisted. No real clinical documents, bookings, payments, messages, or care delivery are implemented in this increment. Existing demonstrations remain labeled fictional; authenticated workspaces show real account state and truthful empty states instead of fictional patient data. The original visual design stays intact.

Database migrations reconstruct the schema independently of data. Policies are tested with two clients, an unapproved applicant, an approved caregiver, an admin, and anonymous requests. Privilege escalation, cross-account access, self-approval, and revoked access must fail. The first admin is provisioned by a deliberate operator action using the user's selected email; public signup cannot select admin.

Use pinned Supabase JS and Vite dependencies to bundle the existing vanilla JavaScript frontend. Deploy static assets to the existing Cloudflare Worker. Create a private GitHub source repository in a dedicated organization outside rthms; exclude course documents, research, generated output, credentials, and dependencies. Organization naming and the initial administrator email are pending user answers.

Implementation choices: private role storage, public profile tables with RLS, a narrow admin-only review RPC with an audit trail, server-side invitation delivery, Turnstile verification for anonymous application submissions, and a publishable browser key. Supabase's default email service may restrict delivery; custom SMTP must be configured if external signup and invitation emails are not available.
