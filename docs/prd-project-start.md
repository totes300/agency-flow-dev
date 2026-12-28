# Project start: brief, sitemap, page tasks, playbooks

Status: approved by the owner 2026-12-28 (`docs/mockups/project-start-v5.html`,
`playbooks-v1.html`; finished states in `project-start-v6.html`).

## 1. The flow

1. **Brief** (project tab). The project's brief page from Docs. One line under it
   leads on: "Next: the sitemap" with **Draw the sitemap**, which opens the
   Sitemap tab with a Home page. The line goes once a sitemap exists.
2. **Sitemap** (project tab). A tree of page cards on a dotted canvas. A card
   lists the page's sections.
3. **Create N tasks** on the sitemap makes four ordinary tasks per page:
   Wireframe, Copy, Design, Web. The project's Tasks tab shows them as **By page**.

**The app never starts an agent.** An agent draws the sitemap or takes a task only
when a person asks it from outside, over MCP. Nothing here wakes one: tasks made
from the sitemap notify nobody, tasks made in the app from a playbook notify people
only. Giving an agent one task over MCP with `save_tasks` is asking it from outside,
so that wakes it as always.

## 2. Decisions

| Question | Decision |
|---|---|
| Generated task | Ordinary task, no new layout. Description = "Sections of this page:", a bullet list, then the playbook's text with open checkboxes |
| Title, status | `Home · Design`; the workspace's default To do status |
| Who and which playbook | Asked in a small dialog at **Create N tasks**, one line per job; remembered per workspace |
| New page later | "2 pages have no tasks yet" + **Create 8 tasks** |
| Deleted page | Its tasks stay, at the bottom of By page as "Not in the sitemap" |
| Later edits | Tasks are copies: neither sitemap nor playbook edits reach them |
| Other project kinds | `sitemaps.kind` ("website") picks the jobs from a list in code (`convex/sitemap/model.ts`). Only Website exists |
| Undo | Deleting a page or a section: at once, toast with Undo |

## 3. Data

- `sitemaps`: one row per project: `kind`, `version` (+1 on every change), who changed it last and when.
- `sitemapPages`: `projectId`, `parentPageId?`, `name`, `sortKey`, `sections: {id, name}[]`, `archivedAt?`, `archivedWith?`. Exactly one live page has no parent: Home.
- `sitemapTasks`: `pageId`, `job`, `taskId`. The link lives here, not on the task. It counts only while the task exists and is in this project.
- `sitemapJobs`: per workspace and kind, for each job the last chosen playbook and person.
- `docs.systemKey: "playbooks"`: the Playbooks page under Company. A **playbook** is a page right inside it. `docs.summary`: one line, when to use it.

Limits: 200 pages, 60 sections a page, 6 levels, names 120 characters. 25 tasks a
call; the caller repeats until `remaining` is 0.

Every page task holds its page's sections and a copy of its playbook, and a list reads
whole tasks. Together these texts may not pass 4 MB for one site: Create tasks then
refuses before making any and says what to shorten. Known limit: this is per project,
while the workspace's Tasks list reads across projects, so several sites near the limit
can still pass the 16 MiB a query may read. The lasting fix is to keep task
descriptions in a table of their own.

The first playbooks are made once. A workspace that archived its Playbooks page does
not get it back from Create tasks; opening Playbooks in Docs restores it as it was.

Only `convex/sitemap/write.ts` writes the sitemap tables, only `docs/write.ts` pages,
only `tasks/write.ts` tasks.

## 4. Access

- Sitemap: whoever reads the project's pages (team and admins, `docReader.canReadScope`) reads and edits it. Otherwise it is "not found". An archived project is read-only.
- Creating page tasks and the remembered jobs: admins.
- Playbooks: Company pages, so everyone and agents read and edit them. An agent's edit shows in the page with Undo, like on any page.
- Only a playbook everyone in the workspace can read may be copied into a task.
- By page: a task the caller may not read shows only that it exists.

## 5. Screens

**Brief tab.** `DocArticle inPlace`, or the empty state with its start button. No longer repeated on the Docs tab.

**Sitemap tab.**
- Bar above the canvas: "8 pages", who changed it last, and the action for its state (create all, create the missing ones, or "Show tasks").
- Home on top, its children in a row, deeper levels stacked under their parent on an elbow line, so 40 pages stay readable. Opens at 100% with Home centred; pan by scrolling or dragging the canvas; one Fit / 100% button when the tree overflows.
- Names are edited in place. A new page or section opens as an empty field and disappears if left empty; Enter in a section opens the next one.
- Card menu: Rename, Add page under, Move left and right (up and down below the first level), Move to…, Duplicate, Delete. Home has no Move, Duplicate, Delete. Section menu: Rename, Move up, Move down, Delete.
- Drag: sections within and between cards; pages among siblings or onto a card to go under it. A blue line or tint shows where it lands. On touch the menu does it.
- Keyboard on a name: arrows walk, Enter edits, Delete deletes, Alt + arrows move it among its siblings.
- Below `md` the same cards form one indented column.
- Loading: skeleton cards. No sitemap: `EmptyState` with **Start the sitemap**. Archived project: no editing controls.

**Create dialog.** One line per job: a tick, name, playbook, person, and a link to the playbooks. An unticked job is one this project does without (`sitemaps.skippedJobs`): no page gets its task, its By page column goes unless it has tasks already, and those stay. **Add jobs** in the bar turns one on later. Says how many tasks and that nobody is notified. After it, By page opens.

**By page** (first view of the project's Tasks tab once page tasks exist). Row = page, column = job, cell = that task, last column = done of its jobs (canceled ones do not count, ones without a task do; blank until one is done). A task is a field that fills its cell: plain light gray while not started, then its status's name on that status's tint, with the check once done. Who does a job on most pages is a face in the column header; a cell shows people only where they differ, or that nobody has it. The full status and names are in every cell's label. Pages under a second-level page hang on an elbow line and fold. Clicking a cell opens the task in the docked panel. An empty cell creates that one task, without opening it. With less room the count goes first; beside an open panel, or in very little room, cells shrink to the icon.

**Playbooks** (Docs, Company). The list: name, when to use it, last change, **New task**. The page: an ordinary page with the "when" line under the title and **New task** in the header. The first visit makes the area with four starters for the website jobs; they are ordinary pages.

**New task from a playbook.** Project (required), title, assignee, due date. The text is copied, checkboxes open; the task's "From" line names the playbook.

## 6. MCP

| Need | Tool |
|---|---|
| Read a sitemap | `fetch` project with `include: ["sitemap"]`: Markdown, heading = page (its level = depth, `{#ref}` after it), bullets = sections, plus `version` and each page's tasks |
| Draw or change it | `save_sitemap {project, markdown, expectedVersion}`: the whole sitemap in the same Markdown. Pages keep their tasks by `{#ref}`, else by name |
| Create the page tasks | `save_sitemap {project, createTasks: true, jobs?}` (`skip: true` on a job: this project does without it); repeat until `remaining` is 0 |
| Find playbooks | `fetch("workspace")` lists them |
| Write a playbook | `save_docs` with `parent: "playbooks"`, `summary` |
| Task from a playbook | `save_tasks` create with `playbook: <page ref>` |

## 7. Edge cases

- Two people press Create: Convex serialises them, one task per page and job.
- A page whose task was archived is not given a new one; a deleted or moved-away task leaves an empty cell.
- The remembered person left, or the playbook is gone or locked: that part is left empty, the task is still made.
- An agent as assignee: a person stays on the task too, as everywhere.
- Someone changed the sitemap since the agent read it: refused, with the current version.
- Deleting a project with a sitemap that has tasks is blocked by the tasks; otherwise the sitemap goes with it.
- Mentions in a playbook become plain names in the task.

## 8. Out

Other project kinds, a different job list for each page, page types, playbook versions or "newer
playbook" hints, progress of checkboxes in the table, starting an agent from the
app, importing or exporting sitemaps, history of the sitemap.
