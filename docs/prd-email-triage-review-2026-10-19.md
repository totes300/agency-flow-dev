# Email triage — UX and engineering review

Reviewed 2026-10-19 against the owner's goal: receive client work, refine it with a capable agent, produce precise actionable tasks, and prepare an accurate reply in the client's language through a minimal, flowing interface.

**Verdict: strong product direction; revise before implementation.** The conversation, on-demand task drawer, editable email draft, evidence links, and explicit send decision are a sound foundation. The current specification needs a clearer policy for questions, stronger request accounting, and an explicit design for background execution and shared access. A quiet appearance alone will not make repeated approval stops feel fluid.

Scope: reviewed the full PRD, relevant task/platform PRDs, current agent runner, thread/proposal access rules, schema, and task drawer. Installed versions confirmed: Next.js 16.2.2, Convex 1.34.1, agent component 0.6.4. Generated Convex guidance targets ^1.44.0, as the PRD already flags. This review does not propose an upgrade. The linked Claude canvas could not be retrieved; this is a behavioural and architectural review, not a visual validation of v7. The local v5 prototype is historical and was not treated as the current design.

Recommendations below are proposed amendments. They do not supersede locked owner decisions.

## 1. The experience to build

The owner should feel: **“The agent has understood the work, prepared it, and needs one useful decision from me.”**

Suggested journey:

1. A compact attention row says what needs the owner: “Réka · Campaign launch · One decision” or “Campaign assets · Reply ready”. Consecutive inbound messages on the same unresolved conversation update that item rather than filling the queue with duplicates.
2. Opening it shows the agent's concise interpretation, the proposed work, and any consequential uncertainty. The untouched original email is immediately accessible. Long sources do not take over the initial viewport.
3. The agent reads available context before asking. The owner can answer naturally, choose an option, or edit the task preview directly. All three update the same durable proposal.
4. One action creates the reviewed task and its subtasks, then a quiet event confirms the result. The conversation continues with that work.
5. At completion, the same context produces a checked reply. The owner sees what was completed, any unresolved exception, the actual recipient/sender, and the email. One send decision starts the undo window.

An illustrative agent turn, not copy for every case:

> I found four requests and prepared one task for the campaign. Frances owns the graphics; Bence owns the countdown. The sizes and discount are included in the brief.
>
> One detail is missing: when should the countdown end? The launch date is given, but the time isn't.

The question can offer “Use the project's confirmed launch time” only if that value is actually present and applicable, alongside “Ask Réka” and “I'll specify it”. The client question is drafted for approval. The agent can prepare independent work while the countdown remains explicitly blocked.

## 2. UX changes with the highest payoff

| Current specification | Recommended amendment | Why |
| --- | --- | --- |
| Triage, Reviews, and Inbox are separate destinations with partially overlapping signals (§3 D5, §7). | Provide one default attention view with filters such as Needs you / Ready to send / Waiting. Keep the underlying intents and existing Inbox notification infrastructure. Deep links restore the same conversation and current item. | The owner should not have to work out which module now contains a client interaction. This is a proposed change to D5, not an implementation assumption. |
| One Triage row per email; full original email shown first and automatically folded after preparation (D14, §7.2). | Group unresolved attention by conversation, show latest meaningful changes, preserve every source message. Use a compact source preview for long mail and explicit expansion; never fold content while the user is reading or selecting it. | A burst of three client emails should produce one updated plan. Automatic layout movement breaks reading continuity. This amends D14's initial presentation. |
| Missing facts become questions; “never a guess” (§6.1). | Define a question policy: read sources → apply confirmed rules → distinguish a disclosed suggestion from a fact → ask only if the answer changes scope, acceptance, commitment, routing, or a blocked step. | Without this policy, precision turns into repeated interruptions. Missing optional priority should not hold up a clear request. |
| Free composer text always answers the pending question (§6.6). | Keep the active question visible, but allow a turn to be a correction, a question about the proposal, an instruction, or an answer. Ambiguous interpretation is confirmed before proceeding. | “Why did you choose Bence?” must not become the countdown-time answer. Bind answers to stable question and proposal revisions. |
| Every write is approved separately (§6.7). | Let the agent revise its uncommitted proposal directly, including properties and subtasks, with brief change summaries and undo. Commit task creation or later domain changes through one reviewed batch. Sending remains a separate explicit action. | The owner can iterate naturally while retaining control over real records and communications. Revalidate when committing. |
| Long self-explaining subtask titles contain every detail (D13). | Keep titles readable: action + deliverable + essential constraint. Put acceptance details in the existing subtask description; show them inline when needed. | An assignee should be able to scan the list. A title carrying dimensions, dates, placement, and completion criteria can become a paragraph. No new task primitive is needed. |
| Same live email card rewrites in place and a diff may appear (§7.1). | Preserve stable draft identity, focus, manual edits, and scroll position. Keep visible copy frozen during approval/undo. Show revisions on demand; do not show a large diff for every tone adjustment. | Stable objects and predictable editing create the sense of working beside a capable agent. |

Retain the quiet prose, minimal borders, one primary action for the current decision, existing task drawer, sources on demand, and real run events. The run line should show observable actions and results, never simulated reasoning. Avoid showing tool names, step budgets, or revision bookkeeping unless useful to the decision.

Specify the interaction details before UI implementation: desktop panel widths and collapse order, narrow-screen fallback, draft autosave and recovery, focus after questions/actions, Stop/Retry behaviour, screen-reader announcements, and auto-scroll only when already near the latest turn. Number keys apply only to a focused question outside editable fields; they currently conflict with Merge/Decline (§7.7). Validate appearance in the actual application shell, including the sidebar plus inbox rail, conversation, and drawer together.

## 3. Precision needs a request-accounting contract

**The present coverage check cannot prove that every request was captured.** In §6.1 the model extracts `requests[]` and produces subtasks from it. A deterministic check can verify those references, but a request omitted from both lists still passes. Matching numbers also cannot establish their meaning: a 20% discount and a 20px gap are different constraints.

Keep internal traceability without putting source labels throughout the user-facing brief. Each extracted requirement needs a stable ID, source message/passage, structured constraints where possible, and a disposition: covered by task/subtask, answered by reply, clarification pending, explicitly dismissed, or superseded. Multiple execution steps may satisfy one request; one step may cover related requirements. Code validates references and measurable constraints. An independent semantic review checks the original input against the proposed work; it improves detection but is not a mathematical guarantee.

Classify the meaning of follow-ups: **add, clarify, replace, cancel, approve, ask, acknowledge**. Then propose the appropriate change. “Use 15% instead of 20%” should amend the requirement; “don't do the banner” should remove or cancel work with review; neither should automatically become another additive subtask. Do not reopen finished work for a question that can be answered without more work.

Question marks, links, attachments, and recipient changes are useful review signals, but weak evidence that new execution work exists (D4, §6.3). Separate “needs attention” from “propose reopening”. Preserve conservative handling of uncertainty without producing habitual false alarms. In particular, §5.3 calls “mehet élesbe” an approval with no request while §6.3 correctly treats deployment as work. Resolve this with explicit fixtures.

For complex requests, the plan must capture execution order, prerequisites, relevant assets, acceptance, and what is outside scope. Use existing task/subtask descriptions for V1. A deferred question needs a durable link to the affected subtask and enforcement that prevents that step being completed prematurely; the current optional `subtaskTitle` is not a stable identifier or an enforceable blocker.

Define language independently for the workspace and each outbound message. The PRD currently mixes client-language titles/subtasks with team-language descriptions (§6.1, §6.3, Q3). Recommend all internal task text in the team language, preserving exact client terminology where useful. Outbound replies use the latest relevant client's language, with a per-draft override and confirmed client preference. Match formality, greeting, and signature; preserve dates, amounts, links, and uncertainty across translation. A partial delivery must never become a completion claim through rewriting.

## 4. Engineering issues to resolve before implementation

These are specification risks, not claims that the proposed email feature already exists.

### Critical: background execution and shared access require a platform slice

O1 says automatic runs act as the connector owner, but the current `agentRunner.startRun` depends on the live caller's auth. `beginRun` calls `getAuthContext` and `requireOwnedThread`. Scheduled functions do not inherit caller authentication, as documented in [Convex scheduling](https://docs.convex.dev/scheduling/scheduled-functions#auth).

Add an explicit internal background execution path. It must load its org, actor, connector and grants from trusted stored records, validate current membership/permissions, and use narrowly scoped internal read operations. Never expose a public “run as userId/orgId” escape hatch. Separate initiating actor, approving actor, and sending mailbox. Revocation or loss of membership stops affected processing and surfaces actionable attention.

The same slice must handle O3: any org admin can decide shared Triage. Currently `requireOwnedThread` prevents another admin interacting, and `agentProposals.approve` calls `requireOwnProposal`. Add an explicit shared-email workflow policy while preserving private ownership of ordinary agent chats. A shared run needs serialized execution and revision checks so two admins cannot apply incompatible answers or approve outdated content.

### Critical: one assistant must not imply one transcript shared across permission levels

§6 specifies one `agentThreads` row per email thread, while §6.8.2 gives members limited task access and excludes finance. An admin conversation can already contain finance or details of sibling tasks the member cannot read. Restricting future tool calls does not remove those facts from stored conversation history or model context.

Share the email/work context and assistant behaviour, but keep member conversations separate from the admin transcript, or implement rigorous per-message visibility and context filtering. Authorize source links, attachments, cached summaries, and cited snippets at read time too. Include a negative test where an admin has discussed retainer data and a member later asks for a summary.

### Important: request identity must work across mailboxes and threads

I1 mixes connector-scoped threads with org-scoped `gmailMessageId` deduplication. Store provider identity per connector; do not depend on message IDs being an org-wide business identity. Separately define how two colleagues receiving the same client message produce one business request/attention item, retain mailbox provenance, and select the sending mailbox.

I2 permits at most one email thread per task, but Q8 permits merging a new thread into an existing task. Choose one supported rule. For the user's goal, multiple source threads per task is practical; the singular `tasks.emailThreadId` can only be a primary-thread cache. A completion draft must name which conversation it answers and must not copy unrelated participants or claims between threads.

### Important: sending needs an attempt model and immutable approval snapshot

§5.4 checks a draft and then calls Gmail, leaving a non-transactional boundary. Specify queued/undoable, dispatching, provider-accepted, failed, and outcome-unknown states. Claim a send attempt atomically, revalidate its approval snapshot and pending inbound work, and reconcile an ambiguous provider result before retrying. Gmail may accept mail before an app-side timeout; a generic Retry can duplicate it. A 15-second undo must survive reload and must stop being offered when dispatch has begun. State the cutoff precisely; a final read cannot eliminate the race with a later inbound message.

An approval snapshot should bind body, subject, To/Cc, sender/connector, attachments, relevant task/thread revision, and checks. Human edits create a new revision and invalidate approval. Keep approved/sent content reconstructable; an overwritten `version` number alone is insufficient. Relevant edits during the undo window cancel the queued send and require fresh approval.

Do not offer Reconnect for every error: quota, recipient validation, transient failure, lost permission, and an unknown send result need different recovery.

Subject editing also conflicts with the unconditional promise to reply in the original Gmail thread. Google requires matching subjects, thread ID, and appropriate reply/reference headers. Lock subject for in-thread replies in V1, or make starting a new conversation explicit. See [Gmail thread requirements](https://developers.google.com/workspace/gmail/api/guides/threads#add_drafts_and_messages_to_threads).

### Important: make review, deferral, and follow-up gates consistent

I3 prevents entering Admin review with open subtasks; D8 exposes an open-subtask follow-up action in Reviews. Define the reachable transition before relying on that UI. Recommend a “Prepare partial delivery” action from the task that proposes the remaining scope, follow-up owner/due, and accurate interim reply, then validates the complete plan atomically.

A follow-up task created when scheduling mail cannot literally be rolled back later across transactions. Choose a pending intent finalized at the send boundary, or a deliberate compensating cancellation that preserves later edits and audit. Explain what Undo does to both email and follow-up.

§6.7 says only I3 and stale drafts block, but I9 also blocks, and check results include `block`. Write one gate matrix for request coverage, unresolved prerequisites, stale evidence, permissions, recipient validity, advisory QA, and overrides. Distinguish a verified failure from “cannot verify”. A link preview cannot establish that the client can access an authenticated Figma file; V1 should say access is unverified.

### Important: inbox reliability begins in the first integration slice

Specify initial import bounds, per-mailbox sync cursors, watch renewal, missed-event reconciliation, and recovery from expired history. Google documents watch renewal, possibly dropped notifications, and full sync after an expired cursor: [push notifications](https://developers.google.com/workspace/gmail/api/guides/push), [synchronization](https://developers.google.com/workspace/gmail/api/guides/sync). The polling fallback appears in both slices 1 and 5; it belongs with first ingestion, before real use.

Separate ingestion, extraction, classification, and handling states. I5 currently treats absent handling after two minutes as failed processing, which can confuse a pending human decision with a failed classifier. Store stage attempts/errors and retry only the failed stage. Unreadable attachments remain explicitly unresolved; never claim their requests were checked. Preserve original text alongside stripping and flag low-confidence parsing, especially inline replies inserted into quoted mail.

## 5. Reduce the first release to the complete core loop

Keep the background/shared-access foundation, Gmail ingestion, precise task proposal, questions, real task creation, completion review, accurate client-language reply, and reliable send/undo in the first release. Task-side context belongs in this core loop because it is what makes the completion draft trustworthy.

Defer team-load optimization, learning, generalized promise detection, and a broad watcher/digest system until the core loop works on real client cases. Preserve unread-request and failed-sync attention from day one. This reduces implementation scope while retaining the experience the owner actually wants.

Prove these flows with realistic end-to-end scenarios:

- Clear email: opens to a ready plan; no unnecessary clarification; one create decision.
- Complex email: material constraints preserved, prerequisites explicit, one useful question at a time.
- Client-only answer: approved question is sent, reply updates the same plan, resolved facts are not asked again.
- Correction/cancellation: modifies existing scope and does not leave contradictory subtasks.
- Two mailboxes / two admins: one business request, consistent proposal, no duplicate task or send.
- Member access: only allowed task/source context; no admin conversation or finance leakage.
- Partial delivery: honest reply and explicit remaining work; all actions reachable under the gates.
- Completion: real deliverables support claims, client language/tone correct, internal notes excluded.
- Crossed reply, reload, disconnect, timeout, and Retry: no silent loss or duplicate sending; recovery preserves edits.

Evaluate request recall and false positives separately, constraint fidelity, unsupported claims, useful versus unnecessary questions, owner correction effort, and time to a ready task/reply. Use an independently annotated HU/EN fixture set, including long inline replies, mixed intents, superseded requests, and unreadable attachments. Set release thresholds after a pilot; “bombproof” and a model confidence number are not acceptance criteria.

## 6. Proposed PRD edits

1. Replace “ready for implementation” with “revision required” until the critical architecture and gate contradictions are resolved.
2. Add a short Experience contract before the schema: default view, one continuing context, stable plan/draft objects, useful questions, reversible preparation, explicit commits.
3. Amend D4 and §6.1–6.6 with requirement dispositions, follow-up intent classification, question selection/routing, durable blockers, and language policy.
4. Add a platform foundation slice before email runs: background authority, shared admin interaction, member transcript isolation, and concurrent revision handling.
5. Resolve I1/I2/Q8, D8/I3, §6.7/I9, draft history and send state, and subject editing.
6. Put reliable sync, failure recovery, and independent accuracy evaluation inside the core release. Move learning and broad proactive features after it.

Verification for this review: source inspection and official documentation checks. No application code changed; build, lint, type checks, and tests were not run. The authoritative PRD and existing user work were left unchanged.
