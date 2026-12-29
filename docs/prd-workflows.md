# Workflows

An event, a delay or a time of day starts a list of steps: a message, a task, a
change. Admins build them on the Workflows page. Prototype:
`docs/mockups/workflows-v2.html`. This file is the source of truth for scope,
rules and order; the code is `convex/workflows.ts` (what the app calls) and
`convex/workflows/` (the engine).

## Decisions

| # | Decision |
|---|---|
| D1 | The owner decides when there is a pull request and a merge. Until then everything is on one branch. |
| D2 | Deals are out of scope (owner, 2026-12-28). |
| D3 | Our own small engine on the Convex scheduler, not the Convex Workflow component. Steps are data that an admin edits; a run has to pause with its workflow, wait for a person, and go on from a failed step in a newer version. A run is one row with its next step, which gives all of these without replaying a journal. |
| D4 | A workflow acts in its owner's name with `via: { kind: "workflow" }`, so history reads "Adam via Late task". There is no separate system user. |
| D5 | Admins only, checked in Convex. Any admin may edit any workflow of the org, also one owned by another admin. |
| D6 | Client email waits for an OK by default; any admin may give it. |
| D7 | Late invoice, retainer and weekly client emails are sent by workflows only, not by the finance agent recipes. |
| D8 | Templates are in English, like the app, and every text can be rewritten. |

## Rules (each one has a test)

- **W1 Tenant.** Every row carries `orgId`. A workflow, run or referenced record of another org is "not found".
- **W2 One run per event.** An event starts a workflow at most once, and a record with an open run gets no second one.
- **W3 All or nothing.** A step's writes roll back together when it fails. The run stops there and the owner hears; when the owner is no longer an admin, every admin does.
- **W4 Versions.** Editing changes the draft. New runs use the published version, open runs end on the one they started with. A failed run goes on in the live version from the step it stopped at.
- **W5 No circles.** A change made by a workflow never starts a workflow that is already in its chain, not the next morning either; a chain has at most 5 workflows.
- **W6 Off means off.** Turning a workflow off starts nothing and stops open runs before their next step. They go on when it is on again.
- **W7 Only new ones.** "Stays" and "late" start only for records that get there after the workflow went live, unless the publisher chooses all.
- **W8 Days are calendar days** in the org's timezone, checked at 8 AM. A missed morning is caught up.
- **W9 The write never waits.** `logActivity` does one indexed read and schedules; a workflow cannot slow or fail the write that started it.
- **W10 A test writes nothing.** It runs in a query. Unfinished steps are passed over and say so.
- **W11 Statuses by id or category,** never by name. Sub-tasks start nothing unless asked for.
- **W13 Nobody overwrites unseen work.** A draft is saved and published by its revision; one that changed elsewhere is refused.
- **W14 Not by hand.** The owner hears about what a workflow did in their name, and their timer does not stop.
- **W12 Owner's rights now.** The owner's role is read again on every step.

For messages (slice 3):

- **M1** A message leaves only from the outbox (`workflowMessages`), one row per message and place. An email carries the row's id as its idempotency key, so the tries it makes by itself never send twice. When a provider does not answer to the end, the step fails and says the message may have arrived; Slack has no such key, so there that is the first time. Trying again is then the choice of a person or an admin's agent.
- **M2** A run goes on only after every message of the step left or was skipped. A missing or revoked connection is a failed step, never "Done".
- **M3** A client email needs an address and no empty field without words of its own for that case; otherwise the run stops.
- **M4** Turning off or deleting a workflow says how many emails wait for an OK. None of them can be sent after that; turning it on again brings them back.
- **M5** Two live workflows that email the client on the same event: publishing the second one warns.
- **M6** A client can be excluded from every automatic email. The step is skipped, says so, and the run goes on.
- **M7** Slack channels shared with another company are marked, and choosing one needs a second yes. One that got shared later is refused when the message leaves.
- **M9** Nobody sends or overwrites words they have not seen: an email is approved and edited by its revision. A yes can be taken back for ten seconds.
- **M10** A client gets no link into the app.
- **M8** Tokens are stored encrypted (`lib/secretCrypto.ts`) and never returned.

For what is not about a task (slice 4):

- **S1 A run has a subject:** a task, invoice, retainer, client, somebody's day, a moment or a request. `SUBJECTS` in `workflows/model.ts` says which fields, conditions and recipients fit each one, and going live refuses the rest.
- **S2 Gone means ended.** When the subject is deleted, archived or voided, or a late invoice is paid, the run ends, says why, and its waiting email can only be skipped.
- **S3 Once for each period.** A retainer starts a run once in a billing period, a day without time once for each person and day. A run keeps the period, week or day it started for, however long it waits.
- **S4 Time off is respected.** Weekends, time off, public holidays, agents and days before somebody joined ask for no time.
- **S5 Set times** are full hours in the org's timezone. A month without that day uses its last one.
- **S6 The address is the secret.** Whoever has it can start that one workflow and nothing else. A new address stops the old one. At most 64 KB, 100 fields and 60 requests a minute; the same `Idempotency-Key` starts one run.

For agents (slice 5):

- **A1 An agent does what its admin can** (owner, 2026-12-29). Over MCP an admin's agent reads workflows and how they ran, saves drafts, tests them on a real record, publishes them, turns them on and off, deletes them, and retries or stops a run. It publishes the revision it read, never a newer one. Publishing says how many records it does not start for and which workflows email the client about the same thing.
- **A2 What an agent cannot decide:** once it changed a draft, every email to a client in it asks for an OK until a person switches that off, and there is no tool that gives the OK. Only a person chooses a Slack channel that another company reads, and only the app shows the address of a request trigger, which is a secret (S6).
- **A3 Nobody's change is lost:** a draft is saved by the revision the agent read.
- **A4 Agents build most workflows** (owner, 2026-12-29), so whatever the editor can put in a draft, `save_workflow` can too. `convex/workflows/plain.ts` and the guide in `lib/mcp/workflow-render.ts` grow with every new trigger, condition and step; a test fails when the guide leaves one out.

## Order

1. **Engine, task triggers, internal steps.** Done when W1–W12 are tested.
2. **Workflows page.** List, editor, test, publish, runs. Admins only.
3. **Slack and email.** Connections, outbox, approval, several approvals at once, a mark on the ones that wait too long.
4. **More triggers.** Late and paid invoice, retainer hours, new client, missing time (skips time off and holidays), set times, incoming webhook whose fields come from a sample request. Runs get a subject other than a task here.
5. **MCP.** An agent writes, tests, publishes and controls workflows.

Each slice: tests, an independent review, and a try in the real app before the next one starts.

## Known limits

- A due date moved into the past after a workflow went live counts from that past date, so "only new ones" may leave it out.
- Runs and their steps are kept until their workflow is deleted; "only the first time" reads them.
- A test takes the task as nobody else changes it, and does not check that it was moved or created.
- A new name does not raise the revision, so an agent that read the old name may put it back.
- A run that waits looks at its subject when the wait is over: until then it still says "Waiting", also when the invoice is paid.
- A retainer already over its percent when the workflow goes live starts the next morning.
- An hour that the clock change skips does not come: a workflow set to it misses that day.
- A client whose weekly run still waits, for example for an OK, gets no second one the week after.
- The weekly list of done tasks shows the first 50 and looks at 1,000 closed tasks of the org.
