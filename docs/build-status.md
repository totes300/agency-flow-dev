# Build status: Docs, agent coworkers, deals

The request is `docs/build-prompt.md`. Plans: `docs/prd-docs.md`, `docs/prd-agent-coworkers.md` (wins on agents). Mockups: `docs/mockups/docs-v2.html`, `docs/mockups/agents-v1.html`.

- **Worktree:** `.claude/worktrees/docs-agents-deals`, branch `docs-agents-deals`, from `billing-redesign-v2` at `05489f4`. Local commits only; push, PR, merge, deploy and any write to the live app need the owner's yes.
- **Step 2 runs on** branch `claude/agent-coworkers-8f3e98`, worktree `.claude/worktrees/agent-coworkers-8f3e98`, cut from `docs-agents-deals` at `7bfeeef`. Design and rules between slices: `docs/agents-build.md`. Dev server port 3002.
- **Now (2026-12-25, 22:30):** the whole release was reviewed by seven separate reviewers and is fixed (`docs/reviews/release-review-2026-12-25.md`); packages with security holes are updated. It goes to GitHub as ONE new commit on `origin/main`, branch `release/billing-docs-agents`: never push the working branches. Next: the owner's go for merge and live, then the release steps in the runbook, then Deals.
  - **Order (owner, 2026-12-25):** no Deals (step 3) until this phase is completely done: hard-tested, fixed, production ready and merged into `main`, then checked on live.
  - **Break test:** `docs/reviews/agents-break-test-2026-12-25.md`, merged in `d27df22`. Two more reviews of its fixes led to `f872a08`: an empty checkbox read by an agent became "$1-", removing an agent missed old runs in a big workspace, a very long link could make a mention. Of its open decisions, settled with the simple choice: 1 (phone row: sub-task count goes, Keep and Remove become icons), 2 (a name typed out in full is a mention in task comments too), 3 (the field is locked while it sends), 8 (only its button closes the secret window). The rest stays as it is.
  - **Real Grok Bot, on dev:** assignment, steps, question with buttons, stop, mention, page comment, retry, ten daily workflows, and last a name typed by hand answered with a table (KWAK-51). The text of `docs/grok-bot-prompt.md` is not in the live bot yet.
  - **Trial undone:** tunnel, built copy and filter stopped; Convex dev and Clerk development back to `https://localhost:3001/mcp`; both dev coworkers removed in the app. **Left:** in the Grok Bot app the bot "Agency Flow teszt" with its routine and the connection "Agency Flow TESZT" (the window was on a full-screen desktop, out of reach); on dev the tasks and pages "Agent demo", "Grok Bot próba", "Page runs test", "Break test:", two of which hold text from the owner's real Granola and Gmail.
  - **Checks:** 3,206 tests pass, none fail (the three old ones asserted an outdated text); both `tsc` clean; lint 30 errors, 25 warnings, as before; `next build` passes.
  - **Browser round on the final build (2026-12-25, admin, member, phone size):** tasks, timer, invoice from review to paid and back, Docs with two people, moved page, Inbox, member rights. Fixed: "12,50" on an invoice line became 1250; Cmd+Enter did not send a comment from a list; the calendar jumped between months. Known: on a phone the buttons of a comment cover its time.
  - **The break test is finished** (`8bd3724`, docs only, merged): the real Grok Bot put a 36-request client e-mail into 8 tasks and 24 sub-tasks, and subagents did 30 of them on a practice site. No new software bug. Repeated with four clean agents that never saw the e-mail (`6cec4f0`): 29 of 36 done, one half, one unproven, five wait for people, so the task text was enough on this small site. The new bot rules for long lists were tried with the real Grok Bot (`9e8a0a4`): all 36 requests, 9 tasks and 33 sub-tasks, clear wishes no longer open questions, and a correction asked in a comment done before the answer. Started by hand from the owner's phone; whether the routine itself holds the new text is not confirmed. That second trial is undone as well. Left on dev: projects KAIW and KAIB with real client text, "Grok Bot (test)", the "Break test:" items. The owner said there not to stop things: ask before port 3002 goes down or test data is deleted.
  - **Review of the live upgrade:** no blocker in the code. Release steps: `docs/runbooks/mcp-deployment.md`, "Release of billing redesign, Docs and agent coworkers". `getNavSignals` is kept for one release so that open tabs do not crash.
  - **Decided by the owner (2026-12-25):** the GitHub repository stays public. So nothing from a client's mail, calls or invoices goes into it.
  - **Webhook fixes of October (pull request 20)** are merged here: a cut-off delivery is closed after five minutes and tried again, now also for agent wakes; the endpoint row is no longer written per attempt. Close pull request 20 when this one is merged.
  - **All data is dummy and will be wiped (owner, 2026-12-25), the live data too.** So the first automatic close and old rows are no reason to wait.
  - **Owner's decisions after the review:** months from before a retainer was made stay open for a person; a page that leaves its project hides its older history from its readers; the leftover `outputs/` folder is deleted; push and pull request allowed. Not yet: merge and live.
  - **Going live with Grok Bot:** the live general webhook (a Cursor automation) is untouched and on. After the release: Settings → Agents → make its connection a coworker, give it the same address and key (the owner types the key), extend the bot's own prompt with `update_run` (write it for the owner), then turn off the general webhook, or the bot wakes twice for one thing.
  - **The owner said yes (2026-12-25) to:** starting the threads 2.2 to 2.6, and merging finished slice branches locally into this branch after review. Not to push, PR or anything live.
  - Hand-over: `docs/agents-runs-handover.md` (runs, for the screens); 2.1 and 2.2 in the side-session notes folder as `slice-2.1-handover.md` and `slice-2.2-handover.md`.
  - The owner wants short reports: only when a part is ready or a decision is needed, no branches or thread talk.
- **How we work from step 2 (owner, 2026-12-25):** each step has its own thread with one main agent that directs, reads diffs, merges and keeps this file; each bigger slice gets its own thread. Small pieces and reviews stay with subagents. Step 2 has its own branch and worktree, cut from `docs-agents-deals`.
- **Shared dev deployment:** `npx convex dev --once` replaces all functions there, so only the main agent runs it, from the merged branch. `npx tsc --noEmit -p convex` must pass first, and files under `convex/` must not import `lib/mcp/render` or `lib/mcp/links`.
- **Stops:** after steps 0, 1, 2 and 3 show the result and wait for the owner's yes.

## Baseline (2026-12-25, before any change)

`tsc` clean. `npm test`: 3 known failures in `lib/format-activity-timestamp.test.ts` ("1 min" vs "1 min ago"). `lib/__tests__/proxy.test.ts` failed once when tsc, lint and tests ran together, and passed in the next run: load-sensitive. `npm run lint`: 30 errors, 25 warnings, all old. `npm run build` not run yet: its `convex codegen` step talks to the shared dev deployment.

## Rules for every slice

- `convex/schema.ts` and `lib/mcp/registry.ts`: only the main agent merges changes. One writer per file.
- Done = server-side access with negative tests (other org, member, member not on the project), no lost writes, bounded reads, mockup scene tried as admin and member, 390 px, keyboard, empty / loading / error states, four checks run, independent review.
- Not to touch without telling the owner (someone else's uncommitted work in the main folder): `components/task-detail/*`, `components/tasks/task-property-pickers.tsx`, `components/ui/textarea.tsx`, `lib/tiptap-utils.ts`, `docs/prd-subtasks.md`, `docs/mockups/subtask-composer-v1.html`. Expected clashes: 1.4 (task panel "From"), 2.3 (assignee menu), 2.5 (task panel). Check the main folder's `git status` before 2.3 and 2.5: the work may be committed by then.

## Tasks

| # | Slice | Needs | Files | State |
|---|---|---|---|---|
| 0a | Money only for admins | – | `convex/lib/moneyVisibility.ts`, projects, clients, timeEntries, timer, categoryRates | Done, reviewed |
| 0b1 | Spike: two people and an agent in one page | – | throwaway | Done, decision needed |
| 0b2 | Spike: three new MCP tools within 28,000 characters | – | throwaway | Done, does not fit |
| 0b3 | Spike: does our webhook wake Grok Bot | owner's yes, live app | none | Test not valid: the endpoint skips writes made through claude.ai. Works: the bot woke within two minutes and read the changes |
| 1.1 | Docs core: tables, access module, write module, versions | 0b1 | schema, `convex/docs/*` | Done, reviewed |
| 1.2 | Library: tree, page, start screen, New page (mockup 1) | 1.1 | `app/(dashboard)/docs`, `components/docs/*` | Built, reviewed |
| 1.3 | Editor: `+` and `⋮⋮`, `/`, `@`, shorthand, toolbar, outline (4) | 1.2 | `components/docs/editor/*` | Built, reviewed |
| 1.4 | Text to task, sub-tasks, "From", Undo (5) | 1.3 | `convex/docs/tasks.ts`, editor, task panel | Built, reviewed. "From" on the task panel is not shown: it needs `components/task-detail/*` |
| 1.5 | Briefs with changes and Undo; project and client pages (2, 3) | 1.2 | `convex/docs/briefs.ts`, project and client pages | Built, reviewed |
| 1.6 | `save_docs`, `fetch` with context, task `source` | 1.1, 1.5, 0b2 | `convex/mcp/*`, registry | Built, reviewed |
| 1.7 | Try the after-call routine on three projects | 1.4–1.6 | dev data only | Tried on dev |
| 1.8 | Moving, favorites, Private, table row to task, history | 1.2, 1.4 | docs | Built, reviewed |
| 1.9 | Comments: anchors, panel, notifications, over MCP (6) | 1.3 | `convex/docs/comments.ts`, `threads.ts`, components | Built, reviewed twice |
| 1.10 | Search with passages, app and MCP; twenty questions (10) | 1.6 | search | Built, reviewed; 20 of 20 questions |
| 1.11 | Bring over live material | owner's yes | – | – |
| 2.1 | Agent identity, role, "works for", Settings page (agents 5) | 0b3 | users, orgMembers, mcpAuth, `convex/agents/*`, `components/agents/*` | Built, reviewed twice, merged, on dev, seen in the browser |
| 2.2 | `needs_you` with an address per agent; a person stays on the task | 2.1 | webhooks, `convex/agents/wake.ts`, tasks/write, comments | Built, reviewed twice, merged, on dev, seen in the browser as admin |
| 2.3 | Agent in assignee menu, filter and mentions | 2.1 | pickers, filters | Built, reviewed, merged, on dev; member view not seen in the browser |
| 2.4 | Runs, timers, Stop, `update_run` | 2.2 | `convex/agents/runs.ts`, registry | Built, reviewed twice, merged, on dev, played through over the API |
| 2.5 | Task panel: steps, question, retry, own agents (1–4, 6) | 2.4 | task panel | Built, reviewed twice, merged, on dev, seen as admin and member |
| 2.6a | Agents on pages and in page comments | 2.4, 1.9 | `convex/docs/*`, `components/docs/*` | Built, reviewed twice, merged, on dev, seen as admin and member |
| 2.6b | Needs me in the Inbox | 2.4 | inbox, notifications | Built, reviewed twice, merged, on dev, seen as admin; as member only over the API |
| 3.1 | Deals: board, Needs a step, deal page, `save_deals` (7) | 1.5 | deals | – |
| 3.2 | Proposal: price lines, public link with a frozen copy, PDF (8) | 3.1 | proposals, public route | – |
| 3.3 | Follow-up, Won → project, Lost, draft after a sales call (9) | 3.2 | deals, projects | – |

Can run side by side: 0b1 with 0b2; 1.3 with 1.5; 1.8 with 1.10; 2.2 with 2.3 (2.3 is screens only); 2.5, 2.6a and 2.6b. The rest is a chain.

## Log

### 0a Money only for admins
The leak was wider than the plan says. A member could read, by calling the API:
- `projects.list`, `projects.get`: monthly fee, fixed price, overage rate.
- `clients.list`, `clients.listWithContacts`, `clients.get`: invoice address, tax number, internal notes (no prices in fields, but notes can hold them).
- `timeEntries.listByTask`, `listToday`, `listProjectEntries`: cost and billable rate of their own entries.
- `timer.previewRateForTask`: the billable rate. `categoryRates.list`, `listForCategory`: every default rate.

Now one filter (`convex/lib/moneyVisibility.ts`) removes the fields; the rate table is refused. The new tests fail in 11 places on the old code. MCP never sent these fields to members. Included hours of a retainer stay visible: they are time, not money.
Left as it is: `clientContacts.list` gives members the contacts.

Independent review: no leak and no broken screen found. Its two suggestions are in: MCP is tested as a member, and a new field on projects, clients or time entries fails a test until someone decides who sees it.
In the browser on the dev data: as admin the fee, overage rate, revenue and client billing are all there. As a member the dashboard, My Tasks, Tasks, a task with own time, Planner, Workday and My Time open without console errors, no money field reaches the browser, and a project page sends the member back to Tasks.
Closed on the owner's yes (2026-12-25): `orgSettings.get` gave members the agency's payment instructions (may hold bank details), tax number and next invoice number.

### 0b1 Two people and an agent in one page
Simulated in memory with the real `@convex-dev/prosemirror-sync@0.3.0` server code, two ProseMirror collab clients and an agent. No browser and no live Convex yet.
- 200 random sessions, 4,841 typed pieces: everyone ends with the same text and nothing typed is lost, while the agent edits other words. A resent save is not doubled. A stale or ambiguous agent edit changes nothing.
- An agent edit must change only the differing words. Replacing the whole sentence deletes what a person typed inside it.
- The package's server side is not safe enough for us: it stores a change that does not fit, and the page no longer opens; it takes the full text from the client, so one client can overwrite the page; the server reads at most 100 saves after the last full copy, so an agent saw 105 of 267 characters.
- Tried instead: keep the package's client contract, but let our own mutation apply each change to the stored page (about 60 lines). Same simulation, same result, and the three problems are gone. Cost: the whole page is written on every save, so pages need a size limit.

### 0b2 Three new MCP tools
`tools/list` is 27,701 characters today, not 26,000. The drafts add 4,300 (`save_docs` 1,910, `save_deals` 1,545, `update_run` 845): 32,001, 4,001 over the limit. `fetch` and `save_tasks` will also grow a little.

### 0b3 Does the webhook wake Grok Bot
Live task TASK-20, created over MCP 2026-12-25 12:29, assigned to the owner (Grok Bot works under the owner's name), asking for one comment. Nothing by 12:42; task deleted. The app sends events for one's own writes too, so either no endpoint is set up, the delivery failed, or the bot does not act on it. The owner's screenshot of live Settings → Webhooks shows why: the endpoint (a Cursor automation) is on, takes all events, but skips writes by cursor.com and claude.ai, and the task was created through the claude.ai connection. So nothing was sent and the test proved nothing about the bot. The owner's Send test at 16:17 was delivered (200). It woke the bot: at 16:19 Grok Bot wrote in its own app that the test webhook had arrived (event 16:17:50) and that it had read the last 24 hours of changes over MCP. So waking works, in under two minutes; step 2 is not blocked. Not seen yet: the bot acting on a real task event.

### 1.1 Docs core
`convex/docs/access.ts` (who reads), `write.ts` (only writer, enforced by `tasksWriteBoundary.test.ts`), `sync.ts` (editor contract), `pages.ts`, `history.ts`, `markdown.ts`, `maintenance.ts`; `lib/docs/*` (schema, markdown edits). 21 tests in `convex/__tests__/docs.test.ts`: access per person and place, moves, archive, 40 simulated sessions with two people and an agent, stale / double / forged saves, Undo, versions. A project or client with pages can no longer be deleted, only archived.
Not tried: real browsers (comes with 1.3).

### 1.2 to 1.10, tried in the browser (dev data, 1200 px)
- Admin: search with the keyboard, opening at the sentence, new page, autosave, favorites, Move to with the "more people" question and Undo, meeting layout, archive and restore, slash menu, table, selection toolbar. 390 px: library, page, toolbar, search.
- Member: sees Company and own Private only; another person's private page and a brief of a project they are not on do not appear in the tree or the search, and the private page's address says "This page is not here".
- Two real browsers, an admin and a member, typing in the same line at the same time: both ended with the same text and every typed piece.

### 1.7 The after-call routine, on SFPP, ARLO and PRAG
Called the MCP server functions on the dev deployment directly, not through a real MCP client or Grok Bot. Note with summary and transcript, a second run, one task, context; on ARLO and PRAG also a brief changed by a decision. A second run made no second note or task and kept the text. A brief edit without a reason, or on an old version, is refused.

### 1.10 Twenty questions
Written by the main agent on eight small demo pages, not by Grok Bot on real notes. The right page is in the first five for all 20, first for 15. At first "képek mikor" found nothing ("képeket" in the text), because only the last word of a search is completed; now each long word is asked alone when the whole question finds nothing. Common words ("the", "how") can put a weaker page first. Embeddings are not needed on this evidence; ask again on live notes.

### 1.9 Comments
Threads on words, on an image and on the page; replies, mentions, reactions, resolve, task from a comment, one image per comment, links, the Inbox, MCP. Who may see a thread is one rule in `convex/docs/threads.ts`, used by the list, links, MCP and the Inbox.
- Review found 12 points (4 medium: hidden threads could show in the Inbox, a comment could stay without its place when the page was left early, two about limits). All fixed but one, see the limits. The second review found that a late comment could land on the same words elsewhere; it now needs the same text around it, and stays without a place when unsure.
- Tried in the browser as admin (390, 1200 and 1600 px) and as a member: all of the above, delete with Undo, the filter, an image upload, a comment link from the Inbox, unread dots, keyboard focus after sending.
- Also tried now: image in a page, outline, admins only (the page leaves the member's tree at once, and its address says "This page is not here"), restoring a version and its Undo, dragging in the tree, Enter in search and in the title, the client page.

### Checks at the end of step 1
- `npx tsc --noEmit` and `npx tsc --noEmit -p convex`: clean. `npx convex codegen` and `npx next build`: pass.
- Tests: 2725 pass, 3 fail in `lib/format-activity-timestamp.test.ts`, as before this work.
- Lint: no error in files this branch changed; 30 older errors elsewhere.

### Accepted limits of step 1
- A page holds about 600 KB of text, a comment 16 KB. The list shows about 500 threads at once. History shows the last 100 versions; none are deleted.
- Two nearly identical lines, one deleted within 30 seconds of a comment whose writer left at once: the comment can land on the other line.
- Code, and text that came from a call or email, cannot be commented on by words. MCP search does not find page comments.
- A copied address of a comment image opens also after losing access to the page.
- An accent typed with a dead key in the first moment of a new page can end up in the title.
- More than 500 tasks on one page do not load. A member on more than 60 clients and projects may get "may be more" in search.
- Undo of a brief change can be refused when the lines beside it changed too.

### Decisions after step 0 (owner, 2026-12-25)
1. Pages are saved by our own server code; only the browser part of `@convex-dev/prosemirror-sync` is used. Pages get a size limit.
2. The `tools/list` limit becomes 33,000 characters.
3. The agency's payment instructions, tax number and invoice numbering are for admins only.
4. One test task in the live app to see whether an assignment wakes Grok Bot, deleted afterwards.

## Not tried yet

- Grok Bot or any real MCP client against the new tools: it needs a sign-in by the owner.
- Real phones; 390 px was an emulated screen.
- Live data. The `docTexts.scope` field is required, so an old row without it would stop a deploy; live has no such table yet.

## Demo data left on the dev deployment

Pages "Call with Laura / Peter / Anna", three "Routine: …" pages, "Second page", "Test library page…", an archived "Meeting"; briefs on SFPP, ARLO and PRAG; tasks SFPP-3, 4, 6, 7, ARLO-37, PRAG-25; a connected app "Routine test". From the comment tests: two threads on "Routine: hosting decision", task PRAG-26, private pages "Browser test page" (admin) and "Member test page" (Oslop Adam); "Routine: how we launch a site" now lies inside "Second page". From 2.2: ARLO-17 has the test coworker as assignee, in a comment and in its description. From 2.4: KWAK-41, 42 and 43 ("Runs test: …"), with ended runs. From the last trial: KWAK-45 to 48 ("Agent demo: …"), pages "Page runs test" and "Page runs test 2" (archived).

### 2.1 Agent identity
Two review rounds. The real defect: a member-role agent of an admin saw names of tasks it cannot open through its person's Inbox, timer and time. Closed. The tables are `coworkers` and `coworkerRuns`, because dev still holds rows of the old agent platform in `agents` and `agentRuns` (the live database may too).
In the browser as admin (dev): the list, make a coworker, the secret shown once, the detail page, Send test, Pause and Resume, 390 px, no console errors. Send test went to an address of our own that does not exist, so only the failed case was seen. Dev now has a test coworker "Grok Bot (test)" on the "Routine test" connection. Not tried: a real MCP client as a coworker, a member's view, "same coworker?".
Later idea, not in the plan: turn a coworker back into a plain connection.

### 2.3 Assign and mention screens: reviewed, merged
Points 2 to 6 are fixed in `33945ac`; the main agent read the fix. Point 1 is with 2.2 (its point 8). Seen in the browser as admin: board drop on an agent, grouping, bulk edit. Not seen: member view, page tasks, page comments, long names. In a workspace without agents a member who takes themselves off as the last person still gets the server's error, as before. The note in the new-task picker is not linked to its search field (that file is on the do-not-touch list). Whoever reads this file to continue step 2 is its main agent; only one chat may do that at a time.
Reviewed at `93b1bc4` against the 2.2 server rules (`7f1052c`). No blocker. People's rules are unchanged in workspaces without agents. The points were:
1. **Medium, server (2.2 branch, `convex/tasks/write.ts`):** a removed agent (or a person who left) stays in `assigneeIds`, is invisible on screen, and makes every later assignee edit fail with "not members of this organization". Validate only newly added ids, or drop non-members first, in `updateTask` and for explicit ids in `createTask`.
2. **Medium (`components/task-view/board-model.ts:40`):** dropping a card from a person's column on an agent's column can take that person off (`[bob, me]`, Bob to Grok, gives `[me, grok]`). Person to agent must add the agent and remove nobody. Add a test.
3. Low (`components/tasks/assignees.ts:69-82`): "No assignee" is blocked for a member where the server allows it (only agents, or removed agents, on a sub-task reached through its parent); and a member alone on a task can still click themselves off and get a server error. Use the "at least one assignee" reason.
4. Low (`components/tasks/mention-list.ts:11`): `nora` does not find `Nóra`. Use `fold` as in the page editor.
5. Low (`components/task-view/property-menus.tsx:360`): the note "Only admins can take other people off." shows all the time for members. Show it only for the person-stays rule. Link the note to the input with `aria-describedby`.
6. Low (`board-model.ts`): a drop that changes nothing should return null.
Not seen in a browser by anybody: bulk edit, board, grouping, page tasks, page comments, member view, long names.
For 2.5: agents that write comments still get the round person avatar in page comments (`components/docs/comments/thread-card.tsx:201`), task chat and Inbox.

### 2.2 Wakes: reviewed twice, merged
The eight points below are fixed in `e9231ae`. The second review found that two agents could still go round for ever on a task or page a person asked about, with a new thread and a new task each time. Fixed by the main agent: there the count now covers all threads; tests for a task, an own thread and a page. No third independent look at that small fix.
Seen on dev as admin: assigning and a comment mention wake at once, a mention in a description after one minute; the made-up address answers 404 and a retry is queued.
Checks after the merge: both `tsc` clean, tests 2848 pass and the 3 known ones fail, lint 30 errors and 25 warnings as before. `npm run build` not run.
Left open:
- Hungarian endings right after an agent mention ("@Botnak"): read over MCP it becomes `@agent:<id>nak`, and saving that back is refused, on a page the mention may be lost. Emails do the same. Fixed in 2.6a (`lib/mcp/mention-handle.ts`).
- After three wakes in a row an agent cannot wake another one until a person writes where it was last woken, or asks it, also days later. Meant so; the answer says it.
- A mention that is pasted, or typed and then cut and pasted within a minute, wakes nobody, and the app does not say so.
- The member view in the browser: seen in 2.5, in a separate browser window. The owner wants trials in the built-in browser, where they are signed in as admin.

The first review, at `7f1052c`: no cross-organization hole, no text in the payload, no secret in logs. Its points:
1. **High:** two agents loop for ever by making new tasks or sub-tasks for each other; `hop` starts again on each task. Carry the chain with the agent (index `agentWakes.by_agentId_createdAt` is in the schema on this branch).
2. **High:** a reply deep in a chain of task comments walks all parents with a `db.get` per step (depth 90: about 4,000 reads, the Convex limit is 4,096), so the comment could fail to save, also in workspaces without agents. Resolve roots in memory.
3. **Medium:** a retry still says "assigned" after the agent was taken off the task, if the agent is an admin.
4. **Medium:** a mention that came over MCP wakes when a person cuts and pastes the text, or undoes a deletion.
5. **Medium:** a newly typed mention is lost if the agent is already named in that text.
6. **Medium:** over MCP nobody is told when an agent was not woken (paused, no address, loop).
7. Low: after the one-minute wait nothing checks that the writer is still a member and the item is not archived; `notTold` names agents nobody mentioned; a label like `agent:<id>` can become a real mention on read and save back.
8. Server part of the 2.3 review: a removed agent or person in `assigneeIds` blocks later assignee edits.
Accepted: when the last person on a task leaves the organization, the agent stays alone on it; the next assignee edit settles it. For 2.5: the mention guard assigns a member-role agent and then posts, so one comment can wake it twice.

### 2.4 Runs: reviewed twice, merged
No access leak found. The first review found two ways a question could be lost and false "stopped responding" on finished work; the second, a false "did not respond" under a visible answer. All fixed with tests. The last fixes (`4569064`) were read by the main agent only, no third independent look. The rules decided on the way are in `docs/agents-build.md` (Runs), the known limits in `docs/agents-runs-handover.md`.
With the merge the main agent changed two small things: a `fetch` reads an agent's wakes once, not once per run; and the money test no longer takes a time in milliseconds (…70006) for a price.
Played through on dev with the CLI, as admin, member and the test agent, not through a real MCP client: steps, a question with options and its answer, done with a link, In progress and Admin review, Stop and a late update, no response after two minutes, Try again and the refused old run, a question in a comment. `tools/list`: 31,392 of 33,000 characters.
Checks after the merge: both `tsc` clean, tests 2918 pass and the 3 known ones fail, lint 30 errors and 25 warnings as before. `npm run build` not run.
Left open: Inbox rows for a question, a result or a failure (2.6b); the 15-minute timer was seen only in tests.

### 2.5, 2.6a, 2.6b Screens: reviewed twice, merged
The first reviews found, among smaller things: an answer that changed its question while it was typed; a late answer shown to someone who had lost the task; runs from a page's private time readable after it was shared; a mention lost when an agent wrote an ending on it; work ready for review missing under "Needs me". Fixed by their threads. The second look found six more, fixed by the main agent in `bfa84ee` with tests, not looked at again by a third person: a draft answer lost its question when stepping to another task; bulk archive read too much; the run of a thread whose words were deleted showed nowhere; work ready for review did not come back with a restored task; a gap before `done` counted as work; a progress comment shown as the result.
Merging: `commented` in `convex/agents/runs.ts` joins two rules (a late answer goes to an unanswered question first, else to the assignment); both reviewers read it.
In the browser on dev: as admin the question with buttons, steps, clock, folded result, no response after two minutes, Inbox rows, Needs me, page threads, Settings → Agents, 390 px, a draft answer kept over a task switch; as member the task panel, the label in the list, answering with a button.
Checks: both `tsc` clean, tests 3115 pass and the 3 known ones fail, lint 30 errors and 25 warnings as before, `npx next build` passes.
Not seen: the member's Inbox in the browser, a screen reader, a real MCP client.
Known limits: 👀 can move to a later comment after Try again; on a page a real address that begins with a member's address is refused (`@bob@x.com` with member `bob@x.co`); moved out of Admin review and back by hand, work is not under "Needs me" again.
