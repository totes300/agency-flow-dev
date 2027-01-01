# The way back after the release of client emails

Rehearsed on a local backend on 2027-01-01 with commit 7c727d3: 997 rows and 5 files came back the same. Rehearsed again the same day with step 3 as it is now: after the backup one person left, one joined, an agent was disconnected, somebody was taken off a team and a task, and a page was locked. After the way back 523 emails had their words again, and none of these got back what was taken away. With the plain backup all of them did.

Only when something is really broken and cannot be repaired by going forward. **Everything that anybody saved after the backup is lost, in the whole app, not only emails.** The app is off for everybody from step 1 to step 6: the steps themselves took 12 seconds with a year of emails, the build 43 seconds on this Mac; on Vercel count on some minutes more.

The order matters. The old code does not accept the new data ("Schema validation failed"), so the data goes back first, then the code. And one email saved between the two is enough for the same refusal, so the app is paused meanwhile.

The backup also knows only who could open what on its day. So step 3 first makes a copy of it in which nobody can open more than they can now: nobody is let in and put out again later.

You need: the backup `~/Desktop/agency-flow-before-emails.zip` of release step 1. Run the commands in the main checkout.

1. **Pause the app.** Convex dashboard, the production deployment, Settings, Pause deployment.
   Good: the app shows errors now, for everybody. That is meant.
2. **Keep what is there now**, so that nothing is gone for good:
   `npx convex export --prod --include-file-storage --path ~/Desktop/agency-flow-before-way-back.zip`
   Good: "Downloaded snapshot export", and `ls -lh ~/Desktop/agency-flow-before-way-back.zip` shows a size. Stop: no file. Resume the app (step 6) and ask.
3. **Put the old data back, with the access of now.** First the copy:
   `node docs/runbooks/client-emails-way-back.mjs ~/Desktop/agency-flow-before-emails.zip ~/Desktop/agency-flow-before-way-back.zip ~/Desktop/agency-flow-way-back.zip`
   Good: it says "Written", how many people it took off teams and tasks, and names the pages that only admins see until somebody unlocks them, and the workflows that stay off. It also names the sub-tasks that stand alone now, because they were moved or deleted since. Keep these lists. Stop: an error. Do not import the plain backup instead.
   Then the import:
   `npx convex import --prod --replace-all ~/Desktop/agency-flow-way-back.zip`
   It shows a table of what it deletes and asks "Perform import?": answer y. It must be `--replace-all`. Without it nothing is imported; with `--replace` the emails' new tables keep old rows, and a later release then has texts that belong to no email.
   Good: the last line is "Added <number> documents". Then `npx convex data --prod docMessageTexts` says "There are no documents in this table."
   Broke off, or the network failed: it goes on by itself on the server, and until it is through the data is the old or the new, never half. Wait two minutes, then run the same command again. Do not go on before you have seen "Added ... documents".
4. **Put the old code back:** on GitHub, open the merged pull request of the release, press "Revert", and merge the pull request that this makes. Vercel builds the old site, pushes the old functions, then switches the site.
   Good: the deployment of `main` is "Ready". If GitHub says that it cannot revert by itself, stop, leave the app paused and ask. Do not use "Instant Rollback" instead: it brings back the site without the functions.
   If the log says "Schema validation failed": something was saved after the import. Nothing has changed. Do step 3 again, then "Redeploy" in Vercel.
5. **Check before you let people in:** `npx convex data --prod docMessages --limit 1` shows a column `text`.
6. **Resume the app.** The same page in the Convex dashboard, Resume deployment.
   Good: after a reload a task with an email, an old thread and Docs open, each with its words. Everybody reloads open tabs.
7. **Put right what is left**, the same day:
   - The pages on the list of step 3 were moved, locked or made private after the backup. An admin puts each where it belongs and unlocks it. The workflows on it were switched off or changed since: look at each before you switch it on. The sub-tasks on it were moved or deleted since: put each where it belongs, or delete it.
   - Somebody who was given access after the backup (a project's team, a task) has to be given it again. Members themselves, agents' connections, Slack, email and webhook addresses are as they were just before the way back.
   - Agents: reconnect Grok and give it the prompt it had before the release.
   - Delete the three files from the Desktop when all is well: they hold all data of all clients.
   - Tell people: what you saved after <time of the backup> is gone; do it again. Task keys are given out again: SHOP-16 of that time and the next SHOP-16 are two different tasks, so old links and messages with such a key lead to the wrong one.

**What is lost:** every task, comment, file, time entry, plan, invoice, page and email saved after the backup; changes and deletions are undone as well (a file deleted after it is back). Nothing that left the app comes back: emails, Slack messages and invoices that were sent stay sent. A reminder (snooze) that came between the backup and the way back never comes again: it stays hidden. All of it is still in `agency-flow-before-way-back.zip`, and can be read there.

**What stays as it is:** passwords and sign-ins (they are at Clerk), environment variables, the jobs that run every hour, all ids and links from before the backup.

**Not rehearsed:** the real dashboards (Convex, GitHub, Vercel, Clerk), and workflows that ran between the backup and the way back: look at the runs of that time under Workflows, one may stand still or run a second time.

**Later:** the same release can be done again on this data, from release step 1, with a new backup.
