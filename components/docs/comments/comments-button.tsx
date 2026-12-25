"use client"

import { useDocComments } from "@/components/docs/comments/doc-comments"
import { CommentNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import { Dot } from "@/components/ui/dot"

/** In the header: how many threads are open, a red dot when one has something new, and the list of them. */
export function CommentsButton() {
  const { open, panelOpen, setPanelOpen } = useDocComments()
  const count = open?.length ?? 0
  const unread = open?.some((thread) => thread.unread) ?? false
  return (
    <Button
      variant="quiet"
      size="sm"
      className="relative order-first px-1.5 tabular-nums"
      aria-pressed={panelOpen}
      aria-label={`Comments, ${count} open${unread ? ", unread" : ""}`}
      title="Comments"
      onClick={() => setPanelOpen(!panelOpen)}
    >
      <CommentNavIcon size={16} />
      {count > 0 ? count : null}
      {unread ? <Dot tone="destructive" size="sm" className="absolute top-1 left-4.5" /> : null}
    </Button>
  )
}

/** At the end of the line under the title: a comment on the page as a whole. Its row carries `group/meta`. */
export function AddCommentButton() {
  const { canWrite, startOnPage } = useDocComments()
  if (!canWrite) return null
  return (
    <Button data-comments variant="quiet" size="sm" className="reveal transition-opacity group-hover/meta:opacity-100" onClick={startOnPage}>
      <CommentNavIcon size={14} />
      Add comment
    </Button>
  )
}
