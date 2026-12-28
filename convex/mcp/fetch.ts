import { ConvexError, v } from "convex/values";
import { query } from "../_generated/server";
import { getMcpAuthContext } from "../lib/mcpAuth";
import { createRefResolver, type RefCandidate } from "../lib/mcpRefs";
import { buildRecord, orgClock } from "../lib/mcpRecords";
import { agentPages, playbookPages } from "../lib/mcpDocs";
import { listChanges } from "../lib/mcpChanges";
import { readPlan } from "../lib/mcpPlan";
import { listInbox } from "../lib/mcpInbox";
import { timerState } from "../lib/mcpTimer";
import { todayData } from "../lib/mcpToday";
import { isValidClientPrefix } from "../lib/clientPrefix";
import { FETCH_INCLUDES, MAX_REFS, PLAN_ORDERS, PLAN_TASKS, type FetchInclude } from "../../lib/mcp/limits";
import { runsToTell, type RunItem } from "../agents/runs";
import type { Id } from "../_generated/dataModel";
import { mcpActor } from "../lib/mcpWrites";
import { getOrgSettings } from "../lib/orgHelpers";
import type { Resolved } from "../lib/mcpRefs";
import { REF_CAP, getWorkspaceRefsForAuth, type WorkspaceRefTable } from "../workspaceRefs";

const WORKSPACE_TABLE_LABELS: Record<WorkspaceRefTable, string> = {
  statuses: "statuses",
  labels: "labels",
  projects: "projects",
  clients: "clients",
  orgMembers: "members",
  workCategories: "work categories",
};

/**
 * MCP `fetch` special refs (docs/prd-mcp.md §6, D9). Each function calls
 * `getMcpAuthContext` first (I1) and takes no org, user or role argument (I2).
 * They return compact data; the Next.js route renders the markdown.
 */

/**
 * `fetch("me")`: who the connection acts as, in which org, with which role;
 * today's date in the org timezone (so "yesterday" never depends on the
 * agent's clock) and the caller's timer (read-only, mcpTimer.ts). `now`
 * comes from the route: queries take the clock as an argument.
 */
export const me = query({
  args: { now: v.number() },
  handler: async (ctx, args) => {
    const auth = await getMcpAuthContext(ctx);
    const settings = await getOrgSettings(ctx, auth.orgId);
    const clock = await orgClock(ctx, auth.orgId, args.now);
    return {
      user: { name: auth.user.name, email: auth.user.email ?? null },
      /** Set for a coworker agent: the person "me" means, whose Inbox, time and notes these are. */
      ...(auth.agent ? { worksFor: { name: auth.agent.person.name, email: auth.agent.person.email ?? null } } : {}),
      org: { id: auth.orgId, name: settings?.brandName ?? null },
      role: auth.orgRole,
      today: clock.today,
      timezone: clock.timezone,
      timer: await timerState(ctx, auth, args.now),
    };
  },
});

/**
 * `fetch("workspace")`: the reference data an agent needs to write valid
 * input — status, label and category names, members by email, project codes
 * and client prefixes. Display fields only, like the UI's workspace query.
 * Never a partial result (owner decision D-B, like reports): a table over the
 * read cap refuses the whole fetch instead of returning clipped rows.
 */
export const workspace = query({
  args: {},
  handler: async (ctx) => {
    const auth = await getMcpAuthContext(ctx);
    const { refs, truncated } = await getWorkspaceRefsForAuth(ctx, auth);
    if (truncated.length > 0) {
      const tables = truncated.map((t) => WORKSPACE_TABLE_LABELS[t]).sort().join(", ");
      throw new ConvexError(
        `The workspace has more than ${REF_CAP} ${tables}, so fetch("workspace") cannot return a complete list. ` +
          "Look up the specific records you need by reference instead.",
      );
    }
    const clientNames = new Map(refs.clients.map((c) => [c._id, c.name]));
    return {
      orgTaskKey: refs.orgTaskKey,
      statuses: refs.statuses.map((s) => ({
        name: s.name,
        category: s.category,
        isDefault: s.isDefault,
        archived: s.archived,
      })),
      labels: refs.labels.map((l) => ({ name: l.name, archived: l.archived })),
      workCategories: refs.workCategories.map((c) => ({ name: c.name, archived: c.archived })),
      members: refs.members.map((m) => ({ name: m.name, email: m.email, role: m.role, agentId: m.isAgent ? m._id : null })),
      projects: refs.projects.map((p) => ({
        code: p.code,
        name: p.name,
        client: clientNames.get(p.clientId) ?? null,
        archived: p.archived,
      })),
      // Only prefixes in the valid format are references (`client:KONV`);
      // other clients are referenced by ID.
      clients: refs.clients.map((c) => ({
        id: c._id,
        name: c.name,
        prefix: c.prefix !== null && isValidClientPrefix(c.prefix) ? c.prefix : null,
        archived: c.archived,
      })),
      /** What people wrote for agents: the pages under "For agents". */
      agentPages: await agentPages(ctx, auth),
      playbooks: await playbookPages(ctx, auth),
    };
  },
});

/**
 * `fetch("today")`: the caller's My Tasks → Today (convex/lib/mcpToday.ts):
 * the list in their order, what is done, news, time, timer and today's note.
 * `now` is the caller's clock.
 */
export const today = query({
  args: { now: v.number() },
  handler: async (ctx, args) => {
    const auth = await getMcpAuthContext(ctx);
    return await todayData(ctx, auth, args.now);
  },
});

/** The task or page a ref leads to, if any. */
function itemOfRef(resolved: Resolved): RunItem | null {
  if (resolved.type === "task" || resolved.type === "comment") return { taskId: resolved.access.task._id };
  return resolved.type === "doc" || resolved.type === "doc_comment" ? { docId: resolved.doc._id } : null;
}

/**
 * `fetch(refs[])` for records: tasks, comments, time entries, projects,
 * clients, members, invoices and daily notes, by any reference form
 * (docs/prd-mcp.md §7). Every
 * ref is resolved and access-checked in the caller's org (I3); a missing,
 * foreign or unreadable record is "not found", an ambiguous short key or
 * email returns its candidates. Results keep the input order, one per ref.
 * `now` is the caller's clock (queries never read it) for "overdue".
 * `file` (one task or page ref only) reads a single attachment's text from an
 * offset — the page-through for long files. The
 * route calls this once per ref, so one heavy task stays within Convex's
 * per-call read limits on its own (budget: convex/lib/mcpRecords.ts).
 * `seen`: runs of the calling agent on what it read. A query cannot write, so
 * the route tells them with `mcp/runs:seen`.
 */
export const records = query({
  args: {
    refs: v.array(v.string()),
    include: v.array(v.union(...FETCH_INCLUDES.map((i) => v.literal(i)))),
    file: v.optional(v.object({ id: v.optional(v.string()), name: v.optional(v.string()), offset: v.optional(v.number()) })),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const auth = await getMcpAuthContext(ctx);
    if (args.refs.length > MAX_REFS) {
      throw new ConvexError(`Fetch at most ${MAX_REFS} refs per call.`);
    }
    if (args.file !== undefined && args.refs.length !== 1) {
      throw new ConvexError("file reads one attachment of one task, or on in one page: pass exactly one task ref (or page ref).");
    }
    const clock = await orgClock(ctx, auth.orgId, args.now);
    const include = new Set<FetchInclude>(args.include);
    const resolver = createRefResolver(ctx, auth);
    const results = [];
    const actor = mcpActor(auth, undefined);
    const seen: Id<"coworkerRuns">[] = [];
    for (const input of args.refs) {
      const resolution = await resolver.resolve(input);
      if (!resolution.ok) {
        results.push({
          input,
          ok: false as const,
          message: resolution.message,
          candidates: resolution.candidates ?? ([] as RefCandidate[]),
        });
        continue;
      }
      const item = itemOfRef(resolution.resolved);
      if (item) seen.push(...(await runsToTell(ctx, actor, item, args.now)));
      const record = await buildRecord(ctx, auth, resolution.resolved, include, clock, args.file);
      results.push(
        record
          ? { input, ok: true as const, record }
          : { input, ok: false as const, message: `${input} not found.`, candidates: [] as RefCandidate[] },
      );
    }
    return { timezone: clock.timezone, today: clock.today, results, ...(seen.length > 0 ? { seen: [...new Set(seen)] } : {}) };
  },
});

/**
 * `fetch("changes")` (D22, D29): the org's changes after `cursor`, oldest
 * first, one entry per activity row on a task the caller can read
 * (convex/lib/mcpChanges.ts). `now` is the caller's clock.
 */
export const changes = query({
  args: {
    cursor: v.optional(v.string()),
    types: v.optional(v.array(v.string())),
    excludeSelf: v.boolean(),
    includeText: v.boolean(),
    limit: v.number(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const auth = await getMcpAuthContext(ctx);
    return await listChanges(ctx, auth, args);
  },
});

/**
 * `fetch("plan")` (docs/prd-planner-v3.md §6): people's days, bars, time off
 * and the tasks to plan in a date range (convex/lib/mcpPlan.ts). `now` is the
 * caller's clock.
 */
export const plan = query({
  args: {
    from: v.optional(v.string()),
    to: v.optional(v.string()),
    members: v.optional(v.array(v.string())),
    clients: v.optional(v.array(v.string())),
    categories: v.optional(v.array(v.string())),
    search: v.optional(v.string()),
    order: v.union(...PLAN_ORDERS.map((o) => v.literal(o))),
    tasks: v.union(...PLAN_TASKS.map((t) => v.literal(t))),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const auth = await getMcpAuthContext(ctx);
    return await readPlan(ctx, auth, args);
  },
});

/**
 * `fetch("inbox")` (D9): the caller's own inbox — unread items, newest
 * first (read ones too with `includeRead`, after every unread item) — one
 * page after `cursor` (convex/lib/mcpInbox.ts). `now` is
 * the caller's clock.
 */
export const inbox = query({
  args: {
    cursor: v.optional(v.string()),
    includeRead: v.boolean(),
    limit: v.number(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const auth = await getMcpAuthContext(ctx);
    return await listInbox(ctx, auth, args);
  },
});
