import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import type { McpAuthContext } from "../../lib/mcpAuth";
import { externalRefDoc, threadRef } from "../../lib/mcpExternalRefs";
import type { RefResolver } from "../../lib/mcpRefs";
import { docReader, loadDocOrNull, rootKeyOf, type DocPlace, type DocReader } from "../access";
import { clientOf } from "../links";
import { addExternalRefs, createDoc, ensureCallsPage, DOC_TITLE_MAX } from "../write";
import { isMail, mailSubject, NO_SUBJECT } from "../../../lib/docs/mail";
import { parseRef } from "../../../lib/mcp/refs";
import { cutText, inQuotes, plainLine } from "../../../lib/plain-line";
import { emailsWithId, threadsHolding, type MailInput } from "./identity";
import { mailsOfTask } from "./read";
import { nameThread } from "./thread";

/**
 * Which page keeps the emails of a call (docs/plan-client-emails-build.md §4,
 * rules 1 and 2). A thread has one page: a second call for it finds that page,
 * also without any id. What the caller cannot open is never named.
 */

export const subjectOf = (doc: Doc<"docs">): string => cutText(plainLine(mailSubject(doc.title)), DOC_TITLE_MAX);

async function clientNamed(resolver: RefResolver, ref: string): Promise<Doc<"clients">> {
  const resolved = await resolver.require(ref, "client");
  if (resolved.type !== "client") throw new Error(`Expected a client, resolved a ${resolved.type}`);
  return resolved.client;
}

export type CallPlace = {
  /** Where a new thread goes; null when the call does not say it. */
  place: DocPlace | null;
  clientId: Id<"clients"> | null;
  /** Nobody named the place: it is the project all named tasks are in. */
  fromTasks: boolean;
};

/** Where the call says its thread belongs: its project, else its client, else the one project of the tasks it names. A client beside a project only says it again. */
export async function placeOfCall(ctx: QueryCtx, resolver: RefResolver, call: { project?: string; client?: string }, tasks: readonly Doc<"tasks">[]): Promise<CallPlace> {
  const client = call.client === undefined ? null : await clientNamed(resolver, call.client);
  if (call.project !== undefined) {
    const resolved = await resolver.require(call.project, "project");
    if (resolved.type !== "project") throw new Error(`Expected a project, resolved a ${resolved.type}`);
    const { _id: projectId, clientId, code, name } = resolved.project;
    if (client && client._id !== clientId) {
      throw new ConvexError(`The project ${code} ${inQuotes(name)} is not one of the client ${inQuotes(client.name)}. Give the project these emails are about, and leave client out.`);
    }
    return { place: { kind: "project", projectId }, clientId, fromTasks: false };
  }
  if (client) return { place: { kind: "client", clientId: client._id }, clientId: client._id, fromTasks: false };
  const projects = await Promise.all([...new Set(tasks.map((task) => task.projectId))].map((id) => (id ? ctx.db.get(id) : null)));
  const clients = new Set(projects.flatMap((project) => project?.clientId ?? []));
  return {
    place: projects.length === 1 && projects[0] ? { kind: "project", projectId: projects[0]._id } : null,
    clientId: clients.size === 1 ? [...clients][0] : null,
    fromTasks: true,
  };
}

/**
 * Threads of the client, or of no client, that the caller may open and that
 * have one of these emails (mail/identity.ts). `outsideRef`: the id of a thread
 * that is not here. `ids`: of saved emails that a call without a thread names.
 */
async function threadsWith(ctx: MutationCtx, reader: DocReader, clientId: Id<"clients">, emails: readonly MailInput[], outsideRef: string | undefined, ids: readonly string[]): Promise<Doc<"docs">[]> {
  const { orgId } = reader.subject;
  const open = new Map<Id<"docs">, Promise<boolean>>();
  const isOpen = (docId: Id<"docs">) => {
    const answer = open.get(docId) ?? isThreadOf(ctx, reader, docId, clientId);
    open.set(docId, answer);
    return answer;
  };
  const found = await threadsHolding(ctx, orgId, emails, outsideRef !== undefined, isOpen);
  for (const id of ids) for (const { docId } of await emailsWithId(ctx, orgId, id)) if (await isOpen(docId)) found.add(docId);
  return await Promise.all([...found].map(async (docId) => (await ctx.db.get(docId))!));
}

async function isThreadOf(ctx: MutationCtx, reader: DocReader, docId: Id<"docs">, clientId: Id<"clients">): Promise<boolean> {
  const page = await ctx.db.get(docId);
  if (!page || !isMail(page.call?.source) || !(await reader.canRead(page))) return false;
  const owner = await clientOf(ctx, page);
  return owner === null || owner === clientId;
}

const HOW_TO_NAME = 'As thread give the thread\'s id in the mailbox, e.g. "gmail:18c2f0a1b2c3d4e5", the ref an earlier answer gave, or "new".';

/** `outsideRef`: the mailbox's id that led here. */
function assertTakesEmails(doc: Doc<"docs">, outsideRef?: string): void {
  if (!isMail(doc.call?.source)) {
    const page = `the page ${inQuotes(doc.title)}, which is not a thread of emails`;
    throw new ConvexError(outsideRef ? `${outsideRef} is on ${page}. Use thread "new": the emails get a page of their own, and the ref in the answer finds it again.` : `thread names ${page}. ${HOW_TO_NAME}`);
  }
  if (doc.archivedAt !== undefined) throw new ConvexError(`${nameThread(doc)} is archived. Leave these emails out, or ask a person to restore it.`);
}

export type FoundThread = {
  doc: Doc<"docs"> | null;
  /** Its id did not find it, or there was none: one of its emails did. */
  byEmail: boolean;
  /** The outside id the call gave, to find the page by from now on. */
  outsideRef?: string;
};

/**
 * The page of the thread, or null when it is to be made. An email that is here
 * already finds it too: it is the same call again, or the same conversation out
 * of a colleague's mailbox.
 */
export async function findThread(
  ctx: MutationCtx,
  auth: McpAuthContext,
  call: { thread?: string; emails: readonly MailInput[]; ids: readonly string[] },
  tasks: readonly Doc<"tasks">[],
  clientId: Id<"clients"> | null,
): Promise<FoundThread> {
  const reader = docReader(ctx, auth);
  const { thread, emails, ids } = call;
  let outsideRef: string | undefined;
  const isNew = thread?.toLowerCase() === "new";
  if (thread !== undefined && !isNew) {
    const parsed = parseRef(thread);
    const ref = parsed.ok ? parsed.ref : null;
    if (ref?.kind === "external") outsideRef = threadRef(ref.ref);
    else if (ref?.kind !== "id" || (ref.table ?? "docs") !== "docs") throw new ConvexError(`${inQuotes(thread, 60)} is not a thread. ${HOW_TO_NAME}`);
    if (outsideRef?.endsWith(":")) throw new ConvexError(HOW_TO_NAME);
    const docId = outsideRef ? await externalRefDoc(ctx, auth.orgId, outsideRef) : ctx.db.normalizeId("docs", ref.kind === "id" ? ref.id : "");
    const doc = docId && (await loadDocOrNull(ctx, auth, docId, reader));
    if (doc) {
      assertTakesEmails(doc, outsideRef);
      return { doc, byEmail: false };
    }
    if (!outsideRef) throw new ConvexError(`There is no page ${ref.kind === "id" ? ref.id : thread} that you can open. ${HOW_TO_NAME}`);
    if (docId) throw new ConvexError(`${outsideRef} is saved on a page you cannot open. Ask an admin to save these emails, or to give you access.`);
  }

  const same = clientId ? await threadsWith(ctx, reader, clientId, emails, outsideRef, thread === undefined && emails.length === 0 ? ids : []) : [];
  const live = same.filter((doc) => doc.archivedAt === undefined);
  if (live.length > 1) throw new ConvexError(`These emails are in ${live.length} threads already: ${live.map(nameThread).join(", ")}. Give the right one as thread.`);
  const doc = live[0] ?? same[0];
  if (doc) {
    assertTakesEmails(doc);
    return { doc, byEmail: true, outsideRef };
  }

  if (thread === undefined) {
    for (const task of tasks) {
      const known = await mailsOfTask(ctx, auth, task, reader);
      if (known.length === 0) continue;
      throw new ConvexError(`${task.identifier ?? task._id} has emails already, in ${known.map((mail) => nameThread(mail.doc)).join(", ")}. Give the one these belong to as thread, or thread "new" if they are a new conversation.`);
    }
  }
  if (emails.length === 0) throw new ConvexError(outsideRef ? `${outsideRef} is not saved yet: send its emails in this call.` : `These emails are not saved yet: send them in this call, or say which thread they are in. ${HOW_TO_NAME}`);
  return { doc: null, byEmail: false, outsideRef };
}

/** The page of a new thread, under the "Calls and emails" of its project or client. */
export async function makeThread(ctx: MutationCtx, auth: McpAuthContext, place: DocPlace | null, subject: string | undefined, outsideRef: string | undefined): Promise<Doc<"docs">> {
  if (!place) throw new ConvexError("A new thread needs its project (e.g. \"ARLO\") or its client (e.g. \"client:KONV\"): give the one these emails are about. fetch(\"workspace\") lists them.");
  if (!(await docReader(ctx, auth).canReadScope(rootKeyOf(place)))) {
    throw new ConvexError(`You cannot open the pages of this ${place.kind}, so the emails cannot go there. Give a project you are on, or ask an admin to add you.`);
  }
  const docId = await createDoc(ctx, auth, { place, parentDocId: await ensureCallsPage(ctx, auth, place), title: cutText(subject ?? NO_SUBJECT, DOC_TITLE_MAX) });
  if (outsideRef) await addExternalRefs(ctx, auth, docId, [outsideRef]);
  return (await ctx.db.get(docId))!;
}
