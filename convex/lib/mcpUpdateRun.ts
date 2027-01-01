import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { addToResult, asking, begin, done, isAdminReview, isRunOf, LATE_SIGN_MS, newerOf, runsOn, working, type Run, type RunItem } from "../agents/runs";
import { isFailed, isOpen } from "../agents/runViews";
import { heard, personCanOpen } from "../agents/delivery";
import type { WakeResult } from "../agents/wake";
import { postComment } from "../comments";
import { loadDoc, loadDocForWrite } from "../docs/access";
import { replyToThread, startThread } from "../docs/comments";
import { loadTaskForRead, loadTaskForWrite } from "../tasks/access";
import { isClosedCategory } from "../tasks/model";
import { plainLine } from "../../lib/plain-line";
import { extractMentionIds } from "../../lib/tiptap-utils";
import { RUN_LINK_TITLE_MAX, RUN_LINK_URL_MAX, RUN_OPTIONS_MAX, RUN_OPTION_MAX, RUN_STEPS_MAX, RUN_STEP_MAX } from "../../lib/mcp/limits";
import type { TiptapDoc } from "../../lib/mcp/markdown-tiptap";
import { personIdOf, type McpAuthContext } from "./mcpAuth";
import { docTitle } from "./mcpDocs";
import { createRefResolver, type RefResolver } from "./mcpRefs";
import type { UpdateRunResult } from "./mcpWriteResults";
import { markdownToRichText, notWoken } from "./mcpWrites";

/**
 * MCP `update_run`: an agent says where its work stands. A coworker names the
 * run its wake-up event carried; a person's own agent, which nothing wakes,
 * names the task or page and gets a run. What a run may do is in agents/runs.ts.
 */

export type UpdateRunInput = {
  run?: string;
  task?: string;
  steps?: string[];
  /** From 1. */
  current?: number;
  question?: string;
  options?: string[];
  done?: boolean;
  link?: { url: string; title?: string };
};

const REPLACED = "This run was closed: a newer one took its place. Stop working on this one; the newer event has the run to use.";
const NOT_YOURS = "Run not found. Use the run id of the event that woke you, or pass task to report on a task or page.";
const notAssigned = (ref: string) => `You are not assigned to ${ref}. ${NOT_YOURS}`;

const inAdminReview = async (ctx: MutationCtx, task: Doc<"tasks">) => isAdminReview((await ctx.db.get(task.statusId))?.name ?? "");

/** One line of at most `max` characters, or an error. */
function line(value: string, max: number, what: string): string {
  const text = plainLine(value);
  if (text.length === 0) throw new ConvexError(`${what} is empty.`);
  if (text.length > max) throw new ConvexError(`${what} is ${text.length} characters; at most ${max} are accepted.`);
  return text;
}

/** People click it, so only a web address. */
function checkedLink(link: NonNullable<UpdateRunInput["link"]>): NonNullable<Run["link"]> {
  const bad = new ConvexError("link.url must be a full http(s) address.");
  if (link.url.length > RUN_LINK_URL_MAX) throw bad;
  let url: URL;
  try {
    url = new URL(link.url);
  } catch {
    throw bad;
  }
  // Written out in full, accents and foreign letters make it longer.
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || url.href.length > RUN_LINK_URL_MAX) throw bad;
  return { url: url.href, ...(link.title && plainLine(link.title) ? { title: line(link.title, RUN_LINK_TITLE_MAX, "link.title") } : {}) };
}

function checked(input: UpdateRunInput) {
  if ((input.run === undefined) === (input.task === undefined)) throw new ConvexError("Pass run (from the event that woke you) or task (a task or page), one of them.");
  if (input.done && input.question !== undefined) throw new ConvexError("A run that asks is not done. Send question or done, not both.");
  if (input.options !== undefined && input.question === undefined) throw new ConvexError("options are answers to a question: send them with question.");
  if ((input.options?.length ?? 0) > RUN_OPTIONS_MAX) throw new ConvexError(`At most ${RUN_OPTIONS_MAX} options.`);
  if ((input.steps?.length ?? 0) > RUN_STEPS_MAX) throw new ConvexError(`At most ${RUN_STEPS_MAX} steps. Keep the list short.`);
  return {
    steps: input.steps?.map((step, i) => line(step, RUN_STEP_MAX, `Step ${i + 1}`)),
    // Two buttons with one text would be one answer.
    options: input.options && [...new Set(input.options.map((option, i) => line(option, RUN_OPTION_MAX, `Option ${i + 1}`)))],
    link: input.link && checkedLink(input.link),
  };
}

/** The steps as they are now. A new list without `current` keeps the place, as far as it reaches. */
function progress(run: Run, steps: string[] | undefined, current: number | undefined): Partial<Run> {
  if (steps === undefined && current === undefined) return {};
  const list = steps ?? run.steps;
  if (current !== undefined && (!Number.isInteger(current) || current < 1 || current > list.length)) {
    throw new ConvexError(list.length === 0 ? "Send steps before current." : `current is a step number from 1 to ${list.length}.`);
  }
  return { steps: list, currentStep: current !== undefined ? current - 1 : Math.min(run.currentStep, Math.max(0, list.length - 1)) };
}

/**
 * The caller's run on a task or page, or a new one. A coworker only gets one for
 * a task it is assigned to: everything else starts with an event that has its run.
 */
async function runOn(ctx: MutationCtx, auth: McpAuthContext, resolver: RefResolver, ref: string, input: UpdateRunInput): Promise<Run> {
  const resolved = await resolver.require(ref, ["task", "doc"]);
  const task = resolved.type === "task" ? resolved.access.task : null;
  const item: RunItem = task ? { taskId: task._id } : { docId: (resolved as { doc: Doc<"docs"> }).doc._id };
  const runs = (await runsOn(ctx, item)).filter((run) => run.kind === "assignment" && isRunOf(auth, run));
  const latest = runs[0];
  if (latest) {
    const late = isFailed(latest) && Date.now() - (latest.endedAt ?? 0) < LATE_SIGN_MS;
    // An own agent's run stops when a person closes the task: opened again, its person can start anew. A coworker is assigned again.
    const closed = task !== null && isClosedCategory(task.statusCategory);
    const stopped = latest.state === "stopped" && auth.agent !== undefined;
    const onlyLink = input.link !== undefined && input.steps === undefined && input.current === undefined && input.question === undefined;
    // `done` twice is the same work, and so are a link for its result and more about a task that waits in Admin review.
    const same = latest.state === "done" && (input.done || onlyLink || (task !== null && (await inAdminReview(ctx, task))));
    if (isOpen(latest) || closed || stopped || late || same) return latest;
  }
  if (auth.agent && !task?.assigneeIds.includes(auth.userId)) {
    throw new ConvexError(notAssigned(ref));
  }
  const by = auth.agent ? { agentId: auth.agent.id } : { via: auth.via };
  return await begin(ctx, runs.filter(isFailed), { orgId: auth.orgId, userId: auth.userId, ...by, askedBy: personIdOf(auth), kind: "assignment", item }, "waking");
}

/** The question names who asked for the work, so that it reaches them. */
async function addressed(ctx: MutationCtx, auth: McpAuthContext, run: Run, content: TiptapDoc): Promise<TiptapDoc> {
  const asker = run.askedBy === auth.userId || extractMentionIds(content).includes(run.askedBy) ? null : await ctx.db.get(run.askedBy);
  const item = { taskId: run.taskId, docId: run.docId };
  if (!asker || (!asker.isAgent && !(await personCanOpen(ctx, auth.orgId, asker._id, item)))) return content;
  const mention = { type: "mention", attrs: { id: asker._id, label: asker.name, quiet: true } };
  const [first, ...rest] = content.content;
  return first.type === "paragraph"
    ? { ...content, content: [{ ...first, content: [mention, { type: "text", text: " " }, ...(first.content ?? [])] }, ...rest] }
    : { ...content, content: [{ type: "paragraph", content: [mention] }, first, ...rest] };
}

type Asked = { set: Partial<Run>; commentId: Id<"comments"> | Id<"docComments">; wakes: WakeResult };

/** Writes the question as a normal comment: in the run's own thread, or in a new one. */
async function ask(ctx: MutationCtx, auth: McpAuthContext, run: Run, content: TiptapDoc): Promise<Asked> {
  if (run.taskId) {
    const access = await loadTaskForWrite(ctx, run.taskId, auth);
    const parentCommentId = run.threadCommentId && (await ctx.db.get(run.threadCommentId)) ? run.threadCommentId : undefined;
    const { commentId, wakes } = await postComment(ctx, access, { content, parentCommentId });
    const thread = run.kind === "question" && !parentCommentId ? { threadCommentId: commentId } : {};
    return { set: { questionCommentId: commentId, ...thread }, commentId, wakes };
  }
  const thread = run.docThreadId ? await ctx.db.get(run.docThreadId) : null;
  if (thread && thread.state !== "deleted") {
    const { commentId, wakes } = await replyToThread(ctx, auth, thread._id, { content });
    return { set: { questionDocCommentId: commentId }, commentId, wakes };
  }
  const { commentId, threadId, wakes } = await startThread(ctx, auth, run.docId!, { content });
  return { set: { questionDocCommentId: commentId, docThreadId: threadId }, commentId, wakes };
}

/**
 * A result recorded before somebody stopped the run, or tried it again, would
 * tell a retry to go on. As on a first call, one that was stopped says only
 * that, and any other needs the caller's access to what it is on.
 */
export async function replayed(ctx: MutationCtx, auth: McpAuthContext, result: UpdateRunResult): Promise<UpdateRunResult> {
  const run = await ctx.db.get(result.run);
  if (run?.replacedBy) throw new ConvexError(REPLACED);
  if (run?.state === "stopped") return { tool: result.tool, run: result.run, state: "stopped" };
  if (run?.docId) await loadDoc(ctx, auth, run.docId);
  if (run?.taskId) await loadTaskForRead(ctx, run.taskId, auth);
  return result;
}

/**
 * Whether the run goes on with this. One that is done opens again for a question
 * or steps, and one that failed comes back, but not on a closed task; steps alone
 * do not open an assignment that waits in Admin review. False: only its steps and
 * link are saved, and it stays as it is.
 */
async function goesOn(ctx: MutationCtx, auth: McpAuthContext, run: Run, task: Doc<"tasks"> | null, input: UpdateRunInput): Promise<boolean> {
  if (isOpen(run)) return true;
  const more = input.question !== undefined || input.steps !== undefined || input.current !== undefined;
  // A failed one too: when the task was closed first, taking the agent off found nothing to stop.
  const opens = run.state !== "done" || (more && !input.done);
  if (opens && run.kind === "assignment" && task && auth.agent && !task.assigneeIds.includes(auth.userId)) {
    throw new ConvexError(notAssigned(task.identifier));
  }
  if (input.done) return run.state !== "done";
  if (task && isClosedCategory(task.statusCategory)) {
    if (input.question !== undefined) throw new ConvexError(`${task.identifier} is closed, so nobody would see the question here. Ask in a comment, or have the task opened again.`);
    return false;
  }
  if (run.state !== "done") return true;
  if (!more || (input.question === undefined && run.kind === "assignment" && task && (await inAdminReview(ctx, task)))) return false;
  // Its thread was deleted: a run that went on there would show nowhere. A question starts a new thread.
  if (input.question === undefined && run.docThreadId && ((await ctx.db.get(run.docThreadId))?.state ?? "deleted") === "deleted") return false;
  const newer = await newerOf(ctx, run);
  if (newer) throw new ConvexError(`This run is done, and a newer one is about the same work: use run ${newer._id}.`);
  return true;
}

export async function updateRun(ctx: MutationCtx, auth: McpAuthContext, input: UpdateRunInput): Promise<UpdateRunResult> {
  const { steps, options, link } = checked(input);
  const resolver = createRefResolver(ctx, auth);
  let run: Run;
  if (input.task !== undefined) {
    run = await runOn(ctx, auth, resolver, input.task, input);
  } else {
    const runId = ctx.db.normalizeId("coworkerRuns", input.run!);
    const found = runId ? await ctx.db.get(runId) : null;
    if (!found || found.orgId !== auth.orgId || !isRunOf(auth, found)) throw new ConvexError(NOT_YOURS);
    run = found;
  }
  if (run.replacedBy) throw new ConvexError(REPLACED);
  if (run.state === "stopped") return { tool: "update_run", run: run._id, state: "stopped" };

  // Access may be gone since it was asked.
  const doc = run.docId ? await loadDocForWrite(ctx, auth, run.docId) : null;
  const before = run.taskId ? (await loadTaskForWrite(ctx, run.taskId, auth)).task : null;
  await heard(ctx, run, "all");

  let asked: Asked | null = null;
  const on = await goesOn(ctx, auth, run, before, input);
  const set: Partial<Run> = { ...progress(run, steps, input.current), ...(link ? { link } : {}) };
  if (!on) {
    if (Object.keys(set).length > 0) run = await addToResult(ctx, run, set);
  } else {
    // What it wrote before it went on is not its answer any more.
    if (run.state === "done") Object.assign(set, { answerCommentId: undefined, answerDocCommentId: undefined });
    if (input.question !== undefined) {
      const content = await markdownToRichText(resolver, input.question);
      if (!content) throw new ConvexError("question is empty. Write it in markdown.");
      asked = await ask(ctx, auth, run, await addressed(ctx, auth, run, content));
      run = await asking(ctx, auth, run, { ...set, ...asked.set, options });
    } else if (input.done) {
      run = await done(ctx, auth, run, set);
    } else if (run.state !== "asking" || Object.keys(set).length > 0) {
      // Nothing but the run is a question back: is it still wanted?
      run = await working(ctx, auth, run, set);
    }
  }

  const task = run.taskId ? await ctx.db.get(run.taskId) : null;
  const status = task ? await ctx.db.get(task.statusId) : null;
  return {
    tool: "update_run",
    run: run._id,
    state: run.state === "waking" ? "working" : run.state,
    ...(task ? { on: task.identifier } : doc ? { on: docTitle(doc), docId: doc._id } : {}),
    ...(status ? { status: status.name } : {}),
    ...(asked ? { commentId: asked.commentId, ...notWoken(asked.wakes) } : {}),
  };
}
