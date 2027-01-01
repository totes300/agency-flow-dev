import { v } from "convex/values";
import { query } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { getAuthContext } from "./lib/auth";
import { docReader } from "./docs/access";
import { whereOf } from "./docs/pages";
import { searchPages } from "./docs/search";
import { findTaskDocsForAuth } from "./tasks/lookup";
import { mailName } from "../lib/docs/mail";
import { bestLine, cutAround, searchWords, small, wordsIn } from "../lib/docs/passage";

/** "Search everything" (docs/prd-docs.md §3): one list, each kind with its own access rule. */

const QUERY_MAX = 200;
const PAGES_SHOWN = 12;
const TASKS_SHOWN = 6;
const PLACES_SHOWN = 5;
const TASK_PASSAGE = 200;
/** Clients and projects read to find a name; a workspace has far fewer. */
const PLACES_SCAN = 1000;

export const results = query({
  args: { query: v.string() },
  handler: async (ctx, args) => {
    const auth = await getAuthContext(ctx);
    const reader = docReader(ctx, auth);
    const search = args.query.trim().slice(0, QUERY_MAX);
    if (!search) return { places: [], pages: [], tasks: [], incomplete: false };

    const words = small(search).split(/\s+/);
    const says = (...fields: (string | undefined)[]) => {
      const text = small(fields.join(" "));
      return words.every((w) => text.includes(w));
    };
    const places: ({ kind: "client"; id: Id<"clients">; name: string } | { kind: "project"; id: Id<"projects">; name: string; client: string | null })[] = [];
    const clients = await ctx.db.query("clients").withIndex("by_orgId", (q) => q.eq("orgId", auth.orgId)).take(PLACES_SCAN);
    const projects = await ctx.db.query("projects").withIndex("by_orgId", (q) => q.eq("orgId", auth.orgId)).take(PLACES_SCAN);
    const live = (row: Doc<"clients"> | Doc<"projects">) => row.archivedAt === undefined;
    for (const client of clients.filter((c) => live(c) && says(c.name, c.prefix))) {
      if (places.length < PLACES_SHOWN && (await reader.canReadScope(`client:${client._id}`))) places.push({ kind: "client", id: client._id, name: client.name });
    }
    const clientNames = new Map(clients.map((c) => [c._id, c.name]));
    let shown = 0;
    for (const project of projects.filter((p) => live(p) && says(p.name, p.code, clientNames.get(p.clientId)))) {
      if (shown >= PLACES_SHOWN || !(await reader.canReadScope(`project:${project._id}`))) continue;
      places.push({ kind: "project", id: project._id, name: project.name, client: clientNames.get(project.clientId) ?? null });
      shown += 1;
    }

    const pages = [];
    const { hits, incomplete } = await searchPages(ctx, auth, reader, { search, limit: PAGES_SHOWN });
    for (const { doc, passage, part, messageId, line, hasAll } of hits.slice(0, PAGES_SHOWN)) {
      const mail = messageId && (await ctx.db.get(messageId));
      pages.push({
        _id: doc._id,
        kind: doc.kind,
        title: doc.title,
        source: doc.call?.source ?? null,
        at: doc.call?.at ?? doc.updatedAt,
        ...(await whereOf(ctx, doc, reader)),
        passage,
        part,
        /** The email the passage is from. */
        email: mail ? { id: mail._id, name: mailName(mail.from), at: mail.at } : null,
        line,
        hasAll,
      });
    }

    const { matched } = await findTaskDocsForAuth(ctx, auth, { search, includeClosed: true });
    const sought = searchWords(search);
    const tasks = [];
    for (const task of matched.slice(0, TASKS_SHOWN)) {
      // The title says why it was found, or else the line of the description that does.
      const body = (task.searchText ?? "").split("\n").slice(1);
      const at = wordsIn(task.title, sought).length === sought.length ? -1 : bestLine(body, sought);
      tasks.push({ _id: task._id, identifier: task.identifier, title: task.title, status: (await ctx.db.get(task.statusId))?.name ?? null, passage: at < 0 ? null : cutAround(body[at], sought, TASK_PASSAGE) });
    }
    return { places, pages, tasks, incomplete };
  },
});
