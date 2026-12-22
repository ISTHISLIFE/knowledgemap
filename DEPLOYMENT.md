# Deploy Atlas with Vercel and Supabase

## Environment

Use Node.js 22 or later. In Vercel, select the **Other** framework preset and the repository root. [vercel.json](vercel.json) sets `npm run build` and `dist/` as the static output. Vercel serves the functions under `/api/` from [api/](api/). Set the environment for every deployment that will serve Atlas.

| Variable | Where and what to set |
| --- | --- |
| `ATLAS_STORAGE` | `supabase` on Vercel, also the default. Set `local` explicitly for loopback JSON development. |
| `ATLAS_ORIGIN` | The exact application origin in Supabase mode, such as `https://atlas.example.com`, with no trailing slash. Set a separate exact origin for any preview environment you use. |
| `SUPABASE_URL` | HTTPS project API origin, such as `https://PROJECT_REF.supabase.co`. Required in Supabase mode. |
| `SUPABASE_PUBLISHABLE_KEY` | The project's `sb_publishable_…` key. Queries use the signed-in user's bearer token and database RLS. Keep service-role and secret keys out of Atlas configuration. |
| `OPENAI_API_KEY` | Optional server-side provider credential. Set together with `OPENAI_MODEL`. No local key files are deployed. |
| `OPENAI_API_BASE` | Optional compatible provider root; defaults to `https://api.openai.com/v1`. OpenRouter uses `https://openrouter.ai/api/v1`. |
| `OPENAI_API_PROTOCOL` | `responses` (default) or `chat` for compatible Chat Completions providers. |
| `OPENAI_MODEL` | A Responses API model available to the account. Enable it together with the API key. |
| `ATLAS_TUTOR_API_URL` | Optional trusted tutor API origin, without a trailing slash. Use HTTPS outside loopback. |
| `ATLAS_TUTOR_URL` | Browser-facing tutor origin. Defaults to the API origin; local Vite uses `http://127.0.0.1:5173`. |
| `TUTOR_INTEGRATION_TOKEN` | Required with the tutor API URL. Must match the tutor server's secret. Never use a browser-prefixed environment variable. |
| `PORT` | Optional port for `node server.mjs`, default `3002`. |
| `ATLAS_WORKSPACE_FILE` | Optional local-mode JSON file path. The default is `data/workspace.json`. Point test runs at a disposable file. |
| `VERCEL` | Vercel's platform marker. If present, local JSON mode is refused. Vercel entry points always require cloud mode. |

Access the app from its configured origin. Configure domain aliases to redirect to that origin at the hosting layer. The API checks the host and requires the exact origin on mutations. Keep production and preview credentials scoped to their environments. Vercel serves the static app and API with CSP and cache-control headers. The canvas uses inline style attributes for positioning and bundled system font stacks.

## Supabase migration

1. Create a Supabase project. Before opening Atlas to users, apply [001_workspaces.sql](supabase/migrations/001_workspaces.sql) through the project's SQL editor or run `supabase link --project-ref PROJECT_REF` and `supabase db push` from the repository root using the Supabase CLI.
2. Confirm `public.workspaces` has RLS enabled. Check that `authenticated` has SELECT and column-specific INSERT and UPDATE grants, while `anon` has no workspace access. The owner column is immutable for authenticated callers, and there is one workspace per account.
3. Enable the Email auth provider and email confirmation. Set **Site URL** to the exact application origin, such as `https://atlas.example.com`. Add the exact `https://atlas.example.com/api/auth` URL under **Redirect URLs**. For a configured staging origin, allow its own `/api/auth` URL too. Configure SMTP for the intended delivery volume.
4. In **Authentication → Email Templates → Confirm signup**, set the link to the Atlas callback and use the token hash. HTML templates use `&amp;` between query parameters.

   ```html
   <a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&amp;type=email">Confirm your Atlas email</a>
   ```

   Atlas supplies `{{ .RedirectTo }}` as the allowed `/api/auth` URL. The callback sends the browser to Atlas, where the learner clicks **Confirm email** to exchange the hash. The login response sets host-only `Secure`, `HttpOnly`, `SameSite=Lax` cookies over HTTPS. Keep Supabase's default refresh token reuse interval for overlapping requests.

5. After the migration and Auth setup, configure Vercel and deploy when authorized. Before inviting users, verify the checks below. Import an existing backup once from **Settings → Import backup** while signed in to the account that should own it.

For local integration with a test Supabase project, set `ATLAS_STORAGE=supabase`, `ATLAS_ORIGIN=http://localhost:3002`, the project's URL and publishable key, and allow `http://localhost:3002/api/auth` in that project's Redirect URLs. Use HTTP only on loopback. Use a separate development project when testing confirmation email settings.

## Verify

```powershell
npm ci
npm test
npm run check
npm run build
npm run smoke
```

The local suite uses synthetic workspaces and fake provider responses. For a live verification after setup:

1. Open the HTTPS origin signed out. Verify `GET /api/config` reports Supabase and `GET /api/workspace` returns 401. Check the Content Security Policy, frame, MIME, referrer, permissions, and cache headers.
2. Register two test accounts in separate browser profiles. Check email confirmation, sign-in, both HttpOnly cookies, refresh after access expiry, and sign-out. Save a distinctly titled roadmap in each and verify each profile shows its own workspace.
3. Use the Supabase JS SDK with the project publishable key and each test account's session. As account A, query `workspaces` filtered by account B's owner ID and expect zero rows. Attempt an update using the same filter and expect zero updated rows. Attempt an insert claiming B's owner ID and expect an RLS denial. Repeat as B against A. Query anonymously and expect denied access. A SQL editor administrator bypasses RLS, so run these checks as the authenticated callers.
4. Open two tabs of the same account. Save in one tab and confirm the other tab's stale PUT returns 409. Reload the stale tab and verify its recovery copy offers export/discard. Try importing a malformed backup and verify the saved revision and contents remain unchanged.
5. Without OpenAI configured, draft and accept a starter roadmap and open **Today**. With OpenAI configured, test a reviewed draft on the selected board and a tutor request after changing a note. Verify the notes appear after reload and the tutor UI discloses what it sends.

## Operating limits

The independent tutor connection is suitable for a private pilot. The tutor Vercel setup requires its own hosted Postgres and shared pilot login; follow its DEPLOYMENT.md. Pilot users share one tutor workspace. Atlas account scoping prevents accidental connection identity collisions, but the tutor has no per-user ownership isolation. Do not expose that API as a public multi-user service. Tutor accounts, per-session authorization, and user-bound launch grants are required for the eventual public website. A shared server token alone does not provide browser authorization. API origins must be HTTPS in a hosted setup. Lesson generation must finish within the hosting platform's request duration; the adapter timeout is 120 seconds, while this repository's Vercel function limit is 300 seconds. A background launch-job contract is a future extension for longer lessons.

- One whole-workspace revision is saved at a time. Conflicting edits require reload and manual recovery. Draft approval uses the reviewed workspace revision, so later saves can require a fresh draft. Browser recovery is tab and account scoped. Export durable backups separately.
- The local JSON repository supports one server process. Supabase mode uses one JSONB workspace per account and an atomic revision match. Workspace request bodies are limited to 2 MB. Larger workspaces need a storage and concurrency redesign.
- Tutor requests send OpenAI the question, the selected task's title and objective, up to 8,000 characters of its introduction, up to 12,000 characters of notes, and the first 20 saved resources with up to 1,000 characters per excerpt. Atlas doesn't fetch linked URLs. AI requests use `store: false` in the Responses API and remain subject to provider data handling.
- AI inputs, outputs, and request duration are bounded. Configure provider budgets for pilot use. Persistent per-account quotas, usage reporting, password resets in Atlas, and full offline sync are outside this implementation. Use a private pilot until the live verification is complete.
- Live Vercel execution, Supabase Auth and RLS, and OpenAI responses require configured external accounts for integration checks.

Provider setup references [Vercel project configuration](https://vercel.com/docs/project-configuration/vercel-json), [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), and [Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls).


## Two independent Vercel projects: private-pilot launch

Import `knowledgemap` and `tutor` as separate Vercel projects. For this repository use **Other**, Node.js 22 or 24, root directory `.`, build `npm run build`, output `dist`. For tutor use **FastAPI**, Python 3.12, no output directory override; its repository builds both React and Python. Use the branch containing these deployment commits.

1. Prepare the roadmap Supabase database/auth using the migration above. Set `ATLAS_STORAGE=supabase`, `ATLAS_ORIGIN`, `SUPABASE_URL`, and `SUPABASE_PUBLISHABLE_KEY` in this Vercel project. Development login/local JSON files are deliberately unavailable on Vercel.
2. Set this project's `OPENAI_API_KEY`, `OPENAI_MODEL`, and optional `OPENAI_API_BASE` / `OPENAI_API_PROTOCOL`. These remain independent of the tutor. For OpenRouter use its API root, `chat`, and the exact model ID. Re-enter the desired key in Vercel; local saved API files are excluded from deployment.
3. Deploy the roadmap independently first: leave all three tutor integration variables unset. Verify sign-in, save, reload, AI draft, learning-level updates and sign-out/in persistence. Limit roadmap registrations to invited pilot users in Supabase Auth settings.
4. Prepare and deploy the tutor using its `DEPLOYMENT.md`: hosted Postgres plus required `TUTOR_PILOT_PASSWORD`, and separate `TUTOR_API_*` settings. Pilot credentials protect one shared tutor workspace, not separate user accounts. Verify its standalone flow before connecting the two apps.
5. Optionally connect the sites by adding the tutor HTTPS origin as both `ATLAS_TUTOR_API_URL` and `ATLAS_TUTOR_URL`, with a matching `TUTOR_INTEGRATION_TOKEN` in both projects. Set the roadmap HTTPS origin in the tutor's `TUTOR_FRAME_ANCESTORS`. Redeploy both projects after environment changes.
6. Sign in at the standalone tutor first. If embedded authentication is blocked, **Open tutor in new tab** keeps the same session and shared progress. Vercel Deployment Protection is a separate platform gate: for protected previews use independent apps until trusted automation access is configured; the application bridge token does not bypass it.

Hosted API settings are deployment-managed; `ATLAS_SHARED_AI=false` is only relevant to local mode. To use the same provider account on both hosted sites, set its credentials separately in each Vercel project. Never add API keys, connection strings, pilot passwords or local `.env` files to Git.

Existing local roadmaps are not automatically uploaded: export a backup locally, then import it while signed in to the intended hosted Atlas account. For existing tutor sessions/progress, use the tutor's empty-database import procedure before its first hosted request. Keep preview and production databases separate.

These files prepare deployments; they do not create Vercel projects, provision databases, publish the sites, or confirm live HTTPS behavior. Finish the post-deploy verification before sharing pilot access.

For an invitation-only pilot, set `ATLAS_PILOT_EMAILS` to a comma-separated list of allowed account emails. The server rejects other registrations, sign-ins and authenticated API access even if a valid Supabase session exists. Provision the invited account in Supabase Auth before opening the pilot.

## Personal accounts

See [ACCOUNT_SETUP.md](ACCOUNT_SETUP.md) for Google, GitHub, email confirmation, and per-user database setup. Personal accounts replace the shared tutor Basic-auth pilot when `TUTOR_AUTH=supabase`.
