"use client"

import type { ReactNode } from "react"
import { MinusIcon, PlusIcon } from "lucide-react"
import { Button } from "@/components/ui/button"

const ZOOMS = [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]

/** One that can come to its end stays focusable there, so that the last press does not lose the focus. */
export function DockButton({ label, onPress, children }: { label: string; onPress: (() => void) | null; children: ReactNode }) {
  return (
    <Button variant="quiet" size="icon-sm" className="aria-disabled:opacity-50" aria-label={label} title={label} aria-disabled={!onPress} onClick={onPress ?? undefined}>
      {children}
    </Button>
  )
}

/** The buttons that float over the canvas. */
export function Dock({ zoom, onZoom, children }: { zoom: number; onZoom: (zoom: number) => void; children: ReactNode }) {
  const at = ZOOMS.indexOf(zoom)
  return (
    <div role="toolbar" aria-label="Canvas" className="surface-float absolute bottom-3 left-1/2 flex w-max -translate-x-1/2 items-center gap-0.5 rounded-xl p-1">
      <DockButton label="Zoom out" onPress={at === 0 ? null : () => onZoom(ZOOMS[at - 1])}>
        <MinusIcon />
      </DockButton>
      <Button variant="quiet" size="sm" className="w-12 px-0 tabular-nums" aria-label={`Zoom is ${Math.round(zoom * 100)}%, go back to full size`} onClick={() => onZoom(1)}>
        {Math.round(zoom * 100)}%
      </Button>
      <DockButton label="Zoom in" onPress={at === ZOOMS.length - 1 ? null : () => onZoom(ZOOMS[at + 1])}>
        <PlusIcon />
      </DockButton>
      {children}
    </div>
  )
}
