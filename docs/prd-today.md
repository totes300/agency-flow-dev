# Today

Approved 2026-12-26 with the mockup `docs/mockups/today-v2.html`. It replaces every older
rule about "the sun" and carried-over tasks: `prd-tasks-refactor.md` D9, §5.6 and U8, and
`prd-my-tasks-journal.md` §2.1 to §2.3.

**Today is a person's list. A task stays on it until it is done or taken off.** It says "I want
to work on this", never "this is due". Some tasks sit on it for a month, others come off
unfinished and go back next week.

## Rules

1. **No time limit.** Nothing falls off by itself. To pause a task, take it off; put it on again later.
2. **Two ways onto it.** By hand (a *mark*), or by being planned: a bar in the Planner puts the
   task on that person's Today from its first day. After its last day an unfinished task stays.
3. **Taking off keeps the plan.** No planned day is deleted. If the task is planned for a later
   day, it is back on that day. Taken off on the last planned day or later, it stays off.
4. **A mark books no hours.** A task without planned hours stays under "To plan" in the Planner,
   which shows marks as quiet lines under today.
5. **Planning and handing out assign.** The person is added to the task; nobody is replaced.
6. **Everything has an exact Undo**, including the assignment. What somebody changed since wins.
7. **Rights.** A member changes only their own Today. An admin changes anybody's. Agents have no
   Today. Closed and archived tasks cannot be on it. The server checks all of this.

## Data

`planSegments` holds both kinds: a bar, or a mark (`mark: true`, no minutes). `offOn` is the day it
was taken off; a person has one mark per task, which goes off and on again. Taken off the task
itself, a person's bars get their last day as `offOn`, so the days planned for later do not bring it
back; assigned again, those days count again. `taskClosed` mirrors the task, so a list is read without its tasks. The one question
"is it on Today" is `putsOnToday` in `convex/lib/todayPlan.ts`; lists, counts and the star all ask it.

| Call (`convex/tasks/today.ts`) | For |
|---|---|
| `listToday`, `badgeCount`, `tabCounts` | My Tasks and the sidebar |
| `plannedToday` | whose Today each task is on: the star |
| `peopleToday` | the numbers in the menu (admins) |
| `teamToday` | the Today tab on Tasks (admins) |
| `putOnToday`, `undoPutOnToday` | one person, up to 50 tasks a call |
| `takeOffToday`, `undoTakeOffToday` | the same |
| `createOnToday`, `reorderToday`, `checkOff`, `uncheck` | one's own list |

`addToToday`, `bulkAddToToday` and `removeFromToday` are the calls of the version before, for pages
opened before the deploy. They can go in the release after.

The app splits a bigger selection into calls of 50 and shows one message with one Undo.

## Where it shows

- **The star** (`TodayNavIcon`, `TodayOnNavIcon`: the app's one star, `StarNavIcon`, drawn like
  Linear's, yellow when on, the owner's pick over Lucide's) is the first thing of a list
  row and stands left of the avatars on cards. It is blank at rest, an outline on hover and filled when the task is on a Today.
- **A press.** With exactly one assignee it changes that person's Today. With none or several it
  opens "Put on Today for…". For members it is always their own Today.
- **The menu** lists everybody, the task's people first, with how much is on each Today. The search
  ignores accents. A pick puts all the tasks on that Today and closes; it stays open only for one
  task with several people. A tick means that person has all of them, and picking takes them off.
- **Handing out**: select tasks, press T, type a name, Enter.
- **Tasks → Today** (admins): everybody's list, one under the other, people with nothing on it too.
  The star there takes the task off that one person's list.
- **The open task**: right beside the assignees.
- **My Tasks → Today**: "from Adam" shows only on the day somebody gave it, and only when the task
  has no due date (docs/prd-my-tasks-journal.md §4).
- **Dashboard**: the Today column has everything on Today, started tasks too. "In progress" has the
  other started ones. A card dragged from Today to In progress is started and comes off Today.

Words in the app: Today, Put on Today, Take off Today, Bence’s Today.

## Release

`planBackfill:run` also fills `taskClosed` and closes bars that ended more than 14 days ago
(`offOn` = their last day), so old unfinished plans do not come back all at once.
