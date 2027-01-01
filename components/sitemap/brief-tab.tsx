"use client"

import { useTransition } from "react"
import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { LibraryProvider } from "@/components/docs/library-provider"
import { Brief } from "@/components/docs/place-docs"
import { useStartSitemap } from "@/components/sitemap/sitemap-tab"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

/** The project's Brief tab: its brief, then the way on to the sitemap (docs/prd-project-start.md §1). */
export function BriefTab({ projectId, archived, onSitemap }: { projectId: Id<"projects">; archived: boolean; onSitemap: () => void }) {
  const missing = useQuery(api.sitemap.pages.isMissing, { projectId })
  return (
    <LibraryProvider>
      <div className="flex min-w-0 flex-1 flex-col">
        <Brief
          where={{ place: { kind: "project", projectId } }}
          noBrief={{ title: "No brief yet", description: "What the client does, the goals, the audience and what must be on the site. The sitemap is drawn from it." }}
          readOnly={archived}
          after={missing && !archived ? <NextStep projectId={projectId} onSitemap={onSitemap} /> : null}
        />
      </div>
    </LibraryProvider>
  )
}

function NextStep({ projectId, onSitemap }: { projectId: Id<"projects">; onSitemap: () => void }) {
  const start = useStartSitemap(projectId)
  const [starting, startTransition] = useTransition()
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-16 md:px-6">
      <div className="surface-float flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl py-3 pr-3 pl-4">
        <p className="min-w-60 flex-1 text-sm">Next: the sitemap, every page of the site and what is on it.</p>
        <Button
          className="max-sm:w-full"
          disabled={starting}
          onClick={() =>
            startTransition(async () => {
              if (await start()) onSitemap()
            })
          }
        >
          {starting ? <Spinner /> : null}
          Draw the sitemap
        </Button>
      </div>
    </div>
  )
}
