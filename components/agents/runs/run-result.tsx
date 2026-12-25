"use client"

import { ChevronRightIcon, ExternalLinkIcon } from "lucide-react"
import type { RunView } from "@/convex/agents/runViews"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { cn } from "@/lib/utils"
import { stepsSummary } from "./run-copy"
import { RunSteps } from "./run-steps"

/** Under the answer of a finished run: its link, and its steps folded into one line. Nothing when it sent neither. */
export function RunResult({ run, className }: { run: RunView; className?: string }) {
  const summary = stepsSummary(run)
  if (!summary && !run.link) return null
  return (
    <div className={cn("flex flex-col items-start gap-1", className)}>
      {run.link ? <RunLink link={run.link} /> : null}
      {summary ? (
        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button type="button" variant="quiet" size="xs" className="group/fold -ml-2 font-normal">
              {summary}
              <ChevronRightIcon aria-hidden className="transition-transform group-data-[state=open]/fold:rotate-90" />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-1 pb-1">
            <RunSteps run={run} />
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </div>
  )
}

function hostOf(url: string): string | null {
  try {
    const { protocol, hostname } = new URL(url)
    return protocol === "https:" || protocol === "http:" ? hostname.replace(/^www\./, "") : null
  } catch {
    return null
  }
}

/** Where the work is. The host is always said, so a long title gives way to it: the title is the agent's own text. */
export function RunLink({ link, className }: { link: NonNullable<RunView["link"]>; className?: string }) {
  const host = hostOf(link.url)
  if (!host) return null
  return (
    <a
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      className={cn("flex w-fit max-w-full items-center gap-1.5 rounded-xs text-ui focus-ring hover:underline", className)}
    >
      <ExternalLinkIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      {link.title ? <span className="min-w-0 truncate font-medium">{link.title}</span> : null}{" "}
      <span className={cn("truncate", link.title && "max-w-1/2 shrink-0 text-muted-foreground")}>{host}</span>
    </a>
  )
}
