# Planner v3: hours, time off, and planning by an agent

Status: building, 2026-12-26. Approved design: `docs/mockups/planner-v3.html` (open it; its
script is the reference for behaviour). The Planner in the app and the MCP server are two
doors to the same functions and the same numbers.

## 1. Words

- **Piece** (table `planSegments`; "bar" in older code): one person × one task × one date range × a total amount of time.
- **Day off**: a weekend day, a public holiday, or a day inside a person's time off.
- **Full day**: 480 minutes. Only used to colour a number and to say what is over or free. Never blocks.

## 2. Data

`planSegments` gains `minutes?: number`: the TOTAL of the piece, a whole number, 15 to 1440 × its days.
Unset = "no hours yet" (pieces from before v3, and work put on Today without an estimate). An unset
piece counts as 0, is shown as "No hours", and is never guessed at read time.

New table `timeOff`: `orgId`, `userId?` (unset = everyone, a public holiday), `kind`
(`vacation` | `sick` | `other` | `holiday`; `holiday` exactly when `userId` is unset), `name?`
(holidays only), `startDate`, `endDate` (inclusive, whole days), `createdAt`, `updatedAt`, `createdBy`.
Indexes by org + startDate and org + user + startDate.

New table `planLog`: what changed in the plan and time off, for the changes feed only. Never shown to
people, no notification, no webhook, not in a task's activity. One row per changed piece or time off:
actor, `via` (as on `activityLog`), `createdAt`, type, before and after snapshots (person, dates, minutes),
task id when it is a piece. Types: `plan_added`, `plan_changed`, `plan_removed`, `time_off_added`,
`time_off_changed`, `time_off_removed`.

`clients` gains `color?`: one of 9 names (blue, orange, green, pink, purple, teal, red, indigo, brown in the
stored naming of `convex/lib/constants.ts` / `lib/hues.ts`). A new client gets the least used colour, ties in the
order above. Admins can change it. Two clients may share a colour.

A range (piece or time off) is at most 366 days, so every overlap read is a bounded index range.

A one-off internal backfill, safe to run twice, in batches: gives every client without a colour one in creation
order; gives pieces without hours their share of the task's estimate (the estimate minus pieces that have hours,
split by working days, rounded to 15, at least 15). No estimate, or all of it planned = stays unset.

## 3. The one calculation (`convex/lib/planHours.ts`, pure, used by UI, queries and MCP)

- Working days of a piece (`wd()` in the prototype): the weekdays in its range that are not a day off for that
  person; if there are none, its weekdays; if there are none, all its days.
- Minutes per day = total ÷ working days. Not rounded until shown.
- A day's hours for a person = the sum over their pieces. "Over" = more than 480.5. "On a day off" = hours on a day
  the person is off. Both only colour the number.
- Planned of a task = the sum of its pieces' totals. Left = max(0, estimate − planned); no estimate = null.
- A task is "to plan" when it is open and: left > 0, or it has no estimate and no piece.
- New piece without an amount: left, if more than 0; otherwise 120 × its working days.
- Free = 480 − hours, at least 0, on a working day; 0 on a day off.
- Vacation days of a person in a year: distinct weekdays covered by their vacation, public holidays left out.
- Pulling an edge, moving, handing over, adding time off: the total stays. Changing hours changes hours per day
  (total = per day × working days). Cutting at a day gives each side its own days' share. Cutting a one-day piece
  gives half to each, to 15 minutes. "Take off Today" leaves the bar and its hours as they are (`docs/prd-today.md`).

## 4. Who may do what (enforced in Convex)

- Everybody in the org sees every row. Admins plan anyone; a member only their own row, and cannot hand work over.
- Time off: admins for anyone and for everyone; a member for themselves.
- **Sick is private.** An admin and the person themselves get the kind. Everybody else gets `off` for sick AND for
  other (if only sick were hidden, "Off" would mean sick). This holds in queries, MCP reads, write results, the
  changes feed and error messages.
- An admin's coworker agent is an admin and plans for the team. Agents are never rows.

## 5. One write path

All writes to `planSegments` and `timeOff` go through shared core functions (`convex/lib/planCore.ts`) that check the
rights above, keep the invariants and write `planLog`. My Tasks Today uses them too. The Planner's mutations and the MCP
tools are thin callers. A gesture (cut, ⌥-drag, undo) is one mutation that saves all or nothing.

## 6. Agent side

- Read: `fetch` with the special ref `plan`, options `from`, `to`, `members`, `clients`, `categories`, …
- Write: `save_plan` (minutes, split), `save_time_off`, `delete` (pieces, time off), `save_clients` (`color`),
  `save_tasks` (`estimateMinutes`). Every one that touches the plan answers with the resulting hours per affected
  person and day.
- Changes: `fetch("changes")` also carries the plan and time off.
