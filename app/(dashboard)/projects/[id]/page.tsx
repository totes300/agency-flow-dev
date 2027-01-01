"use client"

import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import { useParams, useSearchParams, useRouter, usePathname, notFound } from "next/navigation"
import { useQuery } from "convex/react"
import { useConvexAuth } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { Tabs, TabsContent, TabsList, TabsScroller, TabsTrigger } from "@/components/ui/tabs"
import { Button } from "@/components/ui/button"
import { ProjectDetailHeader } from "@/components/projects/project-detail-header"
import { SettingsGeneral } from "@/components/projects/settings-general"
import { ProjectDetailSkeleton } from "@/components/projects/project-detail-skeleton"
import { SettingsBudgetEstimates } from "@/components/projects/settings-budget-estimates"
import { SettingsRates } from "@/components/projects/settings-rates"
import { SettingsRetainer } from "@/components/projects/settings-retainer"
import { ProjectTeam } from "@/components/projects/project-team"
import { ProjectBillingTab } from "@/components/projects/billing/project-billing-tab"
import { ProjectTime } from "@/components/projects/project-time"
import { LibraryProvider } from "@/components/docs/library-provider"
import { PlaceDocs } from "@/components/docs/place-docs"
import { BriefTab } from "@/components/sitemap/brief-tab"
import { SitemapTab } from "@/components/sitemap/sitemap-tab"
import { TaskDetailDrawer } from "@/components/task-detail/task-detail-drawer"
import { TaskView } from "@/components/task-view/task-view"
import { TaskTableSkeleton } from "@/components/task-view/task-view-skeleton"
import { PanelNavIcon } from "@/components/icons/nav-icons"
import { ProjectOverviewMain } from "@/components/projects/overview/project-overview"
import { ProjectSidePanel } from "@/components/projects/overview/project-side-panel"
import { CountBadge } from "@/components/ui/count-badge"
import { selectPeriod } from "@/lib/billing/period-selection"
import { useIsAdmin } from "@/lib/hooks/use-is-admin"
import { useBreadcrumbTitle } from "@/lib/hooks/use-breadcrumb-title"

const TABS = ["overview", "brief", "sitemap", "tasks", "docs", "time", "billing", "settings"] as const
type Tab = (typeof TABS)[number]

/** Params the period header replaced (`?period=`, §7.1): redirected once, then dropped. */
const LEGACY_PERIOD_PARAMS = ["cycleOffset", "summaryRange", "summaryFrom", "summaryTo"]

export default function ProjectDetailPage() {
  const { isAuthenticated } = useConvexAuth()
  const isAdmin = useIsAdmin()
  const params = useParams()
  const searchParams = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  const projectId = params.id as Id<"projects">
  const project = useQuery(api.projects.get, isAuthenticated ? { id: projectId } : "skip")
  const overview = useQuery(api.timeEntries.projectOverview, isAuthenticated ? { projectId } : "skip")
  const monthlyData = useQuery(api.timeEntries.projectMonthlyBreakdown, isAuthenticated ? { projectId } : "skip")
  const billing = useQuery(api.billingViews.getProjectBillingPeriods, isAuthenticated ? { projectId } : "skip")

  useBreadcrumbTitle(project?.name ?? null)

  // URL is the source of truth for the active tab — keeps back button, refresh,
  // and shareable links working (CLAUDE.md: filterable views persist to URL).
  // The Invoices tab became Billing (§7.4); old links land there.
  const tabParam = searchParams.get("tab") === "invoices" ? "billing" : searchParams.get("tab")
  const tab: Tab = (TABS as readonly string[]).includes(tabParam ?? "") ? (tabParam as Tab) : "overview"

  const navigate = useCallback(
    (next: URLSearchParams, mode: "push" | "replace" = "push") => {
      const qs = next.toString()
      const href = qs ? `${pathname}?${qs}` : pathname
      if (mode === "push") router.push(href, { scroll: false })
      else router.replace(href, { scroll: false })
    },
    [pathname, router],
  )

  function setTab(next: string) {
    const next_ = new URLSearchParams(searchParams.toString())
    if (next === "overview") next_.delete("tab")
    else next_.set("tab", next)
    next_.delete("section")
    navigate(next_)
  }

  const selectPeriodKey = useCallback(
    (key: string) => {
      const next = new URLSearchParams(searchParams.toString())
      next.set("period", key)
      next.delete("tab")
      navigate(next)
    },
    [navigate, searchParams],
  )

  // A non-billable project has no Time or Billing tab: fall back to overview.
  const isBillable = project ? project.billingType !== "non_billable" : true
  const effectiveTab: Tab = (tab === "billing" || tab === "time") && !isBillable ? "overview" : tab

  const firstMonthKey = project
    ? (project.startDate ?? new Date(project.createdAt).toISOString().slice(0, 10)).slice(0, 7)
    : ""
  const selected = useMemo(
    () =>
      project && billing
        ? selectPeriod({
            billingType: project.billingType,
            rows: billing.periods,
            todayStr: billing.timezoneToday,
            param: searchParams.get("period"),
            firstMonthKey,
          })
        : null,
    [billing, firstMonthKey, project, searchParams],
  )

  // Old period params → `?period=` once (§7.1).
  useEffect(() => {
    if (!billing || !LEGACY_PERIOD_PARAMS.some((p) => searchParams.has(p))) return
    const next = new URLSearchParams(searchParams.toString())
    const offset = Number(searchParams.get("cycleOffset"))
    if (Number.isInteger(offset) && offset < 0 && billing.periods.length > 0) {
      const target = billing.periods[Math.min(billing.periods.length - 1, -offset)]
      next.set("period", target.key)
    }
    for (const p of LEGACY_PERIOD_PARAMS) next.delete(p)
    navigate(next, "replace")
  }, [billing, navigate, searchParams])

  const projectTaskIds = useMemo(() => {
    if (!monthlyData) return []
    return Array.from(
      new Set(
        monthlyData.flatMap((month) => [
          ...month.billableCategoryGroups.flatMap((group) => group.tasks.map((task) => task.taskId)),
          ...month.nonBillableCategoryGroups.flatMap((group) => group.tasks.map((task) => task.taskId)),
        ]),
      ),
    )
  }, [monthlyData])

  // Set rate (§5.3) lands on the retainer settings section.
  const section = searchParams.get("section")
  useEffect(() => {
    if (effectiveTab !== "settings" || !section) return
    const id = requestAnimationFrame(() => {
      document.getElementById(`${section}-section`)?.scrollIntoView({ behavior: "smooth", block: "start" })
    })
    return () => cancelAnimationFrame(id)
  }, [effectiveTab, section, project])

  const [sidePanelOpen, setSidePanelOpen] = useSidePanel()

  if (project === undefined) return <ProjectDetailSkeleton />
  if (project === null) notFound()

  const withSidePanel = effectiveTab === "overview" || effectiveTab === "billing"

  return (
    <div data-full-bleed className="flex min-w-0 flex-1 flex-col border-t border-border-subtle">
      {/* The header carries its own px-4 py-4 md:px-6 padding (Linear restyle). */}
      <ProjectDetailHeader
        projectId={projectId}
        project={project}
        lastLoggedDate={overview?.lastLoggedDate ?? undefined}
        onTabChange={setTab}
      />

      <Tabs value={effectiveTab} onValueChange={setTab} className="flex-1 gap-0">
        <div className="flex items-center gap-2 border-b border-border-subtle px-4 pb-3 md:px-6">
          <TabsScroller value={effectiveTab} className="flex-1">
            <TabsList variant="pill" aria-label="Project sections">
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="brief">Brief</TabsTrigger>
              <TabsTrigger value="sitemap">Sitemap</TabsTrigger>
              <TabsTrigger value="tasks">Tasks</TabsTrigger>
              <TabsTrigger value="docs">Docs</TabsTrigger>
              {isBillable && <TabsTrigger value="time">Time</TabsTrigger>}
              {isBillable && (
                <TabsTrigger value="billing">
                  Billing
                  {billing && billing.toDoCount > 0 ? <CountBadge count={billing.toDoCount} aria-label={`${billing.toDoCount} to do`} /> : null}
                </TabsTrigger>
              )}
              <TabsTrigger value="settings">Settings</TabsTrigger>
            </TabsList>
          </TabsScroller>
          {withSidePanel ? (
            <Button
              shape="pill"
              variant="outline"
              size="icon-sm"
              aria-label={sidePanelOpen ? "Hide side panel" : "Show side panel"}
              aria-pressed={sidePanelOpen}
              title="Toggle side panel"
              onClick={() => setSidePanelOpen(!sidePanelOpen)}
            >
              <PanelNavIcon />
            </Button>
          ) : null}
        </div>

        {/* Mount only the active tab — TabsContent + conditional render keeps
            heavy children (ProjectTime entry list) out of the tree until selected. */}
        <TabsContent value="overview" className="m-0 min-w-0 data-[state=active]:flex">
          {effectiveTab === "overview" && (
            <div className="flex min-w-0 flex-1 max-lg:flex-col">
              <div className="min-w-0 flex-1 px-4 pt-4 pb-16 max-lg:pb-6 md:px-6">
                {selected ? (
                  <ProjectOverviewMain
                    projectId={projectId}
                    projectName={project.name}
                    billingType={project.billingType}
                    model={billing ?? null}
                    selected={selected}
                    onSelect={selectPeriodKey}
                    onLogTime={() => setTab("time")}
                  />
                ) : (
                  <TaskTableSkeleton rows={6} />
                )}
              </div>
              {sidePanelOpen ? (
                <aside className={SIDE_PANEL}>
                  <ProjectSidePanel project={project} model={billing ?? null} selected={selected} />
                </aside>
              ) : null}
            </div>
          )}
        </TabsContent>

        <TabsContent value="brief" className="m-0 min-w-0 data-[state=active]:flex">
          {effectiveTab === "brief" && <BriefTab projectId={projectId} archived={project.archivedAt !== undefined} onSitemap={() => setTab("sitemap")} />}
        </TabsContent>

        <TabsContent value="sitemap" className="m-0 min-w-0 data-[state=active]:flex">
          {effectiveTab === "sitemap" && <SitemapTab projectId={projectId} archived={project.archivedAt !== undefined} onShowTasks={() => navigate(new URLSearchParams({ tab: "tasks" }))} />}
        </TabsContent>

        {/* The project's tasks: the task-view preset `surface: "project"`
            (views, display options, filters as on /tasks; no Client column). */}
        <TabsContent value="tasks" className="m-0 min-w-0 md:px-3">
          {effectiveTab === "tasks" && (
            <Suspense fallback={<TaskTableSkeleton />}>
              <TaskView
                surface="project"
                projectId={projectId}
                fromLabel={project.name}
                embedded
              />
            </Suspense>
          )}
        </TabsContent>

        {/* The project's branch of the library; its brief has its own tab. */}
        <TabsContent value="docs" className="m-0 min-w-0 data-[state=active]:flex">
          {effectiveTab === "docs" && (
            <LibraryProvider>
              <PlaceDocs where={{ place: { kind: "project", projectId }, client: { _id: project.clientId, name: project.clientName }, project }} />
            </LibraryProvider>
          )}
        </TabsContent>

        {isBillable && (
          <TabsContent value="time" className="m-0 min-w-0 flex-col p-4 data-[state=active]:flex md:p-6">
            {effectiveTab === "time" && (
              <ProjectTime
                projectId={projectId}
                project={{
                  name: project.name,
                  billingType: project.billingType,
                  currency: project.currency,
                  teamMembers: project.teamMembers,
                  startDate: project.startDate,
                }}
                onNavigateToInvoices={() => setTab("billing")}
              />
            )}
          </TabsContent>
        )}

        {isBillable && (
          <TabsContent value="billing" className="m-0 min-w-0 data-[state=active]:flex">
            {effectiveTab === "billing" && (
              <div className="flex min-w-0 flex-1 max-lg:flex-col">
                <div className="flex min-w-0 flex-1 flex-col">
                  <ProjectBillingTab projectId={projectId} projectName={project.name} model={billing} onSelectPeriod={selectPeriodKey} />
                </div>
                {sidePanelOpen ? (
                  <aside className={SIDE_PANEL}>
                    <ProjectSidePanel project={project} model={billing ?? null} />
                  </aside>
                ) : null}
              </div>
            )}
          </TabsContent>
        )}

        <TabsContent value="settings" className="m-0 min-w-0 p-4 md:p-6">
          {effectiveTab === "settings" && (
            <div className="flex flex-col gap-6">
              <SettingsGeneral projectId={projectId} project={project} />
              {project.billingType === "fixed" && (
                <SettingsBudgetEstimates
                  projectId={projectId}
                  project={project}
                  teamMembers={project.teamMembers}
                  defaultAssignees={project.defaultAssignees}
                />
              )}
              {project.billingType === "t_and_m" && (
                <SettingsRates
                  projectId={projectId}
                  project={project}
                  teamMembers={project.teamMembers}
                  defaultAssignees={project.defaultAssignees}
                />
              )}
              {project.billingType === "retainer" && <SettingsRetainer projectId={projectId} project={project} />}
              <ProjectTeam
                projectId={projectId}
                teamMembers={project.teamMembers}
                defaultAssignees={project.defaultAssignees}
                isAdmin={isAdmin ?? false}
              />
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Task detail — route-driven (?task= / ?detail=). The Tasks tab and the
          Overview's Work list mount their own (stepping through their rows). */}
      {effectiveTab !== "tasks" && effectiveTab !== "overview" && (
        <TaskDetailDrawer taskIds={projectTaskIds} isAdmin={isAdmin ?? false} />
      )}
    </div>
  )
}

/** Beside the content on a wide screen, under it on a narrow one. */
const SIDE_PANEL = "shrink-0 border-border-subtle px-4 py-5 max-lg:border-t md:px-6 lg:w-72.5 lg:border-l lg:px-5"
const SIDE_PANEL_KEY = "project-side-panel-open"

/** The side panel toggle, remembered per browser. */
function useSidePanel(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => {
    try {
      const stored = window.localStorage.getItem(SIDE_PANEL_KEY)
      if (stored !== null) return stored === "1"
    } catch {
      // Storage unavailable: open.
    }
    return true
  })
  const update = useCallback((next: boolean) => {
    setOpen(next)
    try {
      window.localStorage.setItem(SIDE_PANEL_KEY, next ? "1" : "0")
    } catch {
      // Storage unavailable: the toggle still works for this visit.
    }
  }, [])
  return [open, update]
}
