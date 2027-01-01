import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import { signsOfWrite } from "../agents/runs";
import type { WakeResult } from "../agents/wake";
import type { McpAuthContext } from "./mcpAuth";
import type { RefResolver } from "./mcpRefs";
import { assertStillOpen, namesOf } from "./mcpReplay";
import type { McpWriteResult, McpWriteTool } from "./mcpWriteResults";
import { sanitizeClientName } from "../../lib/mcp/client-name";
import { stableJson } from "../../lib/mcp/cursor";
import { IDEMPOTENCY_KEY_MAX_LENGTH, MARKDOWN_MAX_LENGTH, MCP_BATCH_MAX } from "../../lib/mcp/limits";
import { sha256Hex } from "../../lib/mcp/sha256";
import {
  isEmptyTiptapDoc,
  markdownMentions,
  markdownToTiptap,
  MarkdownTooDeepError,
  type MentionTarget,
  type TiptapDoc,
} from "../../lib/mcp/markdown-tiptap";
import { markMentions } from "../../lib/mention-marks";

/**
 * Shared plumbing of the MCP write tools (docs/prd-mcp.md §6): the acting
 * user with attribution (D15), idempotency keys (D23) and per-item errors
 * for all-or-nothing batches (I5).
 */

/** How long a key replays its first result. */
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * The caller as the write paths see it: the MCP auth context plus `via`
 * (the OAuth client from the verified token, with its display name).
 * `clientName` comes from the route and is display text only (see
 * lib/mcp/client-name.ts); it never affects authorization.
 */
export function mcpActor(auth: McpAuthContext, clientName: string | undefined): McpAuthContext {
  return {
    ...auth,
    via: { kind: "mcp", clientId: auth.clientId, clientName: sanitizeClientName(clientName, auth.clientId) },
  };
}

/**
 * Identifies one write request: the tool plus its canonical arguments
 * (everything but the key and the client's display name), as SHA-256 hex —
 * the same hash as the billing preview fingerprint.
 */
export function requestFingerprint(tool: McpWriteTool, args: unknown): string {
  return sha256Hex(stableJson({ tool, args }));
}

/**
 * Rows written before the fingerprint became SHA-256 (64 hex characters)
 * held a 16-character hash that can no longer be compared. Such a row is
 * treated as absent — the retry runs as a fresh write and replaces it — and
 * all of them expire within 24 h anyway.
 */
function comparableFingerprint(fingerprint: string): boolean {
  return fingerprint.length === 64;
}

function assertKey(key: string): void {
  if (key.length === 0 || key.length > IDEMPOTENCY_KEY_MAX_LENGTH || /\p{Cc}/u.test(key)) {
    throw new ConvexError(`idempotencyKey must be 1–${IDEMPOTENCY_KEY_MAX_LENGTH} printable characters.`);
  }
}

async function findKey(ctx: MutationCtx, auth: McpAuthContext, key: string) {
  return await ctx.db
    .query("mcpIdempotency")
    .withIndex("by_orgId_userId_key", (q) => q.eq("orgId", auth.orgId).eq("userId", auth.userId).eq("key", key))
    .first();
}

/**
 * The first result of an earlier call with the same key (same user and org,
 * within 24 h), or null when the call should run. Runs in the write's own
 * mutation, so two concurrent calls with one key serialize: the loser
 * retries, sees the winner's row and replays it. The key is bound to its
 * request: the same key with another tool or other arguments is an error,
 * never the old result for a new write. What the result names must still be
 * open to the caller (mcpReplay.ts).
 */
export async function replayIdempotent<Tool extends McpWriteTool>(
  ctx: MutationCtx,
  auth: McpAuthContext,
  tool: Tool,
  key: string | undefined,
  fingerprint: string,
  now: number,
): Promise<Extract<McpWriteResult, { tool: Tool }> | null> {
  if (key === undefined) return null;
  assertKey(key);
  const row = await findKey(ctx, auth, key);
  if (!row || row.createdAt <= now - IDEMPOTENCY_TTL_MS || !comparableFingerprint(row.fingerprint)) return null;
  if (row.tool !== tool || row.result.tool !== tool || row.fingerprint !== fingerprint) {
    throw new ConvexError(
      "This idempotencyKey was already used for a different request; use a new key for a new write.",
    );
  }
  await assertStillOpen(ctx, auth, row.names);
  // Checked just above: the stored result is this tool's.
  return row.result as Extract<McpWriteResult, { tool: Tool }>;
}

/**
 * The end of every MCP write. What it touched is a sign of life for the
 * caller's runs there (agents/runs.ts), and with a `key` the result is recorded
 * as the first one (replacing an expired row the cleanup has not removed yet).
 */
export async function recordWrite(
  ctx: MutationCtx,
  auth: McpAuthContext,
  tool: McpWriteTool,
  key: string | undefined,
  fingerprint: string,
  result: McpWriteResult,
  now: number,
): Promise<void> {
  await signsOfWrite(ctx, auth.via ? auth : mcpActor(auth, undefined), result);
  if (key === undefined) return;
  const stale = await findKey(ctx, auth, key);
  if (stale) await ctx.db.delete(stale._id);
  await ctx.db.insert("mcpIdempotency", {
    orgId: auth.orgId,
    userId: auth.userId,
    key,
    tool,
    fingerprint,
    result,
    names: await namesOf(ctx, auth, result),
    createdAt: now,
  });
}

/** The batch size rule shared by the write tools. */
export function assertBatch(count: number, noun: string): void {
  if (count === 0) throw new ConvexError(`Pass at least one ${noun}.`);
  if (count > MCP_BATCH_MAX) throw new ConvexError(`Pass at most ${MCP_BATCH_MAX} ${noun}s per call.`);
}

/** Runs a call that saves all or nothing, so that every refusal says that nothing was saved. `label` goes before what it says. */
export async function runCall<T>(run: () => Promise<T>, label = ""): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ConvexError && typeof error.data === "string") {
      const message = /[.!?]$/.test(error.data) ? error.data : `${error.data}.`;
      throw new ConvexError(`${label}${message} Nothing was saved.`);
    }
    throw error;
  }
}

/** Runs one batch item; a user error names the item and aborts the whole mutation (I5: one bad item writes nothing). */
export async function runItem<T>(index: number, label: string | null, run: () => Promise<T>): Promise<T> {
  return await runCall(run, `Item ${index + 1}${label ? ` (${label})` : ""}: `);
}

/** The `notWoken` of a result item. Nobody asked for an agent that only wrote in the thread before. */
export function notWoken({ skipped }: WakeResult): { notWoken?: { name: string; why: WakeResult["skipped"][number]["why"] }[] } {
  const asked = skipped.filter((agent) => agent.reason !== "reply").map(({ name, why }) => ({ name, why }));
  return asked.length > 0 ? { notWoken: asked } : {};
}

/**
 * Where the editor's uploaded images live: `<site>/image?id=…` (the upload
 * handler in tiptap-editor.tsx) or a storage URL of this deployment. Only
 * these round-trip as image nodes; other image links stay text.
 */
export function richTextOptions(): { imageSrcPrefixes: string[] } {
  const prefixes: string[] = [];
  if (process.env.CONVEX_SITE_URL) prefixes.push(`${process.env.CONVEX_SITE_URL}/image?id=`);
  if (process.env.CONVEX_CLOUD_URL) prefixes.push(`${process.env.CONVEX_CLOUD_URL}/api/storage/`);
  return { imageSrcPrefixes: prefixes };
}

/**
 * Markdown → the app's rich text (lib/mcp/markdown-tiptap.ts). Every
 * `@email` outside code must be a member of the org, and every `@agent:<id>` a
 * coworker agent there: a name alone never mentions one. It becomes the app's
 * mention node, so the existing notification fan-out (createTask /
 * updateTask / createCommentForAuth) fires exactly as for a mention typed
 * in the app (D16). Null for blank text. The mentions are marked as not typed
 * (lib/mention-marks.ts), except those `stored`, the text this replaces, has.
 */
export async function markdownToRichText(resolver: RefResolver, markdown: string, stored?: unknown): Promise<TiptapDoc | null> {
  if (markdown.length > MARKDOWN_MAX_LENGTH) {
    throw new ConvexError(`Text is ${markdown.length} characters; at most ${MARKDOWN_MAX_LENGTH} are accepted.`);
  }
  try {
    const mentions = new Map<string, MentionTarget>();
    for (const handle of markdownMentions(markdown)) {
      const agentId = handle.startsWith("agent:") ? handle.slice("agent:".length) : null;
      const resolved = await resolver.resolve(agentId ?? handle, "member");
      const user = resolved.ok && resolved.resolved.type === "member" ? resolved.resolved.user : null;
      if (agentId !== null && !user?.isAgent) {
        throw new ConvexError(
          `@${handle} is not an agent of this workspace. fetch("workspace") lists agents with their ref; for an ending right after it write @<agent:id>ending, or \\@ to keep the text as written.`,
        );
      }
      if (!user) {
        throw new ConvexError(
          `@${handle} is not a member of this workspace. Mention members by the email listed in fetch("workspace"); for an ending right after it write @<email>ending, or \\@ to keep the text as written. Admins can invite them with invite_members.`,
        );
      }
      mentions.set(handle, { id: user._id, label: user.name });
    }
    const doc = markdownToTiptap(markdown, {
      ...richTextOptions(),
      mention: (handle) => mentions.get(handle) ?? null,
    });
    return isEmptyTiptapDoc(doc) ? null : markMentions(doc, stored);
  } catch (error) {
    if (error instanceof MarkdownTooDeepError) throw new ConvexError(error.message);
    throw error;
  }
}
