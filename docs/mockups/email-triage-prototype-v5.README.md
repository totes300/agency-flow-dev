# Email triage v5 — disposable interaction prototype

Design question: can an editable, self-contained work plan replace manually interpreting the client's email, while keeping the agent's work visible?

Run from the repository root:

```sh
python3 -m http.server 8846 --bind 127.0.0.1 --directory docs/mockups
```

Open `http://127.0.0.1:8846/email-triage-prototype-v5.html`.

## Layout alternatives

- `?variant=A`: focused work plan (default).
- `?variant=B`: source email next to the plan.
- `?variant=C`: agent activity followed by the proposed work.

The bottom switcher changes layouts without losing session state. Left/right arrow keys also switch when an editor is not focused.

## Try the flow

1. Expand a proposed task to inspect its description, steps, acceptance criteria and sources. Edit the description, assignee, or deadline.
2. Switch between three specialist tasks and one combined task. Confirm the missing countdown time, or leave it explicitly unresolved.
3. Create the tasks, open one, complete its steps, and move it to Admin review.
4. Inspect the drafted reply in Reviews. Approve it, then use Undo within 15 seconds.
5. Start sending again, then choose **Client adds a request → Try**. The send stops and the old approval becomes invalid.
6. Open the task, complete the new request, submit for review, and approve the fresh reply.
7. Try **Client says thanks** and **Gmail disconnects**. Inspect Inbox or reconnect from Reviews.

The separate Arlo question demonstrates a reply without creating a task, including delayed sending and Undo.

## Boundaries

This is a standalone HTML prototype using in-memory fixtures. Refresh resets it. No real email is read or sent; no backend, AI model, or real design artifact is connected. The refinement input demonstrates a few local commands (split/combine and named assignee changes); other instructions are retained as team notes. Attachment previews and activity timings are sample content. Reviews demonstrates one active draft at a time, not a production multi-draft queue.

No product decision has yet been validated or promoted to the application. The prototype is a design reference, not production implementation.

Validation: JavaScript syntax check and browser walkthrough of task approval, completion gate, delayed sending, Undo, incoming-request invalidation, fresh approval, thanks classification, reconnect, and layout switching.
