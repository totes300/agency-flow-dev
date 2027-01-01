"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { GmailLink } from "@/components/mails/gmail-link"
import { useMails } from "@/components/mails/mails-context"
import { UserAvatar } from "@/components/user-avatar"
import { taskPagePath } from "@/lib/task-detail"
import { cn } from "@/lib/utils"

export type Email = NonNullable<FunctionReturnType<typeof api.docs.mail.queries.thread>>["emails"][number]

/** Task keys named on one email; more are a number. */
const KEYS_MAX = 2

/** The other tasks an email went to. */
export function MailTasks({ tasks }: { tasks: Email["tasks"] }) {
  const { taskId: own, onOpenTask } = useMails()
  const others = tasks.filter(({ taskId }) => taskId !== own)
  if (others.length === 0) return null
  return (
    <span className="relative flex shrink-0 gap-2 text-xs text-muted-foreground">
      {others.slice(0, KEYS_MAX).map(({ taskId, key }) => (
        <TaskKey key={taskId} taskId={taskId} name={key} onOpen={onOpenTask} />
      ))}
      {others.length > KEYS_MAX ? <span title={others.slice(KEYS_MAX).map(({ key }) => key).join(", ")}>+{others.length - KEYS_MAX}</span> : null}
    </span>
  )
}

function TaskKey({ taskId, name, onOpen }: { taskId: Id<"tasks">; name: string; onOpen?: (taskId: Id<"tasks">) => void }) {
  return (
    <Link
      href={taskPagePath(name)}
      aria-label={`Open task ${name}`}
      // The padding is for fingers: it takes no room in the row.
      className="focus-ring -mx-1 -my-1.5 rounded-xs px-1 py-1.5 underline-offset-4 hover:text-foreground hover:underline"
      onClick={(e) => {
        // A new tab or window stays the browser's.
        if (!onOpen || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        e.preventDefault()
        onOpen(taskId)
      }}
    >
      {name}
    </Link>
  )
}

/**
 * One email of a thread: a line, and under it its words while it is open. The
 * button covers the line and stays the same one, so the focus does too.
 */
export function MailRow({ email, date, isOpen, onToggle, children }: { email: Email; date: string; isOpen: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <div data-mail={email.id} className={cn("rounded-lg", isOpen ? "surface-float my-0.75 rounded-xl" : "hover:bg-muted")}>
      <div className="relative flex min-h-11 flex-wrap content-center items-center gap-x-2.25 px-2 py-0.5 @lg:h-9.5 @lg:min-h-0 @lg:flex-nowrap @lg:py-0">
        <button
          type="button"
          aria-expanded={isOpen}
          aria-label={[email.name, date, isOpen ? "" : email.snippet].filter(Boolean).join(", ")}
          className="focus-ring absolute inset-0 rounded-lg"
          onClick={onToggle}
        />
        <UserAvatar name={email.name} size="xs" />
        <span dir="auto" className={cn("min-w-0 flex-1 truncate text-left font-medium", !isOpen && "@lg:w-21 @lg:flex-none")}>{email.name}</span>
        {isOpen ? null : (
          <span dir="auto" className="order-last min-w-0 basis-full truncate pl-7.25 text-left text-muted-foreground @lg:order-none @lg:flex-1 @lg:basis-0 @lg:pl-0">
            {email.snippet}
          </span>
        )}
        <MailTasks tasks={email.tasks} />
        <span className="min-w-11 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{date}</span>
        {isOpen ? <GmailLink href={email.gmail} /> : null}
      </div>
      {isOpen ? children : null}
    </div>
  )
}

/** The emails between two that are shown. */
export function GapRow({ count, onReveal }: { count: number; onReveal: () => void }) {
  return (
    <button
      type="button"
      className="focus-ring flex w-full items-center gap-3 rounded-lg px-3 py-1.25 text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border hover:text-foreground"
      onClick={onReveal}
    >
      {count} more {count === 1 ? "email" : "emails"}
    </button>
  )
}
