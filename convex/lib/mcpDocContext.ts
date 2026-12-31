import type { QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { AuthContext } from "./auth";
import { docReader, loadDocOrNull, rootKeyOf, sourceQuote, type DocPlace, type DocReader } from "../docs/access";
import { hasClosedEmail, isLaterRound, laterEmails, mailsOfTask, placeInThread, textOf, type TaskMail } from "../docs/mail/read";
import { threadRow } from "../docs/mail/thread";
import { findBrief } from "../docs/write";
import { findTaskDocsForAuth, toAgentTaskRows } from "../tasks/lookup";
import { projectOverviewForAuth } from "../timeEntries";
import { referenceClientPrefix } from "./helpers";
import { docChanges, docMarkdown, docPlace, docTitle } from "./mcpDocs";
import { projectTermsForAuth } from "./mcpProjectTerms";
import { getDateInTimezone } from "./timer";
import { formatDuration } from "../../lib/duration";
import { isMail, mailName, mailSubject } from "../../lib/docs/mail";
import { CONTEXT_MAX_CHARS } from "../../lib/mcp/limits";
import { oneLine } from "../../lib/mcp/markdown-text";
import { capText } from "../../lib/mcp/tiptap-markdown";
import { cutText, inQuotes } from "../../lib/plain-line";

/**
 * `fetch` with include "context" (docs/prd-docs.md §8): what an agent should
 * know before it works on a task, a project or a client, in one read of at
 * most 8,000 tokens. The most useful parts come first and get the room; what
 * did not fit is named with the ref to read it by. Money is in it for admins
 * only (docs/security/tenancy.md): it comes from the same readers as the
 * project page.
 *
 * Read budget: one brief per place with its text and changes, at most
 * ROWS_PER_PLACE pages in each of at most PLACES_MAX places, three notes in
 * full, the shared task finder, and the project's entries for its budget.
 */

/** Room for the headings, links and fences the renderer adds to one part. */
const PART_FRAME = 400;
const PARTS_FRAME = 1_200;
const BRIEF_MAX = 9_000;
const NOTE_MAX = 3_000;
const NOTES_SHOWN = 3;
const SOURCE_MAX = 3_000;
const MAIL_MAX = 12_000;
/** Of its text; the rest of MAIL_MAX is for who, when and the quote. */
const MAIL_TEXT_MAX = 10_000;
const REST_MAIL_MAX = 2_500;
const REST_MAILS_MAX = 5_000;
const REST_MAILS_READ = 12;
/** Threads of one task shown with their emails; the newest. */
const MAILS_SHOWN = 5;
const LINES_AROUND = 3;
const CHANGE_MAX = 400;
const TASKS_SHOWN = 30;
const TITLES_SHOWN = 60;
const PAGES_PER_PLACE = 60;
/** Rows looked through for them: a place can have far more threads of emails than pages. */
const ROWS_PER_PLACE = 200;
const PLACES_MAX = 15;

/** `text` is what people wrote; `note` is the app's own word about it. */
export type ContextPart = { title: string; docId: Id<"docs"> | null; text: string; note?: string };

/** Adds parts while there is room, and remembers what was cut. */
function budget(timezone: string) {
  const parts: ContextPart[] = [];
  const leftOut: string[] = [];
  let left = CONTEXT_MAX_CHARS - PARTS_FRAME;
  return {
    parts,
    leftOut,
    day: (ms: number) => getDateInTimezone(ms, timezone),
    add(title: string, text: string, max: number, docId: Id<"docs"> | null = null, note = ""): void {
      if (!text.trim()) return;
      const heading = cutText(oneLine(title), 150);
      const room = Math.min(max, left - PART_FRAME - note.length);
      const shown = room < 200 && text.length > room ? { text: "", truncated: true } : capText(text, room);
      if (shown.truncated) leftOut.push(cutText(`${shown.text ? "the rest of " : ""}${heading}${docId ? ` (fetch ${docId})` : ""}`, 200));
      if (!shown.text) return;
      parts.push({ title: heading, docId, text: shown.text, ...(note ? { note } : {}) });
      left -= shown.text.length + PART_FRAME + note.length;
    },
  };
}

type Budget = ReturnType<typeof budget>;

async function addBrief(ctx: QueryCtx, auth: AuthContext, reader: DocReader, out: Budget, place: DocPlace, title: string): Promise<void> {
  const brief = (await reader.canReadScope(rootKeyOf(place))) ? await findBrief(ctx, auth.orgId, place) : null;
  if (!brief || brief.archivedAt !== undefined || !(await reader.canRead(brief))) return;
  out.add(title, (await docMarkdown(ctx, auth, brief._id)).text, BRIEF_MAX, brief._id);
  const changes = await docChanges(ctx, auth, brief);
  const lines = changes.map((c) => {
    const why = [c.reason, c.source ? `source: ${c.source.title} (doc:${c.source.id})` : c.sourceText && `source: ${c.sourceText}`];
    return [`${out.day(c.createdAt)} ${c.by}`, ...why, `was: ${short(c.oldText)}`, `now: ${short(c.newText)}`].filter(Boolean).join(" · ");
  });
  out.add(`Latest changes of the ${title.toLowerCase()}`, lines.join("\n"), SOURCE_MAX, brief._id);
}

const short = (text: string) => {
  const line = oneLine(text);
  return line.length > CHANGE_MAX ? `${cutText(line, CHANGE_MAX)}…` : line;
};

/** The newest pages of the given places the caller may open, threads of emails apart; no briefs or system pages. */
async function pagesIn(ctx: QueryCtx, auth: AuthContext, reader: DocReader, places: readonly DocPlace[]) {
  const pages: Doc<"docs">[] = [];
  const threads: Doc<"docs">[] = [];
  let more = false;
  for (const place of places) {
    const rootKey = rootKeyOf(place);
    if (!(await reader.canReadScope(rootKey))) continue;
    const newest = ctx.db
      .query("docs")
      .withIndex("by_orgId_rootKey_kind", (q) => q.eq("orgId", auth.orgId).eq("rootKey", rootKey).eq("kind", "page"))
      .order("desc");
    let [read, kept] = [0, 0];
    for await (const doc of newest) {
      if (read === ROWS_PER_PLACE || kept === PAGES_PER_PLACE) {
        more = true;
        break;
      }
      read += 1;
      if (doc.archivedAt !== undefined || doc.systemKey !== undefined || !(await reader.canRead(doc))) continue;
      if (isMail(doc.call?.source)) threads.push(doc);
      else {
        pages.push(doc);
        kept += 1;
      }
    }
  }
  const when = (doc: Doc<"docs">) => doc.happenedAt ?? doc.createdAt;
  return { pages: pages.sort((a, b) => when(b) - when(a)), threads, more };
}

/** Threads are many and their titles say little: their number, and how to find the right one. `where`: the search filter for their place. */
function addThreads(out: Budget, count: number, more: boolean, where: string): void {
  if (count === 0) return;
  out.leftOut.push(`${more ? "at least " : ""}${count} ${count === 1 ? "thread" : "threads"} of emails (find one by its words: search {"types": ["doc"], ${where}, "query": "…"})`);
}

const inProject = ({ code }: Doc<"projects">) => `"project": "${code}"`;
function inClient(client: Doc<"clients">): string {
  const prefix = referenceClientPrefix(client);
  return `"client": "${prefix ? `client:${prefix}` : client._id}"`;
}

async function addTitles(ctx: QueryCtx, reader: DocReader, out: Budget, pages: readonly Doc<"docs">[], more: boolean): Promise<void> {
  const lines = [];
  for (const doc of pages.slice(0, TITLES_SHOWN)) {
    lines.push(`${oneLine(docTitle(doc))} · ${(await docPlace(ctx, doc, reader)).path.map(oneLine).join(" › ")} · ref ${doc._id}`);
  }
  out.add("Other pages", lines.join("\n"), CONTEXT_MAX_CHARS);
  if (more || pages.length > TITLES_SHOWN) out.leftOut.push('more pages (search types ["doc"])');
}

/** The first page the task was made from that the caller may open, with the words; its emails apart. */
async function sourceOfTask(ctx: QueryCtx, auth: AuthContext, reader: DocReader, taskId: Id<"tasks">, except: ReadonlySet<Id<"docs">>) {
  for (const row of await ctx.db.query("docTasks").withIndex("by_taskId", (q) => q.eq("taskId", taskId)).take(50)) {
    if (except.has(row.docId)) continue;
    const doc = await loadDocOrNull(ctx, auth, row.docId, reader);
    if (doc && doc.archivedAt === undefined) return { doc, quote: sourceQuote(doc, row, auth) };
  }
  return null;
}

/** The line that holds the task or its words, with the lines around it; "" when it is no longer there. */
function linesAround(texts: readonly string[], needles: readonly ((line: string) => boolean)[]): string {
  for (const text of texts) {
    const lines = text.split("\n").filter((line) => line.trim());
    for (const needle of needles) {
      const at = lines.findIndex(needle);
      if (at >= 0) return lines.slice(Math.max(0, at - LINES_AROUND), at + LINES_AROUND + 1).join("\n");
    }
  }
  return "";
}

/**
 * The email a task is about in full, then what was written after it, the
 * newest first in line for the room: a later email can change what was asked.
 * A long thread costs no more than a short one.
 */
async function addMail(ctx: QueryCtx, auth: AuthContext, out: Budget, found: TaskMail): Promise<void> {
  const { doc, quote, mail, named, note: onlyNote } = found;
  const subject = mailSubject(docTitle(doc));
  const about = quote && `This task is about: ${quote.split("\n").filter((line) => line.trim()).map((line) => `"${oneLine(line)}"`).join(" … ")}`;
  const head = (from?: string, to?: string, at?: number) =>
    [from && `From: ${oneLine(from)}`, to && `To: ${oneLine(to)}`, at !== undefined && `Date: ${out.day(at)}`].filter(Boolean).join("\n");
  if (!mail) {
    const { text, summary } = await docMarkdown(ctx, auth, doc._id);
    out.add(`The client's email: ${inQuotes(subject, 120)}`, [head(threadRow(doc).writers[0]?.name, doc.call?.people, doc.call?.at), about, summary || text].filter(Boolean).join("\n\n"), MAIL_MAX, doc._id);
    return;
  }
  const count = doc.call?.emails ?? 1;
  const note = [
    !named && count > 1 && "The task does not say which email of the thread it is from; this is the last one before it was made.",
    (await isLaterRound(ctx, found)) &&
      "The task is about this email now; older ones in the thread are history. If the list in its description is from before, tick what is done, add what this email asks for and keep the rest: no new description, no second task for it.",
    onlyNote && `This email asks for nothing. What to do is in the task${count > 1 ? " and in the older emails" : ""}.`,
    count > 1 && `${count} emails in this thread: fetch ${doc._id}.`,
  ];
  const shown = capText(await textOf(ctx, mail._id), MAIL_TEXT_MAX);
  if (shown.truncated) {
    const offset = (await placeInThread(ctx, doc, mail._id)) + shown.text.length;
    out.leftOut.push(`the rest of the client's email (read it before work: fetch {"refs": ["${doc._id}"], "file": {"offset": ${offset}}})`);
  }
  out.add(`The client's email: ${inQuotes(subject, 120)}`, [head(mail.from, mail.to, mail.at), about, `${shown.text}${shown.truncated ? "\n(cut)" : ""}`].filter(Boolean).join("\n\n"), MAIL_MAX, doc._id, note.filter(Boolean).join(" "));
  const rest: string[] = [];
  let left = REST_MAILS_MAX;
  for (const [i, next] of (await laterEmails(ctx, found, REST_MAILS_READ)).entries()) {
    if (left < 200 || i === REST_MAILS_READ - 1) {
      rest.unshift("(more in between)");
      break;
    }
    const shown = capText(await textOf(ctx, next._id), Math.min(REST_MAIL_MAX, left));
    rest.unshift(`${out.day(next.at)} ${oneLine(mailName(next.from))}:\n${shown.text}${shown.truncated ? "\n(cut)" : ""}`);
    left -= shown.text.length;
  }
  out.add(named ? "Written after it in the same thread" : "Also in this thread", rest.join("\n\n"), REST_MAILS_MAX + 2_000, doc._id);
}

export async function taskContext(ctx: QueryCtx, auth: AuthContext, task: Doc<"tasks">, timezone: string) {
  const reader = docReader(ctx, auth);
  const out = budget(timezone);
  // The client's own words come first, and whole: who answers them must not need the mailbox.
  const mails = await mailsOfTask(ctx, auth, task, reader);
  for (const mail of mails.slice(-MAILS_SHOWN)) await addMail(ctx, auth, out, mail);
  for (const { doc } of mails.slice(0, -MAILS_SHOWN)) out.leftOut.push(`the emails ${inQuotes(docTitle(doc), 150)} (fetch ${doc._id})`);
  const mailIds = new Set(mails.map(({ doc }) => doc._id));
  const source = await sourceOfTask(ctx, auth, reader, task._id, mailIds);
  // A page with nothing to quote from it is still named, with the other pages below.
  let quoted: Id<"docs"> | null = null;
  if (source) {
    const { text, summary } = await docMarkdown(ctx, auth, source.doc._id);
    // The words as people typed them carry no markdown marks: a few of them are enough to find the line.
    const words = source.quote?.split("\n")[0].trim();
    const line = task.identifier ? new RegExp(`\\] ${task.identifier}(?!\\d)|\\(task:${task.identifier}\\)`) : null;
    const needles = [...(line ? [(l: string) => line.test(l)] : []), ...(words ? [words, words.slice(0, 40)].map((w) => (l: string) => l.includes(w)) : [])];
    const around = linesAround([text, summary], needles);
    const quote = source.quote && !around.includes(source.quote) ? `"${source.quote}"` : "";
    const body = [quote, around].filter(Boolean).join("\n\n");
    if (body) quoted = source.doc._id;
    out.add(`From the page ${docTitle(source.doc)}`, body, SOURCE_MAX, source.doc._id);
  }
  const project = task.projectId ? await ctx.db.get(task.projectId) : null;
  const clientId = project?.clientId ?? task.clientId;
  const places: DocPlace[] = [];
  if (project && project.orgId === auth.orgId) {
    places.push({ kind: "project", projectId: project._id });
    await addBrief(ctx, auth, reader, out, places[0], "Project brief");
  }
  const client = clientId ? await ctx.db.get(clientId) : null;
  if (client && client.orgId === auth.orgId) {
    const place = { kind: "client" as const, clientId: client._id };
    places.push(place);
    await addBrief(ctx, auth, reader, out, place, "Client brief");
  }
  const { pages, threads, more } = await pagesIn(ctx, auth, reader, places);
  await addTitles(ctx, reader, out, pages.filter((p) => p._id !== quoted), more);
  const others = threads.filter((doc) => !mailIds.has(doc._id));
  // A search of the client also looks into its projects.
  const where = project && others.every((doc) => doc.projectId) ? inProject(project) : client && inClient(client);
  if (where) addThreads(out, others.length, more, where);
  // Said without a word of the email, its sender or its date: they may not know them (docs/security/tenancy.md).
  return { parts: out.parts, leftOut: out.leftOut, ...((await hasClosedEmail(ctx, reader, task)) ? { closedEmail: true } : {}) };
}

/** What was agreed and what is used of it. Null for members: no money, as in the app. */
async function budgetText(ctx: QueryCtx, auth: AuthContext, project: Doc<"projects">, withTime: boolean): Promise<string | null> {
  const terms = await projectTermsForAuth(ctx, auth, project._id);
  if (!terms) return null;
  const money = (amount: number | null) => (amount === null ? "not set" : `${amount} ${terms.currency}`);
  const lines = [`Billing type: ${terms.billingType}`];
  if (terms.billingType === "retainer") {
    lines.push(`Monthly fee: ${money(terms.monthlyFee)}`);
    lines.push(`Included per month: ${terms.includedMinutes === null ? "not set" : formatDuration(terms.includedMinutes)}`);
  }
  if (terms.billingType === "fixed") {
    lines.push(`Fixed fee: ${money(terms.fixedFee)}`);
    const estimate = terms.categories.reduce((sum, c) => sum + (c.estimateMinutes ?? 0), 0);
    if (estimate > 0) lines.push(`Estimated: ${formatDuration(estimate)}`);
  }
  const used = withTime ? await projectOverviewForAuth(ctx, auth, { projectId: project._id }) : null;
  if (used) {
    lines.push(`Logged: ${formatDuration(used.totalMinutes)}, billable ${formatDuration(used.totalBillableMinutes)}`);
    lines.push(`Billable this month: ${formatDuration(used.thisMonthBillableMinutes)}`);
    if (terms.billingType !== "non_billable") lines.push(`Not billed yet: ${formatDuration(used.openMinutes)}, ${money(used.openAmount)}`);
  }
  return lines.join("\n");
}

export async function placeContext(ctx: QueryCtx, auth: AuthContext, place: { project: Doc<"projects"> } | { client: Doc<"clients"> }, timezone: string) {
  const reader = docReader(ctx, auth);
  const out = budget(timezone);
  const project = "project" in place ? place.project : null;
  const root: DocPlace = "project" in place ? { kind: "project", projectId: place.project._id } : { kind: "client", clientId: place.client._id };
  await addBrief(ctx, auth, reader, out, root, "Brief");

  const found = await findTaskDocsForAuth(ctx, auth, project ? { projectId: project._id } : { clientId: "client" in place ? place.client._id : undefined });
  const tasks = (await toAgentTaskRows(ctx, auth.orgId, found.matched.slice(0, TASKS_SHOWN))).map((t) =>
    [t.identifier, oneLine(t.title), t.status, t.dueDate && `due ${t.dueDate}`, t.assignees.join(", ") || "unassigned"].filter(Boolean).join(" · "),
  );
  out.add("Open tasks", tasks.join("\n"), 6_000);
  if (found.matched.length > TASKS_SHOWN || found.loadTruncated) out.leftOut.push("more open tasks (search them with this project or client)");

  const places = [root];
  let projects: Doc<"projects">[] = [];
  if ("client" in place) {
    const all = await ctx.db.query("projects").withIndex("by_clientId", (q) => q.eq("clientId", place.client._id)).take(100);
    projects = all.filter((p) => p.orgId === auth.orgId && p.archivedAt === undefined);
    // Only projects whose pages the caller may open count towards the cap.
    const open = [];
    for (const p of projects) if (await reader.canReadScope(`project:${p._id}`)) open.push(p);
    projects = open.slice(0, PLACES_MAX - 1);
    if (open.length > projects.length) out.leftOut.push("the pages of more projects");
    places.push(...projects.map((p) => ({ kind: "project" as const, projectId: p._id })));
  }
  if (project) out.add("Budget", (await budgetText(ctx, auth, project, true)) ?? "", 2_000);
  else {
    const budgets = [];
    for (const p of projects) {
      const text = await budgetText(ctx, auth, p, false);
      if (text) budgets.push(`${p.code} · ${oneLine(p.name)}: ${text.split("\n").join(", ")}`);
    }
    out.add("Budget", budgets.join("\n"), 3_000);
  }

  const { pages, threads, more } = await pagesIn(ctx, auth, reader, places);
  const notes = pages.slice(0, NOTES_SHOWN);
  for (const doc of notes) {
    const { text, summary } = await docMarkdown(ctx, auth, doc._id);
    const from = doc.call ? ` · ${doc.call.source}` : "";
    out.add(`Note ${docTitle(doc)} · ${out.day(doc.happenedAt ?? doc.createdAt)}${from}`, [text, summary].filter(Boolean).join("\n\n"), NOTE_MAX, doc._id);
  }
  await addTitles(ctx, reader, out, pages.slice(NOTES_SHOWN), more);
  addThreads(out, threads.length, more, "project" in place ? inProject(place.project) : inClient(place.client));
  return { parts: out.parts, leftOut: out.leftOut };
}
