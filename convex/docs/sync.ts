import { ConvexError, v } from "convex/values";
import { Step } from "@tiptap/pm/transform";
import { mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { getAuthContext } from "../lib/auth";
import { docSchema } from "../../lib/docs/schema";
import { historyFrom, loadDoc, loadDocForWrite, type DocSubject } from "./access";
import { applySteps, bodyOf, saveSteps } from "./write";

/**
 * Editing together (docs/prd-docs.md §10). The browser part is
 * `@convex-dev/prosemirror-sync`; these functions answer its calls, but the
 * server keeps the text itself (owner, 2026-12-25): the package's own server
 * stored steps that did not fit and let a client replace the whole text.
 */

const STEPS_PER_READ = 500;
const STEPS_PER_WRITE = 1000;
const STEP_MAX_CHARS = 700_000;
/** The editor loads the page again when it sees this. */
export const RELOAD = "This page changed too much while you were away. Reload it.";

const docArg = { id: v.string() };

function docIdOf(ctx: QueryCtx | MutationCtx, id: string): Id<"docs"> {
  const docId = ctx.db.normalizeId("docs", id);
  if (!docId) throw new ConvexError("Page not found");
  return docId;
}

async function stepsAfter(ctx: QueryCtx | MutationCtx, auth: DocSubject, doc: Doc<"docs">, version: number): Promise<Doc<"docSteps">[]> {
  const steps = await ctx.db
    .query("docSteps")
    .withIndex("by_docId_version", (q) => q.eq("docId", doc._id).gt("version", version))
    .take(STEPS_PER_READ);
  // Steps are dropped after a while: a gap means the editor cannot catch up.
  // Neither can one that would read what was there before the page was opened to it.
  if (steps.length > 0 && (steps[0].version !== version + 1 || steps[0]._creationTime < historyFrom(doc, auth))) throw new ConvexError(RELOAD);
  return steps;
}

export const getSnapshot = query({
  args: { ...docArg, version: v.optional(v.number()) },
  handler: async (ctx, { id }): Promise<{ content: string; version: number } | { content: null }> => {
    const auth = await getAuthContext(ctx);
    const doc = await loadDoc(ctx, auth, docIdOf(ctx, id));
    const body = await bodyOf(ctx, doc._id);
    return body ? { content: body.content, version: body.version } : { content: null };
  },
});

/** Subscribed by every open editor, so it reads the last small step, not the whole text. */
export const latestVersion = query({
  args: docArg,
  handler: async (ctx, { id }): Promise<number | null> => {
    const auth = await getAuthContext(ctx);
    const doc = await loadDoc(ctx, auth, docIdOf(ctx, id));
    const last = await ctx.db.query("docSteps").withIndex("by_docId_version", (q) => q.eq("docId", doc._id)).order("desc").first();
    return last?.version ?? (await bodyOf(ctx, doc._id))?.version ?? null;
  },
});

export const getSteps = query({
  args: { ...docArg, version: v.number() },
  handler: async (ctx, { id, version }): Promise<{ steps: string[]; clientIds: string[]; version: number }> => {
    const auth = await getAuthContext(ctx);
    const doc = await loadDoc(ctx, auth, docIdOf(ctx, id));
    const steps = await stepsAfter(ctx, auth, doc, version);
    if (steps.length === 0 && ((await bodyOf(ctx, doc._id))?.version ?? version) > version) throw new ConvexError(RELOAD);
    return { steps: steps.map((s) => s.step), clientIds: steps.map((s) => s.clientId), version: version + steps.length };
  },
});

export const submitSteps = mutation({
  args: { ...docArg, version: v.number(), clientId: v.union(v.string(), v.number()), steps: v.array(v.string()) },
  handler: async (ctx, args): Promise<{ status: "synced" } | { status: "needs-rebase"; steps: string[]; clientIds: string[] }> => {
    const auth = await getAuthContext(ctx);
    const doc = await loadDocForWrite(ctx, auth, docIdOf(ctx, args.id));
    const body = await bodyOf(ctx, doc._id);
    if (!body || args.version > body.version) throw new ConvexError(RELOAD);
    if (args.version < body.version) {
      const steps = await stepsAfter(ctx, auth, doc, args.version);
      if (steps.length === 0) throw new ConvexError(RELOAD);
      return { status: "needs-rebase", steps: steps.map((s) => s.step), clientIds: steps.map((s) => s.clientId) };
    }
    if (args.steps.length > STEPS_PER_WRITE || args.steps.some((s) => s.length > STEP_MAX_CHARS)) {
      throw new ConvexError("That is too much text at once. Paste it in parts.");
    }
    let steps: Step[];
    try {
      steps = args.steps.map((s) => Step.fromJSON(docSchema(), JSON.parse(s)));
    } catch {
      throw new ConvexError("This change does not fit the page.");
    }
    await saveSteps(ctx, auth, doc, body, applySteps(body.content, steps), String(args.clientId), "typing");
    return { status: "synced" };
  },
});

/** The package calls this after edits. The server already has the whole text, so nothing is taken from it. */
export const submitSnapshot = mutation({
  args: { ...docArg, version: v.number(), content: v.string() },
  handler: async (): Promise<null> => null,
});

/** A call summary or an email: read only, so it needs no steps. */
export const synced = query({
  args: { docId: v.id("docs") },
  handler: async (ctx, { docId }): Promise<{ content: string | null; source: string | null; hasTranscript: boolean } | null> => {
    const auth = await getAuthContext(ctx);
    const doc = await loadDoc(ctx, auth, docId);
    const body = await bodyOf(ctx, doc._id, "synced");
    const transcript = await ctx.db.query("docTranscripts").withIndex("by_docId", (q) => q.eq("docId", docId)).unique();
    if (!body && !transcript) return null;
    return { content: body?.content ?? null, source: doc.call?.source ?? null, hasTranscript: transcript !== null };
  },
});

export const transcript = query({
  args: { docId: v.id("docs") },
  handler: async (ctx, { docId }): Promise<string[]> => {
    const auth = await getAuthContext(ctx);
    const doc = await loadDoc(ctx, auth, docId);
    const row = await ctx.db.query("docTranscripts").withIndex("by_docId", (q) => q.eq("docId", doc._id)).unique();
    return row ? row.text.split("\n") : [];
  },
});
