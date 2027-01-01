# The way back after the release of client emails

Rehearsed on a local backend on 2027-01-01. Released, then worked on: new emails and tasks, a page locked and one made private, somebody left, somebody joined, an agent was disconnected. After the way back all 538 emails had their text character for character, every other table was the same line by line, everybody could open exactly the pages they could open a minute before, and the release could be done again on the result.

Only when something is really broken and cannot be repaired by going forward. **Nobody's work is lost:** it takes the data as it is now and only puts the emails back into the shape the old code reads. The app is off for everybody from step 1 to step 6: the steps took 12 seconds here, the build is some minutes on Vercel.

The order matters. The old code does not accept the new data ("Schema validation failed"), so the data goes back first, then the code. One email saved between the two is enough for the same refusal, so the app is paused meanwhile. Run the commands in the main checkout.

1. **Pause the app.** Convex dashboard, the production deployment, Settings, Pause deployment.
   Good: the app shows errors now, for everybody. That is meant.
2. **Take the data of now:**
   `npx convex export --prod --include-file-storage --path ~/Desktop/agency-flow-now.zip`
   Good: "Downloaded snapshot export", and `ls -lh ~/Desktop/agency-flow-now.zip` shows a size. Stop: no file. Resume the app (step 6) and ask.
3. **Put the emails into the old shape.** First a copy:
   `node docs/runbooks/client-emails-way-back.mjs ~/Desktop/agency-flow-now.zip ~/Desktop/agency-flow-way-back.zip`
   Good: it says "Written" and how many emails. Stop: an error. Nothing has changed yet: resume the app and ask.
   Then the import:
   `npx convex import --prod --replace-all ~/Desktop/agency-flow-way-back.zip`
   It shows a table of what it deletes and asks "Perform import?": answer y. It must be `--replace-all`.
   Good: the last line is "Added <number> documents". Then `npx convex data --prod docMessageTexts` says "There are no documents in this table."
   Broke off, or the network failed: it goes on by itself on the server, and until it is through the data is the old or the new, never half. Wait two minutes, then run the same command again. Do not go on before you have seen "Added ... documents".
4. **Put the old code back:** on GitHub, open the merged pull request of the release, press "Revert", and merge the pull request that this makes. Vercel builds the old site, pushes the old functions, then switches the site.
   Good: the deployment of `main` is "Ready". If GitHub says that it cannot revert by itself, stop, leave the app paused and ask. Do not use "Instant Rollback" instead: it brings back the site without the functions.
   If the log says "Schema validation failed": something was saved after the export. Nothing has changed. Do steps 2 and 3 again under new file names, then "Redeploy" in Vercel.
5. **Check before you let people in:** `npx convex data --prod docMessages --limit 1` shows a column `text`.
6. **Resume the app.** The same page in the Convex dashboard, Resume deployment.
   Good: after a reload a task with an email, an old thread and Docs open, each with its words. Everybody reloads open tabs.
7. **The same day:** reconnect Grok and give it the prompt it had before the release. Delete the files from the Desktop when all is well: they hold all data of all clients.

**What is lost:** only what the old app has no place for. Which email was a request and which only a note, the other mailboxes' ids of an email, the notices and activity lines "an email came", and the answers kept for repeated calls: an agent that sends a call from before the way back again saves it a second time.

**Not rehearsed:** the real dashboards (Convex, GitHub, Vercel, Clerk).

**When the data itself is broken** and not only the code: the backup of release step 1 is the last resort. Everything saved after it is lost, and everybody can open again what they could on its day, so ask before.

**Later:** the same release can be done again on this data, from release step 1, with a new backup.
