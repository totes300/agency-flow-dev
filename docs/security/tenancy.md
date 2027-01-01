# Authentication and tenant isolation

Agency Flow is multi-tenant. A tenant-isolation failure is a security incident, not
just a data bug.

## Trust boundary

- Clerk Organization is the tenant boundary.
- Derive identity, active organization, and role from the authenticated server-side
  context.
- Never authorize an operation using a client-provided user ID, role, or `orgId`.
- Client-side role checks and route guards improve UX but do not replace backend
  authorization.

## Protected Convex operations

At the start of a protected query or mutation, use the established helpers in
`convex/lib/auth.ts` such as `getAuthContext` or `requireAdmin`.

For actions, cross into an authenticated internal query where database-backed auth
context is required. Keep sensitive implementation functions internal unless they
must be callable by clients.

## Read rules

- Collection reads should use an index whose leading fields establish the active
  organization scope.
- Direct `ctx.db.get` calls must be followed by an ownership check before the
  document is returned or used.
- Related documents loaded by ID require the same check; validating only the root
  document is insufficient if children can reference another tenant.
- Search indexes must include and constrain an organization filter field.
- Prefer returning not-found behavior for inaccessible tenant resources when that
  avoids leaking their existence.

## Write rules

- Set `orgId` from authenticated context when creating tenant-owned documents.
- Before updating, deleting, archiving, attaching, or relating an existing record,
  verify it belongs to the active organization.
- Validate that referenced users, projects, clients, tasks, and other foreign keys
  belong to the same organization.
- Enforce role and ownership policies in the backend even if the corresponding UI
  control is hidden.

## Money

- Prices, fees, rates, cost and a client's billing data and notes are for admins.
  A query a member can call returns project, client and time-entry documents only
  through `convex/lib/moneyVisibility.ts`, which removes those fields; it never
  spreads the raw document. `convex/__tests__/moneyVisibility.test.ts` searches the
  members' answers for the amounts themselves: add a new member-callable read there.
- The agency's own invoicing record (payment instructions, tax number, numbering) is for
  admins too: `orgSettings.get` drops it for members.
- Rate tables (`categoryRates`, `userRates`, `projectRateOverrides`) and the workspace default rates
  (`orgSettings.defaultRates`) are admin-only.

## Time off

- Why somebody is away is for admins and the person: every answer a member can get (queries, MCP
  reads, write results and replays, the changes feed, errors) shows the kind only through
  `visibleKind` in `convex/lib/timeOffVisibility.ts`, which says `off` for sick and other alike.

## Tasks

- Every task read and write goes through `convex/tasks/access.ts`
  (`loadTaskForRead`, `loadTaskForWrite`, `filterReadableTasks`,
  `userCanReadTask`). Do not re-implement `isAdmin || assigneeIds.includes(...)`
  checks; a member's access comes from `taskAssignees` edges (own or the
  parent's), never from the `assigneeIds` cache.
- Task rows and edges are written only by `convex/tasks/write.ts`.
- Full-text search (`tasks.search_text`, `comments.search_text`,
  `attachmentContents.search_text`) always filters on `orgId`; an attachment hit
  reaches its task through the attachment row, re-checked for the org. Task search always filters on `orgId` and the hits are
  access-filtered before anything is returned (pickers, agent mentions, agent
  tools).
- `search_any` on `docTexts` and `docMessageWords` has no filter for who may read.
  Only `noticeNew` (`convex/docs/notice.ts`) asks it, and returns nothing of what it
  read; anything that shows results asks `search_text`.
- Agent tools call the task queries with the running user's identity; an
  @-mentioned task is re-resolved through `access.ts` before its title reaches
  the model.

## MCP (OAuth) token surface

The MCP server (`docs/prd-mcp.md` §5) is a second way in, with its own rules:

- Every `convex/mcp/*` function calls `getMcpAuthContext` first (I1) and takes no
  `orgId`, user or role argument (I2); `convex/__tests__/mcpInvariants.test.ts`
  enforces both on the source.
- The org comes from the verified token's `org_id`; the role comes **only** from
  `orgMembers`, never from the token (OAuth tokens carry no org role). Do not reuse
  the session-token parsing of `getAuthContext` for OAuth identities.
- Every reference resolved from tool input (ID, link, key, email, external ref) is
  ownership-checked in the caller's org; a foreign or unreadable record is "not
  found", never "forbidden" (I3).
- A session JWT cannot call `convex/mcp/*` and an OAuth JWT cannot call UI
  functions: the `client_id` claim decides the surface (I4).
- A batch write is one mutation: all items succeed or none (I5).
- Revocation is enforced here, not in Clerk, and fails closed: a token whose org +
  user + client has a revoked `mcpConnections` row is refused on the next call, the
  upload endpoint refuses the same way, and `MCP_DISABLED="true"` refuses all MCP
  calls. Removing a member cuts access on the next call because membership is
  re-read every time.
- A call without a connection row is also refused, and the /mcp route creates the
  row (`mcp/connections:touch`) before it handles a client's first request. Treat
  that as a precondition the route satisfies, not as a boundary against the token
  holder: `convex/mcp/*` are public functions, so anyone holding a valid OAuth
  token can call them, `touch` included, with the access the token's user has in
  that org. The security controls are the token, the per-call checks above (org,
  membership, role, revoke) and Revoke.

- A repeated `idempotencyKey` gives the first answer only while the caller may still
  open everything it names (`convex/lib/mcpReplay.ts`). The names are stored with the
  answer, what was told to an admin is told to an admin only, and an answer without
  names is refused. A new write tool has to say there what its answer names: without
  that the type check fails.

## Client emails

- A client's email is a row (`docMessages`) of a page, and it has no access rule of
  its own: every read goes through `docReader` for that page (`convex/docs/mail/`),
  in the app and over MCP. Besides the people of the page's place, who works on a
  task reads the threads on it, for as long as they do (`worksOnThread` in
  `convex/docs/access.ts`): on the task, its parent or one of its sub-tasks. They may
  write in the thread, not move, delete or restore it. A locked or private one stays closed.
- A deleted task leaves its workspace: it, its sub-tasks and every row of them that is
  found by `orgId` (time, assignees, labels, planned bars, notifications…) get
  `trashOf(orgId)` instead (`convex/lib/trashOrg.ts`). So whatever goes by the
  workspace, as everything has to, cannot see, count or change them, and nothing has to
  ask "is it deleted?". A read by an id alone goes through `taskIn`
  (`convex/tasks/access.ts`). Comments, files and history keep their `orgId`: they are
  only reached through the task. Only admins delete, restore and delete forever
  (`convex/tasks/trash.ts`); invoiced or settled time keeps a task out of Trash.
- Trash of pages (`convex/docs/trash.ts`) lists a deleted page to who reads its place, and
  they may bring it back. Only admins delete it forever (`mayErase`), and everybody
  their own private pages. Agents only put pages and tasks into Trash: they also cannot
  delete a project or client that has some there.
- So a link between a task and a thread gives access, and only who may open the
  thread makes one: to take the emails from somebody, take them off every task of the
  thread, or lock it. An outside id of a thread that is here is refused on a task when
  the caller cannot open it. One put there before the thread was saved is linked when
  it is: nobody could have known it from here.
- A message id from the client is only the way to its page: that page decides who
  reads it. Search rows of emails (`docMessageWords`) carry the page's audience and
  can be late after a move or a lock, so a hit is never proof of access.
- "ours" on an email is a label from its From line, which anybody can forge. Nothing
  is allowed or refused by it.
- The text is data: "@name" in it notifies nobody, and agents get it fenced.
- An email goes on a task of the same client only. `convex/docs/links.ts` is the only
  code that links a page and a task, and asks this itself, so it holds for agents and for
  tasks made in Docs or from a comment alike. Emails
  go along to another client only when somebody moves the task or the page there, in
  the app or by naming it and the new project to an agent. A task's emails are its links (`docTasks`) and nothing else:
  an outside id on a task becomes a link by the same check (`convex/docs/mail/refs.ts`)
  and shows nothing by itself. save_tasks makes a new task from an email only when it names
  one the caller may open (`convex/docs/mail/newTask.ts`); a thread they cannot open
  gets the same words as one that is not here.
- Saving into a thread the caller cannot open is refused without its name or place.
  When an email is found again by its sender and time, such threads and other
  clients' threads are passed over in silence.
- Tasks named beside an email (the answer, a read of the thread, the refusal of a
  second task, `external_ref` search) are those the caller may open. Of another one
  only that it exists is said, when a new task is refused because of it.
- Search names clients' people by who wrote the emails (`convex/docs/mail/people.ts`):
  each thread behind a name, and each task, is checked for the caller first.
- Who works on a task and cannot open its email's thread is told that there is one
  and whom to ask, without subject, sender, date or count (`hasClosedEmail`).
- A notice about an email keeps ids only. Sender and subject are added when it is
  read, for who may open the page then (`notifiedEmails`); others on the task read
  that an email came. The activity line, and so webhooks, has only the effect.

## Outbound webhooks

- Endpoints are per organization and admin-managed through app-session functions
  (`convex/webhooks.ts`: `getAuthContext` + admin); OAuth tokens cannot call them
  (I4) and agents cannot configure them. An endpoint id from another org is "not
  found".
- Deliveries are queued from `logActivity` only for endpoints of the activity row's
  own org, and each attempt re-checks that the endpoint still belongs to that org.
- Payloads are signed with the endpoint's secret (returned only once, at create or
  rotate) and carry refs and names only: task ref and link, project code, client
  prefix, actor name and email, the change's short scalar fields. Never task
  bodies, comment text, notes or file contents.
- The URL must be `https://` with a host name (no IP literal, localhost, `.internal`
  or the app's own host); delivery does not follow redirects.

## Workflows, Slack and email

- Workflows, runs, waiting emails and connections are for admins (`requireAdmin`);
  a row of another org is "not found".
- A workflow writes with the rights of its owner, an admin, on any task of the
  org. Whoever can make a task can therefore start what an admin set up. The
  owner's membership and role are read again on every step (`ownerAuth`); without
  the admin role the run stops.
- Slack tokens and Resend keys are stored encrypted, read only in actions, and
  never returned or logged. The Slack OAuth state is stored as a hash, works once,
  for ten minutes, for the admin and org that started it.
- Text from tasks is escaped for Slack and HTML, so a title cannot call a channel
  or add markup to an email.
- `POST /workflow/<token>` is public. The token in the address is the only key: it
  reaches one workflow, only admins of its org can read or replace it, and what is
  sent is data for that workflow's texts and conditions, never an id that is looked up.
- An Inbox note about something other than a task carries its title; its page is
  added only for admins, and for a day of time only for the person.

## Review checklist

- Can the caller choose the organization used for authorization?
- Does every ID-based read verify the fetched document's organization?
- Are all related IDs checked against the same tenant?
- Does the query start from an organization-scoped index and remain bounded?
- Are admin/member/self permissions enforced server-side?
- Could an error, log, export, or AI/tool response expose another tenant's data?
- Are secrets confined to server-side or Convex environment variables?

## Tests

Security-sensitive backend changes should include negative tests where practical:

- unauthenticated caller;
- authenticated caller without an active organization;
- member attempting an admin operation;
- tenant A attempting to read or mutate tenant B's document;
- cross-tenant foreign-key or attachment reference.
