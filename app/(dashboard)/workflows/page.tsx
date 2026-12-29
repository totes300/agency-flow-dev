import { Suspense } from "react"
import { WorkflowList } from "@/components/workflows/list/workflow-list"
import { WorkflowListSkeleton } from "@/components/workflows/skeletons"

export default function WorkflowsPage() {
  // The tab and the search live in the URL, so the list renders below a Suspense boundary.
  return (
    <Suspense fallback={<WorkflowListSkeleton />}>
      <WorkflowList />
    </Suspense>
  )
}
