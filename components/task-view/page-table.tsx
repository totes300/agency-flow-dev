"use client"

import { useCallback, useState, type CSSProperties } from "react"
import { FileIcon, HouseIcon } from "lucide-react"
import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { PageTaskCell, PageTaskRow } from "@/convex/sitemap/read"
import { ChevronDownNavIcon, ChevronRightNavIcon, LockNavIcon, PlusNavIcon } from "@/components/icons/nav-icons"
import { StatusIcon } from "@/components/icons/status-icon"
import { assigneeNames } from "@/components/tasks/assignees"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { GROUP_BAR_CLASS, GroupHeaderContent } from "@/components/task-view/group-header"
import { pageProgress, type PageLine } from "@/components/task-view/page-table-model"
import type { TaskRowModel } from "@/components/task-view/row-model"
import { TreeLine } from "@/components/task-view/task-row"
import { cn } from "@/lib/utils"

export type PageTableData = NonNullable<FunctionReturnType<typeof api.sitemap.pages.byPage>>
type Job = PageTableData["jobs"][number]
type PageId = Id<"sitemapPages">

/** Tracks and the widths they add up to. With less room the count goes first, then, as beside an open task, the status names. */
const full = (jobs: number) => ({ columns: `minmax(148px,260px) repeat(${jobs},minmax(116px,144px)) 64px`, minWidth: 212 + jobs * 116, maxWidth: 324 + jobs * 144 })
const medium = (jobs: number) => ({ columns: `minmax(132px,1fr) repeat(${jobs},112px)`, minWidth: 132 + jobs * 112, maxWidth: undefined })
const compact = (jobs: number) => ({ columns: `minmax(120px,1fr) repeat(${jobs},minmax(52px,96px))`, minWidth: 120 + jobs * 52, maxWidth: undefined })

const ROW_CLASS = "grid [grid-template-columns:var(--page-cols)]"
/** Stays put while the jobs scroll sideways under it. */
const PAGE_COLUMN_CLASS = "sticky left-0 z-1 bg-background"

/** The tree: a level's indent, the fold button's slot, and where the first nested line runs (the middle of that slot). */
const INDENT = 16
const EDGE = 8
const SLOT = 24
const FIRST_LINE = EDGE + SLOT / 2

/**
 * "By page" on a project's Tasks tab (docs/prd-project-start.md §5): a row is
 * a page, a column is a job, a cell is that ordinary task's
 * status (who has it is in the label and on the task). Pages come from the
 * sitemap; the ones deleted there keep their tasks in a group at the bottom.
 */
export function PageTable({
  jobs,
  pages,
  removed,
  rowOf,
  beside: besideTask,
  focusedId,
  openId,
  onOpen,
  onToggle,
  onCreate,
}: {
  jobs: readonly Job[]
  pages: readonly PageLine[]
  removed: readonly PageTaskRow[]
  rowOf: (taskId: Id<"tasks">) => TaskRowModel | undefined
  /** A task is open on the right. */
  beside: boolean
  focusedId: Id<"tasks"> | null
  openId: string | null
  onOpen: (taskId: Id<"tasks">) => void
  onToggle: (pageId: PageId) => void
  /** Makes the task of an empty cell; absent for those who may not. */
  onCreate?: (pageId: PageId, job: string) => Promise<void>
}) {
  const [room, setRoom] = useState<number | null>(null)
  const fits = (layout: typeof full | typeof medium) => !besideTask && (room === null || room >= layout(jobs.length).minWidth)
  const counts = fits(full)
  const beside = !fits(medium)
  const { columns, minWidth, maxWidth } = (counts ? full : beside ? compact : medium)(jobs.length)
  // Reports once before the first paint, then with every new width.
  const measure = useCallback((el: HTMLDivElement) => {
    const observer = new ResizeObserver(() => setRoom(el.clientWidth))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const headClass = cn("flex h-9 items-center text-xs text-muted-foreground", beside ? "px-2.5" : "px-3")

  const renderRow = (row: PageTaskRow, line?: PageLine) => {
    const { done, total } = pageProgress(row, (id) => rowOf(id)?.category ?? null)
    return (
      <div key={row.pageId} role="row" className={cn(ROW_CLASS, "border-t border-border-subtle")}>
        <PageCell row={row} line={line} roomy={counts} onToggle={onToggle} />
        {jobs.map((job) => {
          const cell = row.cells.find((c) => c.job === job.key)
          return (
            <div key={job.key} role="cell" className="flex h-11 min-w-0 items-center p-1">
              <TaskCell
                cell={cell}
                task={cell?.state === "task" ? rowOf(cell.task._id) : undefined}
                place={`${row.name}, ${job.name}`}
                beside={beside}
                focusedId={focusedId}
                openId={openId}
                onOpen={onOpen}
                onCreate={onCreate && !row.removed ? () => onCreate(row.pageId, job.key) : undefined}
              />
            </div>
          )
        })}
        {counts ? (
          <div role="cell" className="flex h-11 items-center justify-end px-3 text-ui text-muted-foreground tabular-nums">
            {total > 0 ? `${done}/${total}` : null}
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div ref={measure} className="flex max-h-full min-w-0 flex-col">
      <div className="surface-float min-h-0 overflow-auto overscroll-x-contain rounded-xl" style={{ maxWidth }}>
        <div role="table" aria-label="Tasks by page" style={{ "--page-cols": columns, minWidth } as CSSProperties}>
          <div role="row" className={cn(ROW_CLASS, "sticky top-0 z-2 bg-background")}>
            <div role="columnheader" className={cn(headClass, PAGE_COLUMN_CLASS)}>
              Page
            </div>
            {jobs.map((job) => (
              <div key={job.key} role="columnheader" className={headClass}>
                <span className="truncate">{job.name}</span>
              </div>
            ))}
            {counts ? (
              <div role="columnheader" className={cn(headClass, "justify-end")}>
                Done
              </div>
            ) : null}
          </div>
          {pages.map((line) => renderRow(line.row, line))}
          {removed.length > 0 ? (
            <>
              <div role="row" className="border-t border-border-subtle p-1">
                <div role="cell" aria-colspan={jobs.length + (counts ? 2 : 1)} className={GROUP_BAR_CLASS}>
                  <span className="sticky left-2.5 flex min-w-0 items-center gap-2">
                    <GroupHeaderContent label="Not in the sitemap" count={removed.length} />
                  </span>
                </div>
              </div>
              {removed.map((row) => renderRow(row))}
            </>
          ) : null}
        </div>
      </div>
    </div>
  )
}

function PageCell({
  row,
  line,
  roomy,
  onToggle,
}: {
  row: PageTaskRow
  /** Absent for a deleted page: it has no place in the tree. */
  line?: PageLine
  roomy: boolean
  onToggle: (pageId: PageId) => void
}) {
  const trail = line?.trail ?? []
  const nested = trail.length > 0
  const Icon = line && row.level === 0 ? HouseIcon : FileIcon
  return (
    <div
      role="rowheader"
      className={cn(PAGE_COLUMN_CLASS, "flex h-11 min-w-0 items-center gap-2 pr-2 text-sm")}
      style={{ paddingLeft: EDGE + trail.length * INDENT }}
    >
      {trail.map((goesOn, i) => {
        const left = FIRST_LINE + i * INDENT
        const own = i === trail.length - 1
        return (
          <span key={i} aria-hidden="true" className="absolute -top-px bottom-0" style={{ left }}>
            {goesOn ? <TreeLine isLast={false} className="left-0" /> : null}
            {own ? (
              <span
                className="absolute top-0 left-0 h-1/2 rounded-bl-md border-b border-l"
                style={{ width: line?.folds ? INDENT - SLOT / 2 : INDENT + SLOT / 2 - 4 }}
              />
            ) : null}
          </span>
        )
      })}
      <span className="flex size-6 shrink-0 items-center justify-center">
        {line?.folds ? (
          <Button
            variant="quiet"
            size="icon-xs"
            className="aria-expanded:not-hover:bg-transparent"
            aria-expanded={!line.folded}
            aria-label={line.folded ? `Show the pages under ${row.name}` : `Hide the pages under ${row.name}`}
            onClick={() => onToggle(row.pageId)}
          >
            {line.folded ? <ChevronRightNavIcon strokeWidth={1.8} /> : <ChevronDownNavIcon strokeWidth={1.8} />}
          </Button>
        ) : null}
      </span>
      {nested || !roomy ? null : <Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />}
      <span className={cn("min-w-0 truncate", !nested && "font-medium")} title={row.name}>
        {row.name}
      </span>
      {line?.folded && roomy ? (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{line.under} under it</span>
      ) : null}
    </div>
  )
}

/** One button for a task and for an empty place, so the focus stays in the cell when its task is made. */
function TaskCell({
  cell,
  task,
  place,
  beside,
  focusedId,
  openId,
  onOpen,
  onCreate,
}: {
  cell: PageTaskCell | undefined
  task: TaskRowModel | undefined
  /** "Home, Design" */
  place: string
  beside: boolean
  focusedId: Id<"tasks"> | null
  openId: string | null
  onOpen: (taskId: Id<"tasks">) => void
  onCreate?: () => Promise<void>
}) {
  const [creating, setCreating] = useState(false)

  if (cell?.state === "hidden") {
    return (
      <span className="flex min-w-0 items-center gap-2 px-2 text-ui text-muted-foreground" title="There is a task here that you can’t see">
        <LockNavIcon size={14} aria-hidden="true" className="shrink-0" />
        <span className={beside ? "sr-only" : "truncate"}>No access</span>
        <span className="sr-only">: there is a task here that you can’t see</span>
      </span>
    )
  }
  if (!task && !onCreate) return <span className="sr-only">No task</span>

  const create = async () => {
    if (creating || !onCreate) return
    setCreating(true)
    await onCreate()
    setCreating(false)
  }
  const taskId = task?.task._id
  const isOpen = taskId !== undefined && openId === taskId
  const label = task
    ? [place, task.status?.name, assigneeNames(task.assignees)].filter(Boolean).join(", ")
    : `Create the task ${place}`
  return (
    <button
      type="button"
      data-task-id={taskId}
      data-focused={(taskId !== undefined && focusedId === taskId) || undefined}
      aria-label={label}
      aria-current={isOpen || undefined}
      aria-busy={creating || undefined}
      title={task ? label : "Create this task"}
      onClick={() => (taskId ? onOpen(taskId) : void create())}
      className={cn(
        // The margins keep a cell stepped to with J/K clear of the header and the page column.
        "flex h-9 w-full min-w-0 scroll-mt-12 scroll-mb-4 scroll-ml-66 items-center gap-2 overflow-hidden rounded-lg text-left text-ui text-muted-foreground transition focus-ring",
        beside ? "px-1.5" : "px-2",
        isOpen ? "bg-primary/10" : "hover:bg-muted data-focused:bg-muted",
        !task && !creating && "reveal hover:opacity-100",
      )}
    >
      {task ? (
        <>
          {task.status ? <StatusIcon icon={task.status.icon} color={task.status.color} /> : null}
          {beside ? null : <span className="min-w-0 flex-1 truncate">{task.status?.name}</span>}
        </>
      ) : creating ? (
        <Spinner />
      ) : (
        <PlusNavIcon size={14} />
      )}
    </button>
  )
}

export function PageTableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="surface-float overflow-hidden rounded-xl" style={{ maxWidth: full(4).maxWidth }} aria-hidden="true">
      <div className="h-9" />
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex h-11 items-center gap-8 border-t border-border-subtle pr-3 pl-10">
          <Skeleton className={cn("h-3.5 shrink-0", i % 2 === 0 ? "w-24" : "w-32")} />
          <span className="flex-1" />
          {Array.from({ length: 4 }).map((_, j) => (
            <Skeleton key={j} className="h-3.5 w-20 max-sm:hidden" />
          ))}
        </div>
      ))}
    </div>
  )
}
