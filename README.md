# Atlas — local learning workspace

A first working prototype of a personal knowledge atlas. Node.js 22+; no package installation required.

## Run

```powershell
npm start
```

Open http://localhost:3002. The server binds only to loopback. Port 3000's existing application is unaffected.

## Included

- Two node types: tasks for learning/work and subjects that own another roadmap. Subjects can contain further subjects at any depth.
- Draggable canvas nodes, background panning, zoom, fit-to-board, automatic layout, and visible prerequisite connections.
- Breadcrumbs and a subject tree for navigation between the whole knowledge base and focused boards.
- Search across all node titles, descriptions, notes, introductions, and resource titles, with each result's full subject path.
- Editable introductions, objectives, and prerequisites. Cyclic prerequisites and subject containment cycles are rejected.
- Separate task completion and understanding, recursive branch completion totals, and task moves that preserve notes and learning history. Moving a task removes its old board connections, as explained in the move dialog.
- Notes, saved resource links, self-assessed understanding, reflection attempts, next-day review, and a Today view.
- Reviewed starter roadmap creation without keys; optional real AI drafts and topic-aware tutoring.
- Local file persistence with atomic replacement, revision checks, browser draft recovery, JSON export/import.
- A populated linear algebra example to explore immediately. Its initial progress is demonstration data, not your assessment.

## Optional AI

Copy `.env.example` to `.env`, enter `OPENAI_API_KEY` and an `OPENAI_MODEL` available to your account, then restart. Never commit `.env`. No key needs to be pasted into chat. Without both settings, the app offers a clearly labelled generic planning template; it does not pretend to generate a tailored AI curriculum. Connected AI sends the goal, or the selected topic/notes/resources and question, to OpenAI. Responses are general tutoring, not verified grading. Linked pages are not fetched.

## Storage and migration

`data/workspace.json` is created on the first save. `src/repository.mjs` owns the `load()` and `save(workspace, expectedRevision)` contract. The frontend uses only `/api/workspace`; it has no filesystem or database credentials. `schemaVersion` handles export format evolution; `revision` protects against stale writes. Export backups before upgrades.

Schema v2 introduces a root knowledge-base roadmap, `task` / `subject` node types, persisted node positions, and `childRoadmapId` on subjects. The shared domain module `public/model.js` validates ownership and ancestry. Each node belongs to one board, and each non-root board belongs to exactly one subject. Older v1 workspaces and imports are upgraded without removing task notes, resources, attempts, or prerequisite connections. Existing roadmaps appear as subjects under the root. A pre-upgrade backup of this workspace is stored at `data/workspace.before-nested-v2.json`.

For a Supabase transition, implement the same repository contract on the server, introduce authenticated users and workspace memberships, and migrate private records to tables for roadmaps, sections/placements, topics, relations, sources, and attempts. Enforce ownership through RLS and server authentication. Perform the revision check plus write in one database transaction/RPC. Import the existing JSON through a one-time validated migration. Do not expose a service role key to the browser. The initial `workspaceId` is a migration boundary, not an authentication implementation.

This prototype is a single-user local app. Public hosting requires authentication, access-control tests, per-user AI rate/cost limits, backups and database migration. Supabase is intentionally not connected yet and needs no credentials now.

## Verification and limits

`npm test` checks repository persistence, concurrent/stale writes, import validation, prerequisite cycles, lossless v1 migration, nested ancestry, recursive task totals, and invalid containment. UI is buildless HTML/CSS/JS. Browser checks covered nested subject creation, moving an existing task while preserving its notes, node dragging across reload, and global note search returning the correct nested context.

The canvas grows with node positions within a bounded 20,000-unit coordinate space. Deletion/undo, moving whole subjects, shared task placements across boards, automatic grading, and full offline use remain future work. Live AI calls require credentials and have not been verified in this environment. Local operation requires no API keys.
