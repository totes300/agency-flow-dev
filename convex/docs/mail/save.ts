import { ConvexError } from "convex/values";
import type { MutationCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import { canOpen, personCanOpen } from "../../agents/delivery";
import { agentByUser } from "../../agents/model";
import type { McpAuthContext } from "../../lib/mcpAuth";
import { docPlace } from "../../lib/mcpDocs";
import { createRefResolver, type RefResolver } from "../../lib/mcpRefs";
import { referenceNames, requireMember, requireTask, type ReferenceNames } from "../../lib/mcpSaveTasks";
import { notWoken } from "../../lib/mcpWrites";
import type { SaveEmailsResult } from "../../lib/mcpWriteResults";
import { loadTaskForReadOrNull } from "../../tasks/access";
import { categoryOfStatus, isClosedCategory } from "../../tasks/model";
import { postTask } from "../../tasks/write";
import { docReader, rootKeyOf, type DocPlace } from "../access";
import { addExternalRefs, placeOf, renameDoc, DOC_TITLE_MAX } from "../write";
import { NO_SUBJECT } from "../../../lib/docs/mail";
import { cutText, inQuotes, plainLine } from "../../../lib/plain-line";
import { readEmailsCall, type EmailsCall, type EmailTask, type SaveEmailsInput } from "./input";
import { clientOf, findThread, makeThread, placeOfCall, subjectOf } from "./place";
import { quoteSearch, type QuoteSearch } from "./quotes";
import { EMAIL_LINKS_MAX, linksEverTo, messageBy, tasksOnEmails, withTask } from "./read";
import { linkThreadRefs } from "./refs";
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

const label = (i: number, { ref, title }: EmailTask) => `tasks ${i + 1} (${ref === undefined ? inQuotes(title, 40) : cutText(plainLine(ref), 40)})`;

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
  search: QuoteSearch;
  /** The project the call names. */
  projectId?: Id<"projects">;
  now: number;
};

/** The stored email a task names. */
async function emailOf(ctx: MutationCtx, { thread, stored }: Save, { email }: EmailTask): Promise<Doc<"docMessages">> {
  const row = "index" in email ? await ctx.db.get(stored[email.index].messageId) : await messageBy(ctx, thread._id, email.id);
  if (row) return row;
  throw new ConvexError(`the thread has no email with the id ${"id" in email ? inQuotes(email.id, 60) : ""}. Send that email in this call too, or name one of this call as "#1".`);
}

/** The status named, which must keep the task open. */
async function openStatus(ctx: MutationCtx, names: ReferenceNames, name: string | undefined): Promise<Id<"statuses"> | undefined> {
  if (name === undefined) return undefined;
  const status = (await ctx.db.get(await names.status(name)))!;
  if (!isClosedCategory(categoryOfStatus(status))) return status._id;
  throw new ConvexError(`"${status.name}" is a closed status, but this email asks for work. Give an open status, or leave status out. To close a task use save_tasks.`);
}

/** The task an earlier run of the same call made from this email. One the caller cannot open any more is like any other task of the email they cannot open: linking refuses a second one in the same words, whatever its title. */
async function madeBefore(ctx: MutationCtx, { auth }: Save, mail: Doc<"docMessages">, title: string): Promise<Doc<"tasks"> | null> {
  const links = await ctx.db.query("docTasks").withIndex("by_made", (q) => q.eq("made.messageId", mail._id).eq("made.title", title)).order("desc").take(EMAIL_LINKS_MAX);
  for (const { taskId } of links) {
    const access = await loadTaskForReadOrNull(ctx, taskId, auth);
    if (access) return access.task;
  }
  return null;
}

type NewTask = Extract<EmailTask, { title: string }>;

/** Makes the task, in the project the call names or the thread's. */
async function makeTask(ctx: MutationCtx, { auth, resolver, names, thread, projectId = thread.projectId, now }: Save, task: NewTask) {
  if (!projectId) throw new ConvexError(`a new task needs a project, and the thread ${inQuotes(subjectOf(thread))} is not in one. Give project, e.g. "ARLO".`);
  await assertSameClient(ctx, thread, { projectId }, "The project");
  const assigneeIds = task.assignees && (await Promise.all(task.assignees.map((ref) => requireMember(resolver, ref))));
  return await postTask(ctx, auth, { title: task.title, projectId, assigneeIds, statusId: await openStatus(ctx, names, task.status) }, { defaultAssignee: assigneeIds === undefined, now });
}

type SavedTask = SaveEmailsResult["tasks"][number];

/** A task of the call with its email. `before`: the task that is there, named or made by the same call earlier. */
type Asked = { task: EmailTask; mail: Doc<"docMessages">; before: Doc<"tasks"> | null; besides: Set<Id<"tasks">> };

/** One email with one title is one new task, by whichever of its places or ids the call names the email. */
function assertNoTwins(asked: readonly Asked[]): void {
  const first = new Map<string, number>();
  for (const [i, { task, mail }] of asked.entries()) {
    if (task.title === undefined) continue;
    const key = `${mail._id} ${task.title}`;
    const twin = first.get(key);
    if (twin !== undefined) throw new ConvexError(`tasks ${twin + 1} and ${i + 1} are new tasks with one title from one email. Send it once, or give them different titles.`);
    first.set(key, i);
  }
}

/** `inCall`: the tasks this call names or has made. They never stand in each other's way. */
async function saveTask(ctx: MutationCtx, save: Save, { task, mail, before, besides }: Asked, inCall: ReadonlySet<Id<"tasks">>): Promise<SavedTask> {
  const { auth, thread, stored } = save;
  const statusId = task.ref === undefined ? undefined : await openStatus(ctx, save.names, task.status);
  const made = task.ref === undefined && !before ? await makeTask(ctx, save, task) : null;
  const target = before ?? (await ctx.db.get(made!.taskId))!;

  const { link, acts, words, quoteKept } = await linkEmail(ctx, auth, thread, target, save.search, { messageId: mail._id, quote: task.quote, effect: task.effect, title: made ? task.title : undefined, known: { besides, inCall } });
  const isNote = task.effect === "note";
  const status = made || isNote ? await statusNow(ctx, target._id, "kept") : acts ? await applyWork(ctx, auth, target._id, mail, statusId, save.now) : await statusNow(ctx, target._id, "already");
  const { _id: id, identifier, title, assigneeIds } = (await ctx.db.get(target._id))!;

  let quote: SavedTask["quote"];
  if (words?.messageId === mail._id) quote = { found: true, ...(quoteKept ? { kept: true } : {}) };
  else if (words) {
    const other = words.messageId && (await ctx.db.get(words.messageId));
    const index = stored.findIndex((email) => email.messageId === words.messageId);
    quote = {
      found: false,
      ...(words.isAll ? {} : { notAll: true }),
      ...(other ? { said: { messageId: other._id, id: other.externalId || undefined, index: index < 0 ? undefined : index, newer: isNewer(other, mail) } } : {}),
    };
  }
  const cannotOpen = status.closed ? [] : await withoutAccess(ctx, thread, assigneeIds);
  return { id, key: identifier ?? id, title, created: made !== null, messageId: mail._id, link, effect: task.effect, status, quote, ...(cannotOpen.length > 0 ? { cannotOpen } : {}), ...(made ? notWoken(made.wakes) : {}) };
}

/** The names of those who work on a task and cannot open the thread it came from. */
async function withoutAccess(ctx: MutationCtx, { orgId, _id: docId }: Doc<"docs">, assigneeIds: readonly Id<"users">[]): Promise<string[]> {
  const names: string[] = [];
  for (const userId of assigneeIds) {
    const user = await ctx.db.get(userId);
    if (!user) continue;
    const agent = user.isAgent ? await agentByUser(ctx, orgId, userId) : null;
    if (!(agent ? await canOpen(ctx, agent, { docId }) : await personCanOpen(ctx, orgId, userId, { docId }))) names.push(user.name);
  }
  return names;
}

/** Tasks named in an answer that the call did not ask about. */
const ALSO_SHOWN = 5;

/** The tasks these emails are on already, or were before a newer one, without those the answer names anyway. */
async function tasksAlready(ctx: MutationCtx, { auth }: Save, emails: ReadonlySet<Id<"docMessages">>, named: ReadonlySet<Id<"tasks">>): Promise<SaveEmailsResult["alreadyOn"]> {
  if (emails.size === 0) return undefined;
  const { links } = await linksEverTo(ctx, emails);
  const { byEmail, more } = await tasksOnEmails(ctx, auth, links.filter(({ taskId }) => !named.has(taskId)), ALSO_SHOWN);
  const rows = [...emails].flatMap((messageId) => (byEmail.get(messageId) ?? []).map(({ key, title, status, archived }) => ({ messageId, key, title, status, archived })));
  return rows.length > 0 ? { tasks: rows, more } : undefined;
}

/** Whether a thread is not where the call says. A client alone also means its projects. */
async function isElsewhere(ctx: MutationCtx, doc: Doc<"docs">, place: DocPlace): Promise<boolean> {
  return place.kind === "client" ? (await clientOf(ctx, doc)) !== place.clientId : rootKeyOf(place) !== rootKeyOf(placeOf(doc));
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
  const newestBefore = found.doc?.call?.emails ? found.doc.call.at : undefined;
  const thread = found.doc ?? (await makeThread(ctx, auth, place, call.subject, outsideRef));
  const stored = call.emails.length > 0 ? await storeEmails(ctx, auth, thread, call.emails) : [];
  if (outsideRef) await linkThreadRefs(ctx, auth, thread);

  const save: Save = { search: quoteSearch(ctx), auth, resolver, names: referenceNames(ctx, auth.orgId), call, thread, stored, projectId: !fromTasks && place?.kind === "project" ? place.projectId : undefined, now };
  const asked: Asked[] = [];
  for (const [i, task] of call.tasks.entries()) {
    asked.push(
      await inTask(i, task, async () => {
        const mail = await emailOf(ctx, save, task);
        const besides = await Promise.all((task.besides ?? []).map((ref) => requireTask(resolver, ref)));
        return { task, mail, before: task.ref === undefined ? await madeBefore(ctx, save, mail, task.title) : named[i], besides: new Set(besides.map(({ _id }) => _id)) };
      }),
    );
  }
  assertNoTwins(asked);
  const inCall = new Set(asked.flatMap(({ before }) => before?._id ?? []));
  const tasks: SavedTask[] = [];
  for (const [i, one] of asked.entries()) {
    const saved = await inTask(i, one.task, () => saveTask(ctx, save, one, inCall));
    inCall.add(saved.id);
    tasks.push(saved);
  }

  // Read last: a task of this call may have named an email just now.
  const rows = await Promise.all(stored.map(({ messageId }) => ctx.db.get(messageId)));
  const taken = await withTask(ctx, new Set(stored.map(({ messageId }) => messageId)));
  const doc = (await ctx.db.get(thread._id))!;
  const hadTasks = new Set([...stored.filter(({ outcome }) => outcome !== "new").map(({ messageId }) => messageId), ...asked.map(({ mail }) => mail._id)]);
  const later = newestBefore === undefined ? [] : stored.flatMap(({ outcome }, index) => (outcome === "new" && call.emails[index].at > newestBefore ? call.emails[index].at : []));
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
      ...(found.doc && place && !fromTasks && (await isElsewhere(ctx, doc, place)) ? { elsewhere: true } : {}),
      ...(newestBefore !== undefined && later.length > 0 ? { gap: { from: newestBefore, to: Math.min(...later) } } : {}),
    },
    emails: stored.map((email, index) => ({ index, ...email, ours: rows[index]?.ours ?? false })),
    tasks,
    alreadyOn: await tasksAlready(ctx, save, hadTasks, new Set([...inCall, ...asked.flatMap(({ besides }) => [...besides])])),
    onNoTask: rows.flatMap((row, index) => (row && !row.ours && !taken.has(row._id) ? index : [])),
  };
}

