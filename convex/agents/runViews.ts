import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { AuthContext } from "../lib/auth";
import { docReader, historyFrom } from "../docs/access";
import { threadRule } from "../docs/threads";
import { loadTaskForReadOrNull } from "../tasks/access";

/**
 * Runs as people see them (docs/agents-build.md, Runs). `runReader` is the one
 * check of who may see a run: whoever can open its task or page, and the thread
 * it is about; one asked in the text of a page that was private or locked then
 * only for who could see the page (`historyFrom`), and for who asked. A run whose task is gone shows nowhere, nor one that ended whose
 * thread is gone; while it goes on it shows on its task, so it can be stopped.
 */

type Ctx = QueryCtx | MutationCtx;
type Run = Doc<"coworkerRuns">;

export const isOpen = (run: { state: Run["state"] }) => run.state === "waking" || run.state === "working" || run.state === "asking";
export const isFailed = (run: { state: Run["state"] }) => run.state === "not_reached" || run.state === "stopped_responding";

/** How long a failure is shown that nobody has a button for, or that nobody waits for any more. */
const OWN_FAILED_MS = 24 * 60 * 60_000;
const QUESTION_FAILED_MS = 7 * 24 * 60 * 60_000;

/** A failure too old to ask for attention: it stays on its task or page, but leaves the lists. A failed assignment stays until somebody acts. */
export function isStale(run: Run, now: number): boolean {
  if (!isFailed(run)) return false;
  const limit = !run.agentId ? OWN_FAILED_MS : run.kind === "question" ? QUESTION_FAILED_MS : Infinity;
  return now - (run.endedAt ?? 0) >= limit;
}

export type RunView = {
  id: Id<"coworkerRuns">;
  kind: Run["kind"];
  state: Run["state"];
  /** With `not_reached`: it was paused, so nothing was done. */
  paused: boolean;
  /** Who works: the coworker, or (`agentId` null) a person's own agent, shown as "Claude is working for Csaba". */
  agent: { agentId: Id<"coworkers"> | null; userId: Id<"users">; name: string; imageUrl: string | null; via: string | null };
  askedBy: { userId: Id<"users">; name: string };
  item: { type: "task"; id: Id<"tasks">; ref: string; title: string } | { type: "page"; id: Id<"docs">; title: string };
  /** The thread a question run is in: its first comment, or the page's thread. Null for an assignment and for a question in a text. */
  thread: { commentId: Id<"comments"> | null; docThreadId: Id<"docThreads"> | null };
  steps: string[];
  /** Index in `steps`; its length when all are done. */
  currentStep: number;
  /** While `asking`: the comment that asks and the answers to click. An answer is a reply to that comment. */
  question: { commentId: Id<"comments"> | null; docCommentId: Id<"docComments"> | null; options: string[] } | null;
  /** The comment a finished run folds under. */
  answer: { commentId: Id<"comments"> | null; docCommentId: Id<"docComments"> | null } | null;
  link: { url: string; title: string | null } | null;
  stoppedBy: { userId: Id<"users">; name: string } | null;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  /** Of the time since `startedAt`: waiting for people, or over before it went on. Not work, so no clock counts it. */
  idleMs: number;
  canStop: boolean;
  canRetry: boolean;
  /** It asks or failed, and the caller asked for it or is on its task. */
  needsMe: boolean;
};

type Opened = { task: Doc<"tasks"> } | { doc: Doc<"docs"> };

function memo<K, V>(load: (key: K) => Promise<V>): (key: K) => Promise<V> {
  const known = new Map<K, Promise<V>>();
  return (key) => {
    let value = known.get(key);
    if (!value) known.set(key, (value = load(key)));
    return value;
  };
}

/** Answers for one caller; each task, page and person is loaded once. */
export function runReader(ctx: Ctx, auth: AuthContext) {
  const docs = docReader(ctx, auth);
  const taskOf = memo(async (id: Id<"tasks">) => (await loadTaskForReadOrNull(ctx, id, auth))?.task ?? null);
  const pageOf = memo(async (id: Id<"docs">) => {
    const doc = await ctx.db.get(id);
    return doc && (await docs.canRead(doc)) ? { doc, sees: threadRule(ctx, doc) } : null;
  });
  const userOf = memo((id: Id<"users">) => ctx.db.get(id));
  const coworkerOf = memo((id: Id<"coworkers">) => ctx.db.get(id));
  const nameOf = async (id: Id<"users">) => (await userOf(id))?.name ?? "Former member";

  /** Stop and Try again are for who can edit (docs/prd-agent-coworkers.md §3.6). Whoever opens a task may write on it, archived or not; a page only while it is not archived (docs/access.ts). */
  const editable = (opened: Opened) => "task" in opened || opened.doc.archivedAt === undefined;

  /** What the run is about, when the caller may see it. */
  async function open(run: Run): Promise<Opened | null> {
    if (run.orgId !== auth.orgId) return null;
    if (run.taskId) {
      const task = await taskOf(run.taskId);
      if (!task) return null;
      const root = run.threadCommentId ? await ctx.db.get(run.threadCommentId) : null;
      return run.threadCommentId && !root && !run.active ? null : { task };
    }
    const page = run.docId ? await pageOf(run.docId) : null;
    if (!page) return null;
    if (run.docThreadId) {
      const thread = await ctx.db.get(run.docThreadId);
      if (!thread || thread.docId !== page.doc._id || !(await page.sees(auth, thread))) return null;
    } else if (run.createdAt < historyFrom(page.doc, auth) && run.askedBy !== auth.userId && run.userId !== auth.userId) {
      return null;
    }
    return { doc: page.doc };
  }

  /** Whether the caller waits for this run: they asked, their agent asked, or they are on the assigned task. */
  async function isMine(run: Run, opened: Opened): Promise<boolean> {
    if (run.askedBy === auth.userId) return true;
    if (run.kind === "assignment" && "task" in opened && opened.task.assigneeIds.includes(auth.userId)) return true;
    if (!(await userOf(run.askedBy))?.isAgent) return false;
    const asker = await ctx.db.query("coworkers").withIndex("by_userId", (q) => q.eq("userId", run.askedBy)).first();
    return asker?.worksFor === auth.userId;
  }

  async function view(run: Run): Promise<RunView | null> {
    const opened = await open(run);
    if (!opened) return null;
    const user = await userOf(run.userId);
    const coworker = run.agentId ? await coworkerOf(run.agentId) : null;
    const works = coworker !== null && coworker.removedAt === undefined;
    const failed = isFailed(run) && run.active;
    const archived = ("task" in opened ? opened.task : opened.doc).archivedAt !== undefined;
    return {
      id: run._id,
      kind: run.kind,
      state: run.state,
      paused: run.paused ?? false,
      agent: { agentId: run.agentId ?? null, userId: run.userId, name: user?.name ?? "Former member", imageUrl: user?.imageUrl ?? null, via: run.via?.clientName ?? null },
      askedBy: { userId: run.askedBy, name: await nameOf(run.askedBy) },
      item:
        "task" in opened
          ? { type: "task", id: opened.task._id, ref: opened.task.identifier, title: opened.task.title }
          : { type: "page", id: opened.doc._id, title: opened.doc.title },
      thread: { commentId: run.kind === "question" ? (run.threadCommentId ?? null) : null, docThreadId: run.kind === "question" ? (run.docThreadId ?? null) : null },
      steps: run.steps,
      currentStep: run.currentStep,
      question:
        run.state === "asking" ? { commentId: run.questionCommentId ?? null, docCommentId: run.questionDocCommentId ?? null, options: run.options ?? [] } : null,
      answer: run.answerCommentId || run.answerDocCommentId ? { commentId: run.answerCommentId ?? null, docCommentId: run.answerDocCommentId ?? null } : null,
      link: run.link ? { url: run.link.url, title: run.link.title ?? null } : null,
      stoppedBy: run.stoppedBy ? { userId: run.stoppedBy, name: await nameOf(run.stoppedBy) } : null,
      createdAt: run.createdAt,
      startedAt: run.startedAt ?? null,
      endedAt: run.endedAt ?? null,
      idleMs: run.idleMs ?? 0,
      canStop: isOpen(run) && works && editable(opened),
      canRetry: failed && works && !archived,
      needsMe: (run.state === "asking" || (failed && !isStale(run, Date.now()))) && !archived && (await isMine(run, opened)),
    };
  }

  /** The ones the caller may see, in order, at most `max`. */
  async function views(runs: readonly Run[], max = runs.length): Promise<RunView[]> {
    const seen: RunView[] = [];
    for (const run of runs) {
      if (seen.length >= max) break;
      const row = await view(run);
      if (row) seen.push(row);
    }
    return seen;
  }

  return { open, editable, views };
}
