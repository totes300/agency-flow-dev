"use client"

import { useState } from "react"
import { useMutation, useQuery } from "convex/react"
import { NetworkIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { SitemapView } from "@/convex/sitemap/read"
import { EmptyState } from "@/components/empty-state"
import { CreateTasksDialog } from "@/components/sitemap/create-tasks-dialog"
import { CARD_CLASS } from "@/components/sitemap/page-card"
import { SitemapCanvas } from "@/components/sitemap/sitemap-canvas"
import { jobsOn, taskState } from "@/components/sitemap/sitemap-tree"
import { plural } from "@/components/task-view/use-set-status"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useIsAdmin } from "@/lib/hooks/use-is-admin"
import { toastError } from "@/lib/toast-helpers"

/** The project's Sitemap tab (docs/prd-project-start.md §5). */
export function SitemapTab({ projectId, archived, onShowTasks }: { projectId: Id<"projects">; archived: boolean; onShowTasks: () => void }) {
  const sitemap = useQuery(api.sitemap.pages.get, { projectId })
  const start = useStartSitemap(projectId)
  if (sitemap === undefined) return <SitemapSkeleton />
  if (sitemap === "closed") {
    return <EmptyState className="min-h-80" icon={NetworkIcon} title="Only the project's team can see its sitemap" description="An admin can add you to the team in the project's settings." />
  }
  if (sitemap === null) {
    return (
      <EmptyState
        className="min-h-80"
        icon={NetworkIcon}
        title="No sitemap yet"
        description="Every page of the site and what is on it. The page tasks are made from it."
        action={archived ? undefined : <Button onClick={() => void start()}>Start the sitemap</Button>}
      />
    )
  }
  return (
    <div className="flex min-h-120 min-w-0 flex-1 flex-col">
      <Bar projectId={projectId} sitemap={sitemap} archived={archived} onShowTasks={onShowTasks} />
      <SitemapCanvas projectId={projectId} pages={sitemap.pages} readOnly={archived} />
    </div>
  )
}

/** Makes the sitemap with its Home page; true when it is there. */
export function useStartSitemap(projectId: Id<"projects">): () => Promise<boolean> {
  const start = useMutation(api.sitemap.pages.start)
  return async () => {
    try {
      await start({ projectId })
      return true
    } catch (error) {
      toastError(error, "The sitemap could not be started")
      return false
    }
  }
}

const BAR_CLASS = "flex min-h-13 shrink-0 items-center gap-3 border-b border-border-subtle px-4 py-2 md:px-6"

/** Where the sitemap stands and the one next step. */
function Bar({ projectId, sitemap, archived, onShowTasks }: { projectId: Id<"projects">; sitemap: SitemapView; archived: boolean; onShowTasks: () => void }) {
  const isAdmin = useIsAdmin()
  const [creating, setCreating] = useState(false)
  const { pages, tasks, unmade, missingTasks } = taskState(sitemap.pages, jobsOn(sitemap))
  const { name, via } = sitemap.updatedBy
  const jobNames = new Intl.ListFormat("en").format(sitemap.jobs.flatMap((job) => (job.off ? [] : job.name)))
  const canCreate = isAdmin && !archived
  return (
    <div className={BAR_CLASS}>
      <p className="min-w-0 flex-1 truncate text-sm tabular-nums" title={`Last changed by ${via ? `${name} via ${via}` : name}`}>
        {tasks > 0 && missingTasks > 0 ? (
          unmade.every((page) => page.made.length === 0) ? (
            `${plural(unmade.length, "page")} ${unmade.length === 1 ? "has" : "have"} no tasks yet`
          ) : (
            `${plural(missingTasks, "page task")} not made yet`
          )
        ) : tasks > 0 ? (
          `${plural(tasks, "task")} from ${plural(pages, "page")}`
        ) : (
          <>
            {plural(pages, "page")}
            <span className="text-muted-foreground"> · {jobNames} for each</span>
          </>
        )}
      </p>
      {tasks > 0 ? (
        // On a phone the words beside it need the room; Tasks is one tab away.
        <Button variant="quiet" className={missingTasks > 0 ? "max-md:hidden" : undefined} onClick={onShowTasks}>
          Show tasks
        </Button>
      ) : null}
      {missingTasks === 0 && canCreate && sitemap.jobs.some((job) => job.off) ? (
        <Button variant="quiet" onClick={() => setCreating(true)}>
          Add jobs
        </Button>
      ) : null}
      {missingTasks > 0 && canCreate ? (
        <Button className="tabular-nums" onClick={() => setCreating(true)}>
          Create {plural(missingTasks, "task")}
        </Button>
      ) : null}
      <CreateTasksDialog open={creating} projectId={projectId} sitemap={sitemap} onClose={() => setCreating(false)} onCreated={onShowTasks} />
    </div>
  )
}

function SitemapSkeleton() {
  const card = (
    <div className={CARD_CLASS}>
      <Skeleton className="m-2 h-4 w-24" />
      <Skeleton className="mt-1 h-7" />
      <Skeleton className="mt-1 h-7" />
      <Skeleton className="mt-1 h-7" />
    </div>
  )
  return (
    <div className="flex min-h-120 min-w-0 flex-1 flex-col" aria-busy>
      <div className={BAR_CLASS}>
        <Skeleton className="h-4 w-20" />
      </div>
      <div className="canvas-dots flex flex-1 flex-col gap-10 overflow-hidden px-4 pt-7 md:items-center">
        {card}
        <div className="flex gap-6 max-md:flex-col">
          {card}
          {card}
          {card}
        </div>
      </div>
    </div>
  )
}
