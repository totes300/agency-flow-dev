"use client"

import { MessageCircleIcon } from "lucide-react"
import { cn } from "@/lib/utils"

/** Comment pill — gray when seen, red when unseen. `quiet` drops the gray fill (dense lists). */
export function CommentPill({ count, unreadCount, hasUnseen, quiet = false }: { count: number; unreadCount: number; hasUnseen: boolean; quiet?: boolean }) {
  const displayCount = hasUnseen ? unreadCount : count

  return (
    <span className={cn(
      "inline-flex items-center gap-1 rounded-full text-2xs tabular-nums font-medium",
      quiet ? (hasUnseen ? "h-4.5 px-1.5" : "px-0.5 text-xs font-normal") : "h-5.5 px-2",
      hasUnseen
        ? "tint tint-destructive"
        : quiet ? "text-muted-foreground" : "bg-muted text-muted-foreground",
    )}>
      <MessageCircleIcon className="size-3" strokeWidth={hasUnseen ? 2.5 : 2.25} />
      {displayCount}
    </span>
  )
}

/** Inline 13px sub-task progress ring: muted while running, green once every sub-task is done. */
export function InlineSubtaskRing({ done, total }: { done: number; total: number }) {
  if (total === 0) return null
  const circumference = 2 * Math.PI * 6
  const isComplete = done >= total

  return (
    <svg width={13} height={13} viewBox="0 0 16 16" className="block shrink-0" aria-hidden="true">
      <circle cx={8} cy={8} r={6} fill="none" className="stroke-subtle-foreground" strokeWidth={1} />
      {done > 0 ? (
        <circle
          cx={8} cy={8} r={6}
          fill="none"
          className={isComplete ? "stroke-success" : "stroke-muted-foreground"}
          strokeWidth={1.75}
          strokeDasharray={circumference}
          strokeDashoffset={isComplete ? 0 : circumference * (1 - done / total)}
          strokeLinecap="round"
          transform="rotate(-90 8 8)"
        />
      ) : null}
    </svg>
  )
}
