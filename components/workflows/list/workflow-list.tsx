"use client"

import { useMemo, useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { usePaginatedQuery, useQuery } from "convex/react"
import { CircleCheckIcon, PlusIcon, WorkflowIcon } from "lucide-react"
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { api } from "@/convex/_generated/api"
import { ApprovalsView } from "@/components/workflows/approvals/approvals-view"
import { NewWorkflowDialog } from "@/components/workflows/list/new-workflow-dialog"
import { WorkflowsTable, WorkflowsTableSkeleton, type WorkflowRow } from "@/components/workflows/list/workflows-table"
import { RUNS_PAGE, RunsTable } from "@/components/workflows/runs/runs-table"
import { EmptyState } from "@/components/empty-state"
import { SearchBox } from "@/components/task-view/search-box"
import { TASK_VIEW_PANEL_CLASS } from "@/components/task-view/task-view-skeleton"
import { Button } from "@/components/ui/button"
import { CountBadge } from "@/components/ui/count-badge"
import { Tabs, TabsContent, TabsList, TabsScroller, TabsTrigger } from "@/components/ui/tabs"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { workflowRunsHref } from "@/lib/workflows/links"
import { namesOf } from "@/lib/workflows/names"
import { cn } from "@/lib/utils"

const TABS = ["all", "on", "off", "asking", "failed"] as const
type Tab = (typeof TABS)[number]

const inTab = (row: WorkflowRow, tab: Tab): boolean => tab === "all" || row.enabled === (tab === "on")

/** Every workflow of the workspace: `/workflows`. */
export function WorkflowList() {
  const router = useRouter()
  const [{ tab, q }, setUrl] = useQueryStates({ tab: parseAsStringLiteral(TABS).withDefault("all"), q: parseAsString.withDefault("") })
  const { data: askingCount = 0 } = useOptionalQuery(api.workflowMessages.countAsking, {})
  const [isCreating, setIsCreating] = useState(false)
  const workflows = useQuery(api.workflows.list, {})
  const refs = useQuery(api.workspaceRefs.get, {})
  const failed = usePaginatedQuery(api.workflows.listRunsByStatus, { status: "failed" }, { initialNumItems: RUNS_PAGE })
  const names = useMemo(() => refs && namesOf(refs), [refs])

  const rows = workflows?.filter((row) => inTab(row, tab) && row.name.toLowerCase().includes(q.trim().toLowerCase()))
  const count = (of: Tab) => (workflows ? <Count>{workflows.filter((row) => inTab(row, of)).length}</Count> : null)
  const create = (
    <Button size="sm" disabled={!refs} onClick={() => setIsCreating(true)}>
      <PlusIcon data-icon="inline-start" />
      New workflow
    </Button>
  )

  const list = () => {
    if (!rows || !names) return <WorkflowsTableSkeleton />
    if (rows.length > 0) return <WorkflowsTable rows={rows} names={names} />
    if (workflows?.length === 0) {
      return <EmptyState className="h-full" icon={WorkflowIcon} title="No workflows yet" description="A workflow does the small things for you: it reminds, moves and hands on tasks." action={create} />
    }
    return <EmptyState className="min-h-64" title={q ? "No matching workflows" : `No workflow is ${tab}`} description={q ? "Try another search." : undefined} />
  }

  return (
    <Tabs value={tab} onValueChange={(next) => void setUrl({ tab: next as Tab })} className={cn(TASK_VIEW_PANEL_CLASS, "gap-0")} data-full-bleed data-fill>
      <h1 className="sr-only">Workflows</h1>
      <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-2 px-3 py-2">
        <TabsScroller value={tab}>
          <TabsList variant="pill" aria-label="Which workflows">
            <TabsTrigger value="all">All {count("all")}</TabsTrigger>
            <TabsTrigger value="on">On {count("on")}</TabsTrigger>
            <TabsTrigger value="off">Off {count("off")}</TabsTrigger>
            {askingCount > 0 || tab === "asking" ? (
              <TabsTrigger value="asking">
                Waiting for OK <CountBadge count={askingCount} />
              </TabsTrigger>
            ) : null}
            {failed.results.length > 0 || tab === "failed" ? (
              <TabsTrigger value="failed">
                Failed runs{" "}
                <Count>
                  {failed.results.length}
                  {failed.status === "CanLoadMore" ? "+" : ""}
                </Count>
              </TabsTrigger>
            ) : null}
          </TabsList>
        </TabsScroller>
        <div className="ml-auto flex items-center gap-2">
          {tab === "failed" || tab === "asking" ? null : <SearchBox value={q} onChange={(next) => void setUrl({ q: next || null })} label="Search workflows" />}
          {create}
        </div>
      </div>
      <TabsContent key={tab} value={tab} className="flex min-h-0 flex-col overflow-y-auto pb-4">
        {tab === "asking" ? (
          <ApprovalsView />
        ) : tab !== "failed" ? (
          list()
        ) : failed.status !== "LoadingFirstPage" && failed.results.length === 0 ? (
          <EmptyState className="h-full" icon={CircleCheckIcon} title="Nothing has failed" />
        ) : (
          <RunsTable runs={failed} selectedId={null} workflowOf={(run) => run.workflowName} onPick={(run) => router.push(workflowRunsHref(run.workflowId, run._id))} />
        )}
      </TabsContent>
      {isCreating && refs ? <NewWorkflowDialog statuses={refs.statuses} onClose={() => setIsCreating(false)} /> : null}
    </Tabs>
  )
}

function Count({ children }: { children: ReactNode }) {
  return <span className="text-muted-foreground tabular-nums">{children}</span>
}
