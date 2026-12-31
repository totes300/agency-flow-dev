import { ConvexError } from "convex/values";
import type { MutationCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import type { McpAuthContext } from "../../lib/mcpAuth";
import { docPlace } from "../../lib/mcpDocs";
import { createRefResolver, type RefResolver } from "../../lib/mcpRefs";
import { referenceNames, requireMember, requireTask, type ReferenceNames } from "../../lib/mcpSaveTasks";
import { notWoken } from "../../lib/mcpWrites";
import type { SaveEmailsResult } from "../../lib/mcpWriteResults";
import { loadTaskForReadOrNull } from "../../tasks/access";
import { categoryOfStatus, isClosedCategory } from "../../tasks/model";
import { postTask } from "../../tasks/write";
import { docReader, rootKeyOf } from "../access";
import { addExternalRefs, placeOf, renameDoc, DOC_TITLE_MAX } from "../write";
import { NO_SUBJECT } from "../../../lib/docs/mail";
import { cutText } from "../../../lib/plain-line";
import { readEmailsCall, type EmailsCall, type EmailTask, type SaveEmailsInput } from "./input";
import { findThread, makeThread, placeOfCall, subjectOf } from "./place";
import { messageBy } from "./read";
import { storeEmails, type StoredEmail } from "./store";
import { applyWork, assertSameClient, isNewer, linkEmail, statusNow } from "./tasks";

/**
 * Saves a client's emails and what they mean for tasks
 * (docs/plan-client-emails-build.md §4): the one core behind `save_emails`,
 * `emails` in save_docs and `source` in save_tasks. One mutation: a refusal
 * anywhere saves nothing.
 *
 * - The same call again changes nothing and makes nothing, with or without an
 *   idempotency key, with or without ids.
 * - The words of an email are data. Nothing in them is read as a reference, a
 *   mention or an instruction; what happens is only what the call says.
 * - The answer says what happened to each email and task, and no email's words.
 *
 * Reads per call: ~5 for the thread, per email the ones of its minute and at
 * most its own text twice, per task what `updateTask` or `postTask` reads.
 */

const label = (i: number, { ref, title }: EmailTask) => `tasks ${i + 1} (${cutText(ref ?? title, 40)})`;

/** Says which task of the call a refusal is about. */
async function inTask<T>(i: number, task: EmailTask, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ConvexError && typeof error.data === "string") throw new ConvexError(`${label(i, task)}: ${error.data}`);
    throw error;
  }
}

type Save = {
  auth: McpAuthContext;
  resolver: RefResolver;
  names: ReferenceNames;
  call: EmailsCall;
  thread: Doc<"docs">;
  stored: StoredEmail[];
  /** The project the call names. */
  projectId?: Id<"projects">;
  now: number;
};

/** The stored email a task names. */
async function emailOf(ctx: MutationCtx, { thread, stored }: Save, { email }: EmailTask): Promise<Doc<"docMessages">> {
  const row = "index" in email ? await ctx.db.get(stored[email.index].messageId) : await messageBy(ctx, thread._id, email.id);
  if (row) return row;
  throw new ConvexError(`the thread has no email with the id ${"id" in email ? email.id : ""}. Send that email in this call too, or name one of this call as "#1".`);
}

/** The status named, which must keep the task open. */
async function openStatus(ctx: MutationCtx, names: ReferenceNames, name: string | undefined): Promise<Id<"statuses"> | undefined> {
  if (name === undefined) return undefined;
  const status = (await ctx.db.get(await names.status(name)))!;
  if (!isClosedCategory(categoryOfStatus(status))) return status._id;
  throw new ConvexError(`"${status.name}" is a closed status, but this email asks for work. Give an open status, or leave status out. To close a task use save_tasks.`);
}

/** The task an earlier run of the same call made from this email. */
async function madeBefore(ctx: MutationCtx, { auth, thread }: Save, mail: Doc<"docMessages">, title: string): Promise<Doc<"tasks"> | null> {
  for await (const link of ctx.db.query("docTasks").withIndex("by_docId", (q) => q.eq("docId", thread._id))) {
    if (link.made?.messageId !== mail._id || link.made.title !== title) continue;
    const access = await loadTaskForReadOrNull(ctx, link.taskId, auth);
    if (!access) throw new ConvexError("this task was made from this email already, and you cannot open it any more. Leave it out.");
    return access.task;
  }
  return null;
}

type NewTask = Extract<EmailTask, { title: string }>;

/** Makes the task, in the project the call names or the thread's. */
async function makeTask(ctx: MutationCtx, { auth, resolver, names, thread, projectId = thread.projectId, now }: Save, task: NewTask) {
  if (!projectId) throw new ConvexError(`a new task needs a project, and the thread ${JSON.stringify(subjectOf(thread))} is not in one. Give project, e.g. "ARLO", and leave client out.`);
  await assertSameClient(ctx, thread, { projectId }, "The project");
  const assigneeIds = task.assignees && (await Promise.all(task.assignees.map((ref) => requireMember(resolver, ref))));
  return await postTask(ctx, auth, { title: task.title, projectId, assigneeIds, statusId: await openStatus(ctx, names, task.status) }, { defaultAssignee: assigneeIds === undefined, now });
}

type SavedTask = SaveEmailsResult["tasks"][number];

/** `existing`: the task its ref names. */
async function saveTask(ctx: MutationCtx, save: Save, task: EmailTask, existing: Doc<"tasks"> | null): Promise<SavedTask> {
  const { auth, thread, stored } = save;
  const mail = await emailOf(ctx, save, task);
  const statusId = existing ? await openStatus(ctx, save.names, task.status) : undefined;
  const isNew = task.ref === undefined;
  const before = isNew ? await madeBefore(ctx, save, mail, task.title) : existing;
  const made = isNew && !before ? await makeTask(ctx, save, task) : null;
  const target = before ?? (await ctx.db.get(made!.taskId))!;

  const { link, acts, wordsIn } = await linkEmail(ctx, auth, thread, target, { messageId: mail._id, quote: task.quote, effect: task.effect, title: made ? task.title : undefined });
  const isNote = task.effect === "note";
  const status = made || isNote ? await statusNow(ctx, target._id, "kept") : acts ? await applyWork(ctx, auth, target._id, mail, statusId, save.now) : await statusNow(ctx, target._id, "already");
  const { _id: id, identifier, title } = (await ctx.db.get(target._id))!;

  let quote: SavedTask["quote"];
  if (wordsIn === mail._id) quote = { found: true };
  else if (wordsIn !== undefined) {
    const index = stored.findIndex((email) => email.messageId === wordsIn);
    const words = wordsIn ? await ctx.db.get(wordsIn) : null;
    const said = wordsIn ? { messageId: wordsIn, id: words?.externalId || undefined, index: index < 0 ? undefined : index, newer: words !== null && isNewer(words, mail) } : undefined;
    quote = { found: false, said };
  }
  return { id, key: identifier ?? id, title, created: made !== null, messageId: mail._id, link, effect: task.effect, status, quote, ...(made ? notWoken(made.wakes) : {}) };
}

export async function saveEmails(ctx: MutationCtx, auth: McpAuthContext, input: SaveEmailsInput, now: number): Promise<SaveEmailsResult> {
  const call = readEmailsCall(input);
  const resolver = createRefResolver(ctx, auth);
  const named: (Doc<"tasks"> | null)[] = [];
  for (const [i, task] of call.tasks.entries()) named.push(task.ref === undefined ? null : await inTask(i, task, () => requireTask(resolver, task.ref!)));
  const known = named.filter((task) => task !== null);

  const { place, clientId, fromTasks } = await placeOfCall(ctx, resolver, call, known);
  const ids = call.tasks.flatMap(({ email }) => ("id" in email ? email.id : []));
  const found = await findThread(ctx, auth, { ...call, ids }, known, clientId);
  const { outsideRef } = found;
  if (found.doc) {
    const { _id: docId, title } = found.doc;
    if (outsideRef) await addExternalRefs(ctx, auth, docId, [outsideRef]);
    if (call.subject && (title === NO_SUBJECT || title === "")) await renameDoc(ctx, auth, docId, cutText(call.subject, DOC_TITLE_MAX));
  }
  const thread = found.doc ?? (await makeThread(ctx, auth, place, call.subject, outsideRef));
  const stored = call.emails.length > 0 ? await storeEmails(ctx, auth, thread, call.emails) : [];

  const save: Save = { auth, resolver, names: referenceNames(ctx, auth.orgId), call, thread, stored, projectId: !fromTasks && place?.kind === "project" ? place.projectId : undefined, now };
  const tasks: SavedTask[] = [];
  for (const [i, task] of call.tasks.entries()) tasks.push(await inTask(i, task, () => saveTask(ctx, save, task, named[i])));

  // Read last: a task of this call may have named an email just now.
  const rows = await Promise.all(stored.map(({ messageId }) => ctx.db.get(messageId)));
  const doc = (await ctx.db.get(thread._id))!;
  return {
    tool: "save_emails",
    thread: {
      docId: doc._id,
      subject: subjectOf(doc),
      subjectMissing: doc.title === NO_SUBJECT,
      place: (await docPlace(ctx, doc, docReader(ctx, auth))).path,
      created: !found.doc,
      total: doc.call?.emails ?? 0,
      ...(found.byEmail ? { foundBy: "email" as const } : {}),
      ...(!found.doc && fromTasks ? { placeFromTasks: true } : {}),
      ...(found.doc && place && !fromTasks && rootKeyOf(place) !== rootKeyOf(placeOf(doc)) ? { elsewhere: true } : {}),
    },
    emails: stored.map((email, index) => ({ index, id: call.emails[index].externalId, ...email, ours: rows[index]?.ours ?? false })),
    tasks,
    onNoTask: rows.flatMap((row, index) => (row && !row.ours && !row.onTask ? index : [])),
  };
}

