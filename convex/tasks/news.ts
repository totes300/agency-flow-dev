import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { personIdOf, type AuthContext } from "../lib/auth";
import { firstName } from "../../lib/format";
import { taskNews, type NewsSource, type TaskNews } from "../../lib/task-news";
import { extractPlainText } from "../../lib/tiptap-utils";
import { truncatePreview } from "../lib/notificationEvents";
import type { ActivityEvent } from "./model";
import type { PerUserRowState } from "./read";
import { getUserState, lightsUnseen } from "./userState";

/**
 * The news of the listed tasks (docs/prd-my-tasks-journal.md §2.8): what others
 * did on them, and what my own agents did, since I last opened them. Read
 * from the activity log; the words are `lib/task-news.ts`.
 *
 * Only tasks with unread comments or unseen changes are looked at, and only
 * what lights those two counts, so a title edit or logged time is no news.
 * Opening the task (`markViewed`, MCP `mark_read`) clears it.
 */

/** Activity rows looked through per task, newest first, in one index range: most of them may be no news. */
export const NEWS_SCAN_CAP = 100;
/**
 * News counted per task; with more it says "20+". Every comment among them is
 * one more read, so a long list of busy tasks has to fit in one Convex call
 * (4,096 index ranges; pinned in mcpToday.test.ts).
 */
export const NEWS_EVENT_CAP = 20;
/** Characters of a comment shown in the news. */
export const NEWS_COMMENT_MAX = 200;

type Ctx = QueryCtx | MutationCtx;

/** Whether an event is news to `me`: a comment by somebody else, or what lights the unseen dot. */
function isNews(row: Doc<"activityLog">, me: Id<"users">): boolean {
  const mine = row.userId === me;
  if (row.type === "comment_added") return !mine;
  return lightsUnseen(row.type, row.via !== undefined) && (!mine || row.via !== undefined);
}

/**
 * The newest rows since I last opened the task. One I never opened starts
 * when it became mine: what happened before is its history, not news.
 */
async function rowsSince(ctx: Ctx, state: Doc<"taskUserState">): Promise<Doc<"activityLog">[]> {
  let from = state.lastViewedAt + 1;
  if (state.lastViewedAt === 0) {
    const edge = await ctx.db
      .query("taskAssignees")
      .withIndex("by_taskId_userId", (q) => q.eq("taskId", state.taskId).eq("userId", state.userId))
      .first();
    from = edge?.assignedAt ?? 0;
  }
  return await ctx.db
    .query("activityLog")
    .withIndex("by_task", (q) => q.eq("taskId", state.taskId).gte("createdAt", from))
    .order("desc")
    .take(NEWS_SCAN_CAP);
}

/** News per task; a task without any, or a muted one, is not in the result. */
export async function loadNews(
  ctx: Ctx,
  auth: AuthContext,
  perUser: Readonly<Record<Id<"tasks">, PerUserRowState>>,
): Promise<Record<Id<"tasks">, TaskNews>> {
  const me = personIdOf(auth);
  const users = new Map<Id<"users">, Doc<"users"> | null>();
  const nameOf = async (id: Id<"users">): Promise<string> => {
    if (!users.has(id)) users.set(id, await ctx.db.get(id));
    const user = users.get(id);
    if (!user) return "Someone";
    return user.isAgent ? user.name : firstName(user.name);
  };

  const out: Record<Id<"tasks">, TaskNews> = {};
  for (const [id, row] of Object.entries(perUser)) {
    if (row.unreadComments === 0 && !row.hasUnseenChanges) continue;
    const taskId = id as Id<"tasks">;
    const state = await getUserState(ctx, taskId, me);
    if (!state || state.muted) continue;
    /** Newest first, one past the cap, which tells whether there is more. */
    const events: NewsSource[] = [];
    for (const log of (await rowsSince(ctx, state)).filter((r) => isNews(r, me))) {
      if (events.length > NEWS_EVENT_CAP) break;
      let comment: string | undefined;
      if (log.type === "comment_added") {
        const doc = await ctx.db.get(log.metadata.commentId);
        if (!doc) continue; // deleted since
        comment = truncatePreview(extractPlainText(doc.content).trim(), NEWS_COMMENT_MAX);
      }
      events.push({
        id: log._id,
        at: log.createdAt,
        event: { type: log.type, metadata: log.metadata } as ActivityEvent,
        // My own change is news only when an app of mine made it: then the app did it.
        actor:
          log.userId === me && log.via
            ? { key: `via:${log.via.clientId}`, name: log.via.clientName }
            : { key: log.userId, name: await nameOf(log.userId) },
        aboutMe: (log.type === "assignee_added" || log.type === "assignee_removed") && log.metadata.userId === me,
        comment,
      });
    }
    const news = taskNews(events.slice(0, NEWS_EVENT_CAP).reverse(), events.length > NEWS_EVENT_CAP);
    if (news) out[taskId] = news;
  }
  return out;
}
