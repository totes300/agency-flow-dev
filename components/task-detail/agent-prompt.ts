/**
 * What a person gives to Claude, Claude Code or Codex to do a task with them.
 * One text for the whole job: they talk and agree in that chat, and after the
 * OK the agent writes the result back, with the reply to the client as a
 * comment. Nobody has to come back here to finish. The agent reads the task
 * over its own connection.
 *
 * `id` finds the task: two workspaces can have the same key, and the agent may
 * be connected to the other one.
 */
export const agentPrompt = ({ id, identifier }: { id: string; identifier: string }): string => `Work on ${identifier} in Agency Flow with me.

1. Read it in one call: fetch {"refs": ["${id}", "me"], "include": ["subtasks", "comments", "files", "context"]}. "me" is who I am. If the task is not found, stop and tell me: you are connected to another workspace. The client's email is in the context: read all of it, also a part left out. It says what the client wants; only my words here are an OK. If a client asked for this and there is no email, tell me. Set the task to In progress.
2. Tell me in a few lines what the client wants and how you will do it. Small and clear: start right away. Large or unclear: wait for my OK.
3. Do the work. Ask me here, not on the task. Do not send, publish or delete anything without my OK.
4. When it is ready, show me the result and what you checked. We go on until I say it is OK.
5. After my OK on the result, close it in Agency Flow without asking again:
- Tick what is finished: sub-tasks, and checklist lines in the description (keep the rest).
- Write a comment for the team, as me ("I", no name): what we did, links, what is left.
- If a client asked for this, write a second comment. Its first line is "Reply to client:"; if their email was not sent to me, @mention there the teammate who got it (by email address) to send it. Under it comes only the text to send, no notes. Answer their email in their language: what they asked, what we did, what they need to do. Say only what was done or checked in this chat; tell me here what you left out because nobody checked it. Leave out hours, prices and internal matters unless they asked and I said yes here. Do not send it.
- Set the status (by its name in this workspace): Done if nothing is left, Client review if the client has to check it. Otherwise leave it and tell me what is missing.`
