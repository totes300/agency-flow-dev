"use client"

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { lastInputWasKey } from "@/lib/motion"
import type { NestedGroup } from "@/components/task-view/row-model"

/** Long enough that a pointer passing over the names dims nothing. */
const DELAY_MS = 420

type Spot = { clientId: string; name: string }
const SpotContext = createContext<Spot | null>(null)

/**
 * Resting on a client's name picks out that client: the other clients' rows
 * step back, and every group bar counts its own. A key ends it: the row it
 * steps to must not be a dimmed one.
 *
 * The rows are marked in the DOM (`data-dimmed`) and never render for it; only
 * the bars' counts do, through the context.
 */
export function ClientSpotlight({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const timer = useRef<number>(undefined)
  const [pointed, setPointed] = useState<Spot | null>(null)
  const spot = enabled ? pointed : null

  useLayoutEffect(() => {
    if (!spot) return
    const rows = [...(ref.current?.querySelectorAll<HTMLElement>("[data-task-id]") ?? [])]
    for (const row of rows) row.toggleAttribute("data-dimmed", row.dataset.client !== spot.clientId)
    return () => rows.forEach((row) => row.removeAttribute("data-dimmed"))
  }, [spot])
  const leave = useCallback(() => {
    window.clearTimeout(timer.current)
    setPointed(null)
  }, [])
  useEffect(() => {
    document.addEventListener("keydown", leave, true)
    return () => {
      document.removeEventListener("keydown", leave, true)
      window.clearTimeout(timer.current)
    }
  }, [leave])

  const nameUnder = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLElement>("[data-client-name]") : null

  return (
    <div
      ref={ref}
      onPointerOver={(e) => {
        const name = nameUnder(e.target)
        if (!enabled || !name || e.pointerType === "touch" || name === nameUnder(e.relatedTarget)) return
        // A row that a key scrolled under a still pointer is not pointed at.
        if (lastInputWasKey()) return
        const clientId = name.closest<HTMLElement>("[data-task-id]")?.dataset.client
        if (!clientId) return
        window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => setPointed({ clientId, name: name.dataset.clientName ?? "" }), DELAY_MS)
      }}
      onPointerOut={(e) => {
        const name = nameUnder(e.target)
        if (name && name !== nameUnder(e.relatedTarget)) leave()
      }}
      // On the way down: the name keeps its click from the row, and so from here.
      onClickCapture={leave}
    >
      <SpotContext value={spot}>{children}</SpotContext>
    </div>
  )
}

/** A group's count; "4 of 10 · Kairos" while a client is picked out. Counted like the group itself: sub-tasks with their parent. */
export function GroupCount({ group }: { group: NestedGroup }) {
  const spot = useContext(SpotContext)
  if (!spot) return group.count
  const heads = group.blocks.flatMap((b) => b.row ?? b.subtasks)
  return `${heads.filter((r) => r.client?._id === spot.clientId).length} of ${group.count} · ${spot.name}`
}
