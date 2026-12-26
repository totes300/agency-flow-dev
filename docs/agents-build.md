# Agent coworkers: how it is built

The contract between the slices of step 2. The need and the rules are in `docs/prd-agent-coworkers.md`, the look in `docs/mockups/agents-v1.html`, the state in `docs/build-status.md`. The tables are already in `convex/schema.ts`; only the main agent changes that file.

The tables are `coworkers` and `coworkerRuns`: `agents` and `agentRuns` still hold rows of the removed in-app agent platform. Id fields keep the names `agentId` and `runId`.

## Words

- **Coworker:** a `users` row with `isAgent`, an `orgMembers` row with a normal role, an `coworkers` row with its settings.
- **Its person:** `coworkers.worksFor`, who connected it. Never changed by hand.
- **Own agent:** a connection without `agentId`. It writes as its person, "via Claude", as before.
- **Wake:** one `needs_you` event (`agentWakes`). **Run:** one piece of work somebody can follow (`coworkerRuns`).

## Identity (2.1)

- `getMcpAuthContext` checks the person, the membership and the connection first, as today. Only then, when the connection has `agentId`, does it answer with the coworker's `user`, `userId` and role, plus `agent: { id, person: Doc<"users"> }`. A removed coworker is refused. A paused one may still call: pausing only means that nothing wakes it.
- **Attribution is the agent, "me" is its person.** One helper answers "whose": `personIdOf(auth)`. The ref `me`, `mine`, Inbox and `mark_read`, timer, time entries, daily notes, plan rows, reports and private pages use the person. Author of tasks, comments, pages, activity, uploads, billing actions and idempotency keys is the agent.
- The agent keeps what it could do as its person: private pages of that person, and editing the comments it wrote for that person through the same app (`via.clientId`).
- `me` items are filtered by what the agent's own role may read. A member-role agent sees the tasks it is on, like any member.
- Clerk never sees the made-up id: `invite_members` sends the person's Clerk id.
- An agent's role is never above its person's. Making it admin needs an admin person; when the person becomes a member, so does the agent; when the person leaves, the agent is removed.
- An agent of member role never learns from its person's rows (Inbox, timer, time, plan) about a task it cannot open: `agentTaskCheck` in `convex/tasks/access.ts`. Minutes and totals stay.
- Comments on a page an agent made tell its person, as they tell any author. On a task they do not: there no creator is told.
- An agent of a person who left, or that was removed, is refused until an admin adds it again. "Add again" is the same coworker.
- `orgMembers.listOrgMembers` returns people only. `workspaceRefs.get` returns both, with `isAgent`.

## Wakes (2.2)

- `convex/agents/wake.ts` is the only place that decides whether an agent wakes. It is called beside `createNotifications`, not from it.
- Mention: a comment written in the app, or an MCP comment that names the agent by id (`@agent:<id>`). A name is never enough. Text saved into a description or page over MCP never wakes anyone. Assigned: a new assignment by anyone but the agent. Reply: a comment in a thread where the agent already wrote.
- An agent never wakes itself. `hop` counts agent wakes in a row on one thread or task since a person last wrote in the app; the fourth is dropped. The chain follows the agent to a new task, sub-task, page or thread: what an agent writes starts from the hop of the last wake it got.
- Text that came over MCP never wakes by being moved, pasted or undone by a person. A mention a person adds wakes also when the agent is already named elsewhere in the text.
- Letters written onto a known handle (`@agent:<id>nak`, `@bob@x.testnak`) are refused in tasks, comments and pages, with the form that works: `@<agent:<id>>nak`. On a page an address of nobody here stays text.
- Whoever asked over MCP is told which agent was not woken, and why.
- A comment wakes at once, an edit of it for an added mention too. A description or page waits in `agentMentionWaits` until one minute after the last edit.
- Delivery uses the webhook machinery: the coworker's own `webhookEndpoints` row (with `agentId`), signed, with retries. The org's own endpoint is the row without `agentId`, and never gets wakes.
- Payload: `event` (`needs_you` or `stop`), `id` (the same on every retry), `run`, `reason`, `asked_by` {name, role}, task or page ref and link, comment id. No text from the task, comment or page.
- A person always stays on a task: when an agent is added and no person is left, whoever assigned it is added (for an assignment by an agent, its person). Taking the last person off while an agent stays is refused with a clear message. Any member who can edit the task may take an agent off.

## Runs (2.4)

- One open run per assignment (agent + task) and per question thread (agent + thread). A wake on an open one joins it and gives it its full time again. After it ended, a new reply makes a new run in the same thread.
- States: `waking` → `working` ⇄ `asking` → `done`. `stopped`, `not_reached` (2 minutes in `waking`), `stopped_responding` (15 minutes without a sign in `working`) end it. A late sign brings the last two back, unless "Try again" replaced the run or somebody stopped it.
- Signs of life: `update_run`, a `fetch` of the woken item, any write of the agent on it. A reply in a question's thread finishes that run without `update_run`. A read never revives a run of a person's own agent; a write or `update_run` does.
- No ask is lost: a wake is still delivered when its run is `done`. When the agent's reply would finish a question run but it has not heard a later wake of that run (`agentWakes.heard`), the run goes to `waking` for it, and to `not_reached` if it never arrives. What counts is what the agent knows, not what its server answered: it heard a wake that arrived, the wakes from before a `fetch` of the item or an `update_run`, and, by a reply in the thread, the wake that started the run. A delivery that fails after that moves nothing.
- `update_run` with a question or steps, without `done`, opens a run that is `done` again. It is refused when the run was replaced or a newer run of the same work is open or failed; a stopped run answers "stopped". A link alone is added to the result. In Admin review steps alone do not open an assignment, a question does. An agent taken off the task cannot open its assignment. On a closed task `update_run` opens nothing and revives nothing: steps and link are saved, the answer has the state of the run, a question is refused.
- Status changes: an agent that closes its task or moves it to Admin review has done its assignment. When somebody else closes the task, an open assignment run is stopped, with the event, and a failed one leaves the lists. Bulk edits too. Opening the task again starts nothing. Finished work whose task stands in Admin review is under "Needs me" of whoever asked, until the task moves on, is archived or deleted, or the agent works on it again.
- Deleted comments: without the comment that asks, an `asking` run goes back to `working` with its full time. Without the first comment of its thread, an open question run is stopped, with the event; an assignment that only asked there goes on. A run is never open and invisible.
- Failures leave `active` and `needsMe` when read: after 24 hours for a person's own agent, after 7 days for a coworker's question. A failed assignment stays until somebody acts. There is no dismiss button and no cron.
- Stop and "Try again" are for whoever can edit the item; `canStop` and `canRetry` follow the same rule. An archived page cannot be edited. An archived task can: Stop works there, "Try again" does not.
- An assignment moves the task to In progress when the agent starts, only from Backlog or Next up, and to Admin review when it is done, unless the task is closed. A question never touches status or assignees.
- Timers are scheduled functions that check the row when they fire. They do not depend on delivery.
- Who sees a run: whoever can open its task or page, and the thread it is about (`runReader`). A run asked in the text of a page follows `historyFrom`, as threads do: one from when the page was private or locked is only for who could see the page then, and for who asked. Stop and "Try again" too, also while it is open.
- A question run that said `done` before its answer was written takes the agent's reply within 15 minutes as its answer, as an assignment does.
- "Try again" makes a new row and sets `replacedBy` on the old one; `update_run` on the old one is refused. Stop sets `stopped`, sends the `stop` event, and the next `update_run` answers "stopped".
- `tools/list` may grow by at most 900 characters in all of step 2: the rest up to 33,000 is for `save_deals`.
