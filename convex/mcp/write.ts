import { v } from "convex/values";
import { mutation } from "../_generated/server";
import { getMcpAuthContext } from "../lib/mcpAuth";
import { assertBatch, mcpActor, recordWrite, replayIdempotent, requestFingerprint, runCall } from "../lib/mcpWrites";
import { saveTasks as saveTaskItems } from "../lib/mcpSaveTasks";
import { saveComments as saveCommentItems } from "../lib/mcpSaveComments";
import { saveDocs as saveDocItems } from "../lib/mcpSaveDocs";
import { saveEmails as saveClientEmails } from "../docs/mail/save";
import { saveSitemap as saveSitemapChanges } from "../lib/mcpSitemap";
import { deleteRecords } from "../lib/mcpDelete";
import { saveTimeEntries as saveTimeEntryItems } from "../lib/mcpSaveTimeEntries";
import { saveClients as saveClientItems } from "../lib/mcpSaveClients";
import { saveProjects as saveProjectItems } from "../lib/mcpSaveProjects";
import { savePlan as savePlanItems } from "../lib/mcpSavePlan";
import { saveToday as saveTodayChanges, todayData } from "../lib/mcpToday";
import { maskTimeOffResult, saveTimeOff as saveTimeOffItems } from "../lib/mcpSaveTimeOff";
import { saveDailyNote } from "../lib/mcpSaveDailyNotes";
import { markRead as markReadRefs } from "../lib/mcpInbox";
import { billingTypeValidator, timeOffKindValidator } from "../lib/validators";

/**
 * MCP write tools (docs/prd-mcp.md §6). Each mutation calls
 * `getMcpAuthContext` first (I1) and takes no org, user or role argument
 * (I2). One tool call = one mutation = one transaction (I5). Writes run the
 * app's own write paths as the caller (D3, D16).
 *
 * - `idempotencyKey` (D23): checked and recorded in the same mutation; a
 *   replay of the same request returns the first result (`replayed: true`)
 *   and writes nothing; the same key with different arguments is refused.
 * - `clientName`: the OAuth client's display name for "via <client>" (D15),
 *   resolved by the Next.js route. Display text only — sanitized and capped
 *   (lib/mcp/client-name.ts), never used for authorization; the client's
 *   identity (`clientId`) comes from the verified token.
 */

// Args are spelled out per function (no spreads) so the I2 source check
// (convex/__tests__/mcpInvariants.test.ts) sees every argument name.

export const saveTasks = mutation({
  args: {
    items: v.array(
      v.object({
        ref: v.optional(v.string()),
        title: v.optional(v.string()),
        description: v.optional(v.string()),
        project: v.optional(v.union(v.string(), v.null())),
        parent: v.optional(v.union(v.string(), v.null())),
        status: v.optional(v.string()),
        done: v.optional(v.boolean()),
        after: v.optional(v.string()),
        before: v.optional(v.string()),
        assignees: v.optional(v.array(v.string())),
        labels: v.optional(v.array(v.string())),
        priority: v.optional(
          v.union(v.literal("none"), v.literal("urgent"), v.literal("high"), v.literal("medium"), v.literal("low")),
        ),
        startDate: v.optional(v.union(v.string(), v.null())),
        dueDate: v.optional(v.union(v.string(), v.null())),
        estimateMinutes: v.optional(v.union(v.number(), v.null())),
        category: v.optional(v.union(v.string(), v.null())),
        externalRefs: v.optional(v.array(v.string())),
        source: v.optional(v.object({ ref: v.string(), email: v.optional(v.string()), quote: v.optional(v.string()) })),
        besides: v.optional(v.array(v.string())),
        playbook: v.optional(v.string()),
        archived: v.optional(v.boolean()),
      }),
    ),
    idempotencyKey: v.optional(v.string()),
    clientName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = mcpActor(await getMcpAuthContext(ctx), args.clientName);
    const now = Date.now();
    const fingerprint = requestFingerprint("save_tasks", { items: args.items });
    const replay = await replayIdempotent(ctx, auth, "save_tasks", args.idempotencyKey, fingerprint, now);
    if (replay) return { ...replay, replayed: true };
    assertBatch(args.items.length, "item");
    const result = await saveTaskItems(ctx, auth, args.items, now);
    await recordWrite(ctx, auth, "save_tasks", args.idempotencyKey, fingerprint, result, now);
    return { ...result, replayed: false };
  },
});

export const saveComments = mutation({
  args: {
    items: v.array(
      v.object({
        ref: v.optional(v.string()),
        task: v.optional(v.string()),
        replyTo: v.optional(v.string()),
        body: v.string(),
      }),
    ),
    idempotencyKey: v.optional(v.string()),
    clientName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = mcpActor(await getMcpAuthContext(ctx), args.clientName);
    const now = Date.now();
    const fingerprint = requestFingerprint("save_comments", { items: args.items });
    const replay = await replayIdempotent(ctx, auth, "save_comments", args.idempotencyKey, fingerprint, now);
    if (replay) return { ...replay, replayed: true };
    assertBatch(args.items.length, "item");
    const result = await saveCommentItems(ctx, auth, args.items);
    await recordWrite(ctx, auth, "save_comments", args.idempotencyKey, fingerprint, result, now);
    return { ...result, replayed: false };
  },
});

export const saveDocs = mutation({
  args: {
    items: v.array(
      v.object({
        ref: v.optional(v.string()),
        kind: v.optional(v.union(v.literal("page"), v.literal("brief"))),
        title: v.optional(v.string()),
        project: v.optional(v.string()),
        client: v.optional(v.string()),
        place: v.optional(v.union(v.literal("company"), v.literal("private"))),
        parent: v.optional(v.string()),
        markdown: v.optional(v.string()),
        append: v.optional(v.string()),
        edits: v.optional(
          v.array(
            v.object({
              oldText: v.string(),
              newText: v.string(),
              reason: v.optional(v.string()),
              source: v.optional(v.string()),
            }),
          ),
        ),
        expectedVersion: v.optional(v.number()),
        externalRefs: v.optional(v.array(v.string())),
        call: v.optional(v.object({ source: v.string(), at: v.string(), people: v.optional(v.string()) })),
        emails: v.optional(v.array(v.object({ id: v.string(), from: v.string(), to: v.optional(v.string()), at: v.string(), text: v.string() }))),
        summary: v.optional(v.string()),
        transcript: v.optional(v.string()),
      }),
    ),
    idempotencyKey: v.optional(v.string()),
    clientName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = mcpActor(await getMcpAuthContext(ctx), args.clientName);
    const now = Date.now();
    const fingerprint = requestFingerprint("save_docs", { items: args.items });
    const replay = await replayIdempotent(ctx, auth, "save_docs", args.idempotencyKey, fingerprint, now);
    if (replay) return { ...replay, replayed: true };
    assertBatch(args.items.length, "item");
    const result = await saveDocItems(ctx, auth, args.items, now);
    await recordWrite(ctx, auth, "save_docs", args.idempotencyKey, fingerprint, result, now);
    return { ...result, replayed: false };
  },
});

/** A client's emails, and what they mean for tasks: convex/docs/mail/save.ts. */
export const saveEmails = mutation({
  args: {
    thread: v.optional(v.string()),
    subject: v.optional(v.string()),
    project: v.optional(v.string()),
    client: v.optional(v.string()),
    emails: v.optional(v.array(v.object({ id: v.optional(v.string()), from: v.string(), to: v.optional(v.string()), at: v.string(), text: v.string() }))),
    tasks: v.optional(
      v.array(
        v.object({
          ref: v.optional(v.string()),
          title: v.optional(v.string()),
          assignees: v.optional(v.array(v.string())),
          email: v.string(),
          quote: v.optional(v.string()),
          effect: v.union(v.literal("work"), v.literal("note")),
          status: v.optional(v.string()),
          besides: v.optional(v.array(v.string())),
        }),
      ),
    ),
    idempotencyKey: v.optional(v.string()),
    clientName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = mcpActor(await getMcpAuthContext(ctx), args.clientName);
    const now = Date.now();
    const { thread, subject, project, client, emails, tasks } = args;
    const request = { thread, subject, project, client, emails, tasks };
    const fingerprint = requestFingerprint("save_emails", request);
    const replay = await replayIdempotent(ctx, auth, "save_emails", args.idempotencyKey, fingerprint, now);
    if (replay) return { ...replay, replayed: true };
    const result = await runCall(() => saveClientEmails(ctx, auth, request, now));
    await recordWrite(ctx, auth, "save_emails", args.idempotencyKey, fingerprint, result, now);
    return { ...result, replayed: false };
  },
});

/** A project's sitemap and the tasks of its pages: convex/lib/mcpSitemap.ts. */
export const saveSitemap = mutation({
  args: {
    project: v.string(),
    markdown: v.optional(v.string()),
    expectedVersion: v.optional(v.number()),
    createTasks: v.optional(v.boolean()),
    jobs: v.optional(
      v.array(
        v.object({
          job: v.string(),
          playbook: v.optional(v.union(v.string(), v.null())),
          assignee: v.optional(v.union(v.string(), v.null())),
          skip: v.optional(v.boolean()),
        }),
      ),
    ),
    idempotencyKey: v.optional(v.string()),
    clientName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = mcpActor(await getMcpAuthContext(ctx), args.clientName);
    const now = Date.now();
    const { project, markdown, expectedVersion, createTasks, jobs } = args;
    const request = { project, markdown, expectedVersion, createTasks, jobs };
    const fingerprint = requestFingerprint("save_sitemap", request);
    const replay = await replayIdempotent(ctx, auth, "save_sitemap", args.idempotencyKey, fingerprint, now);
    if (replay) return { ...replay, replayed: true };
    const result = await saveSitemapChanges(ctx, auth, request);
    await recordWrite(ctx, auth, "save_sitemap", args.idempotencyKey, fingerprint, result, now);
    return { ...result, replayed: false };
  },
});

export const saveTimeEntries = mutation({
  args: {
    items: v.array(
      v.object({
        ref: v.optional(v.string()),
        task: v.optional(v.string()),
        date: v.optional(v.string()),
        minutes: v.optional(v.number()),
        note: v.optional(v.union(v.string(), v.null())),
        category: v.optional(v.string()),
        billable: v.optional(v.boolean()),
        member: v.optional(v.string()),
      }),
    ),
    idempotencyKey: v.optional(v.string()),
    clientName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = mcpActor(await getMcpAuthContext(ctx), args.clientName);
    const now = Date.now();
    const fingerprint = requestFingerprint("save_time_entries", { items: args.items });
    const replay = await replayIdempotent(ctx, auth, "save_time_entries", args.idempotencyKey, fingerprint, now);
    if (replay) return { ...replay, replayed: true };
    assertBatch(args.items.length, "item");
    const result = await saveTimeEntryItems(ctx, auth, args.items, now);
    await recordWrite(ctx, auth, "save_time_entries", args.idempotencyKey, fingerprint, result, now);
    return { ...result, replayed: false };
  },
});

export const remove = mutation({
  args: {
    refs: v.array(v.string()),
    deleteTimeEntries: v.optional(v.boolean()),
    idempotencyKey: v.optional(v.string()),
    clientName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = mcpActor(await getMcpAuthContext(ctx), args.clientName);
    const now = Date.now();
    const fingerprint = requestFingerprint("delete", { refs: args.refs, deleteTimeEntries: args.deleteTimeEntries ?? false });
    const replay = await replayIdempotent(ctx, auth, "delete", args.idempotencyKey, fingerprint, now);
    if (replay) return { ...replay, replayed: true };
    assertBatch(args.refs.length, "ref");
    const result = await deleteRecords(ctx, auth, args.refs, { deleteTimeEntries: args.deleteTimeEntries ?? false });
    await recordWrite(ctx, auth, "delete", args.idempotencyKey, fingerprint, result, now);
    return { ...result, replayed: false };
  },
});

const nullableText = v.optional(v.union(v.string(), v.null()));

/** Clients (admins only, as in the app): convex/lib/mcpSaveClients.ts. */
export const saveClients = mutation({
  args: {
    items: v.array(
      v.object({
        ref: v.optional(v.string()),
        name: v.optional(v.string()),
        currency: v.optional(v.string()),
        prefix: v.optional(v.string()),
        usePrefix: v.optional(v.boolean()),
        color: v.optional(v.string()),
        billingName: nullableText,
        billingEmail: nullableText,
        billingCountry: nullableText,
        billingCity: nullableText,
        billingZip: nullableText,
        billingStreet: nullableText,
        billingStreet2: nullableText,
        taxId: nullableText,
        notes: nullableText,
        archived: v.optional(v.boolean()),
      }),
    ),
    idempotencyKey: v.optional(v.string()),
    clientName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = mcpActor(await getMcpAuthContext(ctx), args.clientName);
    const now = Date.now();
    const fingerprint = requestFingerprint("save_clients", { items: args.items });
    const replay = await replayIdempotent(ctx, auth, "save_clients", args.idempotencyKey, fingerprint, now);
    if (replay) return { ...replay, replayed: true };
    assertBatch(args.items.length, "item");
    const result = await saveClientItems(ctx, auth, args.items);
    await recordWrite(ctx, auth, "save_clients", args.idempotencyKey, fingerprint, result, now);
    return { ...result, replayed: false };
  },
});

/** Projects (admins only, as in the app): convex/lib/mcpSaveProjects.ts. */
export const saveProjects = mutation({
  args: {
    items: v.array(
      v.object({
        ref: v.optional(v.string()),
        name: v.optional(v.string()),
        client: v.optional(v.string()),
        code: v.optional(v.string()),
        billingType: v.optional(billingTypeValidator),
        fixedFee: v.optional(v.number()),
        includedMinutes: v.optional(v.union(v.number(), v.string())),
        monthlyFee: v.optional(v.number()),
        overageRate: v.optional(v.number()),
        startDate: v.optional(v.string()),
        cycleLength: v.optional(v.number()),
        rollover: v.optional(v.boolean()),
        retainerActive: v.optional(v.boolean()),
        estimates: v.optional(v.array(v.object({ category: v.string(), minutes: v.union(v.number(), v.string()) }))),
        rates: v.optional(v.array(v.object({ category: v.string(), rate: v.union(v.number(), v.null()) }))),
        team: v.optional(v.array(v.string())),
        archived: v.optional(v.boolean()),
      }),
    ),
    idempotencyKey: v.optional(v.string()),
    clientName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = mcpActor(await getMcpAuthContext(ctx), args.clientName);
    const now = Date.now();
    const fingerprint = requestFingerprint("save_projects", { items: args.items });
    const replay = await replayIdempotent(ctx, auth, "save_projects", args.idempotencyKey, fingerprint, now);
    if (replay) return { ...replay, replayed: true };
    assertBatch(args.items.length, "item");
    const result = await saveProjectItems(ctx, auth, args.items);
    await recordWrite(ctx, auth, "save_projects", args.idempotencyKey, fingerprint, result, now);
    return { ...result, replayed: false };
  },
});

/** Planner bars: convex/lib/mcpSavePlan.ts. */
export const savePlan = mutation({
  args: {
    items: v.array(
      v.object({
        ref: v.optional(v.string()),
        task: v.optional(v.string()),
        member: v.optional(v.string()),
        startDate: v.optional(v.string()),
        endDate: v.optional(v.string()),
        minutes: v.optional(v.number()),
        minutesPerDay: v.optional(v.number()),
        split: v.optional(
          v.object({
            date: v.optional(v.string()),
            minutes: v.optional(v.number()),
            member: v.optional(v.string()),
            startDate: v.optional(v.string()),
            endDate: v.optional(v.string()),
          }),
        ),
      }),
    ),
    idempotencyKey: v.optional(v.string()),
    clientName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = mcpActor(await getMcpAuthContext(ctx), args.clientName);
    const now = Date.now();
    const fingerprint = requestFingerprint("save_plan", { items: args.items });
    const replay = await replayIdempotent(ctx, auth, "save_plan", args.idempotencyKey, fingerprint, now);
    if (replay) return { ...replay, replayed: true };
    assertBatch(args.items.length, "item");
    const result = await savePlanItems(ctx, auth, args.items);
    await recordWrite(ctx, auth, "save_plan", args.idempotencyKey, fingerprint, result, now);
    return { ...result, replayed: false };
  },
});

/** Time off and public holidays: convex/lib/mcpSaveTimeOff.ts. */
export const saveTimeOff = mutation({
  args: {
    items: v.array(
      v.object({
        ref: v.optional(v.string()),
        member: v.optional(v.string()),
        everyone: v.optional(v.boolean()),
        kind: v.optional(timeOffKindValidator),
        name: v.optional(v.union(v.string(), v.null())),
        startDate: v.optional(v.string()),
        endDate: v.optional(v.string()),
      }),
    ),
    idempotencyKey: v.optional(v.string()),
    clientName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = mcpActor(await getMcpAuthContext(ctx), args.clientName);
    const now = Date.now();
    const fingerprint = requestFingerprint("save_time_off", { items: args.items });
    const replay = await replayIdempotent(ctx, auth, "save_time_off", args.idempotencyKey, fingerprint, now);
    if (replay) return { ...maskTimeOffResult(auth, replay), replayed: true };
    assertBatch(args.items.length, "item");
    const result = await saveTimeOffItems(ctx, auth, args.items);
    await recordWrite(ctx, auth, "save_time_off", args.idempotencyKey, fingerprint, result, now);
    return { ...result, replayed: false };
  },
});

/** The caller's Today, or for an admin a named member's: convex/lib/mcpToday.ts. `list` is read after the write, so a replay shows it as it is now. */
export const saveToday = mutation({
  args: {
    member: v.optional(v.string()),
    create: v.optional(v.array(v.string())),
    add: v.optional(v.array(v.string())),
    done: v.optional(v.array(v.string())),
    reopen: v.optional(v.array(v.string())),
    remove: v.optional(v.array(v.string())),
    order: v.optional(v.array(v.string())),
    idempotencyKey: v.optional(v.string()),
    clientName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = mcpActor(await getMcpAuthContext(ctx), args.clientName);
    const now = Date.now();
    const { member, create, add, done, reopen, remove, order } = args;
    const request = { member, create, add, done, reopen, remove, order };
    const fingerprint = requestFingerprint("save_today", request);
    const replay = await replayIdempotent(ctx, auth, "save_today", args.idempotencyKey, fingerprint, now);
    if (replay) return { ...replay, replayed: true, list: await todayData(ctx, auth, now, replay.member) };
    const result = await saveTodayChanges(ctx, auth, request, now);
    await recordWrite(ctx, auth, "save_today", args.idempotencyKey, fingerprint, result, now);
    return { ...result, replayed: false, list: await todayData(ctx, auth, now, result.member) };
  },
});

/** The caller's own daily note for a date: convex/lib/mcpSaveDailyNotes.ts. */
export const saveDailyNotes = mutation({
  args: {
    date: v.optional(v.string()),
    content: v.string(),
    append: v.optional(v.boolean()),
    idempotencyKey: v.optional(v.string()),
    clientName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = mcpActor(await getMcpAuthContext(ctx), args.clientName);
    const now = Date.now();
    // Appending is the default: replacing a note's text needs append: false.
    const request = { date: args.date, content: args.content, append: args.append ?? true };
    const fingerprint = requestFingerprint("save_daily_notes", request);
    const replay = await replayIdempotent(ctx, auth, "save_daily_notes", args.idempotencyKey, fingerprint, now);
    if (replay) return { ...replay, replayed: true };
    const result = await saveDailyNote(ctx, auth, request, now);
    await recordWrite(ctx, auth, "save_daily_notes", args.idempotencyKey, fingerprint, result, now);
    return { ...result, replayed: false };
  },
});

/** Inbox items, tasks (their comments and changes) or the whole inbox read: convex/lib/mcpInbox.ts. */
export const markRead = mutation({
  args: {
    refs: v.array(v.string()),
    idempotencyKey: v.optional(v.string()),
    clientName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = mcpActor(await getMcpAuthContext(ctx), args.clientName);
    const now = Date.now();
    const fingerprint = requestFingerprint("mark_read", { refs: args.refs });
    const replay = await replayIdempotent(ctx, auth, "mark_read", args.idempotencyKey, fingerprint, now);
    if (replay) return { ...replay, replayed: true };
    assertBatch(args.refs.length, "ref");
    const result = await markReadRefs(ctx, auth, args.refs, now);
    await recordWrite(ctx, auth, "mark_read", args.idempotencyKey, fingerprint, result, now);
    return { ...result, replayed: false };
  },
});
