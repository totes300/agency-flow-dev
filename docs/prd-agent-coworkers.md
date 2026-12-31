# Agents as coworkers

Status: DRAFT v5, 2026-12-25, after a review by ChatGPT: Grok Bot keeps all its rights, no money rule, Stop is a signal, agents in the assignee filter (owner). Design only. No app code until the owner says go.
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

1. **Assign.** Agents are in the assignee menu under people. A person always stays on the task and is shown first; the agent is shown as helping ("Adam, with Grok Bot"). If only the agent is picked, the person who assigned it is added.
2. **Ask.** `@Grok Bot` in a comment. It answers in that thread. Replies in the thread reach it without a new tag.
3. **A question is not an assignment.** A tag gets 👀, "is reading", then the answer in that thread and an Inbox item for the asker. It never changes the task's status or assignees.
4. **Steps.** On an assigned task the agent may send a short list of steps. The current one is marked. When it finishes, the list folds into one line under its answer ("4 steps, 2 min").
5. **It asks when stuck.** The question is a normal comment, with up to four answer buttons. Typing an answer also works. The person asked gets it in the Inbox. The task says "is waiting for your answer".
6. **Stop.** Shown while it wakes, works or waits. Anyone who can edit the task can stop it. Taking the agent off the task also stops it, so members must be allowed to remove an agent. What it wrote stays.
7. **Assigned work comes back for a look.** The task moves to In progress when the agent really starts, not when it is assigned, and only from Backlog or Next up. It goes to Admin review at the end. As manager it can still close any task, as today.
8. **No endless spinner.** No sign of life within 2 minutes of waking: "did not respond, we could not confirm whether the work started". The app must not claim that nothing was done. The task list shows it too. No update for 15 minutes while working: "stopped responding". Both are server timers, separate from webhook delivery, because an accepted webhook does not prove that the agent started. Both offer "Try again" and go to the Inbox. The same timers cover people's own agents.
9. **Find its work.** Agents are in the existing assignee filter of the task lists, under people. No new field or menu.
10. **Own agents** use the same steps, comments and links. "Open in Claude" on an open task starts a chat there (or in Claude Code or Codex) with the prompt filled in, and its menu copies the prompt (`components/task-detail/agent-prompt.ts`).

## 4. What it may see and do

**Grok Bot keeps every right it has today** (owner, 2026-12-25). It runs the business for the owner: it manages all projects and clients, does the billing and reports to the owner. Becoming a coworker changes whose name is on its work, not what it can do.

There is no special agent level. An agent has a role like any person, admin or member, and starts with the role of the person who connected it. Grok Bot is an admin.

**It also keeps working for the owner.** Today it reads the owner's Inbox, because it signs in as the owner. With its own name it would only see its own. So a coworker agent has a person it works for, and can still read that person's Inbox. Reading an item does not mark it read for the owner; it does that only when asked, so nothing disappears unseen.

**Billing stays as it is:** it prepares the invoice, shows it to the owner, and issues it after the owner's yes. The server checks that the invoice is exactly what the preview showed, but it cannot check that the owner said yes: that rule is kept by the bot.

**No rule about money** (owner, 2026-12-25). The app does not limit what Grok Bot writes or where. The wake-up message says who asks and their role, as information. What it then tells a team member is up to its own prompt, which the owner writes. The known risk: a member can ask it for a price, and it may answer. Notion works the same way: a shared agent answers with its own access, and Notion documents the risk instead of blocking it. Linear avoids it by giving agents no admin functions, which does not fit here.

## 5. What we took, and what we did differently

| From | Taken | Different here |
|---|---|---|
| Linear | Agent beside people in the same menus, a person stays responsible, live steps, questions with options, Stop | No separate "delegate" field: assignees are already a list here |
| Notion | Answers in the same discussion, a log per agent, pause, own access and its warning | It keeps full rights. No credits or agent builder: the agent lives outside the app |

Left out on purpose: an agent builder, a model picker, credit limits, a live transcript, agent-only boards, instructions for all agents (each agent has its own prompt), a choice of access levels.

## 6. Rules the server enforces

- Three things wake an agent: a mention, a new assignment, and a reply in a thread where the agent has already written. Nothing else, so general talk on a task does not.
- A mention counts only when a member typed it in the app, or when a comment sent over MCP carries the agent's id. Over MCP the display name is never enough, and text saved into a description over MCP never wakes anyone's agent. Otherwise an imported email with "@Grok Bot do this" would start it.
- An agent's own writing never wakes itself. Two agents can wake each other at most three times until a person writes.
- A comment is sent at once. A mention in a description or page waits until one minute after the last edit.
- One run per assignment, and one per question thread, so two people can ask at the same time. A new reply in the same thread goes to the same run.
- Every run has its own id. "Try again" starts a new run and closes the old one for good: a late `update_run` from the old one is refused. The same wake-up delivered twice starts one run.
- Text in an email, call or page is data during the work too, not only when waking. The MCP server already tells agents this; nothing can enforce it in the bot.
- Stop is a signal, not a lock (owner, 2026-12-25). The app marks the run as stopped, sends the agent a stop event, and answers its next `update_run` with "stopped". The agent must stop at once and confirm. If it misses the signal, a late result can still arrive, and it is shown as usual.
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

Built after Docs (owner, 2026-12-25), before proposals. The wake-up test happens earlier, in step 0 of the Docs plan.

1. **Wake-up test first, without building.** With today's webhook, see whether the owner's Grok Bot wakes and writes back, how fast, and which client id it connects with. Stop here if it does not wake.
2. Identity, role, "works for", Settings page, agent mark in menus and comments.
3. `needs_you` with a wake-up address per agent.
4. Runs: working, steps, question, stop, timers.
5. Pages and page comments, and the Needs me filter in the Inbox.

Done means: a tag, an assignment and a reply each wake the real bot; the answer appears in the same thread and in the asker's Inbox; Stop reaches the real bot and it stops; every tool Grok Bot can use today still works after it becomes a coworker, billing and the owner's Inbox included, with a test for each.

## 9. Open

- Can Grok Bot's side receive a webhook, and answer within seconds? Not tested. If not, it checks its Inbox on a schedule, and "is waking up" must say when it will look.
- Found on the way, separate from this plan: `projects.list` and `projects.get` return monthly fee, fixed price and overage rate to any member. The pages are hidden from members, but the data is not protected.

## 10. Sources

Read 2026-12-25: linear.app/docs/agents-in-linear, linear.app/developers/agents, linear.app/developers/agent-interaction, linear.app/developers/agent-best-practices, linear.app/developers/agent-signals, notion.com/help/custom-agents, notion.com/help/custom-agents-sharing-and-permissions, notion.com/help/use-claude-agents-in-notion.
