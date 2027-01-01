import Image from "next/image"
import type { ReactNode } from "react"

import { EMPTY_ART, type EmptyArt } from "@/components/empty-art"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { cn } from "@/lib/utils"

/**
 * Every "nothing here": a small drawing of what belongs here, one line of what,
 * one line of what to do, and the action.
 * It stands in the middle of the space it gets: give it all of a page or panel.
 */
export function EmptyState({
  art,
  size = "default",
  title,
  description,
  action,
  className,
}: {
  art: EmptyArt
  /** `sm` in a side panel, a card, and for a search that found nothing. */
  size?: "default" | "sm"
  title: string
  description?: string
  action?: ReactNode
  /** Layout only: `h-full` to fill a panel, `min-h-64` in a list. */
  className?: string
}) {
  const small = size === "sm"
  return (
    <Empty
      className={cn("justify-center-safe gap-0 *:shrink-0", className)}
    >
      <EmptyHeader className="gap-1">
        {/* Every drawing has air on top; without it the whole would stand too low. */}
        <EmptyMedia className={small ? "-mt-6 mb-1.5" : "-mt-8 mb-2.5"}>
          <Image
            src={EMPTY_ART[art]}
            alt=""
            width={small ? 160 : 200}
            height={small ? 109 : 136}
            unoptimized
            loading="eager"
            draggable={false}
            className="select-none"
          />
        </EmptyMedia>
        <EmptyTitle className={small ? undefined : "text-line"}>{title}</EmptyTitle>
        {description ? (
          <EmptyDescription className={small ? "max-w-70 text-ui" : "max-w-84"}>{description}</EmptyDescription>
        ) : null}
      </EmptyHeader>
      {action ? <EmptyContent className={small ? "mt-4" : "mt-4.5"}>{action}</EmptyContent> : null}
    </Empty>
  )
}
