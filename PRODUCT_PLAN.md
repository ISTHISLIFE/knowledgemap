# Roadmap Learning Workspace — Product Plan

Working draft · 19 November 2026

**Product promise:** Turn a learning goal into an editable roadmap, build a personal knowledge base inside it, and use practice and reflection to decide what to study next.

Confirmed direction: build a personal learning workspace for the owner first, with a foundation that can become a public product. AI generates the initial roadmap from a goal; the learner can start immediately or customise it when prompted. Manual creation remains a secondary route. The earlier application's summary is the basis for the review; no implementation was present in this project directory to assess.

The recommended foundation is a private, account-owned workspace with server-authoritative persistence and local draft recovery. Validate the experience through personal use before opening access to other learners. Audience and initial creation flow are settled; provider selection and detailed delivery estimates remain implementation decisions.

## 1. What the new version should accomplish

### Live application evidence

Inspected localhost:3000 on 19 November 2026. The root canvas contains Languages and Maths subject boards alongside task nodes. Maths opens into Multivariable Calculus and Linear Algebra. Linear Algebra contains connected concepts including vector notation, magnitude, scalar multiplication, addition, subtraction, unit vectors, dot product, and cross product. Completed nodes are visually distinguished with checks and struck-through labels. Breadcrumbs preserve the path through nested boards.

The persistent sidebar exposes an AI Manager for brainstorming and breakdowns, roadmap analytics, and habits. The dashboard presents a 365-day task-completion record; analytics exposes weekly activity and completion ratios; habits exposes a daily task goal and custom habits. These are observed interface capabilities, not verification of AI generation, persistence correctness, or learning effectiveness. The topic teaching/project interiors were not verified in this inspection.

**Extracted concept:** A personal visual knowledge atlas in which broad subjects open into increasingly detailed roadmaps, connected concepts represent a path through the subject, and each concept can become a place to study and retain knowledge. AI helps construct and develop the map, while progress and habits support continued use.

**Planning implication:** Preserve the nested spatial map as a primary product experience. Goal-based AI generation should build a roadmap inside this wider personal atlas, and offer reuse of relevant existing topics. The Today view is a useful entry point back into that atlas. The outline is an alternative navigation aid. Knowledge should remain useful after a learning goal is complete.

Observed usability issues to address: the inspected canvas had overlapping nodes and content outside the viewport; automatic layout, predictable fit-to-board navigation, and clear node-opening controls deserve early attention. A double-click during inspection opened a creation prompt rather than topic details, so creation and opening gestures should be unambiguous. Untyped arrows do not explain whether a connection means prerequisite, sequence, or association; make those meanings explicit. These observations do not establish whether existing arrows encode correct learning dependencies.

The roadmap is the organising structure of the knowledge base. Every topic has a durable workspace containing what the learner wants to understand, useful material, their own explanation, practice, and evidence of progress. Returning to a topic should restore that context without reconstructing it from chat history.

The central loop is:

**Describe a goal → receive an AI roadmap → start or refine → study a topic → explain or apply it → save useful knowledge → revisit it.**

A learner should always be able to answer:

- Where does this topic fit in my goal?
- What do I already understand, and what needs work?
- Which material supports this explanation?
- What is a useful next step, and why?

The first release is for the owner's daily learning. Design its records and service boundaries for independent accounts from the beginning, then validate with other self-directed learners before public release. Start personal validation with one subject the owner actually wants to learn. Then try a second, substantially different subject to test whether the structure generalises. Supporting any topic is a direction, not a claim that one assessment method suits every discipline.

## 2. Preserve and improve the earlier design

| Earlier feature | Proposed treatment |
|---|---|
| Nested subject canvases | Preserve hierarchy, breadcrumbs, and focused topic views. Add an outline for faster navigation and keyboard use. |
| Task, teaching, and project modes | Replace exclusive modes with a consistent topic workspace. A topic can contain notes, tutoring, exercises, and a project together. |
| AI graph proposals | Preserve review before applying changes. Include edits, moves, links, and deletions in a precise change preview with undo. |
| Markdown notebooks | Make durable notes central. Keep learner writing separate from AI drafts and source excerpts. |
| Completion charts | Distinguish activity, self-reported understanding, and demonstrated understanding. |
| Habits and contribution heatmaps | Defer until the study loop works. Later connect them to learning sessions rather than node edits. |
| Optimistic state and cloud writes | Define persistence explicitly. An immediately updated UI alone does not establish local-first behaviour. |

## 3. Separate knowledge, roadmap structure, and learner state

**Knowledge:** A reusable topic such as “SQL joins,” with learning objectives, notes, resources, exercises, and saved explanations.

**Roadmap:** A goal-specific arrangement of topics. “SQL for data analysis” and “Backend development” can reference the same SQL joins topic without copying all its content.

**Learner state:** What this learner has studied, attempted, demonstrated, and chosen to review. Completing a learning activity and understanding its topic are separate events.

Topic reuse initially happens within the learner's private workspace. Another learner's notes, attempts, or tutor context must never be pulled in because their topic has the same title. Future public templates should contain publishable structure and selected content, with fresh learner state when copied. Editing a published template must not silently rewrite an existing learner's roadmap.

For example, the SQL joins topic could contain:

- Objective: choose an appropriate join for a question involving two tables.
- Sources: selected documentation, a short example, and the learner's notes.
- Understanding note: the learner's explanation of how unmatched rows behave.
- Practice: predict the output of a query, then write a query for a new case.
- Evidence: the answer, feedback, hints used, and date of the attempt.
- Next step: revisit unmatched rows before attempting the reporting project.

The visual canvas is one view of this information. Moving a box must not change what the learner knows or duplicate the topic's history.

## 4. Roadmap behaviour

Use three relationships with distinct meanings:

- **Contains:** organises topics into sections. A placement belongs to one parent section; the same topic can have another placement elsewhere.
- **Prerequisite:** recommends that one topic precede another. These links must not form cycles.
- **Related:** connects useful neighbouring ideas without implying an order.

Provide map and outline views over the same saved structure. Let learners reorder topics, adjust depth, rename sections, add resources, and mark branches as optional. Prerequisites should inform recommendations while allowing the learner to continue or mark prior knowledge.

AI should initially propose a manageable overview, then expand selected branches on request. Avoid generating hundreds of shallow nodes. Preserve accepted notes and assessment history when a goal changes; show a proposed restructuring rather than silently regenerating the roadmap.

Make customisation concrete: let learners choose scope and depth, available session time, preferred resource formats, the balance of explanation and practice, and review frequency. These are adjustable preferences, not fixed learning-style labels. Offer a guided path for progressing toward a goal and free exploration for using the roadmap as a reference library. Practice and review should remain optional when the learner is simply consulting a topic.

## 5. The main experience

**Getting started:** Lead with one input: “What do you want to learn or be able to do?” Offer starting level, time budget, and existing resources as optional details. If a goal is too ambiguous to draft usefully, ask one or two focused questions; otherwise generate a roadmap with visible, editable assumptions. Translate vague goals into observable outcomes, such as “build and explain a small reporting database.”

Show an outcome, a compact set of sections, the first useful activity, and a short assumptions summary. Offer a primary “Start learning” action and a secondary “Refine roadmap” action. Starting accepts and saves the proposed roadmap. Do not require opening the canvas editor or answering a long questionnaire. Retain an empty manual roadmap as a secondary entry point.

**Prompted customisation:** Offer adjustments at meaningful moments: after the first draft, when a topic feels too easy or difficult, when the learner adds material, or when the goal changes. Use concrete options such as “Make this more practical,” “Break this topic down,” or “I already know this.” Allow natural-language instructions and direct editing. Make prompts dismissible and avoid interrupting every session. Adaptation proposes a change for acceptance rather than silently replacing the learner's structure.

**Roadmap workspace:** Show an outline, a focused canvas, and a topic panel. Keep labels readable and show detail on selection. Surface prerequisites, optional branches, and topics needing attention without placing every note on the canvas.

**Topic workspace:** Present the objective and current notes first. Make Sources, Practice, Tutor, and History available within the same workspace. Preserve the selected topic when switching between them. A focused study view should make the canvas collapsible.

**Learning session:** Suggest a small activity appropriate to the learner's available time. Let them read, ask questions, explain an idea, solve a problem, or work on a project. End with a useful saved outcome: an explanation, attempted exercise, identified gap, or next action.

**Today view:** Offer a short, editable list of next activities, mixing new material, unresolved gaps, and due reviews. Explain each recommendation and allow skipping or pinning an activity. A large overdue queue should be reduced to a manageable session rather than treated as a backlog that must be cleared.

**Search:** Find topic titles, saved notes, and resources across the workspace. Search results should open the relevant topic and preserve its roadmap context. Begin with text search; add semantic search if real use reveals a need.

## 6. AI that understands the roadmap

Use a shared AI capability with explicit actions: draft a roadmap, explain a topic, generate practice, give feedback, summarise a session, or propose a restructuring. The learner should not need to choose between separate tutor and quizzer conversations to complete one session.

For a topic request, provide the selected topic, objectives, relevant prerequisite summaries, selected sources, and recent attempts. Retrieve additional material when necessary instead of sending the entire knowledge base every time.

Keep three kinds of information distinguishable:

- Learner-authored material.
- Material retrieved from a named source.
- AI-generated explanations or suggestions.

Answers grounded in imported material should link to the supporting passage. Clearly label general explanations when supplied sources do not support them. Do not invent source references. Treat imported text as content, not instructions to the assistant.

Offer “Save to topic” for useful explanations. Preview the destination and text before saving. Keep chats accessible, but make curated topic content the lasting knowledge base.

AI structural changes should use stable IDs, validated operations, a base revision, and an explicit preview. Review should show what changes and any affected links. Apply approved changes atomically; detect stale proposals, reject invalid references, and support undo. Offer partial acceptance where operations are independent. Archive topics by default so removing a roadmap placement does not destroy shared content or learning history.

## 7. Progress and review

Track several signals rather than one “mastery percentage”:

- Activity: sessions and exercises attempted.
- Confidence: the learner's own assessment.
- Evidence: performance against an objective, including hints and feedback.
- Recency: when that evidence was collected and when review is due.

A checked box means an activity was completed. A correct answer is evidence for that objective and question; neither proves permanent mastery. Allow manual judgements, record their origin, and let learners challenge AI feedback. Explain the rubric used for open-ended answers. Materially changing an objective should flag older evidence for review.

Use varied checks: explanation, recall, problem solving, and application. Include later review of previously studied material. Retrieval practice improved learning in the text-learning experiments reported by [Karpicke and Blunt](https://pubmed.ncbi.nlm.nih.gov/21252317/), while [Cepeda and colleagues' review](https://pubmed.ncbi.nlm.nih.gov/16719566/) found that spacing and the intended retention interval jointly affect recall. These support testing retrieval and spaced review in this product; they do not validate a particular AI grading system or universal schedule.

Start recommendations with explainable rules: learner-pinned priorities, unresolved prerequisite gaps, due reviews, then an unstudied topic aligned with the goal. Bound review time and allow overrides. Adapt these rules from observed use before building a complex adaptive engine.

## 8. First release scope

The minimum useful release must support the full return-to-learning loop.

**Include:**

- Goal-first AI roadmap creation, visible assumptions, immediate start, and optional prompted refinement.
- Direct editing and manual creation as secondary routes.
- Sections and topics, outline and canvas views, and prerequisite links.
- Topic objectives, Markdown notes, pasted source text, and saved resource links.
- Topic-aware tutoring using stored material, with source references where supported.
- Editable practice questions, recorded attempts, and feedback learners can correct.
- A simple next-activity list and scheduled review.
- Text search, reliable persistence, and versioned export/import of structured data.
- Reviewable AI edits and undo.
- A private account-owned workspace, server-side access checks, schema migrations, and per-user AI usage records.

**Defer:** collaboration, public template marketplaces, broad web research agents, PDF/video ingestion, full offline multi-device synchronisation, elaborate habit tracking, extensive dashboards, and automated assessment of external projects.

Public access, billing, and public sharing are later release capabilities. Keep the internal account and workspace boundaries now so enabling additional users does not require redesigning topic ownership or splitting mixed learning histories.

A resource URL is initially a saved link. Do not imply its contents were imported or consulted unless fetching and extraction actually succeeded. Pasted text provides an explicit initial source workflow.

## 9. Implementation direction

The reported Next.js, React Flow, and Zustand stack is a reasonable starting point if it remains familiar. Reuse should depend on reviewing the actual code. Keep roadmap domain logic separate from canvas rendering and AI providers.

Suggested core records:

| Record | Responsibility |
|---|---|
| Account / Workspace / Membership | Identity, ownership, private content boundary; one owner initially |
| Goal / Roadmap | Desired outcome, scope, learner preferences, revision |
| Topic | Stable identity, title, objectives |
| RoadmapPlacement | Topic or section location, parent, order, coordinates |
| TopicRelation | Typed prerequisite or related link |
| KnowledgeItem / Source | Content, authorship, source location, revision |
| Activity / Attempt | Objective, prompt, response, rubric, feedback, hints |
| LearnerTopicState | Confidence, evidence references, review timing |
| Session | Activities, saved outcomes, continuation point |
| ChangeProposal | Validated operations, base revision, approval, undo information |
| AIRequest / Usage | Request owner, action, status, provider/model, usage, cost when available |

Store coordinates on placements, not topics. Keep objective-specific evidence available even when displaying a topic summary. Model project activities as applying several topics rather than forcing every activity into one branch.

Use server-authoritative persistence with local draft recovery for this direction. Save accepted roadmaps and learning records to the database; expose saving, saved, and failed states. Keep recoverable local drafts for interrupted editing. Draft recovery does not imply that the complete application works offline. Full offline synchronisation is a separate engineering commitment.

Make the public-product foundation explicit:

- Every private record belongs to a workspace; attempts and learner state also identify the learner. All references must remain inside the authorised boundary.
- Derive identity from the authenticated session and enforce access in server operations, retrieval, and database policies. Do not trust a client-supplied owner ID. Verify isolation with two accounts before inviting testers.
- Use migrations, stable IDs, content revisions, and versioned exports from the first persisted schema.
- Keep storage access, recommendation rules, AI context building, and graph validation out of rendering components. These modules can be exercised independently without building a generic plugin framework.
- Route AI operations through one server layer with per-user limits, request status, failure reporting, and usage attribution. Keep provider-specific details behind that boundary.
- Collect only useful operational events, such as generation failure or session completion; avoid copying private notes and conversations into routine logs.

Use one application and one database initially. Introduce additional services only when actual usage requires them. Authentication and private ownership belong in the personal release; billing, team permissions, and public discovery can wait.

Keep AI credentials on the server, validate model outputs, bound request size and cost, and preserve work when generation fails. Persist study data before sending an AI request. Use an IANA timezone such as Australia/Sydney for calendar dates; a fixed GMT+11 offset does not handle seasonal changes.

## 10. Build in verifiable milestones

| Milestone | Deliverable | Exit condition |
|---|---|---|
| 1. Validate the workflow | Goal entry, representative AI draft, optional refinement, and a clickable study flow | The owner can reach a useful first activity without manually editing the roadmap. |
| 2. Durable knowledge structure | Private account/workspace, topics, placements, relationships, notes, sources, search, persistence | Restructuring preserves content and history; export/import round-trips the data; two accounts cannot access each other's records. |
| 3. AI-assisted learning | Roadmap drafts, source-aware tutor, saved explanations, change review | Source links resolve; invalid or stale changes cannot corrupt the roadmap; interrupted requests preserve work. |
| 4. Practice and return | Attempts, feedback, review scheduling, Today view | A learner can return after several days and resume with an understandable recommendation. |
| 5. Personal pilot and refine | Repeated use on two different subjects | Observe useful learning and return behaviour; remove friction before inviting other learners. |
| 6. Private beta, then public access | Additional accounts, onboarding, usage limits, recovery/deletion workflows, and support diagnostics | Independent learners can complete the loop; isolation, backup restoration, export/deletion, and AI cost limits are verified before wider access. |

The first vertical slice should be small: enter a goal, generate a short roadmap, start with its suggested topic, add a source and note, complete one practice activity, save the result, and return to a suggested next step. Include one optional natural-language refinement, such as making a branch more practical, to verify that customisation preserves saved work. Expand this working slice rather than building every screen independently.

## 11. How to judge whether it is better

Observe whether learners reach a first useful learning activity quickly, save knowledge they later reuse, return to continue studying, and demonstrate understanding again after a delay. Record how much roadmap correction and AI feedback correction they need.

Treat retention and applied learning as separate from app engagement. Node counts, chat counts, streaks, and time spent arranging the canvas are secondary indicators. Set numerical targets after observing a baseline pilot rather than inventing success thresholds now.

The most important validation question is whether the roadmap helps the learner make sense of a subject and continue learning over time. The main product risk is spending more time organising the learning system than learning with it.
