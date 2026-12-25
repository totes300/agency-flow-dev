"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useQuery, useMutation } from "convex/react"
import { useConvexAuth } from "convex/react"
import { api } from "@/convex/_generated/api"
import { ChatMessage } from "@/components/tasks/chat-message"
import { mergeActivityFeed, type FeedItem } from "@/lib/task-detail"
import { groupFeedForCommentsView, computeMessageGrouping, getDayLabel, type GroupedFeedItem, type AuditBatch } from "@/lib/activity-grouping"
import { firstName, formatActivityTimestamp } from "@/lib/format"
import { ActivityBatch } from "@/components/tasks/activity-batch"
import { LooseRun, RunsUnderComment } from "@/components/tasks/feed-runs"
import { placeRuns } from "@/components/tasks/run-placement"
import { useTaskRuns, type TaskRuns } from "@/components/tasks/use-task-runs"
import { useCommentDeepLink } from "@/components/tasks/use-comment-deep-link"
import type { Id } from "@/convex/_generated/dataModel"
import { toastError } from "@/lib/toast-helpers"
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from "@/components/ui/tooltip"
import { Skeleton } from "@/components/ui/skeleton"
import { Button } from "@/components/ui/button"
import { ArrowDown, X } from "lucide-react"
import { cn } from "@/lib/utils"

export type ReplyContext = { commentId: string; userName: string }

export type CommentCounts = {
  total: number
  unread: number
}

interface ActivityFeedProps {
  taskId: Id<"tasks">
  isAdmin?: boolean
  scrollRef: React.RefObject<HTMLDivElement | null>
  replyContext: ReplyContext | null
  onReplyContextChange?: (ctx: ReplyContext | null) => void
  onCommentCounts?: (counts: CommentCounts) => void
}

export function ActivityFeed({ taskId, isAdmin, scrollRef, replyContext, onReplyContextChange, onCommentCounts }: ActivityFeedProps) {
  const { isAuthenticated } = useConvexAuth()

  // Inbox → comment deep-link: scroll + highlight once the card renders
  useCommentDeepLink()

  const currentUser = useQuery(api.users.current, isAuthenticated ? {} : "skip")
  const activities = useQuery(api.activityLog.byTask, isAuthenticated ? { taskId } : "skip")
  const comments = useQuery(api.comments.byTask, isAuthenticated ? { taskId } : "skip")
  const reactionsMap = useQuery(api.commentReactions.byTask, isAuthenticated ? { taskId } : "skip")
  const attachmentsMap = useQuery(api.commentAttachments.byTask, isAuthenticated ? { taskId } : "skip")
  const readReceipts = useQuery(api.comments.readReceipts, isAuthenticated ? { taskId } : "skip")
  const taskRuns = useTaskRuns(taskId)
  const myLastSeen = useQuery(api.comments.myLastSeen, isAuthenticated ? { taskId } : "skip")

  const toggleReaction = useMutation(api.commentReactions.toggle)
  const updateComment = useMutation(api.comments.update)
  const removeComment = useMutation(api.comments.remove)
  const resolveComment = useMutation(api.comments.resolve)
  const unresolveComment = useMutation(api.comments.unresolve)

  const handleReply = useCallback((commentId: string, userName: string) => {
    onReplyContextChange?.({ commentId, userName })
  }, [onReplyContextChange])

  const handleToggleReaction = useCallback(
    async (commentId: string, emoji: string) => {
      try {
        await toggleReaction({ commentId: commentId as Id<"comments">, emoji })
      } catch (err) {
        toastError(err, "Failed to update reaction")
      }
    },
    [toggleReaction],
  )

  const handleEditComment = useCallback(
    async (commentId: string, content: unknown) => {
      try {
        await updateComment({ id: commentId as Id<"comments">, content })
        return true
      } catch (err) {
        toastError(err, "Failed to update comment")
        return false
      }
    },
    [updateComment],
  )

  const handleDeleteComment = useCallback(
    async (commentId: string) => {
      try {
        await removeComment({ id: commentId as Id<"comments"> })
      } catch (err) {
        toastError(err, "Failed to delete comment")
      }
    },
    [removeComment],
  )

  const handleResolve = useCallback(
    async (commentId: string) => {
      try {
        await resolveComment({ id: commentId as Id<"comments"> })
      } catch (err) {
        toastError(err, "Failed to resolve comment")
      }
    },
    [resolveComment],
  )

  const handleUnresolve = useCallback(
    async (commentId: string) => {
      try {
        await unresolveComment({ id: commentId as Id<"comments"> })
      } catch (err) {
        toastError(err, "Failed to re-open comment")
      }
    },
    [unresolveComment],
  )

  // Mark comments as seen — when the sentinel at the bottom of the feed is visible.
  // Uses the last comment's createdAt as the watermark instead of Date.now() to avoid
  // marking future comments as seen before the user actually scrolls to them.
  const markSeen = useMutation(api.comments.markSeen)
  const commentCount = comments?.length ?? 0
  const currentUserId = currentUser?._id
  const sentinelRef = useRef<HTMLDivElement>(null)
  const lastSubmittedSeenAtRef = useRef(0)
  const dividerFadeTimerRef = useRef<ReturnType<typeof setTimeout>>(null)

  const lastCommentCreatedAt = useMemo(() => {
    if (!comments || comments.length === 0) return 0
    return comments[comments.length - 1].createdAt
  }, [comments])

  useEffect(() => {
    lastSubmittedSeenAtRef.current = 0
    if (dividerFadeTimerRef.current) clearTimeout(dividerFadeTimerRef.current)
  }, [taskId])

  useEffect(() => {
    const sentinel = sentinelRef.current
    const scrollContainer = scrollRef.current
    if (!sentinel || !scrollContainer || !isAuthenticated) return
    if (lastCommentCreatedAt === 0) return

    const io = new IntersectionObserver(
      ([entry]) => {
        if (
          entry.isIntersecting &&
          lastCommentCreatedAt > lastSubmittedSeenAtRef.current
        ) {
          lastSubmittedSeenAtRef.current = lastCommentCreatedAt
          void markSeen({ taskId, seenAt: lastCommentCreatedAt })

          // Clear the "New" divider after 3s — gives user time to register it
          if (dividerFadeTimerRef.current) clearTimeout(dividerFadeTimerRef.current)
          dividerFadeTimerRef.current = setTimeout(() => {
            setDividerFading(true)
          }, 3000)
        }
      },
      { root: scrollContainer, threshold: 0 },
    )
    io.observe(sentinel)
    return () => {
      io.disconnect()
      if (dividerFadeTimerRef.current) clearTimeout(dividerFadeTimerRef.current)
    }
  }, [isAuthenticated, taskId, markSeen, scrollRef, lastCommentCreatedAt])

  // Freeze lastSeenAt on first load so the "New" divider survives the markSeen update.
  const [newDividerAt, setNewDividerAt] = useState<number | null>(null)
  const [dividerFading, setDividerFading] = useState(false)
  const newDividerCaptured = useRef(false)

  // Reset newDivider state when switching tasks
  useEffect(() => {
    newDividerCaptured.current = false
    setNewDividerAt(null)
    setDividerFading(false)
  }, [taskId])

  useEffect(() => {
    if (!newDividerCaptured.current && myLastSeen !== undefined) {
      newDividerCaptured.current = true
      setNewDividerAt(myLastSeen)
    }
  }, [myLastSeen])

  // Report comment counts to parent for badge display
  const unreadCommentCount = useMemo(() => {
    if (!comments || myLastSeen === undefined || !currentUserId) return 0
    return comments.filter(
      (c) => c.createdAt > myLastSeen && c.userId !== currentUserId,
    ).length
  }, [comments, myLastSeen, currentUserId])

  const prevCountsRef = useRef<string>("")
  useEffect(() => {
    const key = `${commentCount}:${unreadCommentCount}`
    if (key !== prevCountsRef.current) {
      prevCountsRef.current = key
      onCommentCounts?.({ total: commentCount, unread: unreadCommentCount })
    }
  }, [commentCount, unreadCommentCount, onCommentCounts])

  // Stabilize reaction/attachment maps — use a ref to compare serialized snapshots
  // without running JSON.stringify on every render
  const prevReactionsKeyRef = useRef("")
  const stableReactionsRef = useRef(reactionsMap)
  const reactionsKey = reactionsMap ? JSON.stringify(reactionsMap) : ""
  if (reactionsKey !== prevReactionsKeyRef.current) {
    prevReactionsKeyRef.current = reactionsKey
    stableReactionsRef.current = reactionsMap
  }
  const stableReactionsMap = stableReactionsRef.current

  const prevAttachmentsKeyRef = useRef("")
  const stableAttachmentsRef = useRef(attachmentsMap)
  const attachmentsKey = attachmentsMap ? JSON.stringify(attachmentsMap) : ""
  if (attachmentsKey !== prevAttachmentsKeyRef.current) {
    prevAttachmentsKeyRef.current = attachmentsKey
    stableAttachmentsRef.current = attachmentsMap
  }
  const stableAttachmentsMap = stableAttachmentsRef.current

  // Build unified timeline
  const feed = useMemo(() => buildFeed(activities, comments), [activities, comments])
  const groupedFeed = useMemo(
    () => (feed ? groupFeedForCommentsView(feed) : null),
    [feed],
  )

  // Slack-style message grouping
  const messageGrouping = useMemo(
    () => (feed ? computeMessageGrouping(feed) : new Map<string, boolean>()),
    [feed],
  )


  // Scroll management — Slack-style "N new messages" floating pill
  const commentFeedCount = useMemo(
    () => feed?.filter((item) => item.kind === "comment").length ?? 0,
    [feed],
  )
  const feedLength = feed?.length ?? 0
  const [newBelowCount, setNewBelowCount] = useState(0)
  const isScrolledUpRef = useRef(false)
  const prevCommentCountRef = useRef(commentFeedCount)
  const prevFeedLengthRef = useRef(feedLength)
  const initialLoadDoneRef = useRef(false)
  const initialUnreadShownRef = useRef(false)

  // Reset all scroll state when switching tasks (drawer stays mounted)
  useEffect(() => {
    initialLoadDoneRef.current = false
    initialUnreadShownRef.current = false
    isScrolledUpRef.current = false
    setNewBelowCount(0)
  }, [taskId])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const handleScroll = () => {
      const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40
      isScrolledUpRef.current = !atBottom
      if (atBottom) setNewBelowCount(0)
    }
    el.addEventListener("scroll", handleScroll, { passive: true })
    return () => el.removeEventListener("scroll", handleScroll)
  }, [scrollRef])

  useEffect(() => {
    const el = scrollRef.current
    if (!el || feedLength === 0) return

    // First load — just record counts, don't scroll
    if (!initialLoadDoneRef.current) {
      initialLoadDoneRef.current = true
      prevCommentCountRef.current = commentFeedCount
      prevFeedLengthRef.current = feedLength
      return
    }

    const newComments = commentFeedCount - prevCommentCountRef.current

    if (isScrolledUpRef.current && newComments > 0) {
      // User is scrolled up — show the pill with count
      setNewBelowCount((prev) => prev + newComments)
    } else if (!isScrolledUpRef.current && newComments > 0) {
      // User is at the bottom — auto-scroll to keep up with new messages
      el.scrollTop = el.scrollHeight
    }
    prevCommentCountRef.current = commentFeedCount
    prevFeedLengthRef.current = feedLength
  }, [feedLength, commentFeedCount, scrollRef])

  // Show pill on initial open if there are unread comments from other users.
  // Runs once per task: when unreadCommentCount first resolves > 0.
  useEffect(() => {
    if (!initialUnreadShownRef.current && unreadCommentCount > 0) {
      initialUnreadShownRef.current = true
      setNewBelowCount(unreadCommentCount)
    }
  }, [unreadCommentCount])

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" })
    setNewBelowCount(0)
  }, [scrollRef])

  const dismissNewMessages = useCallback(() => {
    setNewBelowCount(0)
  }, [])

  return (
    <>
      {feed === null ? (
        <FeedSkeleton />
      ) : feed.length === 0 && taskRuns.runs.length === 0 ? (
        <div className="flex items-center justify-center p-8 text-xs text-muted-foreground">
          No activity yet
        </div>
      ) : (
        <CommentsView
          feed={feed}
          groupedFeed={groupedFeed!}
          currentUserId={currentUserId}
          isAdmin={isAdmin}
          newDividerAt={newDividerAt}
          dividerFading={dividerFading}
          onDividerFaded={() => setNewDividerAt(null)}
          reactionsMap={stableReactionsMap}
          attachmentsMap={stableAttachmentsMap}
          readReceipts={readReceipts}
          messageGrouping={messageGrouping}
          taskRuns={taskRuns}
          onReply={handleReply}
          onToggleReaction={handleToggleReaction}
          onEdit={handleEditComment}
          onDelete={handleDeleteComment}
          onResolve={handleResolve}
          onUnresolve={handleUnresolve}
        />
      )}

      {taskRuns.failed ? <p className="pt-4 text-xs text-muted-foreground">What agents do here couldn&apos;t load. Reload the page to try again.</p> : null}

      {/* Sentinel at the bottom — marks comments as seen when user scrolls here */}
      <div ref={sentinelRef} className="size-0" aria-hidden />

      {/* Floating "N new messages" pill — Slack-style */}
      <div
        className={cn(
          "pointer-events-none absolute bottom-2 left-1/2 z-10 -translate-x-1/2 transition duration-200 ease-out",
          newBelowCount > 0
            ? "pointer-events-auto translate-y-0 opacity-100"
            : "translate-y-2 opacity-0",
        )}
      >
        <div className="flex items-center rounded-full bg-primary shadow-lg">
          <Button type="button" size="sm" shape="pill" onClick={scrollToBottom}>
            <ArrowDown data-icon="inline-start" />
            {newBelowCount} new {newBelowCount === 1 ? "message" : "messages"}
          </Button>
          <Button type="button" size="icon-sm" shape="pill" onClick={dismissNewMessages} aria-label="Dismiss">
            <X />
          </Button>
        </div>
      </div>
    </>
  )
}

// ─── Shared props for view components ────────────────────────────────────────────

type ReactionEntry = { emoji: string; count: number; userNames: string[]; hasReacted: boolean }
type AttachmentEntry = { _id: string; fileName: string; fileSize: number; mimeType: string; url: string | null }

type ViewProps = {
  feed: FeedItem[]
  currentUserId?: Id<"users">
  isAdmin?: boolean
  newDividerAt: number | null
  dividerFading: boolean
  onDividerFaded: () => void
  reactionsMap: Record<string, ReactionEntry[]> | undefined
  attachmentsMap: Record<string, AttachmentEntry[]> | undefined
  readReceipts: ReadReceipt[] | undefined
  messageGrouping: Map<string, boolean>
  taskRuns: TaskRuns
  onReply: (commentId: string, userName: string) => void
  onToggleReaction: (commentId: string, emoji: string) => void
  onEdit: (commentId: string, content: unknown) => Promise<boolean>
  onDelete: (commentId: string) => void
  onResolve: (commentId: string) => void
  onUnresolve: (commentId: string) => void
}

// ─── Comments View — batched audits ─────────────────────────────────────────────

function CommentsView({
  feed,
  groupedFeed,
  currentUserId,
  isAdmin,
  newDividerAt,
  dividerFading,
  onDividerFaded,
  reactionsMap,
  attachmentsMap,
  readReceipts,
  messageGrouping,
  taskRuns,
  onReply,
  onToggleReaction,
  onEdit,
  onDelete,
  onResolve,
  onUnresolve,
}: ViewProps & { groupedFeed: GroupedFeedItem[] }) {
  // Compute lane line positions based on same-user continuity.
  // The lane connects ALL consecutive same-user comments, broken by batches, dividers, or user change.
  // Independent of the 5-min compact grouping threshold.
  //
  // newDividerBreakId: if a "New" divider will be inserted before a comment, that breaks the lane.
  const laneInfo = useMemo(() => {
    let newDividerBreakId: string | null = null
    if (newDividerAt !== null && newDividerAt > 0) {
      for (const item of groupedFeed) {
        if (item.kind === "comment" && item.createdAt > newDividerAt && item.userId !== currentUserId) {
          newDividerBreakId = item.id
          break
        }
      }
    }

    const hasLaneAbove = new Map<string, boolean>()
    const hasLaneBelow = new Map<string, boolean>()

    for (let i = 0; i < groupedFeed.length; i++) {
      const item = groupedFeed[i]
      if (item.kind !== "comment") continue

      const prev = groupedFeed[i - 1]
      const prevSameUser = prev?.kind === "comment" && prev.userId === item.userId
      const prevTime = prev?.kind === "comment" ? prev.createdAt : 0
      const dayChanged = prevSameUser && getDayLabel(prevTime) !== getDayLabel(item.createdAt)
      const isNewBreak = item.id === newDividerBreakId
      hasLaneAbove.set(item.id, prevSameUser && !dayChanged && !isNewBreak)

      const next = groupedFeed[i + 1]
      const nextSameUser = next?.kind === "comment" && next.userId === item.userId
      const nextDayChanged = nextSameUser && next.kind === "comment" && getDayLabel(item.createdAt) !== getDayLabel(next.createdAt)
      const nextIsNewBreak = next?.kind === "comment" && next.id === newDividerBreakId
      hasLaneBelow.set(item.id, nextSameUser && !nextDayChanged && !nextIsNewBreak)
    }

    return { hasLaneAbove, hasLaneBelow }
  }, [groupedFeed, newDividerAt, currentUserId])

  // "N new since your last visit" (U4): comments by others after the frozen watermark.
  const newCount = useMemo(() => {
    if (newDividerAt === null || newDividerAt <= 0) return 0
    return feed.filter((item) => item.kind === "comment" && item.createdAt > newDividerAt && item.userId !== currentUserId).length
  }, [feed, newDividerAt, currentUserId])

  const { runs } = taskRuns
  const placed = useMemo(() => placeRuns(runs, feed.filter((item) => item.kind === "comment")), [runs, feed])

  const lastGroupedCommentIndex = groupedFeed.findLastIndex((item) => item.kind === "comment")
  let newDividerRendered = false
  let lastDayLabel = ""
  const rendered: React.ReactNode[] = []
  const loose = [...placed.loose]
  // After somebody else's line, a comment says again who wrote it.
  let afterRun = false
  const renderLooseUntil = (time: number) => {
    while (loose.length > 0 && (loose[0].at ?? Infinity) <= time) {
      const { run, asks } = loose.shift()!
      rendered.push(<LooseRun key={`run-${run.id}`} run={run} asks={asks} taskRuns={taskRuns} viewerId={currentUserId} />)
      afterRun = true
    }
  }

  groupedFeed.forEach((item, i) => {
    renderLooseUntil(item.kind === "batch" ? item.startTime : item.createdAt)
    // Day dividers only before comments — batches carry their own date in the header
    if (item.kind === "comment") {
      const dayLabel = getDayLabel(item.createdAt)
      if (dayLabel !== lastDayLabel) {
        rendered.push(<DayDivider key={`day-${dayLabel}`} label={dayLabel} />)
        lastDayLabel = dayLabel
      }
    }

    if (
      item.kind === "comment" &&
      !newDividerRendered &&
      newDividerAt !== null &&
      newDividerAt > 0 &&
      item.createdAt > newDividerAt &&
      item.userId !== currentUserId
    ) {
      rendered.push(<NewDivider key="new-divider" count={newCount} fading={dividerFading} onFaded={onDividerFaded} />)
      newDividerRendered = true
    }

    if (item.kind === "batch") {
      rendered.push(
        <ActivityBatch key={item.id} batch={item} currentUserId={currentUserId} />,
      )
    } else {
      const isGrouped = !afterRun && (messageGrouping.get(item.id) ?? false)
      const under = placed.under.get(item.id)
      afterRun = under !== undefined && under.lines.length > 0
      rendered.push(
        <ChatMessage
          key={item.id}
          item={item}
          currentUserId={currentUserId}
          isAdmin={isAdmin}
          isGrouped={isGrouped}
          laneAbove={laneInfo.hasLaneAbove.get(item.id) ?? false}
          laneBelow={laneInfo.hasLaneBelow.get(item.id) ?? false}
          reactions={reactionsMap?.[item.id]}
          attachments={attachmentsMap?.[item.id]}
          onReply={onReply}
          onToggleReaction={onToggleReaction}
          onEdit={onEdit}
          onDelete={onDelete}
          onResolve={onResolve}
          onUnresolve={onUnresolve}
        />,
      )
      if (under) {
        rendered.push(<RunsUnderComment key={`runs-${item.id}`} under={under} taskRuns={taskRuns} viewerId={currentUserId} />)
      }
      if (i === lastGroupedCommentIndex) {
        rendered.push(
          <SeenBy key="seen-by" feed={feed} readReceipts={readReceipts} currentUserId={currentUserId} />,
        )
      }
    }
  })

  renderLooseUntil(Infinity)

  return <div className="flex flex-col">{rendered}</div>
}


// ─── Feed builder ───────────────────────────────────────────────────────────────

function buildFeed(
  activities: { _id: string; type: string; userId: string; userName: string; viaName?: string; metadata: unknown; createdAt: number }[] | undefined,
  comments: { _id: string; userId: string; userName: string; viaName?: string; isAgent?: boolean; userImageUrl?: string; content: unknown; parentCommentId?: Id<"comments">; parentUserName?: string; parentPreview?: string; resolvedAt?: number; resolvedBy?: Id<"users">; resolvedByName?: string; createdAt: number; updatedAt?: number }[] | undefined,
): FeedItem[] | null {
  if (!activities || !comments) return null

  const activityEvents = activities
    .filter((a) => a.type !== "comment_added")
    .map((a) => ({
      id: a._id,
      type: a.type,
      userId: a.userId,
      userName: a.userName,
      viaName: a.viaName,
      metadata: a.metadata as Record<string, unknown>,
      createdAt: a.createdAt,
    }))

  const commentEvents = comments.map((c) => ({
    id: c._id,
    userId: c.userId,
    userName: c.userName,
    viaName: c.viaName,
    isAgent: c.isAgent,
    userImageUrl: c.userImageUrl,
    content: c.content,
    parentCommentId: c.parentCommentId,
    parentUserName: c.parentUserName,
    parentPreview: c.parentPreview,
    resolvedAt: c.resolvedAt,
    resolvedBy: c.resolvedBy,
    resolvedByName: c.resolvedByName,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  }))

  return mergeActivityFeed(activityEvents, commentEvents)
}

// ─── Day divider ────────────────────────────────────────────────────────────────

function DayDivider({ label }: { label: string }) {
  return (
    // The next message brings its own top margin: pull it in, so the label sits closer to its own day.
    <div className="mt-6 -mb-1 flex items-center gap-3 first:mt-0">
      <div className="h-px flex-1 bg-border-subtle" />
      <span className="text-2xs font-medium text-muted-foreground">{label}</span>
      <div className="h-px flex-1 bg-border-subtle" />
    </div>
  )
}

// ─── New divider ────────────────────────────────────────────────────────────────

function NewDivider({ count, fading, onFaded }: { count: number; fading: boolean; onFaded: () => void }) {
  return (
    <div
      className={cn(
        "flex items-center gap-3 overflow-hidden transition-[margin,max-height,opacity] duration-500 ease-in-out",
        fading ? "my-0 max-h-0 opacity-0" : "mt-5 -mb-1 max-h-8 opacity-100",
      )}
      onTransitionEnd={(e) => {
        if (e.propertyName === "opacity" && fading) onFaded()
      }}
    >
      <div className="h-px flex-1 bg-destructive/50" />
      <span className="text-xs font-medium text-destructive">
        {count} new since your last visit
      </span>
      <div className="h-px flex-1 bg-destructive/50" />
    </div>
  )
}

// ─── Seen by ────────────────────────────────────────────────────────────────────

type ReadReceipt = { userId: string; userName: string; userImageUrl?: string; lastSeenAt: number }

function SeenBy({
  feed,
  readReceipts,
  currentUserId,
}: {
  feed: FeedItem[]
  readReceipts: ReadReceipt[] | undefined
  currentUserId?: string
}) {
  if (!readReceipts || readReceipts.length === 0) return null

  const lastComment = feed.findLast((item) => item.kind === "comment")
  if (!lastComment) return null

  if (lastComment.userId !== currentUserId) return null

  const seenUsers = readReceipts.filter((r) => r.lastSeenAt >= lastComment.createdAt)
  if (seenUsers.length === 0) return null

  return (
    <TooltipProvider>
      <div className="mb-2 mt-0.5 flex items-center gap-0.5 pl-8">
        <span className="text-3xs text-muted-foreground">Seen by</span>
        {seenUsers.map((user, i) => (
          <Tooltip key={user.userId}>
            <TooltipTrigger asChild>
              <span className="cursor-default text-3xs text-muted-foreground hover:text-foreground">
                {firstName(user.userName)}{i < seenUsers.length - 1 ? "," : ""}
              </span>
            </TooltipTrigger>
            <TooltipContent side="top">
              Seen {formatActivityTimestamp(user.lastSeenAt)}
            </TooltipContent>
          </Tooltip>
        ))}
      </div>
    </TooltipProvider>
  )
}

// ─── Skeleton ───────────────────────────────────────────────────────────────────

function FeedSkeleton() {
  return (
    <div className="flex flex-col gap-1 px-0 py-2">
      {/* Message 1 — full (avatar + name + timestamp + body) */}
      <div className="flex items-start gap-2.5 py-1.5">
        <Skeleton className="size-6 shrink-0 rounded-full" />
        <div className="flex flex-1 flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-2.5 w-10" />
          </div>
          <Skeleton className="h-3 w-3/4" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      </div>
      {/* Message 2 — grouped (no avatar, just body) */}
      <div className="flex items-start gap-2.5 py-1">
        <div className="size-6 shrink-0" />
        <div className="flex flex-1 flex-col gap-1.5">
          <Skeleton className="h-3 w-2/3" />
        </div>
      </div>
      {/* Message 3 — full */}
      <div className="mt-4 flex items-start gap-2.5 py-1.5">
        <Skeleton className="size-6 shrink-0 rounded-full" />
        <div className="flex flex-1 flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-2.5 w-10" />
          </div>
          <Skeleton className="h-3 w-5/6" />
        </div>
      </div>
    </div>
  )
}
