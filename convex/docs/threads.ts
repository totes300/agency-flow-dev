import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { historyFrom, type DocSubject } from "./access";
import { bodyOf } from "./write";

export const isAboutPage = (thread: Doc<"docThreads">) => thread.quote === undefined && !thread.onImage;

/**
 * Which threads of a page someone who can open it may see: the one rule for the
 * page, links, MCP and notifications. On a page that was private or locked, a
 * thread from that time only if it was still open then and its words are still there:
 * the page opens with what it says now, not with what was settled before.
 */
export function threadRule(ctx: QueryCtx | MutationCtx, doc: Doc<"docs">) {
  let text: Promise<string> | null = null;
  return async (subject: DocSubject, thread: Doc<"docThreads">): Promise<boolean> => {
    if (thread.state === "deleted") return false;
    const from = historyFrom(doc, subject);
    if (thread.createdAt >= from) return true;
    // Settled since then: they could read it while it was open.
    if (thread.state !== "open" && (thread.resolvedAt ?? 0) < from) return false;
    if (isAboutPage(thread)) return true;
    text ??= bodyOf(ctx, doc._id).then((body) => body?.content ?? "");
    return (await text).includes(`"threadId":"${thread._id}"`);
  };
}
