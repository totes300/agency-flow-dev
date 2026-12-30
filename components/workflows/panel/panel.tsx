"use client"

import { useEffect, useRef, type ComponentProps, type ReactNode } from "react"
import { XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** The frame beside the canvas and beside the runs: at the right, on a phone below. */
export const PANEL_CLASS = "surface-float m-2 flex shrink-0 flex-col overflow-y-auto overscroll-contain rounded-xl outline-none max-md:h-1/2 md:ml-0 md:w-90 lg:w-96"

/**
 * The details of what is picked. The focus follows when it was picked with the
 * keyboard, or when the button that opened it is gone.
 */
export function Panel({ label, focusKey, onEscape, children }: { label: string; focusKey: string; onEscape?: () => void; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  const shown = useRef(focusKey)
  useEffect(() => {
    if (shown.current === focusKey) return
    shown.current = focusKey
    const panel = ref.current
    const active = document.activeElement
    if (!panel) return
    panel.scrollTop = 0
    if (panel.contains(active)) return
    if (!active || active === document.body || active.matches(":focus-visible")) panel.focus({ preventScroll: true })
  }, [focusKey])
  return (
    <aside
      ref={ref}
      tabIndex={-1}
      aria-label={label}
      className={PANEL_CLASS}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) onEscape?.()
      }}
    >
      {children}
    </aside>
  )
}

/** Under the title of what is live, which looks like the form of the draft. */
export const LIVE_NOTE = "This is live now. To change it, go to “Your changes”."

export function PanelHeader({ icon, title, description, actions, onClose }: { icon?: ReactNode; title: ReactNode; description?: ReactNode; actions?: ReactNode; onClose?: () => void }) {
  return (
    <header className="sticky top-0 z-10 flex min-h-13 shrink-0 items-center gap-2.5 rounded-t-xl bg-card px-4 py-3">
      {icon}
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-semibold break-words">{title}</h2>
        {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
      </div>
      {actions}
      {onClose ? (
        <Button variant="quiet" size="icon-sm" aria-label="Close" onClick={onClose}>
          <XIcon />
        </Button>
      ) : null}
    </header>
  )
}

export function PanelBody({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex shrink-0 flex-col gap-5 px-4 pt-1 pb-5", className)} {...props} />
}
