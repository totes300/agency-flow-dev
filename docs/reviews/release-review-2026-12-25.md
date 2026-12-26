# Review of the release: billing redesign, Docs, agent coworkers (2026-12-25)

What was reviewed: everything between `origin/main` and `6b01183` (119 commits, 826 files).
How: seven separate reviewers, one per area, each with its own copy of the code. One main
agent merged their findings, checked every medium in the code, fixed what was real, and had
the fixes read by a reviewer who had not seen the findings before.

## Verdict

**Ready for production.** No blocker and no high finding. The release is published as one commit on
top of `origin/main`; the working branches stay local.

## Numbers

| Severity | Found | Fixed | Open or left | Dropped |
|---|---|---|---|---|
| Blocker | 0 | | | |
| High | 0 | | | |
| Medium | 16 | 16 | 0 | 0 |
| Low | 28 | 22 | 5 | 1 |

Two mediums were found twice (BIL-2 = BAC-1, SEC-2 = PRO-2) and are counted once. The schema was not changed by the fixes.

## Findings

### Billing

| | Severity | Finding | What became of it |
|---|---|---|---|
| BIL-1 | medium | A new retainer with a start date in the past: its first night closes every past month, and hours entered later count as extra hours of the current month | Fixed after the review, decision 1 |
| BIL-2, BAC-1 | medium | One workspace with an unknown timezone stopped the automatic close for all | Fixed, test |
| BIL-3 | medium | Time and materials changed to retainer: unbilled money was settled at 0 overnight | Fixed, test: a period with priced time waits for a person |
| BIL-4 | low | Closing through MCP leaves empty later periods open until night | Dropped, see below |
| BIL-5 | low | The paid date was shown in the browser's timezone | Fixed |

### Security

| | Severity | Finding | What became of it |
|---|---|---|---|
| SEC-1 | medium | A page moved from a project to Company shows its new readers text that was deleted earlier | Fixed after the review, decision 2 |
| SEC-2, PRO-2 | medium | Sample text in mockups was too close to real life | Replaced; the release goes out as one commit |
| SEC-3 | low | The line a task was made from stayed readable after a private page was opened | Fixed, test |

### Backend

| | Severity | Finding | What became of it |
|---|---|---|---|
| BAC-2 | medium | "No pages yet" for a member whose pages are older than 300 pages of others | Fixed, test |
| BAC-3 | low | The cleanup of old page edits could stop for good | Fixed, test |
| BAC-4 | low | A list made into one task with 49 or more sub-tasks could not be undone | Fixed, test |

### Agents and MCP

| | Severity | Finding | What became of it |
|---|---|---|---|
| AGE-1 | medium | An agent that hands its finished task over in one save was shown as stopped | Fixed, test |
| AGE-2 | medium | Italic text beside an italic link got visible asterisks with every save | Fixed, test |
| AGE-3 | low | A link added to finished work started a new run | Fixed, test |
| AGE-4 | low | A line break in a table cell was lost without a word | Fixed: the answer says so |
| AGE-5 to AGE-8 | low (4) | Short table dividers, code in toggles, code indentation, dates touching a word | Fixed, tests |
| AGE-9 | low | A mention taken back within moments still says "did not respond" | Left: very rare |

`tools/list` is 31,392 characters (limit 33,000). After the fixes 16,107 random documents were
written and read back; one differed (two lists next to each other became one).

### Frontend

| | Severity | Finding | What became of it |
|---|---|---|---|
| FRO-1 | medium | The Docs page of a client or project one cannot read crashed | Fixed, test |
| FRO-2 | medium | The `@` menu of a page could link a page of the previous search | Fixed, test |
| FRO-3 | low | A source number did nothing after the transcript was folded | Fixed, test |
| FRO-4 | low | "Add time" in an empty period opened without a person | Fixed |
| FRO-5 | low | A link to a comment behind 200 others opened a list without it | Fixed |
| FRO-6 | low | History could switch versions just before "Restore" | Fixed, test |

### Use, accessibility, design

| | Severity | Finding | What became of it |
|---|---|---|---|
| UXA-1 | medium | On a phone the bar for selected tasks was cut off on both sides | Fixed; measured at 390 px |
| UXA-2 | medium | The / and @ menus said nothing to a screen reader | Fixed, test |
| UXA-3 | medium | Moving an entry to the next period dropped unsaved changes | Fixed, test: save first |
| UXA-4, UXA-5 | low (2) | Keyboard focus is lost after resolving a page comment, going back from an agent, closing the shortcuts | Left for a later pass: touches shared menus |
| UXA-6 | low | "Remove address" of an agent acted at once | Fixed: it asks first |
| UXA-7 | low | On a phone the buttons of a task comment cover its time | Left: needs a design |
| UXA-8 | low | Fields without a name for a screen reader | Fixed |
| UXA-9 | low | Inbox with "Unread only" looked empty although read ones were there | Fixed, test |
| UXA-10 | low | Some coloured text is slightly too pale | Left: changes approved colours |
| UXA-11 | low | Lists did not say which entries are chosen | Fixed |

### Production

| | Severity | Finding | What became of it |
|---|---|---|---|
| PRO-1 | medium | The runbook called "new Convex, old Vercel" safe; for this release Billing and new sub-tasks would fail | Runbook corrected: no Instant Rollback, redeploy at once |
| PRO-3 | medium, old | A leftover worksheet folder that nothing uses | Deleted, decision 3 |
| PRO-4 | medium, old | Next.js, the editor and other packages were behind on security updates | Updated after the review: Next.js 16.5.3, Tiptap 3.35.3, Convex 1.52.0 |
| PRO-5 | low | An old tab loses a typed sub-task | Added to the runbook |
| PRO-6 | low | The MCP server's version was not raised | 0.2.0 |
| PRO-7 | low, old | `CLERK_WEBHOOK_SECRET` was in no runbook; `.env.example` does not exist | Runbook names it; the file is still missing |
| PRO-8 | low, old | The public start page called the app a starter template | Fixed |

### Review of the fixes

A reviewer who had not taken part read all fixes: no blocker, high or medium, seven lows.

| Finding | What became of it |
|---|---|
| Moving an entry still lost a date changed by pressing the chosen day again | Fixed, test |
| An admin on no team still saw no recent pages behind 300 private ones | Fixed, test |
| A toggle with a code block that is never closed fell apart (caused by a fix) | Fixed, test |
| The invoice Back link accepted an address with a tab in it | Fixed |
| The words of a deleted task's line can still be asked for by its id | Left: the page would show an empty line instead, and one must know the id |
| Lines lost in a table cell are not reported when an agent rewrites a page | Left: known limit, tasks and comments report it |
| An agent that had stopped answering gets no stop event when a person closes its task and removes it at once | Left: the same rule as for closing a task |

## Dropped

- **BIL-4.** Closing the empty periods too would make `billing_commit` do more than its preview showed. That contract matters more; the nightly job closes them.

## Decisions of the owner (2026-12-25)

1. **New retainer that began in the past:** months that ended before the project was made stay open until a person closes them.
2. **A page that leaves its project or client for new readers:** its earlier text and settled comments are for admins only. Undo gives them back to the team unless somebody wrote on it meanwhile. A comment settled after the move stays visible. Known limit: moving a page with many pages inside, in a workspace of about 1,000 people, can fail; nothing is lost.
3. **The leftover worksheet folder:** deleted.

## Next steps, not part of this release's changes

1. Done: the package updates (PRO-4).
2. Old: invoice amounts drop a decimal comma, "12,50" becomes 1250 (`sanitizeNumericInput`). The wrong total is visible at once.
3. Old: mentioning the assignee of a parent task in a sub-task says they cannot see it, and assigns them.
4. Old: deleting 50 tasks with two or three sub-tasks each at once fails as a whole; nothing is lost.
5. Old: a retainer changed to time and materials prices its earlier time at 0; a person has to close it.
6. Done: Convex is newer than the guidelines file now; update that file with `npx convex ai-files update`.

## Checks

Run on the final code:

| Check | Result |
|---|---|
| `npx tsc --noEmit`, also `-p convex` | clean |
| `npm run lint` | 30 errors, 25 warnings, as before the review |
| `npx vitest run`, two shards | 201 files, 3,260 tests, all pass |
| `npx next build`, placeholder values | passes |

## Not checked

- The live app, Vercel, Clerk and their settings; a real agent, webhook or sign-in of an AI app.
- The app in a browser as a member. The members' limits were checked in the code and by tests.
- A real phone and a real screen reader; phone checks were a 390 px window.
- Two tabs, offline and reconnecting in a browser; two people writing at the same moment on real Convex.
- Speed and size compared with `main`.
- Unchanged code was read only where the release touches it.
