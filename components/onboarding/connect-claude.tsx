"use client"

import { useEffect, useState } from "react"
import { CopyNavIcon } from "@/components/icons/nav-icons"
import { StepHelp } from "@/components/onboarding/step-layout"
import { DrawnTick } from "@/components/ui/floating-field"
import { cn } from "@/lib/utils"

const SHOWN_MS = 1800

/** How to add this workspace to Claude, and the address it asks for. */
export function ConnectClaude({ address }: { address: string }) {
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null)

  useEffect(() => {
    if (copied !== "yes") return
    const timer = setTimeout(() => setCopied(null), SHOWN_MS)
    return () => clearTimeout(timer)
  }, [copied])

  async function copy() {
    try {
      await navigator.clipboard.writeText(address)
      setCopied("yes")
    } catch {
      setCopied("failed")
    }
  }

  return (
    <>
      <StepHelp>
        Claude can bring in your clients, projects and tasks. In Claude, open Settings, Connectors, Add custom connector, and
        paste this address.
      </StepHelp>
      <button
        type="button"
        aria-label={`Copy ${address}`}
        onClick={() => void copy()}
        className="flex h-10.5 w-full cursor-pointer items-center gap-2 rounded-lg bg-muted pr-1.5 pl-3.25 text-left transition-[background-color,transform] duration-150 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/40 active:scale-99 motion-reduce:transform-none"
      >
        <span className="min-w-0 flex-1 truncate font-mono text-ui">{address}</span>
        <span className="relative size-8 shrink-0">
          <CopyNavIcon
            className={cn(
              "absolute inset-2 text-muted-foreground transition-[opacity,transform] duration-140 ease-snap motion-reduce:transition-none",
              copied === "yes" && "scale-80 opacity-0",
            )}
          />
          <DrawnTick shown={copied === "yes"} className="absolute inset-2" />
        </span>
      </button>
      <p role="status" className={copied === "failed" ? "text-xs leading-4.25 text-muted-foreground" : "sr-only"}>
        {copied === "yes" ? "Copied" : copied === "failed" ? "It could not be copied. You find the address in Settings, Connected apps, too." : null}
      </p>
    </>
  )
}
