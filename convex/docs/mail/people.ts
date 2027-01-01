import type { QueryCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import type { AuthContext } from "../../lib/auth";
import { referenceClientPrefix } from "../../lib/helpers";
import { small, searchWords, whole } from "../../../lib/docs/passage";
import { isMail } from "../../../lib/docs/mail";
import { docReader, memberScopes } from "../access";
import { noticeNew } from "../notice";
import { bytesOf } from "./find";
import { clientOf } from "../links";
import { linksOf, tasksOnEmails, type TaskOnEmail } from "./read";
import { threadRow } from "./thread";

/**
 * Whom a name belongs to. People say "Owen asked for it", and Owen is no
 * member: only the emails he wrote say which client he is of. Asked for by the
 * name's whole words, and answered from threads the caller may open, with the
 * tasks of his latest ones, those the caller may open.
 */

/** Search texts looked through, in rows and bytes, and places of a member asked one by one. */
const ROWS_MAX = 200;
const READ_MAX = 1_000_000;
const SCOPES_MAX = 60;
/** People in one answer, their latest threads looked at for tasks, and tasks named of each. */
const PEOPLE_SHOWN = 5;
const THREADS_READ = 3;
const TASKS_SHOWN = 5;

export type ClientPerson = {
  name: string;
  client: { name: string; ref: string };
  /** Of the latest threads they wrote in, newest first. */
  tasks: Pick<TaskOnEmail, "key" | "title" | "status" | "archived">[];
};

type Found = { name: string; clientId: Id<"clients">; words: number; threads: Doc<"docs">[] };

const newest = ({ threads }: Found) => threadRow(threads[0]).lastAt;

/** The live threads this person can open whose subject or writers have one of the words. */
async function threadsNaming(ctx: QueryCtx, auth: AuthContext, name: string): Promise<Doc<"docs">[]> {
  const reader = docReader(ctx, auth);
  const filters: ({ audience: string } | { scope: string })[] = auth.isAdmin
    ? [{ audience: "shared" }, { audience: "admins" }]
    : (await memberScopes(ctx, auth)).slice(0, SCOPES_MAX).map((scope) => ({ scope }));
  const found: Doc<"docs">[] = [];
  await noticeNew(ctx, auth.orgId, whole(name), ["docTexts"]);
  let [rows, bytes] = [0, 0];
  for (const where of filters) {
    const hits = ctx.db.query("docTexts").withSearchIndex("search_text", (q) => {
      const inOrg = q.search("text", whole(name)).eq("orgId", auth.orgId);
      return "scope" in where ? inOrg.eq("scope", where.scope) : inOrg.eq("audience", where.audience);
    });
    for await (const { docId, part, text } of hits) {
      rows += 1;
      bytes += bytesOf(text);
      const doc = part === "people" ? await ctx.db.get(docId) : null;
      if (doc && doc.archivedAt === undefined && isMail(doc.call?.source) && (await reader.canRead(doc))) found.push(doc);
      if (rows >= ROWS_MAX || bytes >= READ_MAX) return found;
    }
  }
  return found;
}

/** The clients' people whose name has a word of `query`; of several, those that have the most of its words. */
export async function peopleNamed(ctx: QueryCtx, auth: AuthContext, query: string): Promise<ClientPerson[]> {
  const words = searchWords(query);
  if (words.length === 0) return [];
  const people = new Map<string, Found>();
  for (const doc of await threadsNaming(ctx, auth, query)) {
    const clientId = await clientOf(ctx, doc);
    if (!clientId) continue;
    for (const { name, ours } of threadRow(doc).writers) {
      const own = new Set(small(name).match(/[\p{L}\p{N}]+/gu) ?? []);
      const count = words.filter((word) => own.has(word)).length;
      if (ours || count === 0) continue;
      const key = `${clientId} ${small(name)}`;
      const known = people.get(key);
      if (known) known.threads.push(doc);
      else people.set(key, { name, clientId, words: count, threads: [doc] });
    }
  }
  const all = [...people.values()];
  const most = Math.max(...all.map((person) => person.words));
  for (const { threads } of all) threads.sort((a, b) => threadRow(b).lastAt - threadRow(a).lastAt);
  const shown = all.filter((person) => person.words === most).sort((a, b) => newest(b) - newest(a)).slice(0, PEOPLE_SHOWN);

  return await Promise.all(
    shown.map(async ({ name, clientId, threads }) => {
      const client = (await ctx.db.get(clientId))!;
      const prefix = referenceClientPrefix(client);
      return { name, client: { name: client.name, ref: prefix ? `client:${prefix}` : client._id }, tasks: await tasksOf(ctx, auth, threads.slice(0, THREADS_READ)) };
    }),
  );
}

async function tasksOf(ctx: QueryCtx, auth: AuthContext, threads: readonly Doc<"docs">[]): Promise<ClientPerson["tasks"]> {
  const tasks = new Map<Id<"tasks">, ClientPerson["tasks"][number]>();
  for (const { _id } of threads) {
    const { byEmail } = await tasksOnEmails(ctx, auth, (await linksOf(ctx, _id)).toReversed(), TASKS_SHOWN);
    for (const { taskId, key, title, status, archived } of [...byEmail.values()].flat()) tasks.set(taskId, { key, title, status, archived });
    if (tasks.size >= TASKS_SHOWN) break;
  }
  return [...tasks.values()].slice(0, TASKS_SHOWN);
}
