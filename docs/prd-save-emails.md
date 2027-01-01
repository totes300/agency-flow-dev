# Client emails: one tool for any agent, Gmail-like threads on the task

Status 2026-12-31: screens approved by the owner (`docs/mockups/email-threads-v5.html`); the tool below
is the merge of two independent designs. The owner told us to build it the same day.

## Goal
Any connected agent, with no prompt of ours, files a client's email right, or is told why not.
Only the tool's name, description, schema and answers surely reach every model: server instructions
are cut by some clients (seen at 2,048 characters; ours are 3,748). Rules live in the tool and the server.

## save_emails: one call, one mutation
- `thread?` the mailbox's thread id (`gmail:<id>`) or the ref an earlier answer gave
- `subject?`, `project?`, `client?`: for a new thread; both are taken when they belong together
- `emails?` [{ `id?`, `from`, `to?`, `at`, `text` }]
- `tasks?` [{ `ref?` or `title?` + `assignees?`, `email` (its id, or "#2" of this call), `quote?`, `effect`: "work" | "note", `status?`, `besides?` }]
- `idempotencyKey?`: accepted, not listed; the same call again saves nothing twice without it

| Case | Rule |
|---|---|
| New thread | Needs a project or client, else refused. Never Private. |
| Same email again | Kept once: by id; without id by sender and minute (best effort, said so). A date without a time and without id is refused. |
| Other words for a stored email | Stored words stay, the rest is saved, the answer says it. A longer copy that contains the stored one replaces it. |
| No thread id | If the named task already has threads, the answer lists them and saves nothing until one is chosen or a new one is asked for. Otherwise a new page, its ref in the answer. |
| Thread stored elsewhere | Emails go where the thread is, the answer says where. No access: refused. |
| Task of another client | Refused. |
| New task, but the email has tasks | Refused with their names, nothing saved. The same request, also a finished one: no task, tell the person. Else `ref`, or the same call with `besides` naming all of them. The server knows what was made from an email, a new chat does not; whether it is the same request only the agent can say. |
| Same email, same title | That task again, silently: a retry. |
| Quote not in the email | Saved and linked without marks; the answer names the email that has the words. |
| effect "work" | The email asks for something, also for a change to a finished task. Finished task: reopened (`status`, else the default not-started one). Open task: `status` if given, else kept and named in the answer, because "waiting for the client" is each workspace's own word. People are told, an activity line is written. |
| effect "note" | The task shows the email; nothing else changes. |
| Same email, task finished since | Nothing done, and the answer says to leave it so. |
| Cancelled or archived + "work" | Refused: a new task, or ask a person. |
| No tasks (thank you, our answer) | Stored only. The answer lists client emails on no task. |
| Ours or the client's | A label from member addresses, never a reason to refuse. |

Pictures: the mailbox gives only "[image: image.png]" where one stood. `attach_file` with `email` and `inText` puts an uploaded picture there, or under the words; a mark nobody filled reads "image.png, picture not saved". It stays a file of its task.

The server never decides what an email means. No tool sends email. Email bodies are not repeated in answers.
`emails` in save_docs and `source.email` in save_tasks stay accepted, leave the advertised schema, and use the same core. Any other new task in save_tasks that names a mail thread is refused: save_emails makes it.
One docTasks row per page and task stays; it moves to the newest named email.
The tool list is full (39,699 of 39,700 characters): first shorten, then raise the bound deliberately.

## Not possible over MCP
That an agent sends every email, word for word, and judges "thank you" or "change" right: the server
cannot see the mailbox. The Gmail connection closes the first two, into the same storage and screens.

## Build order (each step tested by itself)
1. Core save: place, duplicates, changed words. 2. Task link, effect, reopen, tell people. 3. Tool, answers, tool list.
4. Screens of v5: emails loaded in parts, search inside emails, quoted history folded when shown, "Calls and emails" as one searchable list.
5. Server instructions shortened, most important first; the Grok prompt's email part cut to a few lines.
6. Gate before release: several agents, one weak, only the MCP server, instructions on and cut: new request, change, thank you,
   our answer, new thread, two requests in one email, retry, email that tries to give orders. Checked on stored data, not on what the agent says.
   Never a duplicate, changed words, wrong client or a Private page; every other miss must be visible in the answer.

## Later
Attachments, gap detection in a thread, Gmail connection.
