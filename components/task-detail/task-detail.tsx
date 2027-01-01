"use client"

import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react"
import { flushSync } from "react-dom"
import { useConvexAuth, useMutation, useQuery } from "convex/react"
import dynamic from "next/dynamic"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { Tabs, TabsContent, TabsList, TabsScroller, TabsTrigger } from "@/components/ui/tabs"
import { TaskDetailTitle } from "@/components/tasks/task-detail-title"
import { TaskDetailTime } from "@/components/tasks/task-detail-time"
import { TaskDetailAttachments } from "@/components/tasks/task-detail-attachments"
import { ActivityFeed, type CommentCounts, type ReplyContext } from "@/components/tasks/activity-feed"
import { InlineCommentInput } from "@/components/tasks/inline-comment-input"
import { TypingIndicator } from "@/components/typing-indicator"
import { toastError } from "@/lib/toast-helpers"
import { cn } from "@/lib/utils"
import { SubtaskOf } from "@/components/task-detail/task-breadcrumb"
import { useComposing } from "@/components/task-detail/subtask-drafts"
import { TaskEmailRows } from "@/components/task-detail/task-email-rows"
import { TaskEmailsTab } from "@/components/task-detail/task-emails-tab"
import { useMailLink } from "@/components/task-detail/use-mail-link"
import { useTaskThreads } from "@/components/task-detail/use-task-threads"
import { TaskSubtasks } from "@/components/task-detail/task-subtasks"
import { ActiveRunsProvider } from "@/components/task-view/task-run-labels"
import type { TaskDetailController, TaskDetailDTO } from "@/components/task-detail/use-task-detail"
import { CountBadge } from "@/components/ui/count-badge"
import { Skeleton } from "@/components/ui/skeleton"

/** The reading width of the content; without it a wide or bottom-docked panel stretches the lines edge to edge. */
const DETAIL_COLUMN_CLASS = "w-full max-w-214"

const TiptapEditor = dynamic(
  () => import("@/components/tasks/tiptap-editor").then((mod) => ({ default: mod.TiptapEditor })),
  {
    ssr: false,
    loading: () => (
      <div className="py-3">
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="mt-2 h-5 w-1/2" />
      </div>
    ),
  },
)

export type TaskDetailBodyHandle = {
  /** Shows the Overview tab and puts the cursor in the comment field. */
  focusComment: () => void
  /** Shows the Overview tab and opens the sub-task composer, ready to type. */
  addSubtask: () => void
}

/**
 * The shared task detail body (docs/prd-tasks-refactor.md §6.2): title,
 * a sub-task's parent under it, tabs (Overview with the unread badge, Emails when
 * the reader may open some, Time, Files), the client's emails it came from, description, the sub-task section
 * (not on a sub-task: one level only), the activity feed with
 * the "N new since your last visit" divider, and the one comment input. The
 * drawer and the full page render the same body; the page centres it in a
 * reading column. The body owns its scroll container (the activity feed's
 * seen-marker and "new messages" pill observe it). In the drawer the comment
 * input is pinned under the scroll container, always in reach; on the page it
 * closes the feed.
 */
export function TaskDetailBody({
  task,
  controller,
  isAdmin,
  variant,
  onOpenTask,
  properties,
  ref,
}: {
  task: TaskDetailDTO
  controller: TaskDetailController
  isAdmin: boolean
  variant: "drawer" | "page"
  onOpenTask: (taskId: Id<"tasks">) => void
  /** The property line under the title (the panel's "Below the title" layout). */
  properties?: ReactNode
  ref?: Ref<TaskDetailBodyHandle>
}) {
  const { isAuthenticated } = useConvexAuth()
  const typingUsers = useQuery(api.typingIndicators.getTyping, isAuthenticated ? { taskId: task._id } : "skip")

  const scrollRef = useRef<HTMLDivElement>(null)
  // Tied to its task: stepping to another one must not carry the reply along.
  const [reply, setReply] = useState<{ taskId: Id<"tasks">; context: ReplyContext } | null>(null)
  const replyContext = reply?.taskId === task._id ? reply.context : null
  const setReplyContext = (context: ReplyContext | null) => setReply(context ? { taskId: task._id, context } : null)
  const [commentCounts, setCommentCounts] = useState<CommentCounts>({ total: 0, unread: 0 })

  // Reset scroll position when switching tasks
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 })
  }, [task._id])

  const handleDescriptionUpdate = useDescriptionAutosave(task._id)
  const descriptionContent = useMemo(() => {
    if (!task.description) return undefined
    try {
      return JSON.parse(task.description) as unknown
    } catch {
      return undefined
    }
  }, [task.description])

  const page = variant === "page"
  const [chosenTab, setTab] = useState("overview")
  const threads = useTaskThreads(task._id, task.emailThreads > 0)
  const hasEmails = threads ? threads.length > 0 : task.emailThreads > 0
  // Stepping from a task with emails to one without.
  const tab = chosenTab === "emails" && !hasEmails ? "overview" : chosenTab
  const linkedMail = useMailLink(task._id, () => setTab("emails"))
  const composerRef = useRef<HTMLDivElement>(null)
  const [composing, setComposing] = useComposing(task._id)
  useImperativeHandle(ref, () => ({
    focusComment: () => {
      // Synchronously: a hidden field can't take the focus, and until it has it
      // the next letters typed would run as shortcuts.
      flushSync(() => setTab("overview"))
      composerRef.current?.querySelector<HTMLElement>("[contenteditable='true']")?.focus()
    },
    addSubtask: () => {
      flushSync(() => {
        setTab("overview")
        setComposing(true)
      })
      scrollRef.current?.querySelector<HTMLElement>("[data-subtask-composer] input")?.focus()
    },
  }), [setComposing])

  const composer = (
    <>
      {typingUsers && typingUsers.length > 0 && (
        <div className="mb-0.5 pl-9">
          <TypingIndicator typingUsers={typingUsers} />
        </div>
      )}
      <InlineCommentInput
        key={task._id}
        taskId={task._id}
        replyContext={replyContext}
        onClearReply={() => setReplyContext(null)}
        pinned={!page}
        // Pinned, the feed can be scrolled away: show the comment that was just posted.
        onSent={page ? undefined : () => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })}
      />
    </>
  )

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden max-md:[--detail-gutter:1.5rem]">
      <Tabs value={tab} onValueChange={setTab} className="flex flex-1 flex-col overflow-hidden gap-0">
        <div ref={scrollRef} className="relative flex-1 overflow-y-auto overscroll-y-contain scrollbar-thin">
          <div className={cn(DETAIL_COLUMN_CLASS, page && "mx-auto")}>
            <div className={cn("px-(--detail-gutter,3rem) pb-4", page ? "pt-10" : "pt-4")}>
              <TaskDetailTitle taskId={task._id} title={task.title} />
              {task.parent ? (
                <SubtaskOf
                  parent={task.parent}
                  status={task.parent.statusId ? (controller.index?.statusById.get(task.parent.statusId) ?? null) : null}
                  onOpenTask={onOpenTask}
                />
              ) : null}
              {properties}
            </div>

            <div className="px-(--detail-gutter,3rem) pb-5">
              <TabsScroller value={tab}>
                <TabsList variant="pill" aria-label="Task sections">
                  <TabsTrigger value="overview">
                    Overview
                    <CountBadge count={commentCounts.unread} aria-label={`${commentCounts.unread} unread`} />
                  </TabsTrigger>
                  {hasEmails ? <TabsTrigger value="emails">Emails</TabsTrigger> : null}
                  <TabsTrigger value="time">Time</TabsTrigger>
                  <TabsTrigger value="files">Files</TabsTrigger>
                </TabsList>
              </TabsScroller>
            </div>

            <TabsContent value="overview" className="flex flex-col">
              <div className="px-(--detail-gutter,3rem)">
                <TaskEmailRows key={`mails-${task._id}`} taskId={task._id} projectId={task.projectId} threads={threads} count={task.emailThreads} onOpenTask={page ? undefined : onOpenTask} />
                {/* A fresh editor per task: a reused one keeps the last task's text when this one has none. */}
                <TiptapEditor
                  key={task._id}
                  content={descriptionContent}
                  onUpdate={handleDescriptionUpdate}
                  variant="document"
                  taskAssigneeIds={task.assigneeIds}
                  taskId={task._id}
                />
              </div>

              {task.parentTaskId ? null : (
                <div className="px-(--detail-gutter,3rem) pt-6">
                  <ActiveRunsProvider>
                    <TaskSubtasks
                      // Collapsing and open dialogs belong to one task.
                      key={task._id}
                      parent={task}
                      controller={controller}
                      isAdmin={isAdmin}
                      composing={composing}
                      onComposingChange={setComposing}
                      onOpen={onOpenTask}
                    />
                  </ActiveRunsProvider>
                </div>
              )}

              <div className="px-(--detail-gutter,3rem) pt-7">
                <div className="mb-4 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-ui font-semibold">Activity</span>
                    <CountBadge
                      count={commentCounts.unread || commentCounts.total}
                      tone={commentCounts.unread > 0 ? "destructive" : "neutral"}
                      aria-label={commentCounts.unread > 0 ? `${commentCounts.unread} unread comments` : `${commentCounts.total} comments`}
                    />
                  </div>
                </div>
                <ActivityFeed
                  taskId={task._id}
                  isAdmin={isAdmin}
                  scrollRef={scrollRef}
                  replyContext={replyContext}
                  onReplyContextChange={setReplyContext}
                  onCommentCounts={setCommentCounts}
                />
              </div>

              {page ? <div className="px-[calc(var(--detail-gutter,3rem)-0.75rem)] pt-6 pb-24">{composer}</div> : <div className="h-8" />}
            </TabsContent>

            {hasEmails ? (
              <TabsContent value="emails" className="px-(--detail-gutter,3rem) pb-20">
                <TaskEmailsTab key={task._id} taskId={task._id} projectId={task.projectId} threads={threads} count={task.emailThreads} linked={linkedMail} onOpenTask={page ? undefined : onOpenTask} />
              </TabsContent>
            ) : null}

            <TabsContent value="time" className="px-(--detail-gutter,3rem) pb-5">
              <TaskDetailTime taskId={task._id} isBillable={task.billable} subtaskMinutes={controller.subtaskMinutes} />
            </TabsContent>

            <TabsContent value="files" className="px-(--detail-gutter,3rem) pb-5">
              <TaskDetailAttachments taskId={task._id} />
            </TabsContent>
          </div>
        </div>
        {page ? null : (
          // Kept mounted on the other tabs, so an attachment being uploaded isn't lost.
          <div
            ref={composerRef}
            className={cn(DETAIL_COLUMN_CLASS, "shrink-0 px-[calc(var(--detail-gutter,3rem)-0.75rem)] pt-1 pb-3", tab !== "overview" && "hidden")}
          >
            <div className="min-h-11.5">{composer}</div>
          </div>
        )}
      </Tabs>
    </div>
  )
}

/** Debounced description save (1s); a pending save flushes when the task changes or the body unmounts. */
function useDescriptionAutosave(taskId: Id<"tasks">) {
  const updateDescription = useMutation(api.tasks.updateDescription)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const taskIdRef = useRef(taskId)
  const pendingSaveRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    taskIdRef.current = taskId
  }, [taskId])
  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current)
        pendingSaveRef.current?.()
      }
    }
  }, [taskId])

  return useCallback(
    (content: unknown) => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
      const doSave = () => {
        pendingSaveRef.current = null
        void updateDescription({
          id: taskIdRef.current,
          description: JSON.stringify(content),
        }).catch((err: unknown) => toastError(err, "Failed to save description"))
      }
      pendingSaveRef.current = doSave
      debounceRef.current = setTimeout(doSave, 1000)
    },
    [updateDescription],
  )
}
