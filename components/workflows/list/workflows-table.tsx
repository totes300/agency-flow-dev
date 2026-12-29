"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import { StepIcons } from "@/components/workflows/list/step-icons"
import { RunStatusLabel } from "@/components/workflows/runs/run-status"
import { triggerKind } from "@/components/workflows/triggers/catalog"
import { WorkflowSwitch } from "@/components/workflows/workflow-switch"
import { DirectoryTable } from "@/components/directory/directory-table"
import { UserAvatar } from "@/components/user-avatar"
import { Skeleton } from "@/components/ui/skeleton"
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { Trigger } from "@/convex/workflows/model"
import { formatRelativeTime } from "@/lib/format"
import { conditionsWords } from "@/lib/workflows/conditions"
import { workflowHref } from "@/lib/workflows/links"
import { kindOf } from "@/lib/workflows/subjects"
import type { Names } from "@/lib/workflows/names"
import { cn } from "@/lib/utils"

export type WorkflowRow = FunctionReturnType<typeof api.workflows.list>[number]

/** The name always has room: the others go one by one as the list gets narrower, the least important first. */
const COLUMNS = { owner: "@max-7xl:hidden", when: "@max-5xl:hidden", does: "@max-2xl:hidden", lastRun: "@max-lg:hidden" }

const startsWhen = (trigger: Trigger | null, names: Names): string => {
  if (!trigger) return "Not chosen yet"
  const summary = triggerKind(trigger.type).summary(trigger, names)
  return trigger.scope.items.length > 0 ? `${summary}, only if ${conditionsWords(trigger.scope, { ...names, kind: kindOf(trigger) })}` : summary
}

export function WorkflowsTable({ rows, names }: { rows: readonly WorkflowRow[]; names: Names }) {
  const router = useRouter()
  return (
    <Frame>
      {rows.map((row) => {
        const when = startsWhen(row.definition.trigger, names)
        const note = row.hasChanges ? (row.isPublished ? "Unpublished changes" : "Draft") : null
        return (
          <TableRow key={row._id} className="cursor-pointer" onClick={() => router.push(workflowHref(row._id))}>
            <TableCell>
              <div className="flex min-w-0 items-baseline gap-2">
                <Link href={workflowHref(row._id)} onClick={(event) => event.stopPropagation()} className="truncate rounded-sm font-medium text-foreground hover:underline focus-ring">
                  {row.name}
                </Link>
                {note ? <span className="shrink-0 text-xs @max-5xl:hidden">{note}</span> : null}
              </div>
              <p className="truncate text-xs @5xl:hidden" title={when}>{note ? `${note} · ${when}` : when}</p>
            </TableCell>
            <TableCell className={COLUMNS.when}>
              <p className="truncate" title={when}>
                {when}
              </p>
            </TableCell>
            <TableCell className={COLUMNS.does}>
              <StepIcons steps={row.definition.steps} />
            </TableCell>
            <TableCell className={COLUMNS.lastRun}>
              {row.lastRun ? (
                <span className="flex items-baseline gap-1.5 truncate">
                  <RunStatusLabel status={row.lastRun.status} />
                  <span className="text-xs">{formatRelativeTime(row.lastRun.startedAt)}</span>
                </span>
              ) : null}
            </TableCell>
            <TableCell className={COLUMNS.owner}>
              <span className="flex min-w-0 items-center gap-2">
                <UserAvatar size="xs" name={row.owner.name} imageUrl={row.owner.imageUrl} />
                <span className="truncate">{row.owner.name}</span>
              </span>
            </TableCell>
            <TableCell onClick={(event) => event.stopPropagation()}>
              <span title={row.isPublished ? undefined : "Publish it first"}>
                <WorkflowSwitch id={row._id} name={row.name} enabled={row.enabled} disabled={!row.isPublished} aria-label={`${row.name} is on`} />
              </span>
            </TableCell>
          </TableRow>
        )
      })}
    </Frame>
  )
}

export function WorkflowsTableSkeleton() {
  return (
    <Frame isBusy>
      {Array.from({ length: 5 }, (_, i) => (
        <TableRow key={i} aria-hidden="true">
          <TableCell>
            <Skeleton className="h-4 w-44 max-w-full" />
          </TableCell>
          <TableCell className={COLUMNS.when}>
            <Skeleton className="h-4 w-64 max-w-full" />
          </TableCell>
          <TableCell className={COLUMNS.does}>
            <Skeleton className="h-4 w-16" />
          </TableCell>
          <TableCell className={COLUMNS.lastRun}>
            <Skeleton className="h-4 w-28" />
          </TableCell>
          <TableCell className={COLUMNS.owner}>
            <Skeleton className="h-4 w-24" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-4.5 w-8 rounded-full" />
          </TableCell>
        </TableRow>
      ))}
    </Frame>
  )
}

/** The columns, the same while loading. */
function Frame({ isBusy = false, children }: { isBusy?: boolean; children: ReactNode }) {
  return (
    <div className="@container">
      <DirectoryTable aria-label="Workflows" aria-busy={isBusy} className="min-w-0">
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead className={cn("w-1/3", COLUMNS.when)}>Starts when</TableHead>
            <TableHead className={cn("w-40", COLUMNS.does)}>Does</TableHead>
            <TableHead className={cn("w-50", COLUMNS.lastRun)}>Last run</TableHead>
            <TableHead className={cn("w-40", COLUMNS.owner)}>Owner</TableHead>
            <TableHead className="w-16">On</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>{children}</TableBody>
      </DirectoryTable>
    </div>
  )
}
