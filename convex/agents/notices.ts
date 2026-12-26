import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { safeParseDoc, truncatePreview } from "../lib/notificationEvents";
import { searchableText } from "../lib/searchText";
import { createNotifications } from "../notifications";
import { personCanOpen } from "./delivery";
import { isFailed } from "./runViews";

/**
 * What a run puts in the Inbox of whoever asked (docs/prd-agent-coworkers.md
 * §3): it asks, it finished, or it did not respond. Called from `move` in
 * runs.ts, where every change of a state goes through.
 *
 * - One thing gives one row. When the comment that asks, or that holds the
 *   result, told this person already, that row becomes the row of the run.
 * - `coworkerRuns.noticeId` is the row that says how the run stands. Every
 *   change settles it: it is read then, so it stops asking for attention.
 */

type Ctx = QueryCtx | MutationCtx;
type Run = Doc<"coworkerRuns">;
type CommentRef = { commentId?: Id<"comments"> | null; docCommentId?: Id<"docComments"> | null };
type Found = { ref: { commentId: Id<"comments"> } | { docCommentId: Id<"docComments">; docThreadId: Id<"docThreads"> }; preview: string; at: number; made: number };

/** The notifications of a task, or of a person in a thread, looked through for the one about a comment: the first ones made with or after it. */
const ROWS_READ = 200;

const isAgentType = (type: Doc<"notifications">["type"]) => type === "agent_question" || type === "agent_done" || type === "agent_failed";

/** Why a run failed, under "did not respond". The app never claims that nothing was done when it cannot know. */
function failureText(run: Run): string {
  if (run.paused) return "It is paused, so nothing was done.";
  if (run.startedAt !== undefined) return "It started, then stopped responding. What it wrote so far stays.";
  return run.kind === "question" ? "Your question was not answered." : "We could not confirm whether the work started.";
}

/** The first words of a comment, without the name of whoever asked in front, which `update_run` puts there: they are who reads it. */
function wordsOf(content: unknown, asker: Id<"users">): string {
  const doc = content as { content?: { content?: { type: string; attrs?: { id?: string } }[] }[] } | null;
  const [first, ...rest] = doc?.content ?? [];
  const named = first?.content?.[0]?.type === "mention" && first.content[0].attrs?.id === asker;
  return truncatePreview(searchableText(named ? { ...doc, content: [{ ...first, content: first.content!.slice(1) }, ...rest] } : content).trim());
}

/** A comment that still stands, with its first words. */
async function findComment(ctx: Ctx, run: Run, { commentId, docCommentId }: CommentRef): Promise<Found | null> {
  if (commentId) {
    const comment = await ctx.db.get(commentId);
    return comment && { ref: { commentId }, preview: wordsOf(comment.content, run.askedBy), at: comment.createdAt, made: comment._creationTime };
  }
  const comment = docCommentId ? await ctx.db.get(docCommentId) : null;
  if (!comment || comment.deletedAt !== undefined) return null;
  return { ref: { docCommentId: comment._id, docThreadId: comment.threadId }, preview: wordsOf(safeParseDoc(comment.content), run.askedBy), at: comment.createdAt, made: comment._creationTime };
}

const answerOf = (run: Run): CommentRef => ({ commentId: run.answerCommentId, docCommentId: run.answerDocCommentId });

export type Need = {
  /** The question, why it failed, or the first words of the result. */
  detail: string;
  /** Since when it waits. */
  since: number;
  /** Where to answer or look: the question, the thread it was asked in, or the closing comment. */
  commentId: Id<"comments"> | null;
  docCommentId: Id<"docComments"> | null;
};

/** For "Needs me": what a run that asks, failed, or is ready for review says. */
export async function needOf(ctx: Ctx, runId: Id<"coworkerRuns">): Promise<Need> {
  const run = (await ctx.db.get(runId))!;
  const failed = isFailed(run);
  const done = run.state === "done";
  const comment = failed ? await whereAsked(ctx, run) : await findComment(ctx, run, done ? answerOf(run) : { commentId: run.questionCommentId, docCommentId: run.questionDocCommentId });
  return {
    detail: failed ? failureText(run) : (comment?.preview ?? (done ? run.link?.title : undefined) ?? ""),
    since: (failed || done ? run.endedAt : comment?.at) ?? run.createdAt,
    commentId: null,
    docCommentId: null,
    ...(comment && ("commentId" in comment.ref ? comment.ref : { docCommentId: comment.ref.docCommentId })),
  };
}

/** Whoever asked. When an agent did, the person it works for; `byAgent` says so. */
export async function recipientOf(ctx: MutationCtx, run: Run): Promise<{ userId: Id<"users">; byAgent: boolean } | null> {
  const asker = await ctx.db.get(run.askedBy);
  if (!asker) return null;
  if (!asker.isAgent) return { userId: asker._id, byAgent: false };
  const agent = await ctx.db.query("coworkers").withIndex("by_userId", (q) => q.eq("userId", asker._id)).first();
  return agent && { userId: agent.worksFor, byAgent: true };
}

/** The row that already told this person about the comment. It was made with the comment, so what came later does not hide it. */
async function rowAbout(ctx: MutationCtx, run: Run, userId: Id<"users">, { ref, made }: Pick<Found, "ref" | "made">): Promise<Doc<"notifications"> | undefined> {
  const rows =
    "commentId" in ref
      ? await ctx.db.query("notifications").withIndex("by_task", (q) => q.eq("taskId", run.taskId).gte("_creationTime", made)).take(ROWS_READ)
      : await ctx.db
          .query("notifications")
          .withIndex("by_docThreadId_recipientId", (q) => q.eq("docThreadId", ref.docThreadId).eq("recipientId", userId).gte("_creationTime", made))
          .take(ROWS_READ);
  return rows.find((row) => row.recipientId === userId && ("commentId" in ref ? row.commentId === ref.commentId : row.docCommentId === ref.docCommentId));
}

/** New again, at the top. */
const fresh = () => {
  const now = Date.now();
  return { inboxState: "unread" as const, readAt: undefined, archivedAt: undefined, snoozedUntil: undefined, createdAt: now, updatedAt: now };
};

/** What the row of a run said is over. */
export async function settleNotice(ctx: MutationCtx, runId: Id<"coworkerRuns">): Promise<void> {
  const noticeId = (await ctx.db.get(runId))?.noticeId;
  if (!noticeId) return;
  await ctx.db.patch(runId, { noticeId: undefined });
  const row = await ctx.db.get(noticeId);
  if (row?.inboxState !== "unread" && row?.inboxState !== "snoozed") return;
  const now = Date.now();
  await ctx.db.patch(noticeId, { inboxState: "read", readAt: now, snoozedUntil: undefined, updatedAt: now });
}

/** The run is in another state now: its last row is settled, and whoever asked is told what they need to know. */
export async function runMoved(ctx: MutationCtx, run: Run): Promise<void> {
  await settleNotice(ctx, run._id);
  if (run.reviewFor) await ctx.db.patch(run._id, { reviewFor: undefined });
  if (run.state !== "asking" && run.state !== "done" && !isFailed(run)) return;
  // Who started their own agent sees there what it did.
  if (run.state === "done" && !run.agentId) return;
  const to = await recipientOf(ctx, run);
  if (!to) return;

  if (run.state === "asking") {
    await tell(ctx, run, to.userId, "agent_question", await findComment(ctx, run, { commentId: run.questionCommentId, docCommentId: run.questionDocCommentId }));
  } else if (run.state === "done") {
    const answer = await findComment(ctx, run, answerOf(run));
    if (run.kind === "assignment" || !answer) {
      if (run.kind === "assignment" || !to.byAgent) await tell(ctx, run, to.userId, "agent_done", answer, answer?.preview ?? run.link?.title);
    } else if (!to.byAgent) {
      await tellAnswer(ctx, run, to.userId, answer);
    }
  } else {
    await tell(ctx, run, to.userId, "agent_failed", await whereAsked(ctx, run), failureText(run));
  }
}

/** The thread a failed question is in: its first comment that still stands. */
async function whereAsked(ctx: Ctx, run: Run): Promise<Found | null> {
  if (run.kind !== "question") return null;
  const threadId = run.docThreadId;
  if (!threadId) return await findComment(ctx, run, { commentId: run.threadCommentId });
  const first = await ctx.db
    .query("docComments")
    .withIndex("by_threadId", (q) => q.eq("threadId", threadId))
    .filter((q) => q.eq(q.field("deletedAt"), undefined))
    .first();
  return first && (await findComment(ctx, run, { docCommentId: first._id }));
}

/** Whether this person can open what the run is about now, and the comment. Asked before every row that carries words, new or changed. */
const mayRead = async (ctx: MutationCtx, run: Run, userId: Id<"users">, comment: Found | null) =>
  await personCanOpen(ctx, run.orgId, userId, {
    taskId: run.taskId,
    docId: run.docId,
    ...(comment && ("commentId" in comment.ref ? comment.ref : { docCommentId: comment.ref.docCommentId })),
  });

async function tell(
  ctx: MutationCtx,
  run: Run,
  userId: Id<"users">,
  type: "agent_question" | "agent_done" | "agent_failed",
  comment: Found | null,
  previewText = comment?.preview ?? "",
): Promise<void> {
  if (!(await mayRead(ctx, run, userId, comment))) return;
  const place = { taskId: run.taskId, docId: run.docId, ...(run.docThreadId ? { docThreadId: run.docThreadId } : {}), ...comment?.ref };
  // A failure is no news about the comment it was asked in.
  const told = comment && type !== "agent_failed" ? await rowAbout(ctx, run, userId, comment) : undefined;
  const set = { type, runId: run._id, actorId: run.userId, previewText, ...fresh() };
  if (told) await ctx.db.patch(told._id, set);
  const noticeId = told?._id ?? (await ctx.db.insert("notifications", { orgId: run.orgId, recipientId: userId, ...place, ...set }));
  await ctx.db.patch(run._id, { noticeId });
}

/** An answer is a comment, and tells like one. Whoever asked in a text is not in its thread yet, so they are told here. */
async function tellAnswer(ctx: MutationCtx, run: Run, userId: Id<"users">, { ref, made, preview: previewText }: Found): Promise<void> {
  if (await rowAbout(ctx, run, userId, { ref, made })) return;
  const about = { orgId: run.orgId, actorId: run.userId };
  if ("commentId" in ref) {
    const task = run.taskId ? await ctx.db.get(run.taskId) : null;
    if (task) await createNotifications(ctx, { ...about, task, events: [{ recipientId: userId, type: "comment", commentId: ref.commentId, previewText }] });
  } else {
    const doc = run.docId ? await ctx.db.get(run.docId) : null;
    if (doc) await createNotifications(ctx, { ...about, page: { doc, threadId: ref.docThreadId, commentId: ref.docCommentId }, events: [{ recipientId: userId, type: "comment", previewText }] });
  }
}

/** The closing comment came after `done`: it goes into the row that said so, instead of beside it. Who lost access since keeps the row as it was. */
export async function lateAnswer(ctx: MutationCtx, run: Run): Promise<void> {
  const notice = run.noticeId ? await ctx.db.get(run.noticeId) : null;
  const answer = notice && (await findComment(ctx, run, answerOf(run)));
  if (!notice || !answer || notice.type !== "agent_done" || !(await mayRead(ctx, run, notice.recipientId, answer))) return;
  const told = await rowAbout(ctx, run, notice.recipientId, answer);
  if (told && told._id !== notice._id && !isAgentType(told.type)) await ctx.db.delete(told._id);
  await ctx.db.patch(notice._id, { ...answer.ref, previewText: answer.preview, ...fresh() });
}
