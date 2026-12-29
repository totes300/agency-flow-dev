"use client"

import { Fragment } from "react"
import { AgentMark } from "@/components/agents/runs"
import { WorkflowsNavIcon } from "@/components/icons/nav-icons"
import { UserAvatar } from "@/components/user-avatar"
import { NotificationRowActions } from "@/components/inbox/notification-row-actions"
import { Dot } from "@/components/ui/dot"
import { AvatarGroup, AvatarGroupCount } from "@/components/ui/avatar"
import { formatRelativeTime } from "@/lib/format"
import { groupVerb, otherActors, type InboxGroup, type InboxRowBase } from "@/lib/inbox"
import { cn } from "@/lib/utils"
import type { Id } from "@/convex/_generated/dataModel"

const MAX_STACKED_AVATARS = 3

/**
 * One group row: stacked actor avatars, sentence, latest preview, relative
 * time, unread dot. Hover reveals the action strip (`group` class).
 */
export function NotificationRow<R extends InboxRowBase>({
  group,
  view,
  isActive = false,
  onOpen,
}: {
  group: InboxGroup<R>
  view: "inbox" | "archived"
  /** The group's task is currently open in the detail drawer/modal. */
  isActive?: boolean
  onOpen: (group: InboxGroup<R>) => void
}) {
  const shownActors = group.actors.slice(0, MAX_STACKED_AVATARS)
  const extraActors = group.actors.length - shownActors.length

  return (
    <div className="group relative">
      <button
        type="button"
        onClick={() => onOpen(group)}
        className={cn(
          "flex w-full items-start gap-3 rounded-md p-2 text-left hover:bg-accent focus-ring",
          isActive && "bg-accent",
        )}
      >
        <AvatarGroup className="shrink-0 pt-0.5">
          {shownActors.map((actor) =>
            actor.isWorkflow ? (
              <span key={actor.actorId} className="grid size-6 shrink-0 place-items-center rounded-sm bg-muted text-muted-foreground">
                <WorkflowsNavIcon size={14} />
              </span>
            ) : (
              <UserAvatar
                key={actor.actorId}
                name={actor.actorName}
                imageUrl={actor.actorImageUrl}
                size="sm"
                isAgent={actor.actorIsAgent}
              />
            ),
          )}
          {extraActors > 0 && (
            <AvatarGroupCount>+{extraActors}</AvatarGroupCount>
          )}
        </AvatarGroup>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="pr-14 text-sm leading-snug break-words">
            <span className="font-medium">
              {group.actors.slice(0, 2).map((actor, i) => (
                <Fragment key={actor.actorId}>
                  {i > 0 ? ", " : null}
                  {actor.actorName}
                  {actor.actorIsAgent ? <> <AgentMark /></> : null}
                </Fragment>
              ))}
              {otherActors(group.actors.length)}
            </span>{" "}
            <span className={group.latest.type === "agent_failed" || group.latest.type === "workflow_failed" ? "text-destructive" : "text-muted-foreground"}>{groupVerb(group)}</span>{" "}
            <span className="font-medium">{group.title}</span>
            {group.latest.parentTitle ? (
              <span className="text-muted-foreground"> {group.latest.parentTitle}</span>
            ) : null}
          </p>
          {group.latest.previewText && (
            // One that leads nowhere is read here, whole.
            <p className={cn("text-xs break-words text-muted-foreground", (!group.latest.about || group.latest.about.path) && "line-clamp-2")}>
              {group.latest.previewText}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {formatRelativeTime(group.latest.createdAt)}
          </p>
        </div>
        {group.unread && (
          <Dot tone="info" className="mt-2" aria-label="Unread" />
        )}
      </button>
      {/* Action strip overlays the row's top-right corner on hover */}
      <div className="absolute right-2 top-1.5 rounded-md surface-float reveal transition-opacity group-hover:opacity-100">
        <NotificationRowActions
          memberIds={group.memberIds as Id<"notifications">[]}
          unreadMemberIds={group.unreadMemberIds as Id<"notifications">[]}
          taskId={group.taskId as Id<"tasks"> | null}
          threadId={(group.latest.page?.threadId ?? undefined) as Id<"docThreads"> | undefined}
          view={view}
        />
      </div>
    </div>
  )
}
