"use client"

import { useState } from "react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { ChevronRightNavIcon } from "@/components/icons/nav-icons"
import { commentLine, splitComments, type CommentPreview } from "@/components/task-view/peek/peek-model"
import { PeekShell, type ShellProps } from "@/components/task-view/peek/peek-shell"
import { Dot } from "@/components/ui/dot"
import { UserAvatar } from "@/components/user-avatar"
import { firstName, formatRelativeTime } from "@/lib/format"
import { useNow } from "@/lib/hooks/use-now"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { cn } from "@/lib/utils"

const NO_AUTHOR = "Former member"
/** The height of one earlier comment (`h-6`). */
const EARLIER_LINE_PX = 24

/** The newest comments: what is new in full, what came before in one line each. */
export function CommentsPeek({ taskId, ...shell }: ShellProps & { taskId: Id<"tasks"> }) {
  const { data } = useOptionalQuery(api.comments.latestPreview, { taskId })
  const [isUnfolded, setIsUnfolded] = useState(false)
  const now = useNow()
  if (!data || data.comments.length === 0) return null
  const { open, earlier, earlierCount, hasNewEarlier } = splitComments(data)

  return (
    <PeekShell {...shell} reserve={isUnfolded ? 0 : earlier.length * EARLIER_LINE_PX}>
      <ul className="flex flex-col gap-3.25">
        {open.map((comment) => (
          <OpenComment key={comment._id} comment={comment} now={now} />
        ))}
      </ul>
      {earlierCount > 0 ? (
        <div
          className="group/earlier mt-2.75 -mb-1 border-t border-border-subtle pt-1.75 text-xs"
          onPointerEnter={() => setIsUnfolded(true)}
          onPointerLeave={() => setIsUnfolded(false)}
        >
          <p className="flex h-5.5 items-center justify-between">
            <span className="flex items-center gap-1.5">
              {earlierCount} earlier
              {hasNewEarlier && !isUnfolded ? <Dot size="sm" tone="primary" /> : null}
            </span>
            <ChevronRightNavIcon
              size={12}
              className={cn("text-subtle-foreground transition-transform duration-160 ease-snap motion-reduce:transition-none", isUnfolded && "rotate-90")}
            />
          </p>
          {isUnfolded ? (
            <ul className="animate-in duration-150 ease-snap fade-in-0 motion-safe:slide-in-from-top-1">
              {earlier.map((comment) => (
                <EarlierComment key={comment._id} comment={comment} now={now} />
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </PeekShell>
  )
}

function OpenComment({ comment, now }: { comment: CommentPreview; now: number }) {
  const { author, text, imageUrl } = comment
  const { words, isPlaceholder } = commentLine(comment)
  return (
    <li>
      <p className="flex h-5 items-center gap-1.5">
        <UserAvatar size="2xs" name={author?.name ?? NO_AUTHOR} imageUrl={author?.imageUrl} isAgent={author?.isAgent} />
        <span className="truncate font-medium text-foreground">{author?.name ?? NO_AUTHOR}</span>
        <time className="shrink-0 text-xs">{formatRelativeTime(comment.createdAt, now)}</time>
        {comment.isUnread ? <Dot size="sm" tone="primary" className="ml-auto" /> : null}
      </p>
      {isPlaceholder ? (
        imageUrl ? null : <p className="mt-0.5 truncate">{words}</p>
      ) : (
        <p className="mt-0.5 line-clamp-4 leading-4.75 text-pretty wrap-anywhere text-foreground">
          {text.map((part, i) => (part.isMention ? <span key={i} className="font-medium">{part.text}</span> : part.text))}
        </p>
      )}
      {imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- a file of ours or an address from the web, any size
        <img src={imageUrl} alt="" referrerPolicy="no-referrer" className="mt-2 h-11.25 w-18 rounded-sm bg-muted object-cover ring-1 ring-border" />
      ) : null}
    </li>
  )
}

function EarlierComment({ comment, now }: { comment: CommentPreview; now: number }) {
  return (
    <li className="flex h-6 items-center gap-1.5">
      <span className="shrink-0 font-medium text-foreground">{comment.author ? firstName(comment.author.name) : NO_AUTHOR}</span>
      <span className="min-w-0 truncate">{commentLine(comment).words}</span>
      {comment.isUnread ? <Dot size="sm" tone="primary" /> : null}
      <time className="ml-auto shrink-0 pl-2">{formatRelativeTime(comment.createdAt, now)}</time>
    </li>
  )
}
