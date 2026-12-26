"use client"
import { useCallback, useEffect, useRef, useState } from "react"
import { useMutation, useQuery } from "convex/react"
import {
  CalendarIcon,
  CalendarPlusIcon,
  CheckIcon,
  CircleCheckIcon,
  ClockIcon,
  DollarSignIcon,
  FolderIcon,
  MoreHorizontalIcon,
  SignalIcon,
  SunIcon,
  TagIcon,
  TagsIcon,
  TimerIcon,
  UserIcon,
  UsersIcon,
  CalendarArrowUpIcon,
} from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { PRIORITY_LABELS } from "@/convex/tasks/model"
import { UserAvatar } from "@/components/user-avatar"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Tag } from "@/components/ui/tag"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { PriorityIcon } from "@/components/icons/priority-icon"
import { StatusIcon } from "@/components/icons/status-icon"
import { CategoryBadge } from "@/components/category-badge"
import { InlineTimeCell } from "@/components/tasks/inline-time-cell"
import { TaskPlanSection } from "@/components/planner/task-plan-section"
import { AssigneeAvatars } from "@/components/task-view/columns"
import { assigneeNames, assigneeSummary } from "@/components/tasks/assignees"
import { parseDuration } from "@/lib/duration"
import { formatHoursShort, formatShortDate, formatTimestampDate, isOverdue } from "@/lib/format"
import { toastError } from "@/lib/toast-helpers"
import { cn } from "@/lib/utils"
import type { PropertyMenuKind } from "@/components/task-view/property-menus"
import type { MemberRef, TaskRowModel } from "@/components/task-view/row-model"
import type { DetailSun, TaskDetailDTO } from "@/components/task-detail/use-task-detail"
import { Input } from "@/components/ui/input"

export type PropertiesLayout = "stack" | "sidebar" | "inline"

/**
 * One property row. `stacked` = label above the value (the drawer's
 * property column); `sidebar` = label left, value right (the full page's
 * Linear-style sidebar); `inline` = icon + label left (kept for callers).
 */
export function MetadataRow({
  icon: Icon,
  label,
  children,
  variant = "inline",
  wide = false,
}: {
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>
  label: string
  children: React.ReactNode
  variant?: "inline" | "stacked" | "sidebar"
  /** Sidebar only: the label above, so the value gets the full width. */
  wide?: boolean
}) {
  if (variant === "stacked") {
    return (
      <div className="group/metadata py-1.5">
        <span className="text-2xs font-medium text-muted-foreground">{label}</span>
        <div className="mt-1 min-w-0 rounded-md py-0.5 text-ui font-normal text-foreground transition-colors hover:bg-accent -mx-2 px-2 cursor-default">{children}</div>
      </div>
    )
  }

  if (variant === "sidebar") {
    return (
      <div className={cn("group/metadata grid min-h-8", wide ? "gap-1 pt-1.5" : "grid-cols-[92px_minmax(0,1fr)] items-center")}>
        <span className="truncate pl-1.5 text-ui text-muted-foreground">{label}</span>
        <div className="min-w-0 rounded-md px-1.5 py-1 text-ui text-foreground transition-colors hover:bg-accent">{children}</div>
      </div>
    )
  }

  return (
    <div className="flex items-center min-h-9 py-1">
      <div className="flex items-center gap-2.5 w-32.5 shrink-0">
        <Icon className="size-4 text-muted-foreground" strokeWidth={1.75} />
        <span className="text-ui font-medium text-muted-foreground">{label}</span>
      </div>
      <div className="flex-1 min-w-0 px-2 py-1 -mx-2 rounded-md transition-colors hover:bg-accent cursor-default">{children}</div>
    </div>
  )
}

/**
 * The single task property panel (docs/prd-tasks-refactor.md §6.2, U9):
 * stacked in the drawer's property column (the current drawer, plus
 * Priority, Labels, Start date and the Today row), as a label-left sidebar on
 * the full page. Status, priority, assignees, category, labels, the dates and
 * the project open the shared `PropertyMenu` (Linear-style searchable menus,
 * §11.9) — no legacy reference data; estimate and billing keep their inline
 * editors; Today is the sun (D9). Members see project, category and billing
 * read-only (D5); a sub-task's project is its parent's (T8).
 *
 * `inline` is the panel's "Below the title" layout: one quiet line with the
 * status, assignees, due date and category that are set, everything else
 * behind its "…" (`expanded`, held by the panel so it survives stepping).
 */
export function TaskProperties({
  task,
  row,
  isAdmin,
  layout,
  sun,
  openMenu,
  memberById,
  expanded = false,
  onExpandedChange,
}: {
  task: TaskDetailDTO
  row: TaskRowModel
  memberById: ReadonlyMap<Id<"users">, MemberRef>
  isAdmin: boolean
  layout: PropertiesLayout
  sun: DetailSun
  openMenu: (kind: PropertyMenuKind, taskId: Id<"tasks">, anchor: HTMLElement) => void
  /** `inline` only: the properties behind the "…" are shown. */
  expanded?: boolean
  onExpandedChange?: (expanded: boolean) => void
}) {
  const variant = layout === "stack" ? "stacked" : "sidebar"
  const billable = useBillableToggle(task._id, task.billable)
  const createdBy = memberById.get(task.createdBy) ?? null
  const open = (kind: PropertyMenuKind) => (e: React.MouseEvent<HTMLElement>) => openMenu(kind, task._id, e.currentTarget)
  // D5: members cannot change project or work category; a sub-task moves with its parent (T8).
  const canEditCategory = isAdmin
  const canEditProject = isAdmin && !task.parentTaskId

  const statusCell = row.status ? (
    <PropertyButton onClick={open("status")} anchor="status" label={`Status: ${row.status.name}`}>
      <StatusIcon icon={row.status.icon} color={row.status.color} className="size-3.5" />
      <span className="truncate">{row.status.name}</span>
    </PropertyButton>
  ) : (
    <Skeleton className="h-5 w-24" />
  )
  const priorityCell = (
    <PropertyButton onClick={open("priority")} anchor="priority" label={`Priority: ${PRIORITY_LABELS[task.priority]}`}>
      <PriorityIcon priority={task.priority} label={false} />
      <span className={cn(task.priority === 0 && "text-muted-foreground")}>
        {task.priority === 0 ? "Set priority" : PRIORITY_LABELS[task.priority]}
      </span>
    </PropertyButton>
  )
  const assigneeCell = (
    <PropertyButton
      onClick={open("assignee")}
      anchor="assignee"
      label={row.assignees.length > 0 ? `Assignees: ${assigneeNames(row.assignees)}` : "Add assignee"}
    >
      {row.assignees.length === 0 ? (
        <EmptyValue icon={UserIcon} quiet={layout === "inline"}>Add assignee</EmptyValue>
      ) : row.assignees.length === 1 ? (
        <>
          <UserAvatar size="xs" name={row.assignees[0].name} imageUrl={row.assignees[0].imageUrl} isAgent={row.assignees[0].isAgent} />
          <span className="truncate">{assigneeSummary(row.assignees)}</span>
        </>
      ) : (
        <>
          <AssigneeAvatars assignees={row.assignees} className="shrink-0" />
          {row.assignees.some((a) => a.isAgent) ? <span className="truncate">{assigneeSummary(row.assignees)}</span> : null}
        </>
      )}
    </PropertyButton>
  )
  const categoryBadge = row.workCategory ? <CategoryBadge name={row.workCategory.name} color={row.workCategory.color} /> : null
  const categoryCell = canEditCategory ? (
    <PropertyButton onClick={open("category")} anchor="category" label={row.workCategory ? `Category: ${row.workCategory.name}` : "Add category"}>
      {categoryBadge ?? <EmptyValue icon={TagIcon} quiet={layout === "inline"}>Add category</EmptyValue>}
    </PropertyButton>
  ) : (
    categoryBadge ?? <span className="text-ui text-muted-foreground">No category</span>
  )
  const labelsCell = (
    <PropertyButton onClick={open("labels")} anchor="labels" label="Labels" wrap>
      {row.labels.length > 0 ? (
        row.labels.map((label) => (
          <Tag key={label._id} hue={label.color}>
            {label.name}
          </Tag>
        ))
      ) : (
        <EmptyValue icon={TagsIcon} quiet={layout === "inline"}>Add label</EmptyValue>
      )}
    </PropertyButton>
  )
  const startCell = (
    <PropertyButton onClick={open("start")} anchor="start" label="Start date">
      {task.startDate ? (
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <CalendarIcon className="size-4 opacity-40" strokeWidth={1.75} />
          {formatShortDate(task.startDate)}
        </span>
      ) : (
        <EmptyValue icon={CalendarIcon} quiet={layout === "inline"}>Add start date</EmptyValue>
      )}
    </PropertyButton>
  )
  const dueOverdue = !row.isClosed && isOverdue(task.dueDate ?? undefined)
  const dueCell = (
    <PropertyButton onClick={open("due")} anchor="due" label="Due date">
      {task.dueDate ? (
        <span className={cn("flex items-center gap-1.5", dueOverdue ? "text-destructive" : "text-muted-foreground")}>
          <CalendarIcon className="size-4 opacity-40" strokeWidth={1.75} />
          {formatShortDate(task.dueDate)}
        </span>
      ) : (
        <EmptyValue icon={CalendarIcon} quiet={layout === "inline"}>Add due date</EmptyValue>
      )}
    </PropertyButton>
  )
  const estimateCell = <InlineEstimateCell taskId={task._id} estimate={task.estimateMinutes ?? undefined} quiet={layout === "inline"} />
  const billingCell = (
    <InlineBillableSelect billable={task.billable} isAdmin={isAdmin} onChange={billable.change} disabled={billable.loading} />
  )
  const projectLabel = row.project ? (row.client ? `${row.client.name} › ${row.project.name}` : row.project.name) : null
  const projectCell = canEditProject ? (
    <PropertyButton onClick={open("project")} anchor="project" label={projectLabel ? `Project: ${projectLabel}` : "Add project"}>
      {projectLabel ? (
        <span className="truncate text-muted-foreground">{projectLabel}</span>
      ) : (
        <EmptyValue icon={FolderIcon} quiet={layout === "inline"}>Add project</EmptyValue>
      )}
    </PropertyButton>
  ) : (
    <span className={"block truncate text-ui text-muted-foreground"}>
      {projectLabel ?? "No project"}
    </span>
  )
  const todayRow = sun.state.kind === "hidden" ? null : (
    <MetadataRow icon={SunIcon} label="Today" variant={variant}>
      <TodayCell sun={sun} />
    </MetadataRow>
  )
  const createdRows = (
    <>
      {createdBy ? (
        <MetadataRow icon={UserIcon} label="Created by" variant={variant}>
          <div className="flex items-center gap-1.5">
            <UserAvatar size="xs" name={createdBy.name} imageUrl={createdBy.imageUrl ?? undefined} isAgent={createdBy.isAgent} />
            <span className="text-ui text-foreground">{createdBy.name}</span>
          </div>
        </MetadataRow>
      ) : null}
      <MetadataRow icon={CalendarPlusIcon} label="Created on" variant={variant}>
        <span className="text-ui text-foreground">
          {formatTimestampDate(task.createdAt)}
        </span>
      </MetadataRow>
    </>
  )

  const billableDialog = (
    <AlertDialog open={billable.dialog.open} onOpenChange={(o) => { if (!o) billable.dismiss() }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Update existing time entries?</AlertDialogTitle>
          <AlertDialogDescription>
            This task has {billable.mismatchedCount ?? 0} time{" "}
            {(billable.mismatchedCount ?? 0) === 1 ? "entry" : "entries"} marked as{" "}
            {billable.dialog.target ? "non-billable" : "billable"}.
            Would you like to update them too?
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="outline" onClick={() => billable.confirm(false)}>
            Only future entries
          </AlertDialogAction>
          <AlertDialogAction onClick={() => billable.confirm(true)}>Update all</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )

  if (layout === "inline") {
    const lineItem = "w-auto max-w-56 rounded-md px-2 py-1 text-sm hover:bg-accent"
    return (
      <>
        <div className="-mx-2 flex flex-wrap items-center gap-x-1 text-muted-foreground">
          {row.status ? (
            <PropertyButton onClick={open("status")} anchor="status" label={`Status: ${row.status.name}`} className={cn(lineItem, "font-medium text-foreground")}>
              <StatusIcon icon={row.status.icon} color={row.status.color} className="size-3.5" />
              <span className="truncate">{row.status.name}</span>
            </PropertyButton>
          ) : (
            <Skeleton className="mx-2 h-5 w-24" />
          )}
          {row.assignees.length > 0 ? (
            <PropertyButton
              onClick={open("assignee")}
              anchor="assignee"
              label={`Assignees: ${assigneeNames(row.assignees)}`}
              className={lineItem}
            >
              <span className="truncate">{assigneeSummary(row.assignees)}</span>
            </PropertyButton>
          ) : null}
          {task.dueDate ? (
            <PropertyButton
              onClick={open("due")}
              anchor="due"
              label={`Due date: ${formatShortDate(task.dueDate)}`}
              className={cn(lineItem, dueOverdue && "text-destructive")}
            >
              {formatShortDate(task.dueDate)}
            </PropertyButton>
          ) : null}
          {row.workCategory ? (
            canEditCategory ? (
              <PropertyButton onClick={open("category")} anchor="category" label={`Category: ${row.workCategory.name}`} className={lineItem}>
                <span className="truncate">{row.workCategory.name}</span>
              </PropertyButton>
            ) : (
              <span className="px-2 py-1 text-sm">{row.workCategory.name}</span>
            )
          ) : null}
          <Button
            variant="quiet"
            size="icon-xs"
            aria-expanded={expanded}
            aria-label={expanded ? "Hide the other properties" : "Show all properties"}
            title={expanded ? "Hide the other properties" : "Show all properties"}
            onClick={() => onExpandedChange?.(!expanded)}
          >
            <MoreHorizontalIcon />
          </Button>
        </div>
        {expanded ? (
          <div className="-mx-1.5 mt-2 grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-x-8">
            <MetadataRow icon={SignalIcon} label="Priority" variant={variant}>{priorityCell}</MetadataRow>
            {row.assignees.length === 0 ? <MetadataRow icon={UsersIcon} label="Assignees" variant={variant}>{assigneeCell}</MetadataRow> : null}
            {task.dueDate ? null : <MetadataRow icon={CalendarIcon} label="Due date" variant={variant}>{dueCell}</MetadataRow>}
            {row.workCategory ? null : <MetadataRow icon={TagIcon} label="Category" variant={variant}>{categoryCell}</MetadataRow>}
            <MetadataRow icon={TagsIcon} label="Labels" variant={variant}>{labelsCell}</MetadataRow>
            <MetadataRow icon={FolderIcon} label="Project" variant={variant}>{projectCell}</MetadataRow>
            <MetadataRow icon={DollarSignIcon} label="Billing" variant={variant}>{billingCell}</MetadataRow>
            <MetadataRow icon={CalendarArrowUpIcon} label="Start date" variant={variant}>{startCell}</MetadataRow>
            <MetadataRow icon={ClockIcon} label="Estimate" variant={variant}>{estimateCell}</MetadataRow>
            <MetadataRow icon={TimerIcon} label="Tracked" variant={variant}>{formatHoursShort(task.trackedMinutes)}</MetadataRow>
            {todayRow}
            {createdRows}
            <div className="col-span-full">
              <TaskPlanSection taskId={task._id} isAdmin={isAdmin} variant={variant} />
            </div>
          </div>
        ) : null}
        {billableDialog}
      </>
    )
  }

  return (
    <div className={cn(layout === "stack" ? "flex min-h-full flex-col px-4.5 pb-5" : "flex flex-col gap-5 px-3.5 py-4")}>
      {layout === "stack" ? (
        <div className="flex flex-col">
          <div className="pb-4 pt-8">
            <span className="text-xs font-medium text-muted-foreground">Properties</span>
          </div>

          <div className="pb-4 mb-4 border-b border-border-subtle">
            <MetadataRow icon={CircleCheckIcon} label="Status" variant={variant}>{statusCell}</MetadataRow>
            <MetadataRow icon={SignalIcon} label="Priority" variant={variant}>{priorityCell}</MetadataRow>
            <MetadataRow icon={UsersIcon} label="Assignees" variant={variant}>{assigneeCell}</MetadataRow>
            <MetadataRow icon={TagIcon} label="Category" variant={variant}>{categoryCell}</MetadataRow>
            <MetadataRow icon={TagsIcon} label="Labels" variant={variant}>{labelsCell}</MetadataRow>
          </div>

          <div className="pb-4 mb-4 border-b border-border-subtle">
            <MetadataRow icon={CalendarArrowUpIcon} label="Start date" variant={variant}>{startCell}</MetadataRow>
            <MetadataRow icon={CalendarIcon} label="Due date" variant={variant}>{dueCell}</MetadataRow>
            <MetadataRow icon={ClockIcon} label="Estimate" variant={variant}>{estimateCell}</MetadataRow>
            <MetadataRow icon={TimerIcon} label="Tracked" variant={variant}>
              <span className="text-ui text-foreground">{formatHoursShort(task.trackedMinutes)}</span>
            </MetadataRow>
          </div>

          <div className="pb-4 mb-4 border-b border-border-subtle">
            <MetadataRow icon={DollarSignIcon} label="Billing" variant={variant}>{billingCell}</MetadataRow>
            <MetadataRow icon={FolderIcon} label="Project" variant={variant}>{projectCell}</MetadataRow>
          </div>

          <div className="mb-4 border-b border-border-subtle pb-4">
            {todayRow}
            <TaskPlanSection taskId={task._id} isAdmin={isAdmin} variant="stacked" />
          </div>

          <div>{createdRows}</div>
        </div>
      ) : (
        <>
          <SidebarGroup title="Properties">
            <MetadataRow icon={CircleCheckIcon} label="Status" variant={variant}>{statusCell}</MetadataRow>
            <MetadataRow icon={SignalIcon} label="Priority" variant={variant}>{priorityCell}</MetadataRow>
            <MetadataRow icon={UsersIcon} label="Assignees" variant={variant}>{assigneeCell}</MetadataRow>
            <MetadataRow icon={TagsIcon} label="Labels" variant={variant}>{labelsCell}</MetadataRow>
          </SidebarGroup>
          <SidebarGroup title="Work">
            <MetadataRow icon={FolderIcon} label="Project" variant={variant}>{projectCell}</MetadataRow>
            <MetadataRow icon={TagIcon} label="Category" variant={variant}>{categoryCell}</MetadataRow>
            <MetadataRow icon={DollarSignIcon} label="Billing" variant={variant}>{billingCell}</MetadataRow>
          </SidebarGroup>
          <SidebarGroup title="Schedule">
            <MetadataRow icon={CalendarArrowUpIcon} label="Start date" variant={variant}>{startCell}</MetadataRow>
            <MetadataRow icon={CalendarIcon} label="Due date" variant={variant}>{dueCell}</MetadataRow>
            {todayRow}
            <TaskPlanSection taskId={task._id} isAdmin={isAdmin} variant={variant} />
          </SidebarGroup>
          <SidebarGroup title="Time">
            <MetadataRow icon={ClockIcon} label="Estimate" variant={variant}>{estimateCell}</MetadataRow>
            <MetadataRow icon={TimerIcon} label="Tracked" variant={variant}>
              <div className="group/row -ml-1">
                <InlineTimeCell
                  taskId={task._id}
                  totalMinutes={task.trackedMinutes}
                  isDone={row.isClosed}
                  hasProject={task.projectId !== null}
                  isBillable={task.billable}
                />
              </div>
            </MetadataRow>
          </SidebarGroup>
          <SidebarGroup title="Details">{createdRows}</SidebarGroup>
        </>
      )}

      {billableDialog}
    </div>
  )
}

function SidebarGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <h4 className="mb-1 px-1.5 text-xs font-medium text-muted-foreground">{title}</h4>
      {children}
    </div>
  )
}

/** A quiet value button that opens the shared property menu. */
function PropertyButton({
  onClick,
  anchor,
  label,
  wrap = false,
  className,
  children,
}: {
  onClick: (e: React.MouseEvent<HTMLElement>) => void
  anchor: PropertyMenuKind
  label: string
  wrap?: boolean
  className?: string
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      data-menu-anchor={anchor}
      onClick={onClick}
      className={cn("flex w-full min-w-0 items-center gap-1.5 py-0.5 text-left text-ui focus-ring", wrap && "flex-wrap gap-1", className)}
    >
      {children}
    </button>
  )
}

/** An unset property: its icon and an "Add …" prompt, muted. */
function EmptyValue({
  icon: Icon,
  quiet = false,
  children,
}: {
  /** Just "Empty": the row's label already says what is missing. */
  quiet?: boolean
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>
  children: React.ReactNode
}) {
  if (quiet) return <span className="text-muted-foreground">Empty</span>
  return (
    <span className="flex items-center gap-1.5 text-muted-foreground">
      <Icon className="size-4" strokeWidth={1.75} />
      {children}
    </span>
  )
}

/** "Add to {whose} today" / "In {whose} today" / "Assign first" (D9, `sun.ts`); with several people it opens their menu. */
function TodayCell({ sun }: { sun: DetailSun }) {
  const { state } = sun
  if (state.kind === "hidden") return null
  if (state.kind === "disabled") {
    return (
      <span className="flex items-center gap-1.5 py-0.5 text-ui text-muted-foreground" title={state.label}>
        <SunIcon className="size-4" strokeWidth={1.75} />
        Assign first
      </span>
    )
  }
  const on = state.kind === "on"
  return (
    <button
      type="button"
      data-menu-anchor="today"
      data-today-cell
      onClick={(e) => sun.press(e.currentTarget)}
      title={state.label}
      {...(state.menu ? { "aria-haspopup": "dialog" } : { "aria-pressed": on })}
      className={cn("flex w-full min-w-0 items-center gap-1.5 py-0.5 text-left text-ui focus-ring", on ? "text-foreground" : "text-muted-foreground")}
    >
      <SunIcon className={cn("size-4 shrink-0", on && "text-today")} strokeWidth={on ? 2 : 1.75} />
      <span className="truncate">{on ? `In ${sun.whose} today` : state.menu ? "Add to today" : `Add to ${sun.whose} today`}</span>
    </button>
  )
}

/** Billable flag + the "update existing entries?" cascade (unchanged behaviour). */
function useBillableToggle(taskId: Id<"tasks">, billable: boolean) {
  const updateTask = useMutation(api.tasks.update)
  const bulkUpdateBillable = useMutation(api.timeEntries.bulkUpdateBillable)
  const [dialog, setDialog] = useState<{ open: boolean; target: boolean }>({ open: false, target: false })
  const mismatchedCount = useQuery(api.timeEntries.countMismatchedBillable, { taskId, targetBillable: !billable })

  const change = useCallback(
    async (checked: boolean) => {
      if (mismatchedCount === undefined) return
      if (mismatchedCount > 0) {
        setDialog({ open: true, target: checked })
        return
      }
      try {
        await updateTask({ id: taskId, billable: checked })
      } catch (err) {
        toastError(err, "Failed to update")
      }
    },
    [mismatchedCount, taskId, updateTask],
  )

  const confirm = useCallback(
    async (updateEntries: boolean) => {
      const { target } = dialog
      try {
        await updateTask({ id: taskId, billable: target })
        if (updateEntries) await bulkUpdateBillable({ taskId, isBillable: target })
      } catch (err) {
        toastError(err, "Failed to update")
      }
      setDialog({ open: false, target: false })
    },
    [bulkUpdateBillable, dialog, taskId, updateTask],
  )

  return {
    dialog,
    mismatchedCount,
    loading: mismatchedCount === undefined,
    change,
    confirm,
    dismiss: () => setDialog((s) => ({ ...s, open: false })),
  }
}

// ─── Inline estimate editor ──────────────────────────────────────────────────────

export function InlineEstimateCell({
  taskId,
  estimate,
  quiet = false,
}: {
  taskId: Id<"tasks">
  estimate?: number
  /** Shows a missing estimate as "Empty". */
  quiet?: boolean
}) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState("")
  const inputRef = useRef<HTMLInputElement>(null)
  const updateTask = useMutation(api.tasks.update)

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus()
      inputRef.current.select()
    }
  }, [editing])

  function handleOpen() {
    setValue(estimate ? formatHoursShort(estimate) : "")
    setEditing(true)
  }

  async function handleSave() {
    const trimmed = value.trim()
    if (!trimmed) {
      try {
        await updateTask({ id: taskId, estimate: null })
      } catch (err) {
        toastError(err, "Failed to update estimate")
      }
      setEditing(false)
      return
    }

    const minutes = parseDuration(trimmed)
    if (minutes === null) {
      setEditing(false)
      return
    }

    if (minutes !== estimate) {
      try {
        await updateTask({ id: taskId, estimate: minutes })
      } catch (err) {
        toastError(err, "Failed to update estimate")
      }
    }
    setEditing(false)
  }

  if (editing) {
    return (
      <Input
        ref={inputRef}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={handleSave}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) handleSave()
          if (e.key === "Escape") setEditing(false)
        }}
        placeholder="e.g. 2h 30m"
        aria-label="Estimate"
        variant="ghost"
        inputSize="sm"
      />
    )
  }

  return (
    <button
      type="button"
      onClick={handleOpen}
      aria-label={estimate ? `Estimate: ${formatHoursShort(estimate)}` : "Add estimate"}
      className="block w-full text-left text-ui text-foreground focus-ring"
    >
      {estimate ? formatHoursShort(estimate) : quiet ? (
        <EmptyValue icon={ClockIcon} quiet>Add estimate</EmptyValue>
      ) : (
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <ClockIcon className="size-4.5" strokeWidth={2} />
          <span className="text-ui">Add estimate</span>
        </span>
      )}
    </button>
  )
}

// ─── Inline billable select (dropdown) ───────────────────────────────────────

function InlineBillableSelect({
  billable,
  isAdmin,
  onChange,
  disabled,
}: {
  billable: boolean
  isAdmin: boolean
  onChange: (checked: boolean) => void
  disabled: boolean
}) {
  const label = billable ? "Billable" : "Non-billable"

  if (!isAdmin) {
    return <span className="text-ui text-foreground">{label}</span>
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          type="button"
          className={cn(
            "text-ui text-foreground transition-opacity focus-ring",
            disabled && "opacity-50 cursor-not-allowed",
          )}
        >
          {label}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-35">
        {([
          { value: true, label: "Billable" },
          { value: false, label: "Non-billable" },
        ] as const).map((opt) => (
          <DropdownMenuItem
            key={opt.label}
            onSelect={() => { if (opt.value !== billable) onChange(opt.value) }}
          >
            {opt.label}
            {opt.value === billable && <CheckIcon className="ml-auto" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
