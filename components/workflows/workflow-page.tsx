"use client"

import Link from "next/link"
import { useQuery } from "convex/react"
import { WorkflowIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { WorkflowSkeleton } from "@/components/workflows/skeletons"
import { WorkflowView } from "@/components/workflows/workflow-view"
import { EmptyState } from "@/components/empty-state"
import { TASK_VIEW_PANEL_CLASS } from "@/components/task-view/task-view-skeleton"
import { Button } from "@/components/ui/button"
import { useBreadcrumbTitle } from "@/lib/hooks/use-breadcrumb-title"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"

/** One workflow: `/workflows/[id]`. */
export function WorkflowPage({ id }: { id: string }) {
  const { data: workflow, error } = useOptionalQuery(api.workflows.get, { id: id as Id<"workflows"> })
  const refs = useQuery(api.workspaceRefs.get, {})
  if (error) return <MissingWorkflow />
  if (!workflow || !refs) return <WorkflowSkeleton />
  return <WorkflowView key={workflow._id} workflow={workflow} refs={refs} />
}

function MissingWorkflow() {
  useBreadcrumbTitle("Not found")
  return (
    <div className={TASK_VIEW_PANEL_CLASS} data-full-bleed data-fill>
      <EmptyState
        className="h-full"
        icon={WorkflowIcon}
        title="This workflow is not here"
        description="It was deleted, or it belongs to another workspace."
        action={
          <Button asChild variant="outline">
            <Link href="/workflows">All workflows</Link>
          </Button>
        }
      />
    </div>
  )
}
