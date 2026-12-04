# Atlas Vercel Production Readiness Implementation Plan

> **For Hermes:** Use Codex CLI to implement this plan task-by-task, then independently verify every acceptance criterion.

**Goal:** Turn the existing local Atlas prototype into a secure, account-owned application that preserves local development, can be deployed to Vercel with Supabase persistence, and restores the core goal-to-study-to-review loop in `PRODUCT_PLAN.md`.

**Architecture:** Keep the dependency-light browser application and shared domain modules. Extract the HTTP/API layer so both the local Node server and Vercel Functions use the same handlers. Use Supabase Auth plus an RLS-protected `workspaces` table for cloud persistence, with the current JSON repository retained only for explicit local development. Use HttpOnly same-site cookies for browser sessions, caller-scoped Supabase access for RLS, whole-workspace optimistic revisions initially, and server-side OpenAI access.

**Tech Stack:** Node.js 22+, browser ES modules, Vercel Functions, Supabase Auth/Postgres/RLS, `@supabase/supabase-js`, Node test runner.

---

## Acceptance criteria

- `npm test`, syntax checks, and `npm run build` pass from a clean checkout.
- `dist/` contains the deployable static app; Vercel Functions live under `api/`; `vercel.json` configures headers and routing without exposing secrets.
- Cloud mode requires Supabase configuration and authenticated users; one user cannot read or write another user's workspace. Local JSON mode remains available only outside Vercel when explicitly selected.
- A Supabase SQL migration creates the workspace table, enables RLS, revokes unsafe grants, and adds least-privilege authenticated policies.
- Server-side request decoding preserves split UTF-8, enforces raw byte limits, validates origins/hosts, and returns appropriate status codes.
- Imported identifiers cannot inject markup; CSP and other security headers are present; no third-party font request is required.
- Recovery snapshots retain their base revision, stale recovery never silently overwrites newer server data, and drafts are scoped per browser tab.
- All writes use one browser coordinator or otherwise preserve optimistic concurrency and roll back invalid local mutations.
- Moving/deleting/restoring tasks cannot leave invalid proposal references or silently lose proposal connections.
- Duplicate edges, malformed dates, invalid IDs, malformed trash, and unsupported schema values are rejected.
- Topic reuse is explicit rather than inferred solely from normalized titles; renames and deletion of an original placement do not leave stale canonical state.
- Goal-first onboarding can create a reviewed starter roadmap with a no-key fallback; generated data is validated before one atomic save.
- Today is reachable and displays a bounded, explained list of due reviews, active work, and useful next tasks.
- AI proposals are tied to a base revision and cannot silently target an unrelated board; tutor requests flush pending note edits and disclose that selected notes/resources are sent.
- Deployment documentation lists every Vercel/Supabase/OpenAI environment variable, migration step, callback URL, local command, verification command, and known remaining limitation.

## Task 1: Create a safe standalone repository baseline

**Files:** Existing project plus `.hermes/plans/2026-12-04_163555-vercel-production-readiness.md`.

1. Initialize a Git repository in `YOUv1` so Git no longer inherits `C:\Users\james\.git`.
2. Verify `.env`, `data/`, `node_modules/`, `dist/`, and Vercel local state are ignored.
3. Run the existing 28-test suite and syntax checks.
4. Commit an immutable baseline before implementation.

## Task 2: Extract a shared API layer and fix transport correctness

**Files:**
- Create `src/http.mjs`
- Create `src/api.mjs`
- Modify `server.mjs`
- Create `api/config.mjs`, `api/session.mjs`, `api/auth.mjs`, `api/workspace.mjs`, `api/assistant.mjs`, `api/tutor.mjs`, `api/generate.mjs`
- Add `test/http.test.mjs`, `test/api.test.mjs`

1. Add failing tests for split UTF-8, byte limits, method restrictions, status mapping, and same-origin checks.
2. Decode request buffers once, after enforcing a raw-byte limit.
3. Move route behavior into testable handlers shared by local HTTP and Vercel functions.
4. Keep secrets and provider calls server-side.

## Task 3: Add authenticated Supabase persistence

**Files:**
- Create `src/supabase.mjs`
- Create `src/supabase-repository.mjs`
- Create `supabase/migrations/001_workspaces.sql`
- Modify `.env.example`, `package.json`, API handlers
- Add `test/supabase-repository.test.mjs`

1. Add Supabase dependency and configuration validation.
2. Implement sign-up, sign-in, session refresh, sign-out, and HttpOnly cookie helpers.
3. Implement caller-scoped workspace load/save with atomic `revision = expected_revision` updates.
4. Add SQL for `workspaces(id, owner_id, data, revision, created_at, updated_at)`, RLS, least-privilege grants, and owner policies.
5. Keep `JsonRepository` only in explicit local mode and refuse it when `VERCEL` is set.
6. Test repository behavior with a fake Supabase adapter; document two-account RLS verification against a real project.

## Task 4: Make the browser authentication-aware and coordinate writes

**Files:**
- Modify `public/index.html`, `public/app.js`, `public/style.css`
- Create `public/persistence.js` if useful
- Add browser-oriented unit tests for the coordinator

1. Render sign-up/sign-in when cloud mode returns 401.
2. Add sign-out and account state to Settings.
3. Replace ad-hoc direct PUTs with one write coordinator.
4. Store recovery as `{tabId, baseRevision, savedAt, workspace}` under a tab-scoped key.
5. On stale recovery, offer export/discard rather than overwriting.
6. Roll back or reload after rejected structural writes.

## Task 5: Harden schema and rendering

**Files:**
- Modify `src/repository.mjs`, `public/model.js`, `public/proposals.js`, `public/app.js`
- Extend repository, identity, proposal, deletion, and routing tests

1. Constrain every persistent ID to a safe string format and escape all attribute values defensively.
2. Validate dates, lessons, goals, trash entries, proposal metadata, unique edges, and size limits.
3. Handle identical node centers without NaN routing.
4. Preserve proposal edges on restore or explicitly reject/preview the conflict.
5. Ensure move/delete operations update pending proposal references safely.
6. Stop automatic title-only identity linking; retain explicit `topicId` links and migrate existing IDs losslessly.
7. Keep canonical topic state valid when titles or source placements change.

## Task 6: Restore the core product loop

**Files:**
- Modify `public/app.js`, `public/model.js`, `src/assistant.mjs`, `src/api.mjs`, `public/style.css`
- Add `test/onboarding.test.mjs`, recommendation tests, assistant tests

1. Add a goal-first entry point with goal plus optional level/time fields.
2. Generate a small reviewed roadmap using OpenAI when configured and a clearly labeled deterministic fallback otherwise.
3. Validate and apply the accepted roadmap atomically as a subject with sections, tasks, and prerequisite edges.
4. Make Today reachable from primary navigation.
5. Bound recommendations and show reasons: due review, active learning, prerequisite-ready next task.
6. Flush edits before tutor calls and show the exact privacy disclosure.
7. Add `baseRevision` to proposals and constrain proposed board/action server-side.

## Task 7: Add Vercel build and security configuration

**Files:**
- Create `scripts/build.mjs`
- Create `vercel.json`
- Modify `package.json`, `public/style.css`, `.gitignore`
- Create or update `README.md`, `DEPLOYMENT.md`

1. Build static assets into `dist/` without copying secrets, workspace data, or backups.
2. Configure Vercel output and API functions.
3. Add CSP, frame, MIME, referrer, permissions, and cache headers.
4. Remove the Google Fonts import and rely on bundled/system fonts.
5. Document Vercel environment variables, Supabase migration, Auth redirect URLs, OpenAI configuration, and smoke tests.

## Task 8: Verify, review, and simplify

1. Run all tests, syntax checks, and production build.
2. Start local mode on a non-default port and exercise config, workspace, origin rejection, auth-mode behavior, starter roadmap, Today, move/proposal conflict, recovery, and import rejection.
3. Run a second read-only Codex review against the implementation and deployment requirements.
4. Fix every confirmed P0/P1 finding from the review.
5. Inspect `git diff`, verify no secret or real workspace data is staged, and report remaining limitations honestly.
