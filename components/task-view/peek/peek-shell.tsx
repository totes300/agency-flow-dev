"use client"

import { useLayoutEffect, type ReactNode } from "react"
import { PeekCard } from "@/components/ui/hover-card"
import type { usePeek } from "@/lib/hooks/use-peek"
import { cn } from "@/lib/utils"

export type PeekKind = "subtasks" | "comments" | "time" | "project"

type PeekState = ReturnType<typeof usePeek<PeekKind>>

/** What every card gets from the layer, to hand on to its shell. */
export type ShellProps = {
  peek: NonNullable<PeekState["peek"]>
  onShown: PeekState["onShown"]
  cardProps: PeekState["cardProps"]
}

/**
 * How far the card starts from its trigger, so that its text lines up with the
 * trigger's: under the ring and its number, the bubble, the client's name, and
 * for the time the numbers stand exactly under the row's.
 */
const PLACES: Record<PeekKind, { align: "start" | "end"; alignOffset: number }> = {
  subtasks: { align: "start", alignOffset: -14 },
  comments: { align: "start", alignOffset: -9 },
  project: { align: "start", alignOffset: -4 },
  time: { align: "end", alignOffset: -8 },
}

/**
 * The card around what one of the four says. No content (still loading, nothing
 * to say, no access, an error) = no card, so it never opens empty or grows
 * into place.
 */
export function PeekShell({
  peek,
  onShown,
  cardProps,
  reserve,
  className,
  children,
}: ShellProps & {
  reserve?: number
  className?: string
  children: ReactNode
}) {
  const { id, kind, trigger, isDue, isHandover } = peek
  const isOpen = isDue && children !== null
  useLayoutEffect(() => {
    if (isOpen) onShown(id)
  }, [id, isOpen, onShown])

  return (
    <PeekCard
      open={isOpen}
      anchor={trigger}
      instant={isHandover}
      reserve={reserve}
      className={cn("w-76 px-3.5 py-3", className)}
      {...PLACES[kind]}
      {...cardProps}
    >
      {children}
    </PeekCard>
  )
}
