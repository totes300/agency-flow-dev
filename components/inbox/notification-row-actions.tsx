"use client"

import { forwardRef, useState } from "react"
import { useMutation, useQuery, useConvexAuth } from "convex/react"
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  BellIcon,
  BellOffIcon,
  CheckIcon,
  MailIcon,
  MoreHorizontalIcon,
} from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { SnoozeMenu } from "@/components/inbox/snooze-menu"
import { Button } from "@/components/ui/button"
import { toastError } from "@/lib/toast-helpers"

/** Icon button with a tooltip, for the inbox header and the row's hover actions. */
export const InboxActionButton = forwardRef<
  HTMLButtonElement,
  React.ComponentProps<typeof Button> & { label: string }
>(function InboxActionButton({ label, className, ...props }, ref) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button ref={ref} type="button" variant="quiet" size="icon-xs" aria-label={label} className={className} {...props} />
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
})

/**
 * Hover-reveal action strip for a notification group row
 * (invoice-row-actions pattern: opacity-0 until group hover/focus).
 *
 * Inbox view: read/unread toggle, archive, snooze, overflow (mute the task or thread).
 * Archived view: unarchive (markUnread — restores to inbox as unread).
 */
export function NotificationRowActions({
  memberIds,
  unreadMemberIds,
  taskId,
  threadId,
  view,
}: {
  memberIds: Id<"notifications">[]
  unreadMemberIds: Id<"notifications">[]
  taskId: Id<"tasks"> | null
  /** Instead of the task: the comment thread on a page. */
  threadId?: Id<"docThreads">
  view: "inbox" | "archived"
}) {
  const markRead = useMutation(api.notifications.markRead)
  const markUnread = useMutation(api.notifications.markUnread)
  const archive = useMutation(api.notifications.archive)

  const stop = (e: React.MouseEvent) => e.stopPropagation()
  const isUnread = unreadMemberIds.length > 0

  if (view === "archived") {
    return (
      <div
        className="flex items-center gap-0.5 p-0.5"
        onClick={stop}
      >
        <InboxActionButton
          label="Unarchive"
          onClick={() =>
            void markUnread({ ids: memberIds }).catch((err) =>
              toastError(err, "Failed to unarchive notification"),
            )
          }
        >
          <ArchiveRestoreIcon className="size-3.5" />
        </InboxActionButton>
      </div>
    )
  }

  return (
    <div
      className="flex items-center gap-0.5 p-0.5"
      onClick={stop}
    >
      {isUnread ? (
        <InboxActionButton
          label="Mark as read"
          onClick={() =>
            void markRead({ ids: unreadMemberIds }).catch((err) =>
              toastError(err, "Failed to mark as read"),
            )
          }
        >
          <CheckIcon className="size-3.5" />
        </InboxActionButton>
      ) : (
        <InboxActionButton
          label="Mark as unread"
          onClick={() =>
            void markUnread({ ids: memberIds }).catch((err) =>
              toastError(err, "Failed to mark as unread"),
            )
          }
        >
          <MailIcon className="size-3.5" />
        </InboxActionButton>
      )}
      <InboxActionButton
        label="Archive"
        onClick={() =>
          void archive({ ids: memberIds }).catch((err) =>
            toastError(err, "Failed to archive notification"),
          )
        }
      >
        <ArchiveIcon className="size-3.5" />
      </InboxActionButton>
      <SnoozeMenu ids={memberIds} />
      {threadId ? <ThreadMenu threadId={threadId} /> : taskId ? <TaskMenu taskId={taskId} /> : null}
    </div>
  )
}

/**
 * Overflow menu with the mute toggle. Whether it is muted is only subscribed
 * while the menu is open — one query per OPEN menu, not one per rendered row.
 */
function OverflowMenu({ what, open, onOpenChange, isMuted, onMute }: {
  what: "task" | "thread"
  open: boolean
  onOpenChange: (open: boolean) => void
  isMuted: boolean | undefined
  onMute: (muted: boolean) => Promise<unknown>
}) {
  const label = isMuted ? "Unmute" : "Mute"
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <InboxActionButton label="More">
          <MoreHorizontalIcon className="size-3.5" />
        </InboxActionButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-40">
        <DropdownMenuItem
          disabled={isMuted === undefined}
          onClick={() =>
            void onMute(!isMuted).catch((err) =>
              toastError(err, `Failed to ${label.toLowerCase()} ${what}`),
            )
          }
        >
          {isMuted ? <BellIcon /> : <BellOffIcon />}
          {label} {what}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function TaskMenu({ taskId }: { taskId: Id<"tasks"> }) {
  const { isAuthenticated } = useConvexAuth()
  const [open, setOpen] = useState(false)
  const muteTask = useMutation(api.notifications.muteTask)
  const unmuteTask = useMutation(api.notifications.unmuteTask)
  const isMuted = useQuery(api.notifications.isTaskMuted, isAuthenticated && open ? { taskId } : "skip")
  return (
    <OverflowMenu what="task" open={open} onOpenChange={setOpen} isMuted={isMuted} onMute={(muted) => (muted ? muteTask : unmuteTask)({ taskId })} />
  )
}

function ThreadMenu({ threadId }: { threadId: Id<"docThreads"> }) {
  const { isAuthenticated } = useConvexAuth()
  const [open, setOpen] = useState(false)
  const setMuted = useMutation(api.docs.comments.setMuted)
  const isMuted = useQuery(api.docs.comments.isMuted, isAuthenticated && open ? { threadId } : "skip")
  return <OverflowMenu what="thread" open={open} onOpenChange={setOpen} isMuted={isMuted} onMute={(muted) => setMuted({ threadId, muted })} />
}
