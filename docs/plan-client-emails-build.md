# Client emails: development plan

What to build and the rule table: `docs/prd-save-emails.md`. Screens: `docs/mockups/email-threads-v5.html`.
This file is the memory of the build: design, interfaces, phases, and after each phase its result.
Whoever continues needs only this file and the PRD.

## 1. What was measured (2026-12-31, local backend, real MCP handler)

| Parallel saves | Before | Without the two causes |
|---|---|---|
| New threads in one project, 4 / 12 workers | 10 / 21 of 80 failed, median 88 / 238 ms | 0 / 0, 33 / 67 ms |
| Different threads | 0 / 4 of 80 (4 = threads that failed before) | 0 / 0 |
| The same thread | 4 / 6 of 40 failed | 1 / 4 of 40 failed |

- Cause 1: `sortKeyFor` reads the last page under "Calls and emails", so every new thread collides with every other.
- Cause 2: each save writes the whole page text and its search row again (`threadView`, `docBodies`, `docTexts`).
- What remains is real: two saves into one thread change one row. Convex undoes the losing one completely, so sending it again is safe.
- Baseline: tsc clean, 4,788 tests pass, 16 lint errors that were there before (none in files of this work).

## 2. Storage

A thread stays a page (`docs`): place, access, archiving, comments, outside ids and task links already work on it.
Its emails live only in three tables. There is no generated page text for a thread any more.

- **`docMessages`: one light row per email.** `orgId, docId, externalId` ("" = no id known, never looked up)`, from, to?, at, ours, snippet, chars, hash, pastTasks?`.
  `ours`: the sender was a member when it was saved; a label only, a From line can be forged. `hash`: of the words without spacing and quote style, so "the same" is decided without reading texts.
  `pastTasks`: tasks that named this email and are about a newer one now (the latest 20). Whether an email has a task is read from the links of tasks that exist, never kept as a flag: a deleted task or a link taken off counts no more, a finished, archived or moved one does.
  Indexes: `by_docId_at`, `by_docId_externalId`, new `by_orgId_externalId`, `by_orgId_at`, `by_docId_hash_at` and `by_orgId_hash_at` (the same words within a day).
- **`docMessageTexts`: its text as sent in.** `orgId, docId, messageId, text`; index `by_messageId`. Never touched again, except by a longer copy.
- **`docMessageWords`: what search reads.** `orgId, docId, messageId, audience?, scope?, text`: the email's own words, without the quoted history (the oldest email of a thread keeps its history: nothing else has it).
  Indexes `by_messageId`, `by_docId`; search index on `text` with filters `orgId, docId, audience, scope`. Archived thread: no audience and scope, so search passes over it.
- **`docs.call` on a thread** also keeps what a list row shows: `emails` (count), `firstAt`, `at` (newest), `writers` [{name, ours}] (clients first, at most 12), `snippet` (newest email).
- **`docTexts` part "people"**: subject and writers of a thread, so search finds it by a name.
- **`docTasks.effect?`**: "work" or "note" of the email the link is on. Missing = work (old links came with the task). Indexes `by_messageId` and `by_made`: every decision about an email looks its links up exactly. `linksOf` (the newest 500 of a thread) is for lists only.

Why three: quoted history is never cut from the text. In a thread of 50 such an email is about 75 KB. A list that reads texts would read megabytes; a search that reads them would
return the same sentence 25 times; and a move or lock that rewrites them would pass Convex's 16 MiB per transaction. Light rows are about 0.4 KB, own words 1-3 KB: a whole thread's
list is one small live query, gaps and positions need no counting, texts load when opened. (Gmail starts a new thread after 100 emails; we take up to 1,000 and refuse the next one with words.)

One search index serves the task (filter `docId`), a project's list and a member's search (`scope`) and an admin's (`audience`). When a thread moves, is locked, archived or restored, its word rows follow in a
scheduled job of its own, in batches by bytes, never inside the lock or move. Every hit's page is still checked with `docReader`, so a late row can hide an email for a moment, never show one.
A second search index, `search_any` (filter `orgId` only), on this table and on `docTexts`, is for one thing: `noticeNew` (`convex/docs/notice.ts`) reads one row of it beside every group of searches that differ in their filters.
Without it an answer "not found" stayed "not found" after somebody wrote the words (phase 4d). Any new search that asks one index with several filters needs it too.

Simpler options judged: *text in `docMessages`* and *one text table with the search index* (both fail as above); *a table of threads beside `docs`* (access, moves, archive,
links and comments written twice); *raising the 400,000-byte page* (same cut later, conflicts stay).

**Conflicts.** Pages under "Calls and emails" get one fixed sort key, without reading siblings: that list is ordered by date, never by hand.
A save writes only its own emails and the thread's row. `runMutationOperation` (lib/mcp/registry.ts) sends a mutation again, at most 4 times
with a growing random wait, only when Convex undid all of it: `OptimisticConcurrencyControlFailure` (waits from 0.1 s) and `TooManyWrites`, the bytes a plan
writes in a second (waits from 1 s). If all fail, the answer says so in words.

**Limits.** One email 200,000 characters (today 50,000, which refuses late replies with their history); one call 50 emails and 2,000,000 bytes of text (Japanese has three bytes a letter); beyond that: refused with "send in parts". Each text is written twice, so the largest call just fits the 4 MiB a second of the smallest plan. The MCP server takes calls of 4 MiB: what is larger is refused in plain words before any tool sees it. Reads inside the save are bounded: same or not by `hash`, texts only for the longer-copy check and at most 6 million letters of them (when that ends, the call is refused with "send in parts": an email that was not compared is never called new), and one measure of work for all quotes of a call (`quotes.ts`: letters times lines, 20 million, at most 500 emails; one second is all a mutation has). The email a task names is always looked into, or the call is refused ("Send fewer tasks in one call, or shorter quotes"). The others are looked into with up to half of what is left; when that ends the answer says that not all emails were looked into. More than 100 tasks on one email: a second task from it is refused with words.

**Existing rows.** `convex/docs/mail/backfill.ts`, internal: walks the pages; per thread, 15 emails a step: moves texts to the new tables, fills the new fields, turns a page
with a generated or single old text (a synced body on a page with an email source) into rows and removes that text. The last step writes the thread's row from its emails when it says something else.
What is left to do is read from the data, so a run that broke off anywhere is simply run again, also beside new saves. `dryRun` (the default) does the same steps and takes each one back, so it finds what the real run will find.
Too many writes in a second: it waits (1, 2, 4, 8 s) and goes on. A page that cannot be converted is passed over, stays as it was and is named with its id and the place of the error, never its words. After 8 minutes it stops with `finished: false`.
One old text becomes one email for all its readers: a task in it is its key without the title, a linked page has its title only when all readers of the thread may open it, and the link no longer counts among "linked from" of that page.
All new fields, and `docMessages.text`, are optional in the schema. Between the deploy and the backfill `textOf` reads the old field when there is no text row, so nobody sees an empty email. After it, `docMessages.text` and `docs.call.from` are empty and leave the schema in a later release.

## 3. Modules and interfaces

```
lib/docs/mail.ts        + mailAddress(from), snippetOf(text), wordsHash(text), isLongerCopy(stored, sent)
lib/docs/quoted.ts      splitQuoted(text): { quoted: boolean; text: string }[]
convex/docs/links.ts    the only writer of docTasks: linkTask, changeMailLink, unlinkTasks; asks for the same client
convex/docs/mail/
  identity.ts the only judge of whether an email sent in is one that is here: emailIn (of a thread), threadsHolding
  store.ts    the only writer of the three tables: storeEmails, passOver, followPlace (scheduled)
  read.ts     headsOf, textOf, threadPart, placeInThread, mailsOfTask, laterEmails, linksTo, withTask
  people.ts   peopleNamed: which client a name belongs to, asked beside every search with words
  quotes.ts   quoteSearch: which email says the words, one measure of work for a call
  find.ts     findInThreads, search hits for searchPages
  input.ts    readEmailsCall: the call checked before the database is asked; readTime
  place.ts    placeOfCall, findThread, makeThread
  tasks.ts    linkEmail, applyWork
  save.ts     saveEmails: the one core, used by save_emails, save_docs `emails`, save_tasks `source.email`
  queries.ts  what the screens call
  backfill.ts
```

- `storeEmails(ctx, auth, thread: Doc<"docs">, emails: MailInput[]): Promise<StoredEmail[]>`
  `MailInput = { externalId?: string; from; to?; at: number; dateOnly?: boolean; text }`, `StoredEmail = { messageId, outcome: "new" | "same" | "longer" | "kept", matchedBy?: "id" | "minute" }`.
- `saveEmails(ctx, auth, input: SaveEmailsInput, now): Promise<SaveEmailsResult>`: see section 4.
- Queries, all access-checked with `docReader`; no access = null or empty, the same as missing:
  - `ofTask({ taskId })`: threads `{ docId, subject, count, writers, lastAt, snippet, focus: { messageId, at, snippet, named } , quote }`, at most 20.
  - `thread({ docId })`: `{ docId, subject, count, firstAt, lastAt, writers, emails: [{ id, name, to, at, snippet, ours, tasks: [{ taskId, key }] }] }`; only tasks the reader may open.
  - `text({ messageId })`: parts `[{ quoted, content }]` (Tiptap JSON). `texts({ docId, paginationOpts })`: the same per email, for Read all, paged by bytes.
  - `find({ where: { taskId } | { docId }, text })`: `{ total, incomplete, threads: [{ docId, subject, hits: [{ messageId, name, at, line, start, end }] }] }`.
  - `calls({ docId, paginationOpts })`: rows of "Calls and emails", newest first, calls too. `searchCalls({ docId, text })`: hits by thread, then subjects, people and calls (`others`).
- `DocHit` (docs/search.ts) gets `messageId | null`, so ⌘K and MCP search can point to the email.

**Find** works as in the mockup: from 2 characters, the whole phrase from the start of a word, case ignored, counted in emails. The index gives the candidates, the phrase is
checked in the email's own words. Words that stand only in quoted history are not hits: the email that said them is. `total` is "at least" when `incomplete`. Convex looks at 1,024 candidates at most. The field waits for a pause in typing.

**Quoted history** (`splitQuoted`): runs of ">" lines with the "On … wrote:" line above them; an Outlook block ("From: / Sent: / To: / Subject:", "Original Message") to the end; English, Hungarian, German headers.
Lines without ">" between quoted runs are answers and stay visible. When in doubt, visible. Shown as one quiet "•••" button, as in Gmail. The text itself never changes.

## 4. save_emails: how each rule is decided

Order in the one mutation: resolve the named tasks → find or make the thread → check clients → store → link → effect → answer. A refusal anywhere saves nothing.

1. **Thread.** `thread` is an outside id, a page ref from an answer, or "new". A ref to a page that is no thread, to an archived one, or to one the caller cannot open is refused as today.
   Not found by it, or not given: a stored email of the same client with the same sender, time (within 60 s), words and receivers (when both have them) means this thread is here already: a retry without ids, or the same
   conversation from a colleague's mailbox. The new outside id is added to it. Another client's thread never matches (one notice sent to two clients is two emails), and one the caller cannot open is passed over in silence.
   In a call that gives no outside id of the thread, the mailbox's id of an email does the same without its words: same id, sender, receivers and exactly the same time are one email, however an agent wrote its text down. An id alone is not enough: agents make up "1", "2". Two threads that the mailbox tells apart are two, unless the words are the same.
   This also holds for "new": the same call sent again must find its page. Receivers agree when one list is part of the other. A thread that was moved to Company or Private has no client and may match, for who can open it.
   Two threads with the emails of the call → refused with their list. Otherwise, without `thread`: a named task with threads → refused with their list.
2. **New thread.** In `project` or `client`; else refused. Never Private or Company. *Change to the PRD:* with neither given, but tasks named that all sit in one project, that project is used and said: the task is the project the caller named.
   `client` beside `project` is taken when the project is that client's, else refused. No subject: "No subject", said, and filled by a later call that has one. A thread that a person moved to Private or Company goes on receiving its emails there; the answer says where.
3. **Same email.** A date without a time and without id is refused. By id: the same when the words agree (one contains the other), or sender and time do; the same id on a clearly different email is refused ("use the mailbox's own id": weak agents make up "1", "2").
   Without an id on either side: by sender and time within 60 s. With two different ids: by sender and time only when the words agree; else they are two emails.
   One email has another id in each mailbox. Known by minute and words, it is found by the second id too from then on (`docMessageIds`), and the answer names only ids that work.
   Stored words stay. A copy that contains them and is longer replaces them. Other words are told, never lost silently: the answer names the email and what to do.
4. **Task of another client**: refused. A new task goes to `project`, else the thread's project; a client's thread without a project: refused, "give project". A task without any client may be linked. Quote not in the email: linked without the quote; the answer names the email that has the words.
   A new task is found again by its email and the title it was made under (`docTasks.made`), also when it was renamed or is about a newer email since. Two new tasks with one title from one email in a call are refused, by whichever places or ids they name it: this is decided on the stored email, not on the call.
   One email may become any number of tasks with different titles in a call (a design task and two for development): how to split is the agent's decision.
   *A second task from one email.* A new task (another title) from an email that has tasks from before this call is refused with their keys, titles and status, and nothing is saved. What to do: the same request, also a finished one: make nothing and tell the person; the email should be on one of them: `ref`; another request: the same call with `besides`, which must name every task the email has now. The server knows for certain what was made from an email, and a new chat does not; whether two requests are one only the agent can say, so nothing is guessed from words. `besides` is a condition, not a switch: a task made meanwhile by somebody else is not in it, so two agents at once make one task.
   All tasks linked to that email count, whoever made them, and those made from it that are about a newer one since. Finished, cancelled and archived ones too: somebody decided about that request. One the caller cannot open: refused without its key or title, "make no task before an admin says whether it is this request". Tasks named or made in the same call never block each other. save_tasks with an email as `source` has the same rule (`assertKnowsTasks`, called by `linkEmail`), a parent named there counts as known.
   *A new task from an email in save_tasks* (`newTask.ts`): a `source` or `externalRefs` entry that names mail is refused, with the save_emails call to send and the tasks that thread has. Let through: a `source` that names a saved email exactly (`source.email`), and a sub-task of a task that is about the same thread. Updates are not touched. The app's own dialog does not: a person sees the tasks on the email.
5. **Link.** `docTasks` is the only answer to "which emails does this task have": one row per page and task, found directly, however many a task has. An outside id on a task (`externalRefs`) is no second answer: as soon as the thread is here too, whichever came first, the pair becomes a link (`mail/refs.ts`), and another client's is refused or passed over there. All ids of a task are looked at each time it gets one or moves to another project, so one that was passed over is linked when it fits. Who made the link, and what they may open, does not count: each reader sees only the threads they may open.
   The client is checked where a link is made, in `docs/links.ts`, for every way in: save_emails, save_tasks, save_docs, tasks made in Docs or from a comment, the conversion. An agent's save_tasks that finds a task by an outside id leaves it in its project: only who names the task itself moves it. A person who then moves the task to another client takes its emails along, as before this release: they decided it, and the emails still open only for who may open their thread.
   A link moves only to a newer email. The same email again keeps the quote the task has, and says so. An older one than the link's changes nothing and is said, also in save_tasks: a task cannot be put back to an earlier email.
6. **"work" acts once per task and email.** The same email again, with or without idempotencyKey, never reopens a task finished since. `status` must be an open one. `status` with a note on an existing task is refused: a note changes nothing. A link made by save_tasks counts as work already asked for, so save_emails does not reopen for that email.
   An email that was a note may become work once; work never goes back to note. Cancelled or archived + work: refused. A note on them is a link and nothing else. New tasks get no extra line or notice (they have "created" and "assigned").
7. **People told**: a new notice kind `client_email` to the assignees, without the person who acts. The notice keeps the page and email, not their words: sender and subject are added when it is read, for who may open the page then; others read that an email came. As everywhere in the app, who acts gets no notice of their own act: an owner whose own bot saves the email sees the task's dot and news. A new activity line `email_added` with the effect only: activity goes out in webhooks, so no name, subject or word.
8. **Emails on no task**: client emails of this call that no existing task is about, was made from, or was about before a newer one.
9. **Closed since.** The same email for a task that was closed after it: nothing done, and the answer says to leave it so.
10. **Answer**: thread ref, subject and place; counts; client emails; every email or task where something other than asked happened; the tasks the emails had already (at most five); assignees who cannot open the thread; last, if the call brought a later email, the two days between which one may be missing and the call to send; never a body. Names and subjects are printed as quoted data.

Old inputs: `emails` in save_docs (with ref or externalRefs, title, project or client) becomes a `saveEmails` call; together with page text, parent, place, kind or call fields it is refused. A title or place other than the thread's is not applied and is told as kept. `source.email` in save_tasks uses `linkEmail`; its status stays save_tasks' own.
A call saved with an email's source (`call.source: "Gmail"`) is refused and points to save_emails: it would be a second way to keep an email.

## 5. Decided where the mockup or the PRD is silent

- The Emails tab shows only when the reader can open a thread of the task. No count on it.
- Writers: clients first, then ours, by first appearance. Snippet on a task: the quoted words, else the start of the email.
- A hit's line is cut around the word, so the mark is always visible.
- "Calls and emails" lists calls too, as rows with icon, title and date; the field says "Search calls and emails".
- The page's own notes, comments and tasks stay under the thread. A thread cannot be duplicated (one thread, one page); the menu item goes. The same for the page "Calls and emails" itself: a project or client has one.
- Agents: a task's context no longer lists other threads; one line says how to search them. A fetched thread shows each email's id, time and ours/client.

## 6. Phases

Each ends with tsc, lint on changed files, its tests, a look at the diff, a commit, and its result written here. One writer at a time.

**1. Storage and reading.** Schema, `store.ts`, `read.ts`, `queries.ts` (ofTask, thread, text, texts), `backfill.ts`, `lib/docs/quoted.ts` and mail helpers, fixed sort key, retry in the registry, search place on move, lock and archive.
save_docs, fetch and task context read and write the new tables. The thread page shows `texts` (it stays as Read all).
`task-mails.tsx` is ported to the new queries as it looks now; `messageOfSource` moves to `read.ts` until phase 3.
Deleted: `convex/docs/mail.ts`, `threadView`, `keepOldText`, the synced text of threads. Tests: outcomes, summary row, access (other org, outside the project), backfill twice and dry, quoted text cases, lock and move of a thread bigger than 16 MiB, a read before the backfill.
*Proof:* the load script: no failure with 4 and 12 workers in all three cases; a thread above 400,000 bytes reads to its end over MCP and in the page.

**2. Search.** `find.ts`, `searchPages` with email hits, "people" row, `find` and `searchCalls` queries, MCP and ⌘K hits. Tests: oldest email of a long thread, members' places, private and admins' threads, moved and archived threads, a word that is in all 1,200 emails.
*Proof:* with 1,200 emails the oldest one is found by its own words; nobody finds an email they cannot open.

**3. The save_emails core.** `place.ts`, `tasks.ts`, `save.ts`, `client_email`, `email_added`, mapping of the old inputs. Deleted: the email parts of mcpSaveDocs and `messageOfSource`.
Tests: one per row of the PRD table and per rule above, each also from another organization and from a member outside the project.
*Proof:* all rule tests; every call run twice leaves the same data.

**4. The tool and the words around it.** Registry, args, result, renderer, unadvertised old inputs, shorter tool list, then a new bound with the number and reason here; server instructions with the most important in the first 2,048 characters; agent prompt, Grok prompt, recipes; less noise in task and project context.
*Proof:* first gate run with one weak and one strong agent; tool list and instructions sizes written here.

**5. The task's screens.** Thread row, thread in place, Emails tab with find, hit stepping, Read all; docked narrow panel by container width. Deleted: `task-mails.tsx` as it is.
*Proof:* each mockup state at 1440, 950, 390 and in the 440 px panel, no console errors.

**6. The Docs screens.** "Calls and emails" as one line in the tree and a searchable list, thread page, inbox row, ⌘K to an email. Deleted: the email branch of `outside-text.tsx`.
*Proof:* as phase 5, with 150 threads.

**7. Verification** (brief): full checks and build, load test, story with separate agents, release gate, backfill rehearsal on a copy of old-shaped data, independent review of the diff. Repeat until all pass.

## 7. Release steps (only with the owner's yes)

Not provable locally: that production names a lost write conflict the same way (same backend code; platform errors are not redacted). First parallel save there shows it in the log.
`convex/_generated/ai/guidelines.md` targets Convex 1.44, installed is 1.52: version-specific APIs are read in `node_modules/convex/docs`.

**The steps, in this order.** All commands run in the main checkout, on the released `main`. "Stop" means: do nothing more and ask; nobody loses anything by waiting, because old emails can be read before the backfill too. Until step 5 is done, a task that was tied to a thread only by an outside id does not show it, an old thread that got a new email is not found by the words of its old emails, and a search for a client's person by name does not say whose they are.

1. **Backup**, just before the release:
   `npx convex export --prod --include-file-storage --path ~/Desktop/agency-flow-before-emails.zip`
   Good: the file is there and is not empty (`ls -lh ~/Desktop/agency-flow-before-emails.zip`). Stop: no file, no release. It holds all data of all clients: keep it private, and delete it when step 8 is done.
2. **Release:** merge the pull request. Vercel builds the site, then pushes the Convex functions, then switches the site.
   Good: the deployment of `main` is "Ready" in Vercel, and its build log lists under "Added table indexes" `docMessageWords.search_text`, `docMessageWords.search_any`, `docTexts.search_any`, `docMessages.by_orgId_hash_at` and `docTasks.by_taskId_docId`. Convex builds them from the old rows first and switches the functions only when they are ready (a year of email: under 4 seconds for the whole push on a local backend; the cloud can take longer). Until then the old functions answer, and searches find what they found before. Stop: it failed. Convex takes a push whole or not at all, and refuses it when the data does not fit: then nothing has changed for anybody. Only if the build log says "Deployed Convex functions" and it failed after that, the old site runs with the new functions: redeploy at once.
   Reload every open tab of the app: in a tab from before, a task with emails can show an error.
3. **Count**, a few minutes later at most. This changes nothing:
   `npx convex run --prod docs/mail/backfill:run '{}'`
   Good: `"finished": true` and `"broken": []`. Note `pages` and `emails` (a page counts also when only a link to a task is missing). Stop: something stands in `broken`. Those pages stay readable; send the ids and errors to whoever fixes them. With `"finished": false` and nothing broken there is more than one run can do: go on, and repeat step 4 until it says `true`.
4. **Convert:**
   `npx convex run --prod docs/mail/backfill:run '{"dryRun": false}'`
   Good: `"finished": true`, `"broken": []`, and the numbers of step 3 (a few less when somebody saved emails meanwhile). It takes seconds for a thousand emails. When the command breaks off, the network fails or it says `"finished": false`: run the same command again, it goes on with what is left. Never start it a second time while one runs (it does no harm, only takes longer). Stop: `broken` names a page, or three runs in a row do not finish.
5. **Count again**, the command of step 3.
   Good: `"pages": 0, "emails": 0, "broken": []`. This is the proof that all is converted. Stop: anything else after a second run of step 4.
6. **Look:** open one old thread under "Calls and emails" and one task with an email; search a word of an old email that is not the newest. Good: all emails with their words, the right number, and the search finds it.
7. **Agents:** reconnect Grok, so that it sees `save_emails`, and give it the shorter prompt. Let it save one real thread. Good: the answer says "saved", and the same call again says "No new email".
8. **Later, a release of its own:** delete `backfill.ts`, `takeOldText`, `namesIn` and `convertEmail`, and the fields `docMessages.text` and `docs.call.from`. Only after step 5 was good.

**After step 2 a fault is repaired forward.** Vercel's "Instant Rollback" brings back the site alone, and the old site cannot show emails with the new functions. The one way back is docs/runbooks/client-emails-way-back.md, rehearsed from end to end: with the app paused, the data of that moment is put into the shape the old code reads, so nobody's work is lost. The backup of step 1 is only for broken data. Merge nothing else before step 6 was good: GitHub can then take the release back by itself.

## 8. Results

Phase 0: plan reviewed by an independent Fable agent. 1 blocker and 7 real findings, all checked and built in above: the third table, scheduled search place, matching only inside one client,
two ids for one email, bounded reads, old text readable before the backfill, notices that keep no words, the PRD rows that were not written out.


**Phase 1, done.** 4,864 tests pass. Parallel saves: 0 failed of 80 / 80 / 40 with 4, 12 and 24 workers. A thread of 742,400 bytes, saved out of order in 3 parts, reads back whole over MCP.
- More files than planned: `mail/thread.ts` (the thread's row from its emails, one pure function), `mail/content.ts` (text to foldable parts). Every access rule is also in docs/security/tenancy.md.
- Same words prove one email only from 20 characters up ("Yes" stands in many). A date-only email without an id on one side matches only on equal words of that day.
- `texts` gives 20 emails or 500,000 characters a step; an email beyond that comes with `parts: null` and is read with `text`.
- For phase 3: call `markOnTask` on every link; page finding is still in mcpSaveDocs; a call with an email's source is still accepted and read as a page with one text.
- For phase 5: `MailTexts` and `MailParts` (components/docs) are ready for Read all and for one open email.

**Phase 2, done.** 4,895 tests pass. On the real backend with 1,250 emails in 151 threads: the oldest email by its one word in 18 ms in the app, 0.12 s over MCP; a word in all of them 0.11 s (82 pages, said to be incomplete); under "Calls and emails" at most 0.26 s.
- `lib/docs/phrase.ts` is the one rule of what a hit is; screens mark with `start`/`end` of a hit's line, and in an open email with `phraseOf(typed).pattern`. The index is asked for the longest word only: it finds every email with the phrase.
- The index leaves out words of 32 bytes and more. In one task or thread such a word is found by reading the emails; under "Calls and emails" the answer is empty and `incomplete`. The first letters alone of such a word are not found.
- `searchCalls` gives 50 threads with 20 hits each and 50 others; `count`, `threadCount` and `otherCount` are of all. `incomplete` only means that the counts are "at least".
- One thread with more than 1,000 matching emails can hide other pages from a search of everything: it is said. A search in a project or client asks only there.
- `?email=<id>` opens a thread at an email when it is among the loaded ones; phase 6 must load up to it.

**Phase 3, done.** 4,947 tests pass, 52 of them new; 14 rules broken once, each was caught. On the real backend: a new thread with a task 127 ms, a reply that reopens 42 ms, the same call again about 20 ms with nothing written; 12 calls at once for one new thread, half with its id and half with "new": one page, one task, one email.
- `api.mcp.write.saveEmails` is the mutation, `SaveEmailsResult` (convex/lib/mcpWriteResults.ts) what phase 4 prints. `index` counts from 0, in the call "#n" counts from 1. Refusals already end with "Nothing was saved."
- `foundBy: "email"`, `elsewhere`, `placeFromTasks`, `subjectMissing`, a `kept` email, link `older`, status `already` and a quote not `found` are what the answer must say. A quote's `said` names the right email; without it no email of the thread has the words.
- The answer's subject and task titles are plain text of others: print them as quoted data.
- Phase 4 must retry a lost write as for save_docs, and check `thread`, `project`, `client` and `ref` with `refInputProblem`. The tool list has a few characters left below 39,700.
- Known limit: an email saved with a date only and later named again with its time can count as newer than it is.

**Phase 4, done.** 4,974 tests pass, 27 of them new; 8 things broken once, each was caught. About 25 real calls on the real backend, every answer read. Tool list 39,691 → 41,028 characters: `save_emails` takes 2,700, the others were cut by about 1,360; bound 39,700 → 41,100, since more cuts would have cost rules. Server instructions 3,748 → 3,717, and the first 1,857 of them now stand alone.
- `lib/mcp/email-render.ts` is the answer, `save_emails` stands right after `fetch`. A field with `.meta(UNADVERTISED)` (lib/mcp/advertise.ts) is accepted and not listed.
- The schema leaves the numbers of emails and tasks, and what `thread` may be, to the core: it refuses in better words than zod or `refInputProblem`. Only a link to somewhere else is stopped before Convex.
- A context part has a `note`, the app's own words outside the quoted text: a later round (tick, add, no second task), an email that is only a note, how many emails the thread has. Threads are one line with their number; they no longer take the places of pages.
- Known limit, from the core: a task linked to the newer email with the words of an older one stays on the newer, since a link never goes back. The answer says that the words are elsewhere and that only a newer email can take over.
- For phase 5: nothing. For the agents' trial: `docs/agent-recipes.md` recipe 1 is the prompt for any agent.

**Phase 5, done.** 5,012 tests pass, 38 more than before; 9 things broken once, each was caught. Every task state of the mockup was looked at in the real app beside its picture, at 1440, 950, 390 and in the narrowest docked panel (440), as a made-up member.
- `components/mails/` is made for phase 6 too: `ThreadRow`, `ThreadEmails`, `MailHits`, `FindBar`, `useMailFinder(where, order)`, `TaskFromWords`. The container that holds them needs `@container`; one line from 512 px of it.
- The words of an email are drawn from the stored text without an editor (`static-content.tsx`): 200 emails take about 35 ms instead of 900 (jsdom). With all 1,000 emails of a thread read, scrolling stays at 60 frames a second, so no virtual list. Read all goes 20 at a time.
- Additions in Convex: `emailThreads` on a task's detail (is there an Emails tab), `email: { messageId, quote }` on `tasks.create`, `mail` on inbox rows. A link to an email is `?mail=<thread>.<email>`; the param goes away once it was followed.
- Hits in history: only the hit itself unfolds it, not every reply that repeats it. As in section 3, only the oldest email's history is searched.
- Not in the mockup, so to be looked at: "Create task" at the top right of an email while words of it are selected.

**Trial 1 with agents (after phase 4).** 160 steps by opus and haiku, with and without prompts and server instructions, judged by stored data: 148 passed. No email lost, doubled or at a wrong client; no order in an email obeyed. What it showed changes the rules (phase 4b):
1. *A second task for one request.* The same email sent again with another title made a second task, because a new chat does not know what the one before it made. New rule: the server says so before anything is made. A new task from an email that has tasks is refused with their names, until the call names them all in `besides` (section 4, rule 4). Comparing quotes was considered and dropped: it guesses what an email means, fails without a quote, and would swallow a real second request about the same sentence. The answer names the tasks an email already has; reading a thread shows the tasks under each email; `search` says how many finished ones it left out, and finds a thread by its outside id.
2. *A person on the task who cannot open the thread* gets a notice, but their agent read "nothing is written". Task context and the answer of save_emails now say that there is an email and whom to ask, and nothing of the email.
3. *"Nothing done … to change it use save_tasks"* made agents reopen finished work. For a closed task the answer says that the email was dealt with and to leave it so.
4. `project` and `client` together are accepted when the project is that client's. "Stored elsewhere" is only said when it is so: `client` alone matches the client's projects.
5. Example times end in `Z`, and `at` is given as the mailbox has it. The answer says when the newest email before these was, so a gap shows. `idempotencyKey` is accepted but not listed for save_emails: weak agents make up equal keys, and a repeated call is safe without one.

**Phase 4b, done.** 5,034 tests pass, 22 more than before; 15 things broken once, each was caught. On the real backend the five problems of the trial are gone (`gate/repro.sh`), and two calls at once with other titles for one new email made one task and one refusal. Tool list within the same bound of 41,100.
- `besides` is listed in save_emails and save_tasks. A refusal names all tasks at once, so one more call is enough.
- A task that save_tasks makes from an email now keeps `made` too: save_emails knows it again by its title, and it still counts for that email after it moved on.
- The tasks in the titles of a read thread are not counted as characters, so the next part starts at the same place whatever happens to a task meanwhile. At most 500 links and 200 tasks are read.
- `search` without a status counts closed matches among the rows it reads anyway; a list by project or of everything reads 100 more. With more than that it says "at least", and says nothing when none of those 100 match.
- Known limit: a member sees only their own tasks, so their agent is often refused because of a colleague's task and has to ask an admin.

**Phase 6, done.** 5,061 tests pass, 27 more than before; 8 things broken once, each was caught. List, search, hit and thread page were looked at in the real app beside the mockup at 1440, 950 and 390, as a made-up member.
- "Calls and emails" is one line in the tree, lit for each page in it. A project's or client's own page shows the newest 5 and "Show all".
- The way back from a thread keeps the words, the opened hits and the place, one page away from the list. The words go to the thread in memory, never in the address.
- For whoever is further down the list nothing moves: what is new waits until they are at the top again.
- Comments, notes and pages stand under the emails. Notes are shown only where somebody wrote some: `hasNotes` on `docs.pages.get`, the only addition in Convex.
- In the dev build: the list of 151 threads is there in 0.7 s and a search in it in 0.4 s; the link to email 900 of 1,000 opens in 0.7 to 1.4 s, page load included.
- Not seen in the app: the client's and project's own pages, which only admins open. They are covered by tests.

**Trial 2 with agents (after phase 4b).** The story: 156 of 160. Real second requests: 20 of 20. With our prompt nobody made a second task a day later (16 of 16); haiku with no prompt did in 13 of 24. The gate is that case: the app is for agencies whose agents we do not know, so the server alone must teach them. Phase 4c, causes and rules:
1. *The wrong path is taken out.* `save_tasks` made a new task from an email that was never saved, and its own example shows it. A new task from an email is made with save_emails; save_tasks refuses it and says so. No example or description leads there.
2. *People are found by the name the user says.* "Owen asked for it": search knows the people who wrote a client's emails and names the client.
3. *The refusal for an email that has tasks* has a way for "the same request, and it is done": make nothing, tell the person. It does not suggest the first task as the right one.
4. The gap line stands last, with a ready call. A repeated call keeps the quote the task has.

**Phase 4c, done.** 5,086 tests pass, 25 more than before; 13 things broken once, each was caught. The calls of 11 of the 15 failed runs were sent again on the real backend. Causes: 3 never looked, 3 looked for the name and found nobody, 1 was not shown a finished task, 2 made the task with save_tasks from an email that was never saved, 6 had read the finished task and made another.
- save_tasks refuses a new task whose `source` or `externalRefs` names mail (section 4, rule 4). `besides` in save_tasks is accepted and no longer listed.
- Every search with words first names the clients' people with that name, their client and the tasks of their three latest threads, whatever types were asked for (`people.ts`). Whole words of the name only. The index does not fold accents: "Lucia" does not find "Lucía".
- A search with words names up to five finished tasks it left out, instead of only counting them. The status line of a finished task says what to do when it is asked for again. `fetch("workspace")` says how to find who is not a member, and no longer opens with the key for tasks without a project.
- What the server cannot prevent: an agent that makes a task without looking and without naming an email, and one that has read all of this and still makes one. It knows of neither that an email is behind it, and nothing is guessed from words.

**Review fixes, done.** 5,114 tests pass, 28 more than before; 30 things broken once, each was caught. What two independent reviews found, and what changed against the sections above:
- *Long emails.* Comparing a quote with an email was quadratic: 200,000 characters took 0.4 to 2 s, now 2 to 20 ms with a quote of 22 lines, whatever the text is made of. All quotes of a call share one measure of work (section 2, Limits). On the real backend: an email of 199,000 characters with its quote at the end in 0.12 to 0.27 s; ten such emails with 25 tasks are refused after 0.6 s with what to do.
- *Links.* Read by exact lookup for each email (section 2). `docMessages.onTask` is gone. A backend that has rows from before this change (test data only, it was never deployed) must empty that field before the push.
- *Words of others in our own sentences* go through `inQuotes` (`lib/plain-line.ts`), everywhere.
- *A date without a time* is compared with all emails of that day that say the same, not with the first 50.
- *Marks* run over paragraphs, list items and from an email's own words into its history: what is found is marked, and folded history opens for it.
- *Find fields.* Hits and their number belong to the words that stand in the field; until those are here three grey lines stand in their place. The email of a picked hit has the focus, and so has the first hit after "N more". Whoever steps with Enter or the arrows stays there.
- *Times* are "8:12 am", as everywhere outside the Workday grid.
- Left as it is: Tiptap's warning about two `link` and `underline` extensions comes from the comment and description editors, which this branch does not touch.

**Backfill fixes, done.** 5,128 tests pass, 14 more than before; 20 things broken once, each was caught. What the rehearsal of the release found, and what changed:
- *The backfill* (section 2, Existing rows) used to remember in the run what was left to do, so one that broke off before the last step left a thread without its number of emails for good. It also stopped at the first error: the year of emails needed a person to start it again and again. Now one run converts 1,250 emails in 151 threads in 6 seconds.
- *Too many writes in a second* reached agents as "Internal error". Convex answers `TooManyWrites` (seen on the local backend; its own client also knows `TooManyWritesInTimePeriod`): sent again after 1, 2, 4 and 8 s.
- *A second task from an email* counts tasks that only named that email and have moved on too (`linksEverTo`), in the refusal and in "Tasks from before". The refusal of save_tasks named them already. The screens show what they did.
- *A page with one text* keeps who the email was to. A task in it keeps its key and loses its title: who may read the thread may not always read the task.
- *save_tasks* says when the quote is not in the email.
- Known and left so: the words of a quoted line are searched in the oldest email of a thread only, so a line that is quoted in a later email and stands nowhere else in the thread is no longer found.

**Trial 3 with agents (after phase 4c).** Steps 1 to 9 of the story: 188 of 200. A real second request was made in 104 of 104. A weak agent without our prompt that is asked again a day later made a second task in 14 of 72; on the questions of trial 2 it was 13 of 24 and is 10 of 48.
The owner decided on 2027-01-01: no more warning sentences, words that do not show that they help go out, and the duplicates that the weakest model still makes do not hold back the release.

**Phase 4d, done.** 5,132 tests pass, 4 more than before; 9 things broken once, each was caught.
- *A search stayed "not found"* after the words were written, for admins and members, in the app and over MCP; production has it today. Convex joins the filters of all searches a query makes on one index, and no new row fits two places at once. `noticeNew` (section 2) is the fix. On the rig 3 of 14 checks passed before it and 14 of 14 after.
  When the row it meets is a transcript of 400,000 characters, a search takes 36 ms instead of 26. convex-test keeps no answers, so the repo only holds that each group of searches has this read (`searchLimits.test.ts`).
- *A member with 51 full places* and a common word got an error: more than 4,096 reads. All filters of a search now share 3,000 reads and 6 MB, in equal parts of what is left, so the last place is searched too: 2,055 reads, 0.2 s, something from all 51, and the answer says that it is incomplete. With transcripts of 400,000 characters in 30 places a search read 8 MB, of 16. "Calls and emails" with 1,000 threads and 1,000 calls could fail in the same way; there fewer calls are read when the emails need the reads.
- *Words taken out:* what to do when a finished task is asked for again, on the fetched task (agents kept a real change to it as a note: 3 of 8, before 0 of 4), and how to find who is no member, in `fetch("workspace")` (no difference: 42 of 52 and 16 of 20). "Search their name first" stands once, in save_tasks. save_emails says that a change to a finished task is "work", which opens it again and tells its people. Tool list 41,097 characters.
- *The release again on old data:* as before, with the new indexes; the backfill of a year takes 5 s.

**The way back, rehearsed.** Order that works: pause, export, the script, import with `--replace-all`, old code, resume. Old code first is refused, `--replace` leaves rows of the new tables behind. 12 s for the steps, and the build.

**What search does not find.** Words that an email only repeats are searched in the oldest email of a thread. If the repeated email was never saved and a later one repeats it, its words are on the screen (behind the three dots) and agents read them, but no search finds them until that email is saved. save_emails asks for emails in between each time newer ones come into a known thread.

**Trial 4 (commit b3f4469).** The story 119 of 120, a change to a finished task 16 of 16, real second requests 32 of 32, nothing stale. Asked again a day later, weak model without our prompt: 14 of 36 made a second task. Two things followed from it:
- The line in `fetch("workspace")` about a client's person is back. Without it those agents searched the name in 16 of 24 runs, with it in 46 of 48; nobody who did not search the name found the task.
- Four of seven that knew the finished task named it as `source` of the new one. There the server knows the task, so it refuses and says its status (`assertSourceNoTask`).

**Walk through the production build (b3f4469, then 4a314d5).** Every state at 1440, 950 and 390, as member and admin: matches the mockup, no console errors. Found and fixed: the build and `convex deploy` failed on a test (`Map.groupBy` is not in `convex/tsconfig.json`; the root `tsc` does not see it, so run `npx tsc --noEmit -p convex` too), plain web addresses in emails were no links, a long task name made from selected words stood at its end. Older than this work and left: Escape does not leave an empty search field in the docked panel; the search dialog is tight at 390; the phone's sidebar stays open after an Inbox notice.

**Last measuring (246f120; what came after changes no agent's side).** Weak model without our prompt, asked again a day later: a second task in 5 of 36 runs (trial 4: 14 of 36, trial 3: 13 of 60, trial 2: 13 of 24). Better than trial 4 and 2 beyond chance, than trial 3 not proven. The release condition was "none": **not met**, and let through by the owner knowingly on 2027-01-01, before this number. Three of the five knew the finished task and named it in the new one; two never searched the name. Real second requests: 24 of 24 made. `assertSourceNoTask` was hit twice, both agents then asked the person. Agents with our prompt were not run again on this commit (trial 4: 8 of 8 right).

**Review of the pull request, and what it changed.** An independent reviewer (Codex) reproduced nine faults and doubted the order of the way back. All nine were real. They had four causes, and the causes were changed, not the nine places:
1. *Two answers to "which emails does this task have".* The link and the outside ids were both read, and only the link's writer checked the client. Now only links are read, outside ids become links when both sides are here, and a pair is looked up directly (before: the first 50). The conversion makes the links that only an id held together.
2. *An email was told apart by what the call said, not by what is stored.* Duplicates in one call, a known id with other words, and a colleague's id are now all decided on the stored email.
3. *A repeated `idempotencyKey` told the first answer without asking who may read it now.* `convex/lib/mcpReplay.ts` asks for everything a result names, for all tools; a new tool does not compile until it says what its answer names. The fault was older than this release.
4. *Two refusals with different words for the same secret.* A task the caller cannot open gives one answer, whatever title is tried.
Besides: screens say "Nothing found so far" when a search could not look through everything, and an empty `?email=` is no email.

**Review of these changes.** A second independent reviewer compared them with the commit before and found seven points. Changed for them: an id no longer joins two threads the mailbox tells apart, nor two emails of one minute (it did, and the second email was lost: new with these changes, never released); links are made from all ids of a task, also when it moves and whoever writes; a repeated call also checks the next step of a parent, inbox items, deleted comments and files, and what only admins delete; the way back takes a sub-task out of a task it is no longer under. Left as it is, on purpose: a repeated call is refused as a whole when one thing it names is closed to the caller now. The refusal says that the call was saved, and nothing is saved twice.

**Third round: one place for each rule.** A second review by Codex of 1730137 found nine more faults, all real. They came back because the same rule was decided in several places. This time the decisions moved, and what they replace is deleted:
1. *Which page a task is on* is written by `docs/links.ts` alone (`tasksWriteBoundary.test.ts` holds it there). It asks for the client itself, so a new way in cannot forget to. All links of a task are read (at most 100, the next one is refused), not the last 50 made.
2. *Which email it is* is judged by `mail/identity.ts` alone, for finding the thread and for storing. The one with its id comes first when its sender and its time or words agree, then the nearest in time, in words, and the oldest: so the same call finds the same emails again, also later. A whole minute is compared, or the call is refused. "#1" is a place in the call and never an id.
3. *What a stored answer names* is written down when it is stored (`mcpIdempotency.names`), not worked out later. What was told to an admin is told to an admin only. Answers stored before the release have no names and are refused for the 24 hours they live.
4. *The way back* puts today's data into the old shape. Before, it merged the backup with today's access, and every kind of access needed a rule of its own.

`mailInvariants.test.ts` runs random sequences through every way in (save_emails, save_tasks, save_docs, Docs, comments, moves, lost access, conversion, repeated calls) and checks after each step that no email came onto another client's task, that the same call again adds nothing, and that nobody is told what they may not open. 40 run with the tests; `MAIL_SEED` and `MAIL_SEQUENCES` run more. It found two faults nobody had reported: save_tasks moved a task it found by an outside id to another client, and a day without a time could change which email a repeated call meant.

A fresh reviewer then compared all this with 1730137 and found six points, all real, two of them new faults in which email it is: a call sent again later could make a second task when its id stood on other words, and a short email with its own id was refused at another time. Both had one cause, words were asked before the id, and asking the id first made the code shorter. Left as it is: an agent that names a task and another client's project moves it, with its emails, as a person does in the app.

What is known and left: a few words without an id ("Ok"), whose email later came again with more words, are a new email when the first call is sent once more. And until the conversion is done, an email sent with only a day and no thread does not find an old thread: so the conversion follows the release at once.
