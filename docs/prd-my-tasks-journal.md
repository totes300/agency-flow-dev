# My Tasks: Today as a journal — build contract

Approved by the owner on 2026-12-26. The reference for look and behaviour is
[`docs/mockups/my-tasks-journal-v2.html`](mockups/my-tasks-journal-v2.html): open it,
and read its script when a detail is not written here. The mockup's sample text and
its dark strip on top are not part of the design.

The owner's words for the build: consistent, professional, on the existing design
system, nothing hacked together; and **every function of the page must be usable by
agents** (MCP, Grok Bot).

Branch `my-tasks-journal`, stacked on the Planner v3 backend
(`claude/planner-v3-5b5f3d`, f8e3fa0). Planner v3 is still being built in its own
worktree: do not touch that worktree or branch.

## 1. What the page is

A simple list for the day, like opening a diary. The list lies on the grey sheet; the
only white card is on the right: Daily Notes, or the open task in its place.

> **Changed 2026-12-26 (owner), reference
> [`docs/mockups/my-tasks-page-v2.html`](mockups/my-tasks-page-v2.html), "Diary":** the list
> and the notes are one pair in the middle of the screen, not one at each edge
> (`TodayPage`). The page starts with the day as its heading. Daily Notes is a page of a
> diary: the week along the top with a mark under the days that were written on, ruled
> paper below. The arrows turn a week, a click or ← → a day, never past today. An earlier
> day is named on the first line, with "Today" to come back; for an admin reading
> somebody's notes, their name stands there too. The author line, "Last updated" and the
> panel's own collapse button are gone (the toolbar button hides the notes). On Assigned and
> Created the same notes stay a panel at the edge.

Decided by the owner, not to be reopened:

- List on the left, Daily Notes on the right.
- Unfinished tasks from earlier days move to today by themselves, with a quiet "from
  yesterday" / "from Thu". No Carried over section, no Keep, no Remove.
- Typing a title and Enter creates a real task assigned to me and puts it on today,
  client and project optional. Existing tasks are offered while typing.
- Assigned and Created stay as tabs and do not change.
- Clicking a task opens the real task panel. Esc brings the notes back.
- The time itself is the timer button.
- A row says in words when something happened on the task.

## 2. Rules (backend)

All in `convex/tasks/today.ts` and small modules beside it. Extract the bodies of the
public functions into `…ForAuth(ctx, auth, …)` functions that the app and MCP both
call. "Me" is `personIdOf(auth)`, so a coworker agent acts on its person's day. All
plan writes go through `convex/lib/planCore.ts`; no second write path.

> **Changed 2026-12-26:** `docs/prd-today.md` replaces 2.1 to 2.3 (no 14-day window, no "from
> yesterday", taking off keeps the planned days) and the wording "Not today".

**2.1 One list.** Today = pieces covering today + the carried ones (`todayEntries`,
ended in the last 14 days, task open, no piece today), as one ordered list. Each entry
has `from: string | null` (the day it was last planned for) and `by` (who put it on today
for the person; null when they did it themselves or it moved along). Carried entries keep their
`todaySortKey`, so yesterday's order survives; entries without a key follow in the order
they were planned. Nothing is written overnight: the merge happens on read. The 14-day window
stays; after that the task is only in Assigned.

**2.2 Same answer everywhere.** The sidebar badge, the Today tab count, `inMyToday`,
`plannedToday` (the sun on lists, cards and the task panel) and the dashboard's Today
column count carried tasks as on today's list. `plannedToday` can partition the pieces
per person without reading tasks: callers only ask about open rows.

**2.3 Not today.** Works on every row. Every piece that puts the task on
the list loses today **and the days before it** (`dropDaysThrough`): with only today gone,
the days before would bring the task straight back as "from yesterday". Days planned after
today stay, with their hours, and the answer says so (`laterDaysStay`). It returns the
pieces as they were (dates, minutes, sort key, lane, age), and an undo mutation puts exactly
that back on my own row. What was planned since wins: each piece also carries what was
`left` of it, and an undo does nothing when that rest has other dates or hours by now, is
gone, or when the task is planned on those days again. So undoing twice changes nothing.
`laterDaysStay` looks at all my pieces of the task, not only at the one that was cut.

The sun on lists and in the task panel is the same call when it is switched off, for the
one person it names (`userId`; only an admin can name somebody else), with the same Undo.
What the sun or the selection bar added is taken back by `undoAddToToday`: only the pieces
it made, and only while nobody has changed them.

**2.4 Order.** `reorderToday` takes the whole list, carried rows included (the key goes on
the pieces that put the task on the list). Tasks it does not name keep their order after the
named ones; a list with none of my tasks is refused.

**2.5 Add.** Existing tasks: `addToMyToday` (was `keepCarried`); tasks that are not mine or
cannot be planned are skipped and counted. A task that had moved along is then planned for
today for real and keeps its place. New tasks: the title becomes a task assigned to me and
planned for today in one mutation, in the default unstarted status, never Backlog. Without a
project it cannot be timed yet: a timer needs a project, as everywhere.

**2.6 Done and undone.** Checking off sets the organization's default completed status.
Unchecking restores the status it had before (last `status_changed` with a `fromId` that
is still a live, open status), else the default unstarted status, and makes sure the task
is on today's list again.

**2.7 Closing stops my timer.** When `updateTask` moves a task into a closed category
and my timer is on it, the timer stops and its entry is saved with the normal stop rules
(under 30 seconds saves nothing). It belongs in the shared update path, so the checkbox, the panel's
Done, status menus, bulk changes and MCP `save_tasks` behave alike. Only the acting
person's own timer; other people's keep running. The result reports the saved entry.
A timer that cannot be saved must not block closing the task: it keeps running, and the
result says why. That includes a task whose project was cleared meanwhile: 30 seconds or
more are never thrown away on closing. A timer that ran 8 hours or more is saved with
`stale: true`, and agents are told to check the time. A bulk change reports it where it already reports saved timers
(`autoSavedTimers`, `timerSaveFailures`).

**2.8 News.** For listed tasks with `unreadComments > 0` or `hasUnseenChanges`: read
`activityLog` after `lastViewedAt` (bounded, newest first), keep `comment_added` by
others and what `userState.ts` counts as unseen (`lightsUnseen`: export it, do not copy
the list), including my own agent's changes. Return the headline, the count and the last
three events. The words come from one pure module used by the app and by MCP:

| Case | Headline |
| --- | --- |
| One event | "Mark added a sub-task", "Dana moved it to Review" |
| One person, same kind | "Dana left 2 comments" |
| One person, mixed | "Dana made 2 updates" |
| Several people | "3 updates" |

Reuse the app's existing activity wording where it fits. Title edits and time entries
are not news. No events found = no news. At most
20 are counted per task ("20+ updates"), out of the last 100 activity rows, so a long list of
busy tasks fits in one call and rows that are no news do not hide what is. A muted task shows none. A task I never opened has
news from the moment it became mine. What my coworker does is news under its name. A change
made through an app connected as me is news under the app's name; my own comments never are.

## 3. MCP

Read `docs/prd-mcp.md` and follow its invariants, naming, idempotency, rendering and tests.

| On the page | For agents |
| --- | --- |
| See the list, order, "from", done, time, running timer, news, summary | `fetch("today")` (new special ref) |
| Add an existing task, write a new one, check off, uncheck, Not today, reorder | `save_today` (new tool) |
| Start and stop the timer | `timer` |
| Daily notes, any day | `save_daily_notes`; `fetch("today")` names the note's ref |
| Clear the news of a task | `mark_read` with the task's ref |
| Open and edit the task | `fetch`, `save_tasks`, `save_comments`, `save_time_entries` |

`save_today` takes optional `create` (titles), `add`, `done`, `reopen`, `remove` and
`order` (task refs), at least one, applied in that order in one mutation, all or
nothing, with `idempotencyKey`. `order` puts the named tasks first in that order; the rest keep theirs. It
answers with what changed and the list as it is now. Its records are the same `…ForAuth`
functions as the app's.

Settled while building:

- At most 25 changes a call, like every batch; `order` takes up to 100 refs apart from them.
- `done` and `reopen` are the checkbox of a row, so they take my own tasks. Any other task is
  closed with `save_tasks`, and the error says so.
- Something already so ("already on today", "was not on today") is an answer, not an error. A
  ref in `order` that is not on the list is an error: the order asked for cannot be made.
- No undo over MCP: `add` and `order` put a task back.
- A repeated `idempotencyKey` changes nothing and shows the list as it is now.
- `note:<YYYY-MM-DD>` is a new ref: my own daily note of that day, today's included.
- Tasks of the person that a member-role agent cannot open are counted, never named: the
  open ones (`hidden`) and the ones done today (`hiddenDone`) apart.

Check that each row of the table really works for a person and for a coworker agent.
Where an existing tool falls short (for example reading an older day's note), extend it.
Update `docs/prd-mcp.md`, `docs/agent-recipes.md` (plan my day, morning brief, evening
wrap-up), `docs/grok-bot-prompt.md`, the server instructions and the tool-list snapshots.

## 4. Interface

Read `docs/design-system.md` first; its rules and the lint rules win over the mockup's
raw values. Extend a shared component when something is missing, never the call site.
No new dependency.

- **Summary**: "1 of 7 done · 1h 25m tracked", muted. Nothing else above the list.
- **Row**: checkbox · title · a small grey note right after it. The title is the focus: 15 px,
  never cut, it goes on in a second line. A row is 32 px (38 on a phone); no columns, no red.
  The note is the client, then at most one thing: when it is due ("Dec 24", "due today"), else
  "from Adam" (who gave it to me today). While the timer runs on it, its time follows in blue.
  Play with the time, and "Take off Today", show on hover and with the keyboard only.
- **Checking off**: the tick draws, the line runs through the title, then the row slides
  down to the done ones, which stay visible, struck through and faded, without a note, below the open ones. A second
  click before it moves takes it back.
- **Time**: on hover, play and the total; one click starts or stops. The total grows by the minute
  (seconds tick only in the header timer). The task panel's header uses the same control.
  Logging by hand is in the open task, not in the list.
- **News**: one blue dot after the last word of the title, the same for one comment or seven
  changes; the title does not move or change. Pointing at the dot or the title opens a card with
  the last three events, how many came earlier, and "Mark as read". Opening the task clears it
  too; Activity shows its "New" line and a new sub-task gets a dot. Done rows show it as well.
- **Writing line**: "Add a task"; the plus becomes a checkbox while typing; ↑ ↓ and Enter
  pick an existing task, Enter alone creates.
- **Undo**: "Not today" shows a toast with Undo. Z takes back the last check-off, without a toast.
- **Keys**: T add, J/K move, Enter or click open, Esc close, D done, Y timer, Alt+↑/↓
  reorder; drag reorders. Keyboard actions do not animate. Update the shortcuts dialog.
- **States**: empty "What do you want to get done today?", all done "All done for today.",
  loading, error.
- **Phone**: the same row without the hover controls and the card: a tap opens the task, which
  has the timer and the star. No sideways scroll.
- Reduced motion, focus rings and screen-reader names on every control.

Settled while building:

- With the pointer a tick waits 620 ms before it is written and the row moves; that is the
  time to take it back. Closing the page, or turning to another tab, writes it. With D it is
  written at once, and the keyboard goes to the task that takes the row's place; "Not today"
  from the keyboard does the same. D and Y held down act once.
- Z takes back the last change of either kind: a check-off (by D or the mouse) or a status
  change whose toast is still up. Only the last one, and only while the list is on screen.
- Unchecking puts the row back in its old place, which is what the server does. The page
  remembers a place by the neighbouring tasks. When it does not know it (after a reload, a
  new order, or a task finished elsewhere) the row stays where it is, unticked, until the
  server answers, so it moves once.
- After checking off, a toast comes only for what the list cannot show: time saved by the
  timer, sub-tasks still open, a timer that ran so long that it may have been forgotten, or
  one that could not be saved and still runs, with the reason. A status change says the same.
- Undo of "Not today" says so when the plan has changed since and nothing was put back.
- A timer needs a project. Without one, the play button and Y say so and leave a timer that
  runs elsewhere alone, on every list.
- "Tracked" in the summary counts the running timer live. Only "N of M done" is read out.
- A page left open moves to the new day at midnight, or when somebody comes back to it. Today's
  note becomes the new day's; the last words are saved on the day they were written on.
- New task (the button and C) starts as mine and To do, and goes on today when it is mine. A
  task made for somebody else is not on my day. On a phone the round + goes to the writing line.
- Finishing a task in the panel goes on to the next open one, never to a done one.
- An open task is marked viewed again when something new happens on it while it is on screen.
- A drag never opens a task.
- The tab keeps its count, and New view and New task stay on the right. Search, filter,
  display and selecting several rows are not on Today.
- The whole open row is the drag handle, with no grip. Done rows do not move.
- With a task open, J/K go through the open tasks and then the done ones. The notes button
  closes the task and shows the notes.
- The time in the panel's header hides when the panel is 520 px or narrower, unless the timer runs.
- S, P, A and L still open their menus for the focused or open task.
- `hidden` and `truncated` from `listToday` are not shown.

Remove what the new page replaces: the carried-over section, the picker, their hooks and
tests. No dead code, no second version of anything.

## 5. Threads and checks

1. Backend and MCP: sections 2 and 3, with tests and docs. The page keeps working on the
   new shapes with minimal edits.
2. Interface: section 4, with tests.
3. Tried in the real app and over MCP; then an independent review.

Each thread runs `npx tsc --noEmit`, `npm run lint`, `npm test`; the interface also
`npm run build`. The Convex dev deployment is shared with the Planner session: pushing
functions there replaces theirs, so do not push without agreeing with the main chat.
No commit, push or PR unless the owner asks.
