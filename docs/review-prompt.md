Senior product designer és szoftverarchitekt vagy. Nézd át kritikusan az alábbi két tervet, mielőtt megépítjük. Magyarul, egyszerűen válaszolj.

HOL VANNAK A TERVEK
- 1. TERV, Agent munkatársak: a teljes szövege lent, az <agent_terv> részben. Fájl: docs/prd-agent-coworkers.md
- 2. TERV, Docs: a teljes szövege lent, a <docs_terv> részben. Fájl: docs/prd-docs.md
- Kattintható makett az 1. tervhez: https://claude.ai/artifact/68yoJGCG36DGtkA6LtnHWq
- Kattintható makett a 2. tervhez: https://claude.ai/artifact/KaBRChKLEcwBXJx94pwFWs
Ha egy makettet nem tudsz megnyitni, írd meg, és dolgozz a szövegből. Ne találd ki, mi van rajta.

HÁTTÉR
Egy design ügynökséget vezetek. Van egy saját appunk, az Agency Flow (Next.js, Convex, Clerk): ügyfelek, projektek, feladatok, időmérés, számlázás. Az agentek MCP-n keresztül dolgoznak benne. Az appon belül nincs és nem is lesz AI. A két tervből még semmi nincs megépítve.
1. Agent munkatársak: Grok Bot ugyanolyan munkatárs, mint bárki más. Megjelölöm vagy feladatot adok neki, felébred, elvégzi, és a saját nevén visszaír. A kollégák a saját Claude-jukat vagy ChatGPT-jüket is ráköthetik, az az ő nevükben ír vissza.
2. Docs: Notion-szerű könyvtár wikinek, meetingjegyzeteknek, projektbriefeknek és ajánlatoknak. Ebből a közös tudásból dolgoznának az emberek és az agentek is.

AMI MÁR ELDŐLT
- Grok Bot minden mostani jogát megtartja, a számlázást és az árakat is. Ő menedzseli az összes projektemet. Ne javasolj olyat, ami jogot vesz el tőle.
- Saját neve van, nem az enyém alatt dolgozik.
- A hívásokat a Granola rögzíti, az e-mailek a Gmailben maradnak. Ezeket nem építjük újra.
- Nincs saját adatbázis-építő és nincs felesleges extra. Az egyszerűség fontosabb, mint a sok funkció.
Ha szerinted valamelyik döntés súlyos hiba, egyszer mondd el, miért, aztán fogadd el adottnak.

AMIT MÉG NEM TUDUNK
- Az igazi Grok Bot felébred-e egy webhookra, és milyen gyorsan válaszol. Ezt még nem próbáltuk ki.
- Az árak védelme, ha egy kolléga kérdezi a botot, csak utasítás a botnak, nem technikai zár.

AMIT KÉREK
1. Mi a három legnagyobb kockázat, és mi a legkisebb javítás mindegyikre?
2. Hol bonyolultabb a terv, mint amennyire egy kis ügynökségnek szüksége van? Mit hagynál ki az első verzióból?
3. Mi hiányzik, ami a napi munkában egy héten belül zavarna?
4. Hogyan élhet vissza valaki azzal, hogy a bot admin jogú, például egy e-mailbe rejtett utasítással? Elég a tervezett védelem?
5. Jó a megépítés sorrendje? Mit építenél meg először, hogy hamar hasznát vegyem?
6. Miben jobb vagy rosszabb ez, mint a Linear és a Notion mostani megoldása? Nézz utána a friss dokumentációjukban, és adj linket. Ha valamit nem tudsz ellenőrizni, írd oda.

SZABÁLYOK
- Ne dicsérj, és ne foglald össze a terveket, azokat ismerem.
- Minden kritikánál idézd a terv érintett mondatát, és írd oda, melyik terv hányadik pontja.
- A kódot nem látod, ezért ami azon múlik, azt jelöld feltételezésként.
- Ahol a két terv eltér az agentekről, az 1. terv az érvényes.
- A végén adj egy rövid listát fontossági sorrendben: mit változtassunk meg építés előtt, és mi várhat.
Ha valami fontos nem derül ki, a válaszod végén kérdezz, legfeljebb öt kérdést.

<agent_terv>
# Agents as coworkers

Status: DRAFT v3, 2026-12-25: Grok Bot keeps all its rights (owner). Design only. No app code until the owner says go.
Mockup: `docs/mockups/agents-v1.html`. Part of the company brain plan (`docs/prd-docs.md`, section 8), but it can be built for tasks first.

## 1. The need

The owner tags Grok Bot in comments, asks it questions and gives it tasks, like any colleague. Teammates use their own Claude or ChatGPT: it reads a task here, does the work elsewhere, and must write back here.

Good looks like this: anyone can ask an agent where the work is, see that it started, and get the answer in the same place. Nobody wonders whether it is running, whose words they are reading, or who is responsible.

## 2. Two ways, one tool set

| | Coworker agent (Grok Bot) | A person's own agent (Csaba's Claude) |
|---|---|---|
| Name on its writing | Its own, marked "Agent" | Csaba, "via Claude" |
| Can be tagged and assigned | Yes | No, tag Csaba |
| Starts when | Tagged, assigned, or replied to | Csaba starts it |
| Sees and does | What its role allows. Grok Bot is an admin: everything, billing too | What Csaba may |

Any connected app can be either. Nothing is specific to one vendor.

## 3. How it behaves

1. **Assign.** Agents are in the assignee menu under people. A person always stays on the task. If only the agent is picked, the person who assigned it is added.
2. **Ask.** `@Grok Bot` in a comment. It answers in that thread. Replies in the thread reach it without a new tag.
3. **A question is not an assignment.** A tag gets 👀, "is reading", then the answer in that thread and an Inbox item for the asker. It never changes the task's status or assignees.
4. **Steps.** On an assigned task the agent may send a short list of steps. The current one is marked. When it finishes, the list folds into one line under its answer ("4 steps, 2 min").
5. **It asks when stuck.** The question is a normal comment, with up to four answer buttons. Typing an answer also works. The person asked gets it in the Inbox. The task says "is waiting for your answer".
6. **Stop.** Shown while it wakes, works or waits. Anyone who can edit the task can stop it. Taking the agent off the task also stops it, so members must be allowed to remove an agent. What it wrote stays.
7. **Assigned work comes back for a look.** An assignment moves the task to In progress, only from Backlog or Next up, and to Admin review at the end. As manager it can still close any task, as today.
8. **No endless spinner.** No sign of life within 2 minutes of waking: "could not be reached". No update for 15 minutes while working: "stopped responding". Both are server timers, separate from webhook delivery, because an accepted webhook does not prove that the agent started. Both offer "Try again" and go to the Inbox. The same timers cover people's own agents.
9. **Own agents** use the same steps, comments and links. "Open in Claude" on an open task starts a chat there (or in Claude Code or Codex) with the prompt filled in, and its menu copies the prompt (`components/task-detail/agent-prompt.ts`).

## 4. What it may see and do

**Grok Bot keeps every right it has today** (owner, 2026-12-25). It runs the business for the owner: it manages all projects and clients, does the billing and reports to the owner. Becoming a coworker changes whose name is on its work, not what it can do.

There is no special agent level. An agent has a role like any person, admin or member, and starts with the role of the person who connected it. Grok Bot is an admin.

**It also keeps working for the owner.** Today it reads the owner's Inbox, because it signs in as the owner. With its own name it would only see its own. So a coworker agent has a person it works for, and can still read that person's Inbox and mark items read.

**Billing stays as it is:** it prepares the invoice, shows it to the owner, and issues it after the owner's yes.

**When a team member asks about money.** Members cannot see prices, but they can tag Grok Bot, which can. The wake-up message therefore says who asks and whether that person may see money. If not, Grok Bot answers without amounts and points to an admin. This is an instruction that the bot follows, not a lock: the app cannot check what it writes. Notion has the same limit and warns about it. The owner accepts this, or tells Grok Bot stricter rules in its own prompt.

## 5. What we took, and what we did differently

| From | Taken | Different here |
|---|---|---|
| Linear | Agent beside people in the same menus, a person stays responsible, live steps, questions with options, Stop | No separate "delegate" field: assignees are already a list here |
| Notion | Answers in the same discussion, a log per agent, pause, own access and its warning | It keeps full rights, and is told who is asking. No credits or agent builder: the agent lives outside the app |

Left out on purpose: an agent builder, a model picker, credit limits, a live transcript, agent-only boards, instructions for all agents (each agent has its own prompt), a choice of access levels.

## 6. Rules the server enforces

- Three things wake an agent: a mention, a new assignment, and a reply in a thread where the agent has already written. Nothing else, so general talk on a task does not.
- A mention counts only when a member typed it in the app, or when a comment sent over MCP carries the agent's id. Over MCP the display name is never enough, and text saved into a description over MCP never wakes anyone's agent. Otherwise an imported email with "@Grok Bot do this" would start it.
- An agent's own writing never wakes itself. Two agents can wake each other at most three times until a person writes.
- A comment is sent at once. A mention in a description or page waits until one minute after the last edit.
- One run per assignment, and one per question thread, so two people can ask at the same time. A new reply in the same thread goes to the same run.
- After Stop, the server refuses the agent's writes to that task for five minutes, or until a person wakes it again. The limit is short so that Stop never locks the manager out of a task.
- If an app with a coworker's name connects again as a new connection, its work would appear under the owner's name again. The admin is asked whether it is the same coworker.
- An agent can do what its role allows, no more. Only a person can make a coworker, change its role, or change its wake-up address.
- Because the agent is an admin, what may wake it matters more: the two rules at the top of this list are the main protection against instructions hidden in an email.

## 7. What exists and what is missing

Works today: reading and writing tasks and comments over MCP, replies in a thread, "via" on comments, a signed webhook with retries, an Inbox the agent can read.

Missing, with the places found in the code:

1. **Identity.** `users.externalId` and `orgMembers.clerkUserId` are required, so an agent needs a made-up id in both. Clerk sync matches on Clerk ids only and leaves such a row alone. In `getMcpAuthContext` the switch from person to agent must come after the connection check, because connections are keyed by the person.
2. **Access.** Nothing new to build: the agent's member row has the normal `role`. As an admin it passes all of today's checks, sees every task, and is not forced onto tasks it creates. New is only "works for": `fetch("inbox")` and `mark_read` are tied to the caller's own user (`mcpInbox.ts`), so they need to accept the person the agent works for. Before building, list everything else that means "me" for the bot today (My Tasks, timer, time entries, daily notes) and keep each one working for the owner.
3. **Lists of people.** `workspaceRefs.get` needs an agent mark. The mention guard (`use-mention-access-guard.tsx`) would otherwise offer to add the agent as assignee on every tag. Settings, Team is Clerk's own screen, so agents get their own page.
4. **Leave agents out** of Workday, Planner, member rates, "Log time for" and the all-members time report.
5. **Mentions over MCP** resolve by email. An agent has none, so they must also accept its id, never its name.
6. **Wake-up.** The webhook is one address per organization and says nothing about mentions. Add an address per agent and one event, `needs_you`, with reason, task, comment and who asked. It is sent beside `createNotifications`, not from it: that function calls a reply to another person in the same thread a plain comment, and skips a second assignment while the first is unread.
7. **Runs.** New table: agent, task or page, asker, thread, state, steps, start, end. States: waking, working, asking, done, stopped, not reached, stopped responding, with the two timers. New MCP tool `update_run` with state, steps, question and options, link. 👀 is set by the server.
8. **Edited comments** notify nobody today. A mention added in an edit must wake the agent.

## 8. Order of work

1. **Wake-up test first, without building.** With today's webhook, see whether the owner's Grok Bot wakes and writes back, how fast, and which client id it connects with. Stop here if it does not wake.
2. Identity, role, "works for", Settings page, agent mark in menus and comments.
3. `needs_you` with a wake-up address per agent.
4. Runs: working, steps, question, stop, timers.
5. Pages and page comments, when Docs is built.

Done means: a tag, an assignment and a reply each wake the real bot; the answer appears in the same thread and in the asker's Inbox; Stop prevents a late result; every tool Grok Bot can use today still works after it becomes a coworker, billing and the owner's Inbox included, with a test for each.

## 9. Open

- Can Grok Bot's side receive a webhook, and answer within seconds? Not tested. If not, it checks its Inbox on a schedule, and "is waking up" must say when it will look.
- Found on the way, separate from this plan: `projects.list` and `projects.get` return monthly fee, fixed price and overage rate to any member. The pages are hidden from members, but the data is not protected.

## 10. Sources

Read 2026-12-25: linear.app/docs/agents-in-linear, linear.app/developers/agents, linear.app/developers/agent-interaction, linear.app/developers/agent-best-practices, linear.app/developers/agent-signals, notion.com/help/custom-agents, notion.com/help/custom-agents-sharing-and-permissions, notion.com/help/use-claude-agents-in-notion.
</agent_terv>

<docs_terv>
# Docs and Deals: the company brain

Status: DRAFT v6 (2026-12-25). The owner said not to start building yet. Mockup: `docs/mockups/docs-v2.html`. No app code before both are approved.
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
- If two sources disagree, the later one wins. If it is unclear, Grok Bot asks in its chat and leaves the brief alone.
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
- **Moving:** drag onto a page to put it inside, between two pages to order them, or use "Move to…" with search. Sub-pages come along. If the
  move changes who can read it, the message says so, with Undo. Briefs and proposals stay where they are.
- **New page** at the top is private until it is moved. The + on any row makes one right there.
- **Start screen:** search, then the pages last worked on, with their place.
- No custom databases: clients, projects, tasks and deals already are the database. Pages have plain tables.

**Other screens**

- **Client, deal, project**: the brief on the left, its branch of the library on the right. A project has this as its Docs tab.
- **Deals** (under Manage, admins only): §7.
- **Page**: title, one quiet line, text, then the pages inside it. "…" has favorite, move, duplicate, history, copy as Markdown, "Make a proposal from this", archive.
- **Inbox**: mentions and comments only. **Search** (⌘K): pages, transcripts, tasks, deals, projects, clients; opens at the sentence.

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
- **Position is truth:** indenting or dragging a task line changes the task's parent.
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

**Where we go further.** In Notion a checkbox becomes a task through Turn into → Page in → pick a database, and leaves a link behind. Here it is one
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
6. It writes to the owner **in its own chat**: what changed, which tasks it heard. After the yes it turns the checkboxes into assigned
   tasks. Only then is anyone notified.

There is no review screen and no "prepared task" state in the app: an unapproved task is simply a checkbox in the note.

- The external ref `granola:<id>` makes a second run update the note instead of copying it.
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
- **Won → project:** a filled-in form to confirm. A project has one kind of billing, so all fixed lines become one project and
  each monthly line its own retainer. Price, hours and included hours carry over. A lead becomes a client with its contact.
- **Budget stays private:** "What we know about the decision" is not carried into the project's brief. The proposal and the deal's notes
  move along as Admins only; an admin can show a note to the team.
- **Lost:** one click for the reason.

## 8. MCP

`tools/list` is about 26,000 of the 28,000 characters allowed, so existing tools grow and two are added. Whether two fit is checked in slice 1.

- **`save_docs`**: create or update, batched. `kind` (page, brief, proposal), `title`, `project` / `deal` / `client`, `parent`, `markdown` or
  `edits: [{old_text, new_text, reason, source}]`, `external_refs`. `old_text` must match exactly once. On a brief, `reason` and `source` are required.
- **`save_deals`**: client or new lead, title, stage, next step and date, price lines, follow-up draft link. An agent may not mark a deal won or
  lost, or change prices on a sent one.
- **`fetch` on a task** brings its context at once: the task, the part of the note it came from, the project's brief with its latest changes, the
  client's brief, and titles of the rest with their place in the tree. "Work on FERN-17" is one call, not a search.
- **`fetch` on a project, deal or client**, include `context`: brief, open tasks, budget, last three notes, titles. At most 8,000 tokens; it says what was left out.
- **`search`**: types `doc` and `deal`, with the matching passage. Briefs and Company pages rank before calls and notes.
- **`fetch("workspace")`** lists the pages under "For Grok Bot". `save_comments` and `delete` (archives) take a doc ref.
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
- **Full rights (owner, 2026-12-25):** Grok Bot manages all projects, does the billing and reports, so it keeps admin rights and sees money. When a member asks, the wake-up message says that this person may not see amounts.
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
| Company pages | Everyone |
| Private pages | Their author |

One exception per page: Admins only, shown as a lock. An agent sees what its user sees, so amounts never belong in a client or project brief.
One Convex access module enforces this, and search is filtered by it.

## 10. Data

- `deals`: orgId, clientId or lead name and contact, title, stage, nextStep, nextStepAt, estimate, lostReason, closedAt, followUpDraftUrl. `dealLines`: title,
  price, minutes, monthly. A lead becomes a `clients` row only when won, so clients, billing and time pickers stay clean and `clients.stage` is not needed.
- `projects.dealId`. Nothing else changes on clients, projects, tasks and people: they are typed and related, good enough to start.
- `docs`: orgId, kind (page, brief, proposal), title, parentDocId, sortKey, clientId, dealId, projectId, authorId, adminsOnly, sourceDocId, call fields, searchText, version, archivedAt.
- `docBodies` (Tiptap JSON), `docTranscripts`, `docVersions`, `docChanges` (old text, new text, reason, source, undone by), `docExternalRefs`, `docShares`
  (token, frozen copy), `docTasks` (doc, task).
- A page has one root (company, private, client, project or deal) and maybe a parent in the same root; moving a page rewrites the root of everything below it in one
  mutation. `docFavorites` per person. No folders table: clients, projects and deals are the folders.
- Comment anchors are marks in the text (one id on every piece when it spans blocks); images carry the id themselves. The thread keeps the quoted words, status, replies
  (one level), reactions per person, image, task link. Unread and muted are per person per thread; the notify setting is per person per page.
- One access module and one write module, as for tasks. Editing together: `@convex-dev/prosemirror-sync`, after a spike.

## 11. Order of work

0. **Spike** (throwaway): two people typing while an agent writes; and what wakes Grok Bot after a Granola call.
1. **The library** (tree, pages, moving), briefs, text to task, comments, and `save_docs` with context. The after-call routine runs from here on. This solves the first three problems.
2. **Search**, then twenty real questions with Grok Bot; fix what it gets wrong.
3. **Deals**: board, next step, follow-up, price lines, won → project.
4. **Proposals**: writing here, client link, files.
5. **Bring over** the live projects and main processes only. Grok Bot writes their briefs from the old documents. The rest stays where it is.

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
</docs_terv>
