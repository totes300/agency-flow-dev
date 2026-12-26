"use client"
import { useState, useMemo } from "react"
import { useQuery } from "convex/react"
import { useConvexAuth } from "convex/react"
import { useOrganization } from "@clerk/nextjs"
import { api } from "@/convex/_generated/api"
import { TimeEntriesTable } from "@/components/tasks/time-entries-table"
import { TimeLogForm } from "@/components/tasks/time-log-form"
import { TimeEntryModal } from "@/components/projects/time-entry-modal"
import { Button } from "@/components/ui/button"
import { Segmented, SegmentedItem } from "@/components/ui/segmented"
import { Skeleton } from "@/components/ui/skeleton"

import { formatHoursShort, getWeekBounds } from "@/lib/format"
import type { Id } from "@/convex/_generated/dataModel"

// ─── Types ──────────────────────────────────────────────────────────────────────

type TimeRange = "this_week" | "last_week" | "all"

const INITIAL_VISIBLE = 10

const RANGE_OPTIONS: { key: TimeRange; label: string }[] = [
  { key: "this_week", label: "This week" },
  { key: "last_week", label: "Last week" },
  { key: "all", label: "All" },
]

// ─── Component ──────────────────────────────────────────────────────────────────

export function TaskDetailTime({
  taskId,
  isBillable,
  subtaskMinutes = null,
}: {
  taskId: Id<"tasks">
  isBillable: boolean
  /** Everyone's time on the task's sub-tasks. Theirs, so not among the entries here; null when unknown. */
  subtaskMinutes?: number | null
}) {
  const { isAuthenticated } = useConvexAuth()
  const { membership } = useOrganization()
  const isAdmin = membership?.role === "org:admin"
  const currentUser = useQuery(api.users.current, isAuthenticated ? {} : "skip")
  const entries = useQuery(
    api.timeEntries.listByTask,
    isAuthenticated ? { taskId } : "skip",
  )
  // Reference data for the shared full edit modal (project-tab parity).
  const taskDetail = useQuery(
    api.tasks.queries.getDetail,
    isAuthenticated ? { taskId } : "skip",
  )
  // includeArchived: the table's Category column and the edit modal must show
  // a since-archived category's name (the modal offers only active options).
  const categories = useQuery(
    api.workCategories.list,
    isAuthenticated ? { includeArchived: true } : "skip",
  )
  const orgMembers = useQuery(
    api.orgMembers.listOrgMembers,
    isAuthenticated ? {} : "skip",
  )
  const projectId = taskDetail?.projectId ?? undefined

  // ─── Filter + pagination ────────────────────────────────────────────────────
  const [range, setRange] = useState<TimeRange>("all")
  const [showAll, setShowAll] = useState(false)
  const [editEntryId, setEditEntryId] = useState<Id<"timeEntries"> | null>(null)
  const editEntry = editEntryId
    ? entries?.find((e) => e._id === editEntryId)
    : undefined

  const filteredEntries = useMemo(() => {
    if (!entries) return []
    if (range === "all") return entries
    const bounds = range === "this_week" ? getWeekBounds(0) : getWeekBounds(-1)
    return entries.filter((e) => e.date >= bounds.start && e.date <= bounds.end)
  }, [entries, range])

  const visibleEntries = showAll ? filteredEntries : filteredEntries.slice(0, INITIAL_VISIBLE)
  const hasMore = filteredEntries.length > INITIAL_VISIBLE && !showAll
  const filteredTotal = filteredEntries.reduce((sum, e) => sum + e.durationMinutes, 0)

  // ─── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="flex flex-col gap-6">
      {/* ── Shared time-log form (same component as the header popover) ────── */}
      <div className="-mx-4 max-w-105">
        {/* A fresh form per task: the panel stays mounted from one task to the next, and what was typed
            (and a hidden Billable switch) must not be saved on another task. */}
        <TimeLogForm key={taskId} taskId={taskId} isBillable={isBillable} variant="embedded" />
      </div>

      {/* ── Filter bar ─────────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between">
        <Segmented
          size="sm"
          value={range}
          onValueChange={(next) => { setRange(next); setShowAll(false) }}
          aria-label="Period"
        >
          {RANGE_OPTIONS.map(({ key, label }) => (
            <SegmentedItem key={key} value={key}>{label}</SegmentedItem>
          ))}
        </Segmented>
        <span className="text-xs text-muted-foreground">
          {filteredEntries.length} {filteredEntries.length === 1 ? "entry" : "entries"} ·{" "}
          <span className="font-semibold text-foreground">
            {formatHoursShort(filteredTotal)}
          </span>
        </span>
      </div>

      {subtaskMinutes ? (
        <p className="-mt-3 text-xs text-muted-foreground tabular-nums">
          Sub-tasks: {formatHoursShort(subtaskMinutes)} by everyone, not included above
        </p>
      ) : null}

      {/* ── Entries table ──────────────────────────────────────────────────── */}
      {visibleEntries.length > 0 ? (
        <TimeEntriesTable
          entries={visibleEntries}
          isAdmin={isAdmin ?? false}
          currentUserId={currentUser?._id}
          categories={categories}
          onEditEntry={(entry) => setEditEntryId(entry._id)}
        />
      ) : entries ? (
        <div className="flex items-center justify-center rounded-lg border border-border-subtle py-10 text-sm text-muted-foreground">
          {range === "all" ? "No time entries yet" : "No entries this period"}
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-9.5" />
          ))}
        </div>
      )}

      {/* Show more */}
      {hasMore && (
        <Button
          variant="link"
          size="sm"
          onClick={() => setShowAll(true)}
          className="w-full text-xs text-muted-foreground"
        >
          Show all {filteredEntries.length} entries
        </Button>
      )}

      {/* Full edit modal — same component as the project Time tab, so an
          entry's date, duration, category, billable and note are all editable
          here too (team member stays read-only after logging). */}
      {editEntry && projectId && (
        <TimeEntryModal
          mode="edit"
          entry={{
            _id: editEntry._id,
            taskId: editEntry.taskId,
            date: editEntry.date,
            startedAt: editEntry.startedAt,
            durationMinutes: editEntry.durationMinutes,
            isBillable: editEntry.isBillable,
            note: editEntry.note,
            closed: editEntry.closeId !== undefined,
            invoiceId: editEntry.invoiceId,
            userId: editEntry.userId,
            snapshotCategoryId: editEntry.snapshotCategoryId,
          }}
          open={editEntryId !== null}
          onOpenChange={(o) => {
            if (!o) setEditEntryId(null)
          }}
          projectId={projectId}
          // Member picker is disabled in edit mode; it falls back to the full
          // org list, so the project team subset isn't needed here.
          projectTeamMembers={undefined}
          isAdmin={isAdmin ?? false}
          currentUserId={currentUser?._id}
          orgMembers={orgMembers ?? undefined}
          categories={categories}
        />
      )}
    </div>
  )
}
