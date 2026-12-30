# Onboarding: build contract

Status: design approved by the owner on 2026-12-29. Design source: `docs/mockups/onboarding-v8.html`
(a clickable page; the menu in its dark strip jumps to every state). This document says what the
mockup cannot show. Where the two disagree on looks or wording, the mockup wins; on data and
security, this document wins.

## Goal

A new admin sets up a workspace in four short steps and lands on a real project with a real task
they can start a timer on. Today's three-step modal (currency, statuses, categories) is replaced.

## Settled by the owner

- Four steps: agency (name, currency, timezone), hourly rates (what you charge, what it costs you;
  both required), first client and project, how it is billed. Then a Ready screen.
- The project can be skipped. The first task, inviting the team and connecting Claude are optional.
- Statuses, colours, work categories and invoice rounding are not asked. The workspace gets the
  current defaults and they stay editable in Settings.
- The two hourly numbers become the workspace's default rates.
- The right side shows the real app with real words, in the mockup's (v3's) size and position:
  the window runs off the right and bottom edge. Never abstract shapes, never enlarged, not centred.
- Fields, micro-interactions, texts and error messages are as in the mockup.

## Default rates

- Stored on `orgSettings` as one optional object: currency, bill rate, cost rate. The currency is
  stored with the numbers so that a later change of the workspace currency can never turn €80 into
  HUF 80.
- Used in `resolveRateSnapshot` only when the project's currency equals the stored currency, and
  only as the last fallback:
  - cost: the person's own rate, then the default;
  - billable (T&M and fixed): project override, then category rate, then the default. A billable
    entry with no work category uses the default instead of being refused.
- Without a default (every existing workspace) behaviour and error messages stay exactly as today.
  An explicit rate of 0 is a rate, not "missing".
- Every place that reads or previews rates must agree with the resolver: timer start, manual entry,
  entry edit, category change, MCP tools, billing and close, and any "missing rate" hint in the UI.
  Trace them all; do not patch only the timer.
- Entries without a category must come through billing, close, invoices and reports correctly.
- Members never receive either number: extend `visibleOrgSettings` and test it.
- Settings: the mockup promises "You can change them in Settings", so admins can edit both numbers
  there. Use the existing settings patterns, in the place where rates already live.
- Rates are snapshotted per entry as today; changing a default never rewrites old entries.

## Finishing setup

- One admin-only Convex mutation creates everything in one transaction: settings with `brandName`
  and default rates, statuses, categories, and, unless skipped, the client, its contact, the project
  and its fixed-fee estimates. Nothing is written before that. If any part is refused, nothing is
  saved and the message appears at the field it belongs to.
- Statuses, categories and rounding come from server-side constants, not from the browser.
- Reuse the existing create functions (`createClientForAuth`, `createProjectForAuth` and so on), so
  the validation is the same as in the New Project form. Do not copy it.
- Organization, user and role come from server-side auth only.
- A second call for a finished workspace (double click, two admins, a second tab) creates nothing
  twice, and the person ends up in the app.
- The first task is created on the Ready screen through the normal task path, assigned to the
  creator, in the new project.
- The draft survives a page reload in the same tab, per organization and user, and is removed when
  setup finishes. Never send it anywhere or log it.
- After setup is saved, reloading the Ready screen simply opens the app.

## The gate

- Onboarding is a full page: no sidebar, header or timer of the real app around or behind it.
- A finished workspace must not flash onboarding, and a new one must not flash the app shell.
- Personal accounts without an organization behave as today. Switching organization shows the right
  state for the new one and never carries a draft over.
- An invited member who arrives early sees "Almost there" and gets in by itself when setup is done.

## Invitations and Claude

- Invitations go through a server action or route: Convex checks the caller is an admin and
  validates the addresses, then Clerk is called with the existing runner in
  `lib/mcp/clerk-invitations.ts`. Share the check with the MCP tool instead of copying it.
- The member limit is read from the Clerk organization, never hard-coded to 5. Count pending
  invitations too. Each address reports its own outcome; one failure does not hide the others.
- Connect Claude uses the address and steps the Connected apps page already uses.

## Preview

- React components, from the design tokens and the app's own presentational parts where they work
  without queries. No iframe, no pasted mockup HTML, no `zoom` tricks that break in Safari or Firefox
  without a check. It is decoration for assistive tech (`aria-hidden`) and never takes focus.
- The invoice in the preview must match what the app really puts on an invoice for each billing type.
  The app's real documents say the retainer fee is billed "separately via Stripe"; the preview says
  only "separately". Do not change the real documents: the owner has not decided that.

## Quality bar

- Existing shadcn/ui components and shared fields first. A new field variant (label inside the field)
  is one reusable component, not a one-off per step. Small files, no dead code: the old modal, its
  steps and unused arguments are removed.
- Keyboard: every step works without a mouse, focus moves to the new step's first field, errors are
  announced and focused. Labels, roles, contrast and `prefers-reduced-motion` are right.
- Works from 375px to 1920px, with long names and large HUF amounts, without clipping.
- Schema changes are additive and optional. No migration and no backfill.

## Tests

- Unit and Convex tests: rate fallback order, currency mismatch, explicit 0, no category, unchanged
  behaviour without defaults, member visibility, admin-only, tenant isolation, all-or-nothing setup,
  double submit, skipped project, every billing type including rollover, invitation outcomes and limit.
- Component tests for validation, currency change clearing and restoring prices, draft restore, skip
  and return.
- `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`.
- A real walk in the browser on an isolated backend: new organization → all four billing types →
  first task → start and stop the timer → the entry shows the right rate, cost and revenue → an
  invoice for it has the right amount. Also skip, reload in the middle, back and forward, an invited
  member before and after setup, an existing workspace, and phone size.

## Build decisions (2026-12-29, before building)

### Data contract

- `orgSettings.defaultRates?: { currency, billRate, costRate }`. Both numbers are finite and not
  negative. `finish` also refuses a bill rate of 0, as the mockup does.
- `resolveRateSnapshot` reads the settings only when a fallback is needed. One small helper,
  `defaultRatesFor(settings, currency)`, returns the pair or null and is the only place that compares
  currencies. The resolver, `categoryTerms` (MCP) and `rateRange` (project panel) all use it.
- `convex/onboarding.ts`
  - `status` (query): `null` until the caller is known, else `{ orgId, finished }`. The org id lets the
    page refuse an answer that still belongs to the organization somebody just switched away from.
  - `finish` (admin mutation): `{ forOrgId, companyName, currency, timezone, billRate, costRate, project? }`.
    `project` is `{ clientName, contact?: { name, email }, name, code?, billing }`, and `billing` is a
    union by type: `t_and_m`; `fixed { price, estimates: [{ category, minutes }] }` with the names of
    the seeded categories; `retainer { minutesPerMonth, monthlyFee, overageRate, startDate,
    cycleLength, rollover }`; `non_billable`. Returns `{ created, projectId | null }`. A finished
    workspace returns `created: false` and writes nothing.
  - `addFirstProject` (admin mutation): `{ forOrgId, currency, project }`, the same `project` object, for
    somebody who skipped it and then chose "Add a project" on Ready. `currency` is the one its
    amounts were typed in, so a change in Settings meanwhile cannot turn 80 EUR into 80 HUF. One
    transaction, the same helper as `finish`.
  - `forOrgId` is the organization the page was filled in for. The session alone decides which one is
    written to; a different `forOrgId` only refuses the save. Convex keeps a save while there is no
    connection, and somebody can have switched to another workspace by the time it is sent.
  - A refused value is `ConvexError({ code: "ONBOARDING_FIELD", field, message })`; `field` is the
    form's own field name, `message` is the text of the shared create function.
- `orgSettings.create` and its arguments go away with the modal. `orgSettings.update` takes
  `defaultRates` (an object, or null to remove it).

### Behaviour the mockup leaves open

- "Skip for now" saves the workspace at once, so "Your workspace is ready" is true. "Add a project"
  then goes to step 3 with the workspace already saved: Back returns to Ready, and the currency
  "Change" link is not shown, since the currency is saved.
- A contact needs both a name and an address in the app. Both stay optional together: when one is
  filled, the other is asked for at its own field.
- Amounts here and in Settings → Default rates are read by `readAmount` (`lib/amount-input.ts`). One dot
  before exactly three digits groups thousands, as in the mockup: "30.000" is 30,000 and "1.250" is
  1,250, because these fields keep two decimals and Hungarian users write thousands this way. "0.125",
  "12.5" and "1.250,50" keep their usual meaning. Everything else follows the app's `parseAmount`, which
  is unchanged: in the invoice dialogs and the inline fields "1.250" still means 1.25.
- The page is held on Ready in memory only. A reload after saving opens the app.
- While it saves, nothing can be changed and the browser's Back stays on the step: what is on screen
  is what is being saved, and "Switch workspace" is off. Without a connection Convex keeps the save and sends it later, so the page
  says that it waits instead of saying that it failed.
- "Switch workspace" stands beside "Sign out" for somebody who has another workspace. The mockup does
  not have it. Without the sidebar there is no other way out of a workspace whose admin has not
  finished.
- Default rates are edited in Settings, User rates, above the people. The empty rate cells there and
  in Work categories say which default applies.

### The gate

- It wraps the whole dashboard shell. The layout stays static. The first paint is the plain sidebar
  colour; the shell appears once the organization is known to be finished. A finished organization is
  remembered in the browser (setup is never undone), so its next load shows the shell right away.

### Invitations

- `inviteTeam(emails)` (server action): the caller's Clerk session, then a Convex query that checks
  admin and validates each address with the core of the MCP tool, then the limit from the Clerk
  organization (0 means no limit; members and pending invitations both count), then the existing
  runner once per address. Each address answers `invited`, `already_invited`, `already_member`,
  `invalid`, `full` or `failed`.
- More addresses than one call takes (`MCP_BATCH_MAX`) go out in groups, one after the other.
- The Connect Claude address comes from the deployment's `MCP_RESOURCE_URL`, as on Connected apps.
  Without it the row is not shown.

### Not checked by the installed guidelines

- `convex/_generated/ai/guidelines.md` targets Convex ^1.44.0, the repository has 1.52.0. Nothing used
  here is version specific.
