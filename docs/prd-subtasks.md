# Sub-tasks rebuild

Status: APPROVED by the owner on 2026-12-24, together with the mockup `docs/mockups/subtasks-v1.html` (the "a szülő alatt"
variant: in status-grouped lists a sub-task stays under its parent).

**Core rule.** A sub-task is an ordinary task whose `parentTaskId` is an ordinary, editable field. One create path, one
update path, the same rules for the app and MCP. No new tables, no new MCP tools. One level deep (tasks PRD D6).

## 1. Server rules (`convex/tasks/write.ts`)

**Create under a parent**
- Project, client, priority, work category and billable come from the parent. Labels, dates, estimate and description stay empty.
- Status: Backlog under a Backlog parent, otherwise the default *unstarted* status. An explicit status wins.
- Assignees: omitted = exactly the parent's, even when empty. An explicit value wins, including `[]`. Never the project default.
- Position: last. Refused under an archived parent.
- No "assigned" notification when the assignee set equals the parent's.

**Status**
- Nothing closes by itself, in either direction. Closing a parent reports its open sub-tasks; the caller decides.
- "Close them too" gives the open sub-tasks the parent's new status. One undo restores everything.
- When a parent goes from Backlog to unstarted or started, its Backlog sub-tasks move to the default unstarted status in
  the same mutation. Closing a Backlog parent leaves them in Backlog and only reports them.

**Change parent (set, change, clear)**
- Target: top-level, not archived, not the task itself. The moved task has no children, archived ones included.
- The caller needs sub-task rights on both parents.
- Another project: through `moveToProject`, admin only, refused with logged time or a running timer.
- Clearing keeps key, project, status, assignees, comments and time. A member must be an assignee.
- Position: last among the new siblings; when cleared, right after the old parent. Recount both parents.
- Activity: `parent_changed {from, to}` on the task, and `subtask_moved {subtaskId, title, direction: in | out}` on each parent.
- Moving can end the access of people who only reached the task through its old parent. Accepted.
- In one update: parent change first, then status and restore. Completion is logged on the final parent.

**Other**
- Duplicate copies the children without notifications and resets closed statuses.
- A lone restore under an archived parent is refused with its own message.
- `reorderSubtasks` patches only the keys that changed. `bulkUpdate` handles top-level tasks first.
- `updateTask` skips the project default assignee when the task has a parent.
- A sub-task can be planned for Today on its own (reverses tasks PRD §5.6).
- Remove `createSubtask` and the unused `lib/subtask.ts` with its test. Seeds get two parents with steps.

## 2. MCP

- `save_tasks`: `parent: string | null`. `"#1"` = item 1 of the same call (parent only).
- Only an explicit `ref` moves a task. A task matched by `externalRefs` keeps its parent and the result says so
  (`after`/`before` are skipped then).
- Result: created items show status and assignees; moves show "moved under X" / "now its own task".
- Result, once per parent touched:
  `Parent ARLO-21 · Launch site · In progress · 1/2 done · next ARLO-23 Book call (Csaba)`.
- `search`: parents show progress and next step (first 25 parents, said once when cut). `fetch`: sub-task rows show due date.
- `changes`: the step names its parent, the parent names the step and the current progress. Hidden when unreadable.
- New optional result fields stay optional in the stored validator. `tools/list` stays under 28,000 characters, 18 tools.
- Say "sub-task" everywhere, never "checklist item". Update `docs/agent-recipes.md` and the related PRD lines.
- Webhook task payload gets `parent`. Agent writes light the existing blue dot, also for the signed-in owner, and the
  collapsed activity line says "via Grok Bot".

## 3. UI

**Task panel**
- Empty: one quiet "Add sub-tasks" line. Header: collapse, ring, `2/6 · 1h 30m` (the sub-tasks' time, added up from the rows), `+`.
- The parent's own time stays its own; its Time tab says how much its sub-tasks took.
- Row: status, title, due date, assignee, time (the list's time cell: play, total, log by hand). A narrow phone hides the assignee. Grip and "…" on hover. Closed titles muted. A full ring is green.
- Composer: status + title, then assignee and due date. Enter saves and stays open. Pasted lines become several sub-tasks.
  An empty composer closes on outside click; Esc closes and keeps the text. ⌘⇧O opens it (not while typing in a description or comment).
- Sub-task page: "Sub-task of … 2/6" under the title, parent key in the breadcrumb, no sub-task section.
- "…" menu: Add sub-task, Make it a sub-task of…, Change parent…, Turn into a task. A disabled item says why.

**Lists**
- Children sit under their parent with a thin line, in checklist order. Client, category and priority show only when different.
- Status grouping: children stay under the parent while the parent is in the view (owner's decision; Linear splits
  them by status). A dimmed parent row appears only when the parent is elsewhere. Other groupings split like Linear.
- Counts: top-level tasks plus children whose parent is not in the view. Only children matching the view are listed.
- Expanded by default. The ring button collapses, remembered in the browser under `group:parent`. Narrow lists drop the number.
- Drag moves the parent with its children. The project Overview "Work" list works the same way.
- Board: a child gets a card only when its parent is not on the board; its first line is the parent title.
- Display: one "Sub-tasks" switch.

## 4. Not doing

Deeper levels, dependencies, templates, automatic closing, stored roll-ups, new MCP tools, nested `subtasks[]` input,
drag to re-parent, right-click menu, a separate checklist object.

## 5. Order of work

1. Server rules and MCP, with tests. 2. Panel and lists together. 3. Live check, then PR and independent review.
