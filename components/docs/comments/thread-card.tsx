"use client"

import { useEffect, useRef, useState } from "react"
import { useMutation } from "convex/react"
import { SmilePlusIcon } from "lucide-react"
import { toast } from "sonner"
import { AgentMark, answerContent, restoreFocus, RunLine, runLineOf, RunOptions, RunResult, RunSeen, workerName } from "@/components/agents/runs"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { CommentBody } from "@/components/docs/comments/comment-body"
import { Composer } from "@/components/docs/comments/composer"
import { useDocComments } from "@/components/docs/comments/doc-comments"
import { filterThreads, foldComments, runsOfThread, seenBy, taskFrom, type Comment, type Thread } from "@/components/docs/comments/model"
import { useRunActions } from "@/components/docs/comments/use-run-actions"
import { useDocTasks } from "@/components/docs/tasks/doc-tasks"
import { EmojiPickerPopover } from "@/components/emoji-picker-popover"
import { CheckNavIcon, MoreNavIcon, TasksNavIcon } from "@/components/icons/nav-icons"
import { UNDO_MS } from "@/components/task-view/use-set-status"
import { agentCheck, withPerson } from "@/components/tasks/assignees"
import { TiptapLightbox } from "@/components/tasks/tiptap-lightbox"
import { Button } from "@/components/ui/button"
import { Dot } from "@/components/ui/dot"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { UserAvatar } from "@/components/user-avatar"
import { commentHref } from "@/lib/docs/places"
import { formatRelativeTime, pluralize } from "@/lib/format"
import { useWorkspaceMembers } from "@/lib/hooks/use-workspace-members"
import { toastError } from "@/lib/toast-helpers"
import { cn } from "@/lib/utils"

/** Beside the text, in the list, or under the title. */
export type CardPlace = "margin" | "panel" | "page"

const CARD = "rounded-lg px-3 py-2.5"
const placeClass = (place: CardPlace, isOpen: boolean) =>
  place === "margin" ? cn("surface-float", !isOpen && "cursor-pointer") : place === "panel" ? cn(!isOpen && "cursor-pointer hover:bg-muted-subtle", isOpen && "surface-float") : "-mx-3 py-1"

const attempt = (work: Promise<unknown>, failed: string) => void work.catch((error) => toastError(error, failed))

export function DraftCard({ place }: { place: CardPlace }) {
  const { docId, draft, send, cancelDraft, onDraftEmpty } = useDocComments()
  if (!draft) return null
  return (
    <section aria-label="New comment" className={cn(CARD, place !== "page" && "surface-float", place === "page" && "-mx-3 py-1")}>
      {place === "panel" && draft.about !== "page" ? <Quote words={draft.about === "image" ? "Image" : draft.words} /> : null}
      <Composer
        id={`new:${docId}`}
        docId={docId}
        label={draft.about === "page" ? "Comment on the page" : "Comment, @ to mention"}
        autoFocus
        onSend={send}
        onCancel={cancelDraft}
        onEmptyChange={onDraftEmpty}
      />
    </section>
  )
}

/** What a thread in the list is about; a click shows it in the text. */
function Quote({ words, gone = false, onClick }: { words: string; gone?: boolean; onClick?: () => void }) {
  const className = cn("mb-1.5 line-clamp-2 border-l-2 pl-2 text-left text-ui text-muted-foreground", gone ? "border-border line-through" : "border-warning")
  if (gone || !onClick) return <p className={className} title={gone ? "The text was deleted" : undefined}>{words}{gone ? <span className="sr-only"> (the text was deleted)</span> : null}</p>
  return (
    <button type="button" className={cn(className, "focus-ring transition-colors hover:text-foreground")} onClick={onClick}>
      {words}
    </button>
  )
}

export function ThreadCard({ thread, place }: { thread: Thread; place: CardPlace }) {
  const { docId, canWrite, active, target, panelOpen, filter, openThread, close, wordsOf, gone, goTo, tellWho, runs, viewerId } = useDocComments()
  const { stop, retry } = useRunActions()
  const reply = useMutation(api.docs.comments.reply)
  const setResolved = useMutation(api.docs.comments.setResolved)
  const [editing, setEditing] = useState<string | null>(null)
  const isOpen = active?.id === thread.id
  const { shown, hidden } = foldComments(thread.comments, isOpen)
  const first = thread.comments[0]
  // A thread about the page is also in the open list, and one reply box and one line of its agent are enough.
  const isInList = place === "page" && panelOpen && filterThreads([thread], [], filter).length > 0
  const canReply = canWrite && !thread.resolved && editing === null && !(isOpen && isInList)
  const card = useRef<HTMLElement>(null)
  const takesFocus = isOpen && active.focus === true
  useEffect(() => {
    if (takesFocus) card.current?.focus({ preventScroll: true })
  }, [takesFocus])
  // Opened from the text, it has to be in sight in the list. A linked comment brings itself.
  const comesIntoSight = isOpen && place === "panel" && !thread.comments.some((comment) => comment.id === target)
  useEffect(() => {
    const list = card.current?.parentElement
    if (!comesIntoSight || !card.current || !list) return
    const [own, all] = [card.current.getBoundingClientRect(), list.getBoundingClientRect()]
    if (own.top < all.top || own.bottom > all.bottom) list.scrollBy({ top: own.top - all.top - 4 })
  }, [comesIntoSight])

  return (
    <section
      aria-label={`Comment by ${first.author.name}`}
      ref={card}
      // Still focusable when open, so the keyboard does not lose its place.
      tabIndex={isOpen ? -1 : 0}
      className={cn(CARD, "focus-ring", placeClass(place, isOpen))}
      onClick={(event) => {
        // A click in a menu or a picture of the card is not one on the card.
        if (!isOpen && event.currentTarget.contains(event.target as Node) && !(event.target as Element).closest("button, a, [role=textbox]")) openThread(thread.id)
      }}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && event.key === "Enter") openThread(thread.id)
        if (event.key === "Escape" && isOpen && !event.defaultPrevented) close()
      }}
    >
      {place === "panel" ? (
        thread.about === "page" ? (
          <p className="mb-1.5 text-ui text-muted-foreground">About the page</p>
        ) : (
          <Quote
            words={(gone(thread) ? thread.quote : (wordsOf(thread.id) ?? thread.quote)) || (thread.about === "image" ? "Image" : "Text")}
            gone={gone(thread)}
            onClick={() => {
              openThread(thread.id)
              goTo(thread.id)
            }}
          />
        )
      ) : null}
      <div className="flex flex-col gap-2.5">
        {shown.map((comment, i) => (
          <div key={comment.id} className="contents">
            {hidden > 0 && i === 1 ? (
              <Button variant="quiet" size="xs" className="-my-1 ml-5 self-start" onClick={() => openThread(thread.id)}>
                {hidden} more {pluralize(hidden, "reply", "replies")}
              </Button>
            ) : null}
            <CommentItem thread={thread} comment={comment} isFirst={comment.id === first.id} place={place} editing={editing === comment.id} setEditing={(on) => setEditing(on ? comment.id : null)} />
          </div>
        ))}
        {/* In the list and under the title at once, it is said once. */}
        {(isInList ? [] : runsOfThread(runs, thread)).map((run) => (
          <RunLine key={run.id} size="xs" run={run} viewerId={viewerId} onStop={stop} onRetry={retry} />
        ))}
      </div>
      {thread.resolved ? (
        <div className="mt-2 flex h-6 items-center justify-between pl-7 text-xs text-muted-foreground">
          Resolved
          {canWrite ? (
            <Button variant="quiet" size="xs" onClick={() => attempt(setResolved({ threadId: thread.id, resolved: false }), "It could not be reopened")}>
              Reopen
            </Button>
          ) : null}
        </div>
      ) : canReply && isOpen ? (
        <div className="mt-2 pl-7">
          <Composer
            key={String(active.reply)}
            id={thread.id}
            docId={docId}
            label="Reply"
            autoFocus={active.reply}
            onCancel={close}
            onSend={async (content, image) => {
              const { missed } = await reply({ threadId: thread.id, content, image })
              tellWho(content, missed)
            }}
          />
        </div>
      ) : canReply && place === "page" ? (
        <Button variant="quiet" size="xs" className="mt-1 ml-5" onClick={() => openThread(thread.id, true)}>
          Reply
        </Button>
      ) : null}
    </section>
  )
}

function CommentItem({
  thread,
  comment,
  isFirst,
  place,
  editing,
  setEditing,
}: {
  thread: Thread
  comment: Comment
  isFirst: boolean
  place: CardPlace
  editing: boolean
  setEditing: (on: boolean) => void
}) {
  const { docId, canWrite, target, tellWho, runs } = useDocComments()
  const reply = useMutation(api.docs.comments.reply)
  const edit = useMutation(api.docs.comments.edit)
  const react = useMutation(api.docs.comments.react)
  const { open: openTask } = useDocTasks()
  const [zoomed, setZoomed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const isTarget = target === comment.id && place !== "margin"
  useEffect(() => {
    if (isTarget) ref.current?.scrollIntoView({ block: "center" })
  }, [isTarget])
  const { author, image, task } = comment
  const asks = canWrite && !thread.resolved ? runs.find((run) => run.question?.docCommentId === comment.id) : undefined
  const answered = runs.find((run) => run.state === "done" && run.answer?.docCommentId === comment.id)
  const seen = seenBy(runs, thread, comment)
  const toggle = (emoji: string) => attempt(react({ commentId: comment.id, emoji }), "The reaction could not be saved")

  return (
    <div ref={ref} className="group/comment relative min-w-0">
      <div className="flex h-5 min-w-0 items-center gap-1.5 text-ui">
        <UserAvatar size="xs" name={author.name} imageUrl={author.imageUrl} isAgent={author.isAgent} />
        <span className="truncate font-semibold">{author.name}</span>
        {author.isAgent ? <AgentMark /> : null}
        <span className="shrink-0 truncate text-xs text-muted-foreground">
          {/* An agent writes under its own name; "via" is for what a person's app wrote. */}
          {comment.via && !author.isAgent ? `via ${comment.via}, ` : ""}
          <time dateTime={new Date(comment.at).toISOString()}>{formatRelativeTime(comment.at)}</time>
          {comment.edited ? ", edited" : ""}
        </span>
        {isFirst && thread.unread ? <Dot tone="destructive" size="sm" aria-label="Unread" /> : null}
      </div>
      <div className="flex min-w-0 flex-col gap-1.5 pt-0.5 pl-7">
        {editing ? (
          <Composer
            id={`edit:${comment.id}`}
            docId={docId}
            label="Edit comment"
            initial={comment.content}
            autoFocus
            onCancel={() => setEditing(false)}
            onSend={async (content) => {
              const { missed } = await edit({ commentId: comment.id, content })
              setEditing(false)
              if (missed.length > 0) tellWho(content, missed)
            }}
          />
        ) : (
          <CommentBody content={comment.content} />
        )}
        {image ? (
          <>
            <button type="button" className="w-fit cursor-zoom-in rounded-md focus-ring" aria-label={`Open ${image.name}`} onClick={() => setZoomed(true)}>
              {/* eslint-disable-next-line @next/next/no-img-element -- from our own storage, any size */}
              <img src={image.url} alt={image.name} loading="lazy" onLoad={() => setLoaded(true)} className={cn("max-h-40 max-w-full rounded-md", !loaded && "h-40")} />
            </button>
            <TiptapLightbox open={zoomed} index={0} slides={[{ src: image.url, alt: image.name, name: image.name }]} onClose={() => setZoomed(false)} />
          </>
        ) : null}
        {task ? (
          <Button variant="outline" size="xs" className="self-start" onClick={() => openTask({ id: task.id, key: task.key })}>
            <TasksNavIcon />
            {[task.key ?? "Task", task.status].filter(Boolean).join(", ")}
          </Button>
        ) : null}
        {asks?.question ? (
          <RunOptions
            options={asks.question.options}
            onAnswer={async (text) => {
              await reply({ threadId: thread.id, content: answerContent(text) })
              restoreFocus(() => runLineOf(asks.id))
            }}
            className="pt-0.5"
          />
        ) : null}
        {answered ? <RunResult run={answered} /> : null}
        {seen.length > 0 ? (
          <div className="flex gap-1">
            {seen.map((run) => (
              <RunSeen key={run.id} name={workerName(run)} />
            ))}
          </div>
        ) : null}
        {comment.reactions.length > 0 ? (
          <TooltipProvider delayDuration={300}>
            <div className="flex flex-wrap gap-1">
              {comment.reactions.map((reaction) => (
                <Tooltip key={reaction.emoji}>
                  <TooltipTrigger asChild>
                    <Button variant="outline" size="xs" shape="pill" disabled={!canWrite} aria-pressed={reaction.hasReacted} onClick={() => toggle(reaction.emoji)}>
                      <span>{reaction.emoji}</span>
                      <span>{reaction.count}</span>
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top">{reaction.userNames.join(", ")}</TooltipContent>
                </Tooltip>
              ))}
            </div>
          </TooltipProvider>
        ) : null}
      </div>
      {editing ? null : <Actions thread={thread} comment={comment} isFirst={isFirst} onReact={toggle} onEdit={() => setEditing(true)} />}
    </div>
  )
}

function Actions({ thread, comment, isFirst, onReact, onEdit }: { thread: Thread; comment: Comment; isFirst: boolean; onReact: (emoji: string) => void; onEdit: () => void }) {
  const { docId, canWrite, active, close } = useDocComments()
  const { index } = useDocTasks()
  const members = useWorkspaceMembers()
  const setResolved = useMutation(api.docs.comments.setResolved)
  const setUnread = useMutation(api.docs.comments.setUnread)
  const setMuted = useMutation(api.docs.comments.setMuted)
  const remove = useMutation(api.docs.comments.remove)
  const undoRemove = useMutation(api.docs.comments.undoRemove)
  const createTask = useMutation(api.docs.comments.createTask)
  const undoCreate = useMutation(api.docs.tasks.undoCreate)

  const makeTask = async () => {
    try {
      const { assigneeIds, ...task } = taskFrom(comment.content, members ?? [], thread.quote ?? "Image", new Date())
      const taskId = await createTask({ commentId: comment.id, ...task, assigneeIds: withPerson(assigneeIds as Id<"users">[], index?.refs.me, agentCheck(members ?? [])) })
      toast("Task created", {
        duration: UNDO_MS,
        action: { label: "Undo", onClick: () => attempt(undoCreate({ docId, taskIds: [taskId] }), "It could not be undone") },
      })
    } catch (error) {
      toastError(error, "The task could not be created")
    }
  }
  const copyLink = () =>
    navigator.clipboard.writeText(`${window.location.origin}${commentHref(docId, comment.id)}`).then(
      () => toast("Link to this comment copied"),
      () => toastError(null, "The link could not be copied"),
    )
  const markUnread = async () => {
    // First closed: an open thread is a read one.
    close()
    try {
      await setUnread({ threadId: thread.id, unread: true })
      toast("Marked as unread")
    } catch (error) {
      toastError(error, "It could not be marked as unread")
    }
  }
  const mute = async () => {
    try {
      await setMuted({ threadId: thread.id, muted: !thread.muted })
      toast(thread.muted ? "You follow this thread" : "Muted. Only mentions reach you")
    } catch (error) {
      toastError(error, "It could not be changed")
    }
  }
  const drop = async () => {
    try {
      await remove({ commentId: comment.id })
      toast("Deleted", {
        duration: UNDO_MS,
        action: { label: "Undo", onClick: () => attempt(undoRemove({ commentId: comment.id }), "It could not be brought back") },
      })
    } catch (error) {
      toastError(error, "It could not be deleted")
    }
  }

  return (
    // Over the comment with a mouse; on a touch screen under it, once the thread is open.
    <div
      className={cn(
        "flex w-fit items-center rounded-lg p-0.5 pointer-coarse:ml-6 pointer-fine:absolute pointer-fine:-top-1 pointer-fine:-right-1 pointer-fine:z-10 pointer-fine:surface-float",
        "reveal transition-opacity group-hover/comment:opacity-100",
        active?.id !== thread.id && "pointer-coarse:hidden",
      )}
    >
      {canWrite ? (
        <>
          <EmojiPickerPopover onSelect={onReact}>
            <Button variant="quiet" size="icon-xs" aria-label="React" title="React">
              <SmilePlusIcon />
            </Button>
          </EmojiPickerPopover>
          {comment.task ? null : (
            <Button variant="quiet" size="icon-xs" aria-label="Create task" title="Create task" onClick={() => void makeTask()}>
              <TasksNavIcon />
            </Button>
          )}
          {isFirst && !thread.resolved ? (
            <Button
              variant="quiet"
              size="icon-xs"
              aria-label="Resolve"
              title="Resolve"
              onClick={() => {
                close()
                attempt(setResolved({ threadId: thread.id, resolved: true }), "It could not be resolved")
              }}
            >
              <CheckNavIcon />
            </Button>
          ) : null}
        </>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="quiet" size="icon-xs" aria-label="More">
            <MoreNavIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          {comment.mine && canWrite ? <DropdownMenuItem onSelect={onEdit}>Edit</DropdownMenuItem> : null}
          <DropdownMenuItem onSelect={() => void copyLink()}>Copy link</DropdownMenuItem>
          {isFirst ? (
            <>
              <DropdownMenuItem onSelect={() => void markUnread()}>Mark as unread</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void mute()}>{thread.muted ? "Follow this thread" : "Mute this thread"}</DropdownMenuItem>
            </>
          ) : null}
          {comment.mine && canWrite ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => void drop()}>
                {isFirst ? "Delete thread" : "Delete reply"}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
