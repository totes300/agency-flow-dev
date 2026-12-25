"use client"

import { useMemo, useState } from "react"
import { toast } from "sonner"
import { RunLine } from "@/components/agents/runs"
import { useDocComments } from "@/components/docs/comments/doc-comments"
import { filterThreads, runsOfPage } from "@/components/docs/comments/model"
import { useRunActions } from "@/components/docs/comments/use-run-actions"
import { Button } from "@/components/ui/button"

/** Under the title: the agents at work on what the text of the page asks. Those of a thread are in the thread, while it shows. */
export function PageRuns() {
  const { runs, runsFailed, viewerId, open, resolved, failed, panelOpen, filter, gone, showThread } = useDocComments()
  const { stop, retry } = useRunActions()
  const [openedAt] = useState(() => Date.now())
  const threads = useMemo(() => {
    if (!open && !failed) return null
    // Without the list, a thread shows at its words or, about the page, under the title.
    const showing = panelOpen
      ? [...(open ?? []).filter((thread) => thread.about === "page"), ...filterThreads(open ?? [], resolved ?? [], filter)]
      : (open ?? []).filter((thread) => !gone(thread))
    return new Set<string>(showing.map((thread) => thread.id))
  }, [open, resolved, failed, panelOpen, filter, gone])
  if (runsFailed) return <p className="mt-3 text-ui text-muted-foreground">What agents do here could not be loaded. Reload to try again.</p>
  const shown = runsOfPage(runs, threads, openedAt)
  if (shown.length === 0) return null
  return (
    <section aria-label="Agents on this page" className="mt-3 flex flex-col gap-2 print:hidden">
      {shown.map((run) => (
        <div key={run.id}>
          <RunLine
            size="xs"
            run={run}
            viewerId={viewerId}
            onStop={async (stopping) => {
              const stopped = await stop(stopping)
              // Its line leaves the page.
              toast(stopped === false ? "It had already ended." : "Stopped. What it wrote so far stays.")
            }}
            onRetry={retry}
          />
          {run.thread.docThreadId ? (
            <Button variant="quiet" size="xs" className="ml-5" onClick={() => showThread(run.thread.docThreadId!)}>
              Open the thread
            </Button>
          ) : null}
        </div>
      ))}
    </section>
  )
}
