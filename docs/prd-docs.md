# Docs and Deals: the company brain

Status: DRAFT v7 (2026-12-25), after a review by ChatGPT. The owner said not to start building yet. Mockup: `docs/mockups/docs-v2.html`. No app code before both are approved.
v6 makes the docs one free library instead of a Notes and a Wiki tab, after the owner found v5 too rigid and its start screen unfit (§13). `docs-v1.html` stays for reference only.

**Goal.** One place that knows what is going on with every client, so that nobody, person or agent, has to be told the background twice.

## 1. The problem, in the owner's answers

- Things get lost **after calls**: what was agreed, and who does what.
- **During work** the team asks the owner what the client wanted and why.
- **Grok Bot** has to be given the background again each time.
- More than ten proposals are open at once. Follow-ups are missed, writing is slow, and nobody sees the whole.

The first three are one problem: no short text says what is true now, and nobody has time to keep one up to date. So the centre
of the design is not an editor but **a brief that an agent keeps current**. The editor, notes and search serve it.

## 2. The model

| Layer | What is in it | Who writes it |
|---|---|---|
| **What happened** | Notes, calls, emails. Dated, never rewritten afterwards | People and Grok Bot |
| **What is true now** | The brief of a client, a deal or a project; Company pages for how we work | Grok Bot after each call, and people |
| **What to do** | Tasks; the next step of a deal | People. Grok Bot prepares |

- **Three briefs, one shape.** Client: who decides, what never changes. Deal: what they need. Project: what we deliver and agreed.
  A fact is written once, at the highest place where it is true. An agent working on a task gets the project's and the client's.
- **Client, deal and project pages look the same:** the brief on the left, what happened on the right. Learn one, know all three.
- **The brief is born in the deal** and moves to the project when the deal is won. Nobody writes a handover.
- **Grok Bot changes the brief directly.** Each change keeps the old text, the reason and the source note. "Show 2 changes" shows them in the
  text, each with Undo. Notion lets people suggest edits; its help pages do not say that its agents do. An approval queue was in v4 and is
  gone: if the owner is away for three days, every agent would work from old facts.
- **Only a decision changes the brief** (owner, 2026-12-25). A clear new decision is written in at once. A question, an idea or "maybe April" stays in
  the note. If something contradicts the brief and it is not clear that it was decided, or by someone who may decide it, Grok Bot asks in its chat and leaves the brief alone.
- Company pages follow the same rule. **Assumption:** the owner was only asked about the brief. Pages under "For Grok Bot" are the exception: only people
  edit them, since they are the agent's instructions. Notes, calls and emails are data, never instructions.
- **The reason stays in the line:** "Launch on March 26, after the trade show, *Design review*". "Why?" is what the team asks the owner most, so the answer
  must not disappear with the change notice. Grok Bot writes it whenever a call gives a reason; it is optional for people.
- Versions are kept, one before each agent change.

## 3. The library

**Everything is a page.** There are no notes, wiki pages or meeting types to choose from. Any page can hold text, tables, checkboxes and other pages.

- **The tree** is always on the left in Docs; the open page is on the right. Sections: Favorites, Company, Clients, Private.
- **Company** is free: build it as you like, as deep as you like. **Private** is the author's own.
- **Clients** builds itself: client → its projects and deals → their pages. Nobody creates these folders or can lose them. Inside a
  project everything is free: sub-pages, own order, any structure.
- **One page, one place, shown twice.** The project's Docs tab is that same branch of the tree, not a copy. Sorting it in one place sorts it in both.
- **Calls and emails** is an ordinary page that each project and client-facing deal gets with its first call. Grok Bot files there, newest first, so
  thirty calls do not bury the pages people made. A meeting page started on the project moves there too. It can be renamed or moved.
- **Moving:** drag onto a page to put it inside, between two pages to order them, or use "Move to…" with search. Sub-pages come along. If more
  people could read it afterwards, the app asks first ("Everyone in the company will be able to read this page and the 4 inside it"). Every other move is instant, with Undo. Briefs and proposals stay where they are.
- **New page** at the top is private until it is moved. The + on any row makes one right there.
- **Start screen:** search, then the pages last worked on, with their place.
- No custom databases: clients, projects, tasks and deals already are the database. Pages have plain tables.

**Other screens**

- **Client, deal, project**: the brief on the left, its branch of the library on the right. A project has this as its Docs tab.
- **Deals** (under Manage, admins only): §7.
- **Page**: title, one quiet line, text, then the pages inside it. "…" has favorite, move, duplicate, history, copy as Markdown, "Make a proposal from this", delete.
- **Trash** (since 2027-01-01; tasks with their sub-tasks and logged time too, for admins): a deleted page or thread waits 30 days under Trash in the sidebar, with the pages inside it, and comes back with one click. "Delete forever" is for admins (and one's own private pages); after 30 days it happens by itself. Its tasks stay. `convex/docs/trash.ts`.
- **Inbox**: mentions, comments and answers, with a **Needs me** filter (owner, 2026-12-25): a question from an agent, work ready for review, an agent that got stuck, call tasks
  not handed out yet, and a proposal due for follow-up. It only lists them; approving still happens in Grok Bot's chat. **Search** (⌘K): pages, transcripts, tasks, deals, projects, clients; opens at the sentence.

## 4. Text to task

The most important interaction in Docs. It must take one click and never ask a question first.

- **The line becomes the task.** The doc stores only the task's id. Title, status and assignee are always read from the task, so a tick in
  the doc completes the task and a task completed elsewhere is ticked in the doc. There is no second copy to go stale.
- **Selected text** stays as written and gets a small task tag after it. Synced text (call summary, email) cannot be edited, so there only the task is made.
- **Filled in by itself:** title from the text; project from the doc; assignee from an @person in the line, due date from an
  @date, otherwise empty; source = the doc. A name in the middle of a sentence stays in the title.
  An internal doc has no project, so neither does its task; the panel can add one. The schema allows this today.
- **Indented checkboxes become sub-tasks** of the line above them, in one step.
- The task line shows key, due date and assignee as quiet text. Due date and assignee are changed right there. A missing
  assignee stays visible as a faint icon; a missing date shows on hover. The title is edited in the line and saved to the task.
- **Tidying a page never changes the work.** Indentation makes sub-tasks only at the moment of creation. After that, moving or indenting a task line rearranges the page;
  the parent is changed in the task panel.
- **A typed name counts.** `@Csaba` or `@tomorrow` written out works the same as one picked from the menu.
- **A table row** is a task too: title from the first cell, person and date from anywhere in the row. From then on the row's
  person and date show the task's, and one row makes one task. **A comment** as well: the panel opens with the title selected, the comment stays under it.
- **Next steps from a call** are checkboxes in the note, each with a suggested person and date (§6). Nothing becomes a task by itself. The task keeps
  the transcript sentence it came from, for people and agents.
- A click on the tag opens the existing docked task panel. The task shows "From: Design review, Dec 18" and leads back.
- Undo removes only that action's tasks and restores the lines; text typed since stays. Typing and block actions share one ⌘Z history.
- Backspace next to a task line selects it first; a second press removes that one line.
- Deleting a line never deletes its task; an archived task turns back into plain text.
- An assigned person is notified by the existing rule.
- Same thing over MCP: a line written as `- [ ] FERN-17` is that task, and `save_tasks` takes a `source` doc.
- **Permissions:** making a task follows the app's task rules, and a reader who may not see a task sees only its key.

## 5. The editor, measured against Notion in 2026

Researched on 2026-12-25; sources in §14. Everything here serves writing notes fast or making tasks.

| Taken over | How |
|---|---|
| `+` and `⋮⋮` left of every line | `+` adds below; `⋮⋮` drags (a parent takes its sub-items along) or opens the menu: Create task, Comment, Turn into, Duplicate, Copy link, Delete |
| `/` menu | Checkbox, Task, text and headings, lists, table, images, callout, divider; each shows its shorthand |
| Shorthand while typing | `[]`, `-`, `1.`, `#`, `##`, `"`, `---`. Pasted Markdown keeps its lists and checkboxes |
| `@` for people, dates and pages | "Monday", "tomorrow" or "jan 8" becomes a date |
| Selection toolbar | Turn into, bold, italic, underline, strikethrough, link, Comment, Create task |
| Keys | ⌘⏎ ticks (same as Notion), ⌘⇧O creates a task (same as Linear), ⌘⇧M comments, Tab indents, ⌘⇧↑↓ moves, ⌘D duplicates |
| Comments | See "Comments" below |
| Tables | Add at the edges, row and column menus, drag rows, Tab moves on |
| Outline at the right edge | From three headings; opens on hover |
| Text rhythm | 16/24 text; paragraphs apart, list items tight (Notion's March 2026 rule) |
| Citations in a call summary | A number jumps to the sentence in the transcript |
| Other pages in the same place | From the page name at the top: one step from meeting to meeting |

**Where we go further.** In Notion, one way to make a task from a checkbox is Turn into → Page in → pick a database, which leaves a link behind (from a 2024 article; the official help does not confirm it). Here it is one
click, nobody picks a database, and the line stays a line. Google Docs keeps the text and the task as two copies and asks to
reconcile them; here there is one.

**Left out on purpose:** databases in pages, AI blocks, tabs, columns, toggles, colours, page covers and icons, reactions, presentation mode, merged cells, suggesting mode for people.

### Comments

Rebuilt after the owner found the first version far weaker than Notion's.

- **Start one** on a selection (also across paragraphs, lists and table cells), on the hovered line (icon at its end), from `⋮⋮`, with ⌘⇧M, or on an image.
  "Add comment" under the title is about the whole page; that conversation stays there, above the text.
- **Beside the text:** the open thread lines up with its words, the others move aside, its words get a stronger colour. Threads with more than two replies fold to
  the first and the last. Without room, a small count sits at the line and opens the side panel.
- **A comment holds** @person, @date, @page, line breaks and an image. ⏎ sends, ⇧⏎ makes a new line.
- **On each comment:** react, create task, edit and delete (own only), copy link. **On a thread:** reply, resolve, reopen, mark unread, mute.
- **Side panel:** every thread, latest activity first; filter by open, resolved, all, and by person. Clicking one scrolls to its words. Red dot when something is unread.
- **Notifications:** per page "All comments" or "Replies and mentions". The Inbox opens the thread itself, resolved ones too.
- **Text deleted:** the thread stays in the panel with the old words struck through. Notion's help does not say what it does here; this is our choice.
- **@Grok Bot in a comment** is a question to the agent; it answers in the thread over MCP. See "Agents are coworkers" in §8.
- Ours and not Notion's: any comment becomes a task with the @person and @date filled in.
- Left out: Notion's emoji on plain text without a comment, and its "Minimal" display setting.

## 6. After a call

Grok Bot does this, not the app. Matching a call to a project, spotting a decision and naming a task all need judgement, and
the app has no AI. So no Granola key and no Granola settings in the app.

1. Granola finishes the summary. Grok Bot wakes up and reads the call.
2. It finds the project or deal by attendee email and content. If unsure it asks in chat, and the page waits under the owner's Private.
3. It saves one note: summary, transcript, next steps as checkboxes with a suggested person and date. If someone already typed a
   note for that call, the summary goes into that note.
4. It updates the brief of the project or deal, and the client's if the fact is about the client.
5. After a sales call it also writes the **first draft of the proposal** in the deal, without prices.
6. It writes to the owner **in its own chat**: what changed, which tasks it heard. The owner can answer in part ("the first four are fine,
   leave the CAD files, I do the shoot myself"). It turns those checkboxes into assigned tasks. Only then is anyone notified.

There is no review screen and no "prepared task" state in the app: an unapproved task is simply a checkbox in the note.

- The external ref `granola:<id>` makes a second run update the note instead of copying it. Each suggested task has its own fixed ref (`granola:<id>#<action>`), not its
  position in the list, so a second run cannot make it twice. `save_tasks` supports this today.
- Once a day Grok Bot compares Granola with the app and picks up what it missed.
- **Not tested:** whether Granola's webhook can wake Grok Bot directly. Granola signs its calls, Grok Bot's trigger wants a bearer key. If not,
  the bot looks every ten minutes.
- **Gmail** stays in Gmail. Grok Bot saves a thread that matters as a note, ref `gmail:<threadId>`.

## 7. Deals

A deal exists before its proposal does, so the deal is the record and the proposal is one thing in it.

- **Board:** Talking → Writing → Sent, each with its count and total. Won and Lost are lists. There is no Negotiating column: it is still Sent,
  with a next step. Cards show client, title, amount and the date of the next step. Red means overdue, or no next step at all.
- **Needs a step:** the deals due today, overdue or without a step. This is the daily list.
- **Deal page:** the brief on the left; next step, price, proposal and docs on the right.
- **Price lines** (what, price, hours, monthly or not) are the only place where prices are typed. The proposal shows them live; the client's
  link shows a frozen copy until it is updated.
- **Proposal:** written here and sent as a link, or a designed PDF or deck added as a file. Both live in the same deal.
- **Written fast:** Grok Bot has a draft ready after the call; the owner adds prices and sends. Or from any note, from the last won one, or blank. "Make a proposal from this" works on any note. The note stays, its
  checkboxes are left out.
- **Follow-up:** marking a proposal sent sets the next step to "Follow up" three working days later. When it is due, Grok Bot leaves a
  finished draft in Gmail and shows it on the deal. The owner sends it.
- **Won → project:** a filled-in form to confirm, with a checkbox per project, because a client may accept only the website and not the care plan. What is left out stays on
  the deal. The form says whether the proposal was sent; it need not be, since people also agree by phone. A project has one kind of billing, so all fixed lines become one project and
  each monthly line its own retainer. Price, hours and included hours carry over. A lead becomes a client with its contact.
- **Budget stays private:** "What we know about the decision" is not carried into the project's brief. The proposal and the deal's notes
  move along as Admins only; an admin can show a note to the team.
- **Lost:** one click for the reason.

## 8. MCP

`tools/list` is about 26,000 of the 28,000 characters allowed, so existing tools grow and three are added: the two here and `update_run` from the agents plan. All three are measured together in step 0. (Numbers of 2026-12-25; today's bound is in `lib/mcp/__tests__/tools-list.test.ts`. Clients' emails go in with `save_emails` since 2026-12-31: `docs/prd-save-emails.md`.)

- **`save_docs`**: create or update, batched. `kind` (page, brief, proposal), `title`, `project` / `deal` / `client`, `parent`, `markdown` or
  `edits: [{old_text, new_text, reason, source}]`, `external_refs`. `expected_version` is required: if someone edited the page meanwhile, the agent reads it again. `old_text` must match exactly once. On a brief, `reason` and `source` are required.
- **`save_deals`**: client or new lead, title, stage, next step and date, price lines, follow-up draft link. An agent may not mark a deal won or
  lost, or change prices on a sent one.
- **`fetch` on a task** brings its context at once: the task with its comments, only the sentence it came from and the lines around it (the whole note on request), the project's brief with its latest changes, the
  client's brief, and titles of the rest with their place in the tree. "Work on FERN-17" is one call, not a search.
- **`fetch` on a project, deal or client**, include `context`: brief, open tasks, budget, last three notes, titles. At most 8,000 tokens; it says what was left out.
- **`search`**: types `doc` and `deal`, with the matching passage. Briefs and Company pages rank before calls and notes.
- **`fetch("workspace")`** lists the pages under "For Grok Bot". `save_comments` and `delete` (into Trash) take a doc ref.
- A line written as `- [ ] FERN-17` is that task.

### Agents are coworkers

Worked out in `docs/prd-agent-coworkers.md` (2026-12-25), mockup `docs/mockups/agents-v1.html`. Where the two differ, that document wins.

Owner, 2026-12-25: Grok Bot is treated like any other coworker, and it may not be Grok Bot: colleagues connect Claude or ChatGPT, which read a task
here, do the development and write back.

**Two ways, one tool set. Nothing is built for one vendor.**

| | Coworker agent (Grok Bot) | A person's own agent (Csaba's Claude) |
|---|---|---|
| Who it is | Its own name and picture, marked "Agent" | Csaba; the row stores "via Claude" (D15, exists) |
| Tag, assign, ask | Like any person | Tag Csaba; he starts his agent |
| Starts working | Woken by a tag, an assignment or a reply | When Csaba tells it to |
| Writes back | In its own name | In Csaba's name, marked "via Claude" |
| Sees | What its role allows; Grok Bot is an admin and keeps every right, billing included | What Csaba sees |

**Compared before deciding.** Linear: an agent appears under its own name, can be tagged and assigned, is not a billable user, cannot reach admin functions, and the human stays
the owner of the task. GitHub Copilot: commits are authored by Copilot with the requester as co-author; a human merges. Notion: custom agents can be tagged and see only what they were given.

**Rejected: the bot under the owner's login, and tagging yourself.** An @Adam could mean the person or the bot; the owner gets no notification of its answers; the log cannot tell who
did what; and the bot has every right the owner has.

**No second email or login.** An admin opens a connected app and chooses "Make it a coworker": name, picture, wake-up address. Technically a `users` row plus an `orgMembers` row marked as an
agent, not synced from Clerk; `getMcpAuthContext` resolves that connection to the agent instead of the person who connected it. Lists, assignees, Inbox and notifications then work as for people.
To check while building: places that assume every member has a Clerk account (invites, role changes, member count).

**Rules**

- **Responsibility:** a task can have several assignees, so the agent is one of them, next to a person. If only the agent is assigned, whoever assigned it answers for the task and gets the result.
- **Full rights (owner, 2026-12-25):** Grok Bot manages all projects, does the billing and reports, so it keeps admin rights and sees money. The app sets no rule about what it may write.
- **Every answer names the asker:** the reply is in the thread of the person who asked and notifies them.

**Exists (read in the code):** membership, tagging, assigning, Inbox over MCP (`fetch("inbox")`), comments and tasks over MCP, "via" marker, signed webhook with
three retries for every `activityLog` row.

**To build:**

1. **"Make it a coworker"** on a connected app, with its own wake-up address (today one address serves the whole org), and the role it already had.
2. **One event, `needs_you`,** to that agent only: it was tagged, assigned, or got a reply in a thread it is in. The same rules as a person's Inbox, so both come from `createNotifications`,
   not from a second list. Carries where, ref, comment id, who, link; no text. This also closes today's gap: tagging someone in an edited description makes an Inbox item but no webhook.
3. **Typed text waits:** a comment sends at once; a description or page one minute after the last edit.
4. **No loops:** its own writes never wake it. Two agents can wake each other at most three times in a thread without a person writing in between.
5. **Only a real @mention by a member counts,** never a name inside an imported email or transcript.
6. **Visible:** 👀 when it starts, the answer in the same thread. If it cannot be reached, the thread says so, with Retry.
7. **"Work on this" in one call** for any agent: the task, its comments and the documents behind it (§8, `fetch` with context), then status, comment and links back.

Pages and page comments use the same event once they exist. Steps 1 to 6 need nothing from the library. Not tested yet: the live webhook address, and the bot's own wake-up.

## 9. Access

| | Who sees it |
|---|---|
| Deals, proposals, prices | Admins |
| Project brief and notes, including calls and emails | The project's team and admins |
| Client brief and notes | Admins and the teams of that client's projects |
| A client's emails on a task | Also everyone who works on that task (since 2027-01-01) |
| Company pages | Everyone |
| Private pages | Their author |

One exception per page: Admins only, shown as a lock. An agent sees what its user sees, so amounts never belong in a client or project brief.
One Convex access module enforces this, and search is filtered by it.

## 10. Data

- `deals`: orgId, clientId or lead name and contact, title, stage, nextStep, nextStepAt, estimate, lostReason, closedAt, followUpDraftUrl. `dealLines`: title,
  price, minutes, monthly. A lead becomes a `clients` row only when won, so clients, billing and time pickers stay clean and `clients.stage` is not needed.
- `projects.dealId`. Nothing else changes on clients, projects, tasks and people: they are typed and related, good enough to start.
- `docs`: orgId, kind (page, brief, proposal), title, parentDocId, sortKey, clientId, dealId, projectId, authorId, adminsOnly, sourceDocId, call fields, searchText, version, archivedAt (in Trash since), archivedBy, archivedWith.
- `docBodies` (Tiptap JSON), `docTranscripts`, `docVersions`, `docChanges` (old text, new text, reason, source, undone by), `docExternalRefs`, `docShares`
  (token, frozen copy), `docTasks` (doc, task).
- A page has one root (company, private, client, project or deal) and maybe a parent in the same root; moving a page rewrites the root of everything below it in one
  mutation. `docFavorites` per person. No folders table: clients, projects and deals are the folders.
- Comment anchors are marks in the text (one id on every piece when it spans blocks); images carry the id themselves. The thread keeps the quoted words, status, replies
  (one level), reactions per person, image, task link. Unread and muted are per person per thread; the notify setting is per person per page.
- One access module and one write module, as for tasks. Editing together: `@convex-dev/prosemirror-sync`, after a spike.

## 11. Order of work

0. **Spike** (throwaway): two people typing while an agent writes; what wakes Grok Bot, from a Granola call and from our webhook; do the three new MCP tools fit.
   Before anything else, close today's price leak (`projects.list`, `projects.get`).
1. **Docs** (owner: first). In usable parts:
   a. Pages in the tree, project and client briefs, checkbox and text to task, `save_docs`, `fetch` with context. Tried on three real projects with the after-call routine.
   b. Moving, favorites, Private, table row to task, history.
   c. Comments.
   d. Search, then twenty real questions with Grok Bot; fix what it gets wrong.
   e. Bring over the live projects and main processes only. The rest stays where it is.
2. **Agents as coworkers** (`docs/prd-agent-coworkers.md`), on tasks and pages, with the Needs me filter. Until then Grok Bot works under the owner's name and cannot be tagged.
3. **Proposals**, a separate iteration: deals board, next step, follow-up, price lines, writing and sending, won → project. The proposal draft after a sales call starts here.

Nothing from the plan is cut (owner, 2026-12-25); the order inside a step may change.

Known risk: Convex full-text search does not stem words, and Hungarian questions meet English notes. If the twenty questions fail
because of it, look at embeddings then.

## 12. Not doing

AI or an approval queue in the app, a Granola or Gmail connection in the app, custom databases, call recording, formulas, automations, custom
pipeline stages, win probability, sales forecasts, client logins, e-signature, a PDF designer, sharing per person, verification dates.

## 13. Decided by the owner (2026-12-25)

| Question | Answer |
|---|---|
| Where does it hurt | After calls, during work, explaining to agents |
| Open proposals | More than ten. Stuck on follow-up, slow writing, no overview |
| Knowledge today | Paper and Google Docs, Notion and Coda, Slack and Gmail, heads and Granola |
| Daily users | Mostly the owner and Grok Bot; the team writes too |
| A fact changes on a call | Grok Bot rewrites the brief, the owner sees it |
| Tasks from a call | Grok Bot prepares, the owner assigns |
| Where that is reviewed | In chat with Grok Bot |
| Proposal format | Document or designed file, depending on size |
| No reply | Grok Bot writes the follow-up, the owner sends it |
| Who sees prices | Admins only |
| Old material | Live projects only |
| Start screen of Docs | Page tree on the left, page on the right |
| Order inside a project | Free, with an automatic place |
| Custom databases | No, plain tables are enough |
| Taken from a competitor (Native) | A proposal draft right after the call; the reason next to each decision |
| Earlier the same day | Proposals are made here, not in Proposify; the team may read their project's calls and emails |

## 14. Sources

Notion: [writing and editing basics](https://www.notion.com/help/writing-and-editing-basics), [keyboard shortcuts](https://www.notion.com/help/keyboard-shortcuts),
[comments, mentions and reminders](https://www.notion.com/help/comments-mentions-and-reminders), [links and backlinks](https://www.notion.com/help/create-links-and-backlinks),
[Notetaker guide](https://www.notion.com/help/guides/preserve-perfect-meeting-memory-with-notion-notetaker), [Notetaker](https://www.notion.com/product/notetaker),
[updating the design of Notion pages](https://www.notion.com/blog/updating-the-design-of-notion-pages) (March 18, 2026).
Checkbox to database page: [Matthias Frank](https://matthiasfrank.de/en/notion-updates/move-blocks-into-databases-and-apply-a-template/) (2024; we found nothing newer).
Google Docs: [assign tasks](https://support.google.com/docs/answer/12048749). Linear: [parent and sub-issues](https://linear.app/docs/parent-and-sub-issues).
Read from public pages, not measured inside a Notion workspace.

Suggesting and agents in Notion: [suggested edits](https://www.notion.com/help/suggested-edits), [Notion Agent](https://www.notion.com/help/notion-agent), [Custom Agents](https://www.notion.com/help/custom-agents).
Calls: [Granola webhooks](https://docs.granola.ai/webhooks.md), [Granola MCP](https://docs.granola.ai/help-center/sharing/integrations/mcp), [Grok Bot triggers](https://docs.grok.com/grok-bot/routine-triggers).
Deals: [Pipedrive pipeline](https://support.pipedrive.com/en/article/pipeline-view), [deal page](https://support.pipedrive.com/article/deal-detail-view).
