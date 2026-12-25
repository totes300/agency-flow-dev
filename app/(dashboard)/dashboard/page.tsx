"use client"
import { Suspense, useState } from "react"
import Link from "next/link"
import { useUser } from "@clerk/nextjs"
import { useOrganization } from "@clerk/nextjs"
import { Authenticated, AuthLoading, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { formatDateToYMD, formatHoursShort, getWeekBounds } from "@/lib/format"
import { startOfTodayInTimezone } from "@/lib/workday"
import { Skeleton } from "@/components/ui/skeleton"
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { PageHeader } from "@/components/page-header"
import { ChevronRightNavIcon } from "@/components/icons/nav-icons"
import { MyWorkBoard } from "@/components/task-view/my-work-board"

/** One headline number; `value` is undefined while it loads. */
function StatCard({ label, value }: { label: string; value: string | undefined }) {
  return (
    <Card>
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl font-semibold tracking-tight tabular-nums">
          {value ?? <Skeleton className="my-1 h-6 w-12" />}
        </CardTitle>
      </CardHeader>
    </Card>
  )
}

function DashboardContent() {
  const { user } = useUser()
  const { organization } = useOrganization()
  const [today] = useState(() => formatDateToYMD(new Date()))
  const trackedToday = useQuery(api.timeEntries.sumMyToday, {})

  // The same reads as the screens they summarise: the My Tasks "Assigned" tab,
  // the Workday week (org timezone) and the Projects "Active" tab.
  const assigned = useQuery(api.tasks.today.tabCounts, { today })?.assigned
  const projects = useQuery(api.projects.list, {})
  const orgSettings = useQuery(api.orgSettings.get, {})
  const trackedThisWeek = useQuery(
    api.timeEntries.sumMyWeek,
    orgSettings === undefined
      ? "skip"
      : { weekStart: getWeekBounds(0, startOfTodayInTimezone(orgSettings?.timezone)).start },
  )

  return (
    <div className="flex flex-1 flex-col gap-6">
      <PageHeader
        title={`Welcome back${user?.firstName ? `, ${user.firstName}` : ""}`}
        description={organization ? `Managing ${organization.name}` : "Your personal workspace"}
      />

      <div className="grid gap-4 md:grid-cols-3">
        <StatCard label="My open tasks" value={assigned && `${assigned.count}${assigned.truncated ? "+" : ""}`} />
        <StatCard
          label="My hours this week"
          value={trackedThisWeek === undefined ? undefined : formatHoursShort(trackedThisWeek)}
        />
        <StatCard label="Active projects" value={projects && String(projects.length)} />
      </div>

      {/* My work (§11.8): the caller's In progress / Today / Done this week board. */}
      <section className="flex flex-col gap-3" aria-labelledby="my-work-heading">
        <div className="flex items-baseline gap-3">
          <h2 id="my-work-heading" className="text-sm font-semibold">
            My work
          </h2>
          {trackedToday ? (
            <span className="text-xs text-muted-foreground tabular-nums">{formatHoursShort(trackedToday)} today</span>
          ) : null}
          <Link
            href="/my-tasks"
            className="ml-auto flex items-center gap-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            Open My Tasks
            <ChevronRightNavIcon size={12} />
          </Link>
        </div>
        {/* The board reads ?task= (the drawer): useSearchParams needs a Suspense boundary. */}
        <Suspense fallback={null}>
          <MyWorkBoard />
        </Suspense>
      </section>
    </div>
  )
}

export default function DashboardPage() {
  return (
    <>
      <AuthLoading>
        <div className="flex flex-1 flex-col gap-6">
          <div className="flex flex-col gap-2">
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-5 w-48" />
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <Skeleton className="h-19 rounded-xl" />
            <Skeleton className="h-19 rounded-xl" />
            <Skeleton className="h-19 rounded-xl" />
          </div>
        </div>
      </AuthLoading>
      <Authenticated>
        <DashboardContent />
      </Authenticated>
    </>
  )
}
