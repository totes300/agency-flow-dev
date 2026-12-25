# Runs of agent coworkers (slice 2.4): hand-over

Server only. `convex/agents/runs.ts` is the one writer of `coworkerRuns`, `runViews.ts` is what people see (and the one access check), `convex/lib/mcpUpdateRun.ts` is `update_run`.

## For the screens (`api.agents.runs`)

| Function | Arguments | Result | For |
|---|---|---|---|
| `forTask` | `{ taskId }` | `RunView[]`, newest first, up to 100 that go on and 100 that ended; `[]` without access | 2.5, 2.6a |
| `forDoc` | `{ docId }` | the same for a page; thread runs only for who sees the thread | 2.5 |
| `active` | `{}` | open and failed runs on what the caller can open (newest 200 of the workspace), without failures older than 24 hours (own agents) or 7 days (questions) | list labels, 2.6a |
| `needsMe` | `{}` | those of `active` with `needsMe`, and finished work the caller asked for whose task waits in Admin review (newest 100, `state: "done"`) | 2.6b |
| `recentWork` | `{ agentId }` | the latest 20; admins only, others get an error | 2.6b |
| `stop` (mutation) | `{ runId }` | `null`; a run that ended stays as it is | 2.5, 2.6a |
| `retry` (mutation) | `{ runId }` | id of the new run; a second click returns the same one | 2.5, 2.6a |

`RunView` (exported type): `id, kind, state, paused, agent {agentId, userId, name, imageUrl, via}, askedBy, item, thread {commentId, docThreadId}, steps, currentStep, question {commentId, docCommentId, options} | null, answer, link, stoppedBy, createdAt, startedAt, endedAt, canStop, canRetry, needsMe`.

- `currentStep` counts from 0 and equals `steps.length` when done. `agent.agentId` is null for a person's own agent; `via` is then its app.
- Show the buttons by `canStop` / `canRetry`. `retry` can still refuse with a sentence to show (paused, no address, no access, off the task).
- **Answering a question (2.5, 2.6a):** an answer must be posted in the thread of the question, also when it is typed in the main composer: a new top-level comment leaves the run waiting. There is no mutation for it. Post a normal reply under `question` (`api.comments.create` with `parentCommentId`, or `api.docs.comments.reply`); an option button posts its text the same way. The run goes on by itself.
- A paused agent, or one without an address: the run is `not_reached` at once; `paused` tells the two apart.
- The 👀 is not stored: show it from the state (`waking` and later).
- `retry` and `stop` also refuse on an archived page, `retry` on an archived task and after the task was closed. `canStop` / `canRetry` say so beforehand.
- `thread.commentId` can point to a deleted comment while a run goes on under what is left of its thread: show such a run on the task.
- A run can go from `done` back to `asking`, `working` or `waking`, so do not treat `done` as final.
- A run that was tried again (or asked anew after it failed) leaves all lists.

## For agents

- `update_run`: `run` or `task`, `steps`, `current` (from 1), `question` + up to 4 `options`, `done`, `link {url, title}`. It answers "stopped" for a stopped run and refuses a replaced one.
- Signs of life: `update_run`, a `fetch` of the item, a write on it. Two signs within 30 s write once. `delete`, `mark_read` and billing are no signs.
- A late sign brings a failed run back: `update_run` with its id always, a write within 1 hour, a read too but not for a person's own agent.
- An answer in the question's thread ends that run, unless the agent has not heard a later ask in it: then it waits for that one. A `fetch` of the item or an `update_run` counts as having heard all asks before it, also when its address answers with errors. `update_run done` moves an assignment to "Admin review".
- Late updates bring nothing back once an agent was taken off the task (refused), nor in a page thread that was deleted: steps are saved, a question starts a new thread.
- `update_run` with a question or steps opens a done run again; in Admin review only a question does, on a closed task nothing does (steps and link are saved). An agent that closes its task, or moves it to Admin review, is done. A person who closes it stops the run.

## The Inbox (2.6b)

`convex/agents/notices.ts`, called from `move`: `agent_question`, `agent_done` and `agent_failed` rows for whoever asked, or the person their agent works for.

- `coworkerRuns.noticeId` is the row that says how the run stands. The next change of the run marks it read, also when it was snoozed. So do "Try again", a new ask, and closing the task of a failed run.
- One row per thing: the row of the comment that asks, or of the closing comment, becomes the row of the run. A comment within 15 minutes after `done` is the result, also when the run had an earlier one, and goes into the row that is there. Somebody who lost access since keeps the row as it was. An answer to a question stays a normal comment row.
- A person's own agent: its question and its failure, under the app's name. No row for its result.
- A comment from before the last step began is not the result: when a step begins, the run forgets it. Without a closing comment the row says the title of the link, or only that it finished. A run without steps keeps its last comment.
- A result stays unread until it is read, also when the task is closed or archived.
- Archiving a task, or its parent, marks the row of a question or failure read. The run goes on; restored, it is under "Needs me" again. Work ready for review comes back with the task too.
- Ready for review: `coworkerRuns.reviewFor` is the person a finished assignment waits for while its task stands in Admin review, set by `done`. It goes when the task leaves that status, is archived or deleted, or the agent works on the task again. Moving the task back by hand does not set it again. A person's own agent counts too. These runs are not in `active`, so lists show no label.
- The Inbox groups rows of agents by agent and by what happened.
- `needsMe` rows carry more than a `RunView`: `detail` (the question, why it failed, or the first words of the result), `since`, `commentId`, `docCommentId` (where to go).
- `fetch("inbox")` and `mark_read("inbox")` of a coworker leave out the rows about its own runs.

## Known limits

- `mark_read` of a task or thread by a coworker reads all of its person's rows there, also the one about its own question. The question stays under "Needs me".
- "Admin review" is found by its name; a workspace that renamed it keeps the task's status, and has no work ready for review under "Needs me".
- Work that finished before `reviewFor` existed is not under "Needs me".
- An assignment that ends without `update_run done` shows as "stopped responding" after 15 minutes, unless its agent closed the task or moved it to Admin review.
- The same happens to a person's own agent that asked, got its answer, and was not continued.
- `active` and `needsMe` recompute whenever a run of the workspace changes (accepted), and look through its newest 1,000 active rows.
- An agent whose server answers a second ask with an error, and that replies to it without a `fetch` or `update_run` in between, leaves the question waiting for that ask.
- An open run on a page that is archived meanwhile cannot be stopped until the page is restored.
- Stop is a signal: what the agent writes later stays, but does not bring the run back.
- Schema: four optional fields, `coworkerRuns.timerId`, `coworkerRuns.noticeId`, `coworkerRuns.reviewFor` (index `by_orgId_reviewFor_endedAt`) and `agentWakes.heard`; the task and page indexes of `coworkerRuns` have `active` in them. `convex/_generated/api.d.ts` was edited by hand; the next `convex dev` of the main agent writes it anew.
