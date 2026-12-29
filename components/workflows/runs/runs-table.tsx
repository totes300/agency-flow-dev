"use client"

import type { api } from "@/convex/_generated/api"
import type { UsePaginatedQueryResult } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { RunStatusLabel } from "@/components/workflows/runs/run-status"
import { DirectoryTable } from "@/components/directory/directory-table"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatActivityTimestamp } from "@/lib/format"

export type Run = FunctionReturnType<typeof api.workflows.listRuns>["page"][number]
export const RUNS_PAGE = 30

/** Runs, newest first. With `workflowOf` they come from every workflow. */
export function RunsTable<R extends Run>({
  runs: { results, status, loadMore },
  selectedId,
  workflowOf,
  onPick,
}: {
  runs: Pick<UsePaginatedQueryResult<R>, "results" | "status" | "loadMore">
  selectedId: Run["_id"] | null
  workflowOf?: (run: R) => string
  onPick: (run: R) => void
}) {
  return (
    <>
      <DirectoryTable className="min-w-0">
        <TableHeader>
          <TableRow>
            <TableHead>For</TableHead>
            {workflowOf ? <TableHead className="w-1/4 max-md:hidden">Workflow</TableHead> : null}
            <TableHead className="w-40">Result</TableHead>
            <TableHead className="w-44 max-md:hidden">Started</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {status === "LoadingFirstPage" ? (
            <RunRowsSkeleton hasWorkflow={workflowOf !== undefined} />
          ) : (
            results.map((run) => (
              <TableRow key={run._id} data-active={run._id === selectedId ? "" : undefined} className="cursor-pointer" onClick={() => onPick(run)}>
                <TableCell>
                  <button type="button" aria-current={run._id === selectedId || undefined} className="flex w-full min-w-0 items-baseline gap-2 rounded-sm text-left focus-ring">
                    {run.record.key ? <span className="shrink-0 text-xs tabular-nums">{run.record.key}</span> : null}
                    <span className="truncate font-medium text-foreground">{run.record.title}</span>
                  </button>
                </TableCell>
                {workflowOf ? <TableCell className="truncate max-md:hidden">{workflowOf(run)}</TableCell> : null}
                <TableCell>
                  <RunStatusLabel status={run.status} />
                </TableCell>
                <TableCell className="truncate max-md:hidden">{formatActivityTimestamp(run.startedAt)}</TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </DirectoryTable>
      {status === "CanLoadMore" || status === "LoadingMore" ? (
        <Button variant="outline" size="sm" className="my-3 self-center" disabled={status === "LoadingMore"} onClick={() => loadMore(RUNS_PAGE)}>
          Load more
        </Button>
      ) : null}
    </>
  )
}

function RunRowsSkeleton({ hasWorkflow }: { hasWorkflow: boolean }) {
  return Array.from({ length: 8 }, (_, i) => (
    <TableRow key={i} aria-hidden="true">
      <TableCell>
        <Skeleton className="h-4 w-56 max-w-full" />
      </TableCell>
      {hasWorkflow ? (
        <TableCell className="max-md:hidden">
          <Skeleton className="h-4 w-32" />
        </TableCell>
      ) : null}
      <TableCell>
        <Skeleton className="h-4 w-20" />
      </TableCell>
      <TableCell className="max-md:hidden">
        <Skeleton className="h-4 w-28" />
      </TableCell>
    </TableRow>
  ))
}
