"use client"

import { useParams, notFound } from "next/navigation"
import { useQuery, useConvexAuth } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { PeriodReview, PeriodReviewSkeleton } from "@/components/billing/period-review"
import { useBreadcrumbTitle } from "@/lib/hooks/use-breadcrumb-title"

/** /billing/close/[projectId]/[period]: the review of one period ("YYYY-MM", snapped to the project's grid). Admin-only. */
export default function PeriodReviewPage() {
  const { isAuthenticated } = useConvexAuth()
  const params = useParams()
  const projectId = params.projectId as Id<"projects">
  const period = String(params.period ?? "")
  const valid = /^\d{4}-\d{2}$/.test(period)

  const data = useQuery(
    api.billingViews.getCloseWorkspace,
    isAuthenticated && valid ? { projectId, period } : "skip",
  )
  useBreadcrumbTitle(data ? data.project.name : null)

  if (!valid || data === null) notFound()
  if (data === undefined) return <PeriodReviewSkeleton />
  // Keyed by period, so nothing half-done carries over to the next one.
  return <PeriodReview key={data.period.start} data={data} />
}
