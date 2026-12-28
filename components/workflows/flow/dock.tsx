"use client"

import type { ReactNode } from "react"
import { MinusIcon, PlusIcon } from "lucide-react"
import { Button } from "@/components/ui/button"

const ZOOMS = [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]

/** The buttons that float over the canvas. */
export function Dock({ zoom, onZoom, children }: { zoom: number; onZoom: (zoom: number) => void; children: ReactNode }) {
  const at = ZOOMS.indexOf(zoom)
  return (
    <div role="toolbar" aria-label="Canvas" className="surface-float absolute bottom-3 left-1/2 flex w-max -translate-x-1/2 items-center gap-0.5 rounded-xl p-1">
      <Button variant="quiet" size="icon-sm" aria-label="Zoom out" disabled={at === 0} onClick={() => onZoom(ZOOMS[at - 1])}>
        <MinusIcon />
      </Button>
      <Button variant="quiet" size="sm" className="w-12 px-0 tabular-nums" aria-label={`Zoom is ${Math.round(zoom * 100)}%, go back to full size`} onClick={() => onZoom(1)}>
        {Math.round(zoom * 100)}%
      </Button>
      <Button variant="quiet" size="icon-sm" aria-label="Zoom in" disabled={at === ZOOMS.length - 1} onClick={() => onZoom(ZOOMS[at + 1])}>
        <PlusIcon />
      </Button>
      {children}
    </div>
  )
}
