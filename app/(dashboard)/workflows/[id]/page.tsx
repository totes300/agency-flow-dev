import { Suspense } from "react"
import { WorkflowSkeleton } from "@/components/workflows/skeletons"
import { WorkflowPage } from "@/components/workflows/workflow-page"

export default async function WorkflowRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  // The view and the open run live in the URL, so the page renders below a Suspense boundary.
  return (
    <Suspense fallback={<WorkflowSkeleton />}>
      <WorkflowPage id={id} />
    </Suspense>
  )
}
