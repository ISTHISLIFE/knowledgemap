# Atlas

Atlas is a personal learning workspace with a nested roadmap canvas, topic notes and resources, reflections, and a Today view. Start with a learning goal, review a starter roadmap, and choose **Start learning** to save it and open the first activity. **New roadmap** is available in Settings. You can also add tasks and subjects manually.

## Local development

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

Use **Add task**, **Add subject** and **Use chatbot** in the top-right toolbar. Settings contains the Quest/Cards view switch, Today, Habits and New roadmap. Task details include **Convert task to subject**, which preserves notes, resources, reflections and arrows while adding a child roadmap.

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
```

The build writes the static app to `dist/`. The smoke test starts a disposable loopback server and tests against synthetic data. See [DEPLOYMENT.md](DEPLOYMENT.md) for cloud setup, integration checks, and current limits.
