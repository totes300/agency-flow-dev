"use client"

import { Suspense, useState } from "react"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"
import type { ProjectBillingPeriods } from "@/convex/lib/billing/projectPeriods"
import { PeriodMenu, usePeriodActions, type ActionTarget } from "@/components/billing/period-actions"
import { PeriodStatus } from "@/components/projects/billing/period-status"
import { PeriodFigures } from "@/components/projects/overview/period-figures"
import { PeriodDetailSheet } from "@/components/projects/period-detail-sheet"
import { TaskView } from "@/components/task-view/task-view"
import { TaskTableSkeleton } from "@/components/task-view/task-view-skeleton"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/empty-state"
import { daysLeft, type SelectedPeriod } from "@/lib/billing/period-selection"

/** The project Overview: one period at a time — its numbers, then its work. A fixed fee reads the project to date. */
export function ProjectOverviewMain({
  projectId,
  projectName,
  billingType,
  model,
  selected,
  onSelect,
  onLogTime,
}: {
  projectId: Id<"projects">
  projectName: string
  billingType: "fixed" | "retainer" | "t_and_m" | "non_billable"
  model: ProjectBillingPeriods | null
  selected: SelectedPeriod
  onSelect: (key: string) => void
  onLogTime: () => void
}) {
  const fixed = billingType === "fixed"
  // "October" for a month, "Feb – Apr" for a rollover cycle.
  const month = selected.label.replace(/ \d{4}$/, "")

  return (
    <div className="@container flex flex-col">
      {fixed ? (
        <h2 className="text-base leading-7 font-semibold">Project to date</h2>
      ) : (
        <PeriodSwitcher projectId={projectId} projectName={projectName} model={model} selected={selected} onSelect={onSelect} />
      )}

      {model ? <PeriodFigures projectId={projectId} periodKey={selected.key} model={model} /> : null}

      <div className="-mx-1 mt-2">
        <Suspense fallback={<TaskTableSkeleton rows={4} />}>
          <TaskView
            surface="project"
            projectId={projectId}
            fromLabel={projectName}
            embedded
            workTitle={fixed ? "Work" : `Work in ${month}`}
            workedIn={fixed ? null : { from: selected.start, to: selected.end }}
            workEmpty={
              <EmptyState
                className="py-10"
                art={fixed ? "checklistDone" : "clock"}
                size="sm"
                title={fixed ? "No active tasks" : `No time logged in ${month}`}
                action={
                  selected.isCurrent && !fixed ? (
                    <Button variant="outline" size="sm" onClick={onLogTime}>
                      Log time
                    </Button>
                  ) : undefined
                }
              />
            }
          />
        </Suspense>
      </div>
    </div>
  )
}

/** ‹ › December 2026 · 8 days left ⋯ */
function PeriodSwitcher({
  projectId,
  projectName,
  model,
  selected,
  onSelect,
}: {
  projectId: Id<"projects">
  projectName: string
  model: ProjectBillingPeriods | null
  selected: SelectedPeriod
  onSelect: (key: string) => void
}) {
  const actions = usePeriodActions()
  const [entriesOpen, setEntriesOpen] = useState(false)
  const row = selected.row
  const left = model ? daysLeft(model.timezoneToday, selected.end) : 0
  const target: ActionTarget = {
    projectId,
    projectName,
    currency: model?.currency ?? "USD",
    period: selected,
    invoice: row?.invoice ?? null,
  }
  const { prevKey, nextKey } = selected
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-ui">
      <div className="-ml-1.5 flex">
        <Button variant="ghost" size="icon-sm" aria-label="Previous period" disabled={!prevKey} onClick={() => prevKey && onSelect(prevKey)}>
          <ChevronLeftIcon />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Next period" disabled={!nextKey} onClick={() => nextKey && onSelect(nextKey)}>
          <ChevronRightIcon />
        </Button>
      </div>
      <h2 className="text-base font-semibold">{selected.label}</h2>
      {selected.isCurrent ? (
        <span className="text-muted-foreground">
          {left} {left === 1 ? "day" : "days"} left
        </span>
      ) : row && model ? (
        <PeriodStatus row={row} periods={model.periods} todayStr={model.timezoneToday} />
      ) : null}
      <PeriodMenu
        label={`${selected.label} actions`}
        worksheet={{ projectId, row: row ?? { ...selected, closeId: null } }}
        onViewEntries={() => setEntriesOpen(true)}
        undoItems={row?.undo ?? []}
        onUndo={(item) => actions.undo(target, item)}
      />
      {selected.isCurrent ? null : (
        <Button variant="quiet" size="sm" className="ml-auto" onClick={() => onSelect(selected.currentKey)}>
          Current period
        </Button>
      )}
      <PeriodDetailSheet
        open={entriesOpen}
        onOpenChange={setEntriesOpen}
        projectId={projectId}
        periodStart={selected.start}
        periodEnd={selected.end}
        periodLabel={selected.label}
        currency={model?.currency ?? "USD"}
      />
      {actions.dialogs}
    </div>
  )
}
