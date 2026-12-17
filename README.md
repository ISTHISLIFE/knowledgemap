# Atlas

Atlas is a personal learning workspace with a nested roadmap canvas, topic notes and resources, reflections, and a Today view. Start with a learning goal, review a starter roadmap, and choose **Start learning** to save it and open the first activity. You can also add tasks and subjects manually.

## Local development

Local runs open an account screen. Choose **Continue as Developer** to use the development account; no password is required. **Settings → Account → Sign out** ends the current session. Sessions persist across browser and server restarts for 30 days, and signing out revokes the session on the server. The development account owns the existing local workspace, so existing roadmaps and tutor links continue to work. Session tokens are kept in HttpOnly cookies; only their hashes are stored in the ignored `data/dev-sessions.json` file.

Google and email are displayed as future sign-in options. Development authentication is a local testing adapter using the same session/account interface as cloud authentication. It is not a public identity provider, and currently exposes one local account. Cloud deployments continue to use Supabase authentication. `ATLAS_AUTH=none` disables the development sign-in screen for isolated legacy tests; normal local runs enable it by default. The standalone tutor remains a single-user local service; user authorization for its browser API is a separate production milestone.

Use Node.js 22 or later. Run these commands in PowerShell to open Atlas on port 3002 with a disposable workspace and the built-in linear algebra example.

```powershell
npm ci
$env:ATLAS_STORAGE = 'local'
$env:ATLAS_WORKSPACE_FILE = Join-Path $env:TEMP ("atlas-" + [guid]::NewGuid() + ".json")
node server.mjs
```

Open [localhost:3002](http://localhost:3002). Set `PORT` before starting to use a different port. To keep a local workspace in `data/workspace.json`, omit `ATLAS_WORKSPACE_FILE`. The file is created on the first successful save. You can also copy the placeholder settings from [.env.example](.env.example) to a private `.env` and start with `npm start`. Set `ATLAS_STORAGE=local` explicitly for either command.

Local JSON mode serves one workspace on loopback. Cloud mode uses email/password accounts and one private workspace per Supabase account. New cloud accounts open the goal form. Without OpenAI settings, Atlas uses a clearly labeled, deterministic planning template. Connected AI supports starter generation, board-specific task drafts, and tutoring with the selected task’s saved context.

## Roadmap controls

Scroll over the canvas to zoom around the pointer (0.1%–1600%), drag empty space to pan, or use **Fit board** to see the whole roadmap. Tasks progress from the bottom upwards on fixed prerequisite levels.

**Learning** mode locks positions and arrows. **Edit** mode enables prerequisite editing and horizontal placement on a grid. Ready, blocked, in-progress and complete states explain the next available steps. Unfinished subject prerequisites block dependent tasks in both modes.

Use **Add task**, **Add subject** and **Use chatbot** in the top-right toolbar. The assistant can ask brief clarifying questions and draft directly from a clear request or your answer. **Depth** selects broad concepts, balanced concepts and skills, or detailed learning steps. **Width** sets the draft topic count from 1 to 20 using the minus/plus buttons or number field. These preferences are remembered in this browser and apply to new drafts, refinements and retries. Proposed topics still need approval. Settings contains the Quest/Cards view switch, Today and Habits. Task details include **Convert task to subject**, which preserves notes, resources, reflections and arrows while adding a child roadmap.

## Learn in the separate tutor

In local mode, **AI API settings** in Roadmap Settings and **AI provider** in Tutor Settings edit the same saved provider when the tutor connection is configured. Save the API key once in either app; both immediately use that endpoint, model and API format. Settings survive sign-out and server restarts. A blank key keeps the saved credential for the same endpoint. Changing the endpoint requires a new key. Responses and Chat Completions are supported; **Test connection** checks the draft without saving it.

The tutor owns the shared configuration in its ignored `data/provider.json` (or `TUTOR_PROVIDER_CONFIG_PATH`). Keys never appear in browser responses and are protected with Windows DPAPI on Windows, or owner-only file permissions elsewhere. Existing tutor settings become the shared settings automatically. Keep the tutor running for AI features. Existing standalone roadmap settings are retained but unused while sharing is enabled. Set `ATLAS_SHARED_AI=false` to use the independent roadmap `data/ai-provider.json` / `OPENAI_API_KEY` configuration instead. Hosted deployments continue to use deployment-managed credentials.

Open a saved task and click **Learn in tutor**. Atlas submits the task title and its description (the learning objective) to [Morrow](https://github.com/ISTHISLIFE/tutor) and opens the prepared lesson inside the roadmap. There is no second form to submit. An unchanged task resumes its previous lesson; changing the title or description creates a fresh lesson with the same shared progress. Custom tasks require an AI provider configured in the tutor's Settings.

The embedded tutor panel immediately displays a loading screen with the task title, current stage and elapsed time while the lesson is prepared. It opens the tutor automatically when ready. Use **Back to roadmap** or Escape to close the panel and return to your selected task. If preparation fails, the error remains visible in the panel so you can return to the roadmap and retry.

Generate a random token, for example with `python -c "import secrets; print(secrets.token_urlsafe(32))"`. Put the same `TUTOR_INTEGRATION_TOKEN` in both apps' private `.env` files. In Atlas, also set:

```dotenv
ATLAS_TUTOR_API_URL=http://127.0.0.1:8000
ATLAS_TUTOR_URL=http://127.0.0.1:5173
TUTOR_INTEGRATION_TOKEN=your-generated-secret
```

Start the tutor with `npm run dev` in its own checkout and Atlas with `npm start`. For a built tutor served by FastAPI, change `ATLAS_TUTOR_URL` to `http://127.0.0.1:8000`. URLs are exact origins without trailing slashes. Only the Atlas server receives the token; browsers receive an opaque session URL. The task description is passed in full up to 4,000 characters. Older, longer descriptions must be shortened explicitly before launch.

Both apps provide **Not learnt**, **Learning**, **Competent**, and **Mastered** self-ratings. Atlas saves a chosen rating immediately and attempts to sync it to connected tutor sessions. Competent and Mastered ratings count as completed tasks and unlock dependents; choosing Not learnt or Learning makes a task unfinished again. Ratings sync again on returning to Atlas, on task selection, and every 15 seconds while the roadmap is visible and no input or dialog is active. **Sync tutor progress** retries manually. If both apps changed the rating, task details let you choose which to keep. Leave the roadmap open for automatic sync; offline changes retry when it is reopened. Linked task placements share ratings; notes and assessment scores retain their existing behavior.

The integration uses a versioned API rather than importing tutor internals or sharing databases. See [ROADMAP_TUTOR_CONTRACT.md](ROADMAP_TUTOR_CONTRACT.md). The tutor currently has a single-user browser API; use this connection locally or behind a private access boundary. A public multi-user site needs tutor accounts, session ownership checks, and authenticated browser launches before exposing sessions to users.

## Backups and recovery

Use **Settings → Export backup** to save a workspace before upgrades. A validated import replaces the workspace in one save and preserves existing topic links. The reader supports schema versions 1 and 2. Version 1 roadmaps are presented as subjects under the root. Use the backup UI to move local data into an account after setup.

New placements have separate topic identities unless you explicitly link them. Linked task placements share progress and review dates. Each subject completes only when all tasks in its own roadmap, including nested subjects, are complete; empty subjects stay incomplete. Each placement keeps its own notes, resources, reflections, and arrows. Deletion is reversible from **Recently deleted** when the saved connections can be restored. Workspace Undo can restore the earlier board and its proposal together during the browser session.

Recovery copies are scoped to the browser tab and account. A copy based on the current revision can be recovered. For older copies, Atlas offers export or discard. Settings can export a draft from an older version of Atlas in local mode. Sign out of a shared browser when you finish.

## Verification

```powershell
npm test
npm run check
npm run build
npm run smoke
# With the tutor checked out alongside this repository, and its Python dependencies installed:
npm run test:integration -- ../tutor
```

The build writes the static app to `dist/`. The smoke test starts a disposable loopback server and tests against synthetic data. See [DEPLOYMENT.md](DEPLOYMENT.md) for cloud setup, integration checks, and current limits.


To test planning with the configured shared AI provider (makes real model calls):

```powershell
node --env-file=.env scripts/planning-live.mjs
```

This uses a disposable roadmap server and workspace. It checks an ambiguous request followed by the learner's answer, all three depth settings at a fixed width of four, widths one and twenty, draft approval, and persistence across a process restart. Generated content is written to the ignored `data/planning-live-results.json` for reviewing depth differences. Add `--ui` to leave the disposable test server running for browser checks; send Enter to stop it and remove its temporary workspace. The normal `npm test` suite uses mocked AI and makes no provider calls.
