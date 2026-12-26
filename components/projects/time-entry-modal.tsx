"use client"
import { useState, useMemo, type ReactNode } from "react"
import { useMutation, useQuery } from "convex/react"
import { useConvexAuth } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Doc, Id } from "@/convex/_generated/dataModel"
import { SYSTEM_VIEWS, TASK_CATEGORIES, type TaskCategory, type TaskViewSpec } from "@/convex/tasks/model"
import { DialogClose } from "@/components/ui/dialog"
import {
  FormModal,
  FormModalBody,
  FormModalDescription,
  FormModalFooter,
  FormModalHeader,
  FormModalTitle,
} from "@/components/ui/form-modal"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { DatePicker } from "@/components/ui/date-picker"
import { Switch } from "@/components/ui/switch"
import { Field, FieldLabel, FieldDescription } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { UserAvatar } from "@/components/user-avatar"
import { CategoryBadge } from "@/components/category-badge"
import { Spinner } from "@/components/ui/spinner"
import { parseDuration, QUICK_DURATIONS } from "@/lib/duration"
import { formatDateToYMD, formatMinutes, parseYMDToLocalDate } from "@/lib/format"
import { anchorStartedAt, reanchorStartedAt, getYMDInTimezone } from "@/lib/workday"
import { useOrgTimezone } from "@/lib/hooks/use-org-timezone"
import { extractErrorMessage, toastError } from "@/lib/toast-helpers"
import { toast } from "sonner"
import {
  CheckIcon,
  ChevronsUpDownIcon,
  PlusIcon,
} from "lucide-react"

type Mode = "create" | "edit"

// Controller props — a single union to avoid "fields optional in create,
// required in edit" prop soup in consumers. The modal uses `mode` to pick.
type CreateProps = {
  mode: "create"
  entry?: undefined
}

type EditEntryLite = {
  _id: Id<"timeEntries">
  taskId: Id<"tasks">
  date: string
  /** Wall-clock start in epoch ms. Needed so a date change can re-anchor
   *  startedAt and keep the date/startedAt invariant satisfied server-side. */
  startedAt: number
  durationMinutes: number
  isBillable: boolean
  note: string | undefined
  /** Settled by a live close (N1) — the form is read-only. */
  closed: boolean
  /** The close's invoice, when it has one (picks the read-only copy). */
  invoiceId: Id<"invoices"> | undefined
  userId: Id<"users">
  // Entry-level billing category (sticky). The edit form shows this and an
  // explicit change re-resolves the rate server-side.
  snapshotCategoryId: Id<"workCategories"> | undefined
}

type EditProps = {
  mode: "edit"
  entry: EditEntryLite
}

type OrgMember = {
  _id: Id<"users">
  name: string
  imageUrl: string | undefined
  // Per-member default billing category — drives the create-form pre-fill.
  defaultWorkCategoryId?: Id<"workCategories"> | undefined
}

export type TimeEntryModalSharedProps = {
  projectId: Id<"projects">
  projectTeamMembers: Id<"users">[] | undefined
  isAdmin: boolean
  currentUserId: Id<"users"> | undefined
  orgMembers: OrgMember[] | undefined
  categories: Doc<"workCategories">[] | undefined
}

export function TimeEntryModal({
  open,
  onOpenChange,
  projectId,
  projectTeamMembers,
  isAdmin,
  currentUserId,
  orgMembers,
  categories,
  footerAction,
  ...modeProps
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** An extra action at the start of the footer, e.g. moving the entry to another period. */
  /** Told whether the form holds changes that are not saved. */
  footerAction?: (unsaved: boolean) => ReactNode
} & TimeEntryModalSharedProps &
  (CreateProps | EditProps)) {
  const { isAuthenticated } = useConvexAuth()
  // The project's non-archived tasks and sub-tasks (open + the newest closed),
  // read through the project preset of `listView` (§5.4, access-filtered).
  const projectList = useQuery(
    api.tasks.queries.listView,
    isAuthenticated && open
      ? { surface: "project", projectId, spec: TASK_PICKER_SPEC, closedLimit: TASK_PICKER_CLOSED_LIMIT }
      : "skip",
  )
  const projectTasks = useMemo(() => {
    if (!projectList) return undefined
    const titleById = new Map([...projectList.parents, ...projectList.rows].map((t) => [t._id, t.title]))
    return projectList.rows
        .map((t): TaskOption => ({
          _id: t._id,
          title: t.title,
          parentTitle: t.parentTaskId ? titleById.get(t.parentTaskId) : undefined,
          billable: t.billable,
          workCategoryId: t.workCategoryId ?? undefined,
          statusCategory: t.statusCategory ?? "backlog",
        }))
        .sort(
          (a, b) =>
            TASK_CATEGORIES.indexOf(a.statusCategory) - TASK_CATEGORIES.indexOf(b.statusCategory) ||
            a.title.localeCompare(b.title),
        )
  }, [projectList])
  const { timezone, isReady: timezoneReady } = useOrgTimezone()
  const createEntry = useMutation(api.timeEntries.create)
  const updateEntry = useMutation(api.timeEntries.update)
  const createTask = useMutation(api.tasks.create)

  const mode: Mode = modeProps.mode
  const editEntry = modeProps.mode === "edit" ? modeProps.entry : undefined
  // A closed entry is read-only; the backend guard rejects the mutation too.
  const isLocked = editEntry?.closed === true

  // Reset form state when the modal is reopened (keyed by entry id or "new")
  const formKey = mode === "edit" ? editEntry!._id : "new"

  return (
    <FormModal
      key={formKey}
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
    >
      <FormModalHeader>
        <FormModalTitle>
          {mode === "create" ? "Add time" : "Edit time entry"}
        </FormModalTitle>
        <FormModalDescription>
          {mode === "create"
            ? "Log time against a task on this project."
            : isLocked
              ? editEntry?.invoiceId
                ? "This entry is linked to an invoice and is read-only."
                : "This entry is in a closed period and is read-only."
              : "Adjust the details of this entry."}
        </FormModalDescription>
      </FormModalHeader>

      <TimeEntryModalForm
        mode={mode}
        editEntry={editEntry}
        isLocked={isLocked}
        projectTasks={projectTasks}
        projectTeamMembers={projectTeamMembers}
        isAdmin={isAdmin}
        currentUserId={currentUserId}
        orgMembers={orgMembers}
        categories={categories}
        timezone={timezone}
        timezoneReady={timezoneReady}
        footerAction={footerAction}
        onClose={() => onOpenChange(false)}
        onCreateTask={async (args) => {
          const id = await createTask({ ...args, projectId })
          return id
        }}
        onSubmitCreate={(args) => createEntry(args)}
        onSubmitUpdate={(args) => updateEntry(args)}
      />
    </FormModal>
  )
}

/** Every task of the project, sub-tasks included (time is logged on both). */
const TASK_PICKER_SPEC: TaskViewSpec = { ...SYSTEM_VIEWS.project.all.spec, showSubtasks: true }
const TASK_PICKER_CLOSED_LIMIT = 500

type TaskOption = {
  _id: Id<"tasks">
  title: string
  /** Set on a sub-task: many tasks have a "Design" or a "QA". */
  parentTitle: string | undefined
  billable: boolean
  workCategoryId: Id<"workCategories"> | undefined
  statusCategory: TaskCategory
}

/** The title, and the parent's muted after it on a sub-task. */
function TaskOptionLabel({ task }: { task: TaskOption }) {
  return (
    <span className="flex min-w-0 items-baseline gap-2">
      <span className="truncate">{task.title}</span>
      {task.parentTitle ? (
        <span className="min-w-0 shrink-3 truncate text-xs text-muted-foreground">{task.parentTitle}</span>
      ) : null}
    </span>
  )
}

function TimeEntryModalForm({
  mode,
  editEntry,
  isLocked,
  projectTasks,
  projectTeamMembers,
  isAdmin,
  currentUserId,
  orgMembers,
  categories,
  timezone,
  timezoneReady,
  footerAction,
  onClose,
  onCreateTask,
  onSubmitCreate,
  onSubmitUpdate,
}: {
  mode: Mode
  editEntry: EditEntryLite | undefined
  isLocked: boolean
  projectTasks: TaskOption[] | undefined
  projectTeamMembers: Id<"users">[] | undefined
  isAdmin: boolean
  currentUserId: Id<"users"> | undefined
  orgMembers: OrgMember[] | undefined
  categories: Doc<"workCategories">[] | undefined
  timezone: string
  timezoneReady: boolean
  footerAction?: (unsaved: boolean) => ReactNode
  onClose: () => void
  onCreateTask: (args: {
    title: string
    workCategoryId?: Id<"workCategories">
    assigneeIds?: Id<"users">[]
  }) => Promise<Id<"tasks">>
  onSubmitCreate: (args: {
    taskId: Id<"tasks">
    durationMinutes: number
    startedAt: number
    date: string
    isBillable: boolean
    note?: string
    userId?: Id<"users">
    workCategoryId?: Id<"workCategories">
  }) => Promise<Id<"timeEntries">>
  onSubmitUpdate: (args: {
    id: Id<"timeEntries">
    taskId?: Id<"tasks">
    durationMinutes?: number
    date?: string
    startedAt?: number
    isBillable?: boolean
    note?: string | null
    workCategoryId?: Id<"workCategories">
  }) => Promise<unknown>
}) {
  // ── Form state ─────────────────────────────────────────────────────────
  const [taskId, setTaskId] = useState<Id<"tasks"> | undefined>(
    editEntry?.taskId,
  )
  const [taskPickerOpen, setTaskPickerOpen] = useState(false)
  // For create mode, date defaults to org-tz today (not browser-local) so a
  // cross-tz user doesn't silently book entries to the wrong org day. We
  // initialize with `undefined` and resolve during render against the live
  // org timezone — by the time the user picks a date the picker will have
  // updated even if `orgSettings` finished loading mid-flow.
  const [date, setDate] = useState<Date | undefined>(() => {
    if (editEntry) return parseYMDToLocalDate(editEntry.date)
    return undefined
  })
  const orgTodayDate = parseYMDToLocalDate(getYMDInTimezone(new Date(), timezone))
  const effectiveDate = date ?? orgTodayDate
  const [durationInput, setDurationInput] = useState<string>(() =>
    editEntry ? formatMinutes(editEntry.durationMinutes) : "",
  )
  const [isBillable, setIsBillable] = useState<boolean>(
    editEntry?.isBillable ?? true,
  )
  // Explicit billing-category selection. Create: undefined means "let the
  // server resolve via the member-default chain" — the select still displays
  // the resolved pre-fill below. Edit: seeded with the entry's sticky category.
  const [categoryId, setCategoryId] = useState<Id<"workCategories"> | undefined>(
    editEntry?.snapshotCategoryId,
  )
  const [note, setNote] = useState<string>(editEntry?.note ?? "")
  const [memberId, setMemberId] = useState<Id<"users"> | undefined>(
    editEntry?.userId ?? currentUserId,
  )
  const [showAllMembers, setShowAllMembers] = useState(false)

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState("")

  // Inline task quick-create
  const [taskTitle, setTaskTitle] = useState("")
  const [taskCategoryId, setTaskCategoryId] = useState<
    Id<"workCategories"> | undefined
  >()
  const [taskAssigneeId, setTaskAssigneeId] = useState<Id<"users"> | undefined>(
    currentUserId,
  )
  const [creatingTask, setCreatingTask] = useState(false)

  // ── Derived ────────────────────────────────────────────────────────────
  const hasNoTasks = projectTasks !== undefined && projectTasks.length === 0
  const selectedTask = projectTasks?.find((t) => t._id === taskId)

  // The `categories` prop includes archived ones so an entry stamped under a
  // since-archived category still displays its name (parity with the project
  // table, which resolves names server-side). Only ACTIVE categories are
  // offered as options — archived ones are display-only.
  const activeCategories = useMemo(
    () => (categories ?? []).filter((c) => !c.archivedAt),
    [categories],
  )

  // When the task changes in create mode, default the billable switch to
  // the task's own `billable` setting — matches the server's default.
  function handleTaskChange(nextId: Id<"tasks">) {
    setTaskId(nextId)
    if (mode === "create") {
      const t = projectTasks?.find((tt) => tt._id === nextId)
      if (t) setIsBillable(t.billable)
    }
  }

  // Billing category is now an entry property (entry-billing-category-spec).
  // Create pre-fill mirrors the server chain: the entry OWNER's default, else
  // the task's category. The owner is the selected member (admin-on-behalf) or
  // the current user. An explicit pick (`categoryId`) overrides the pre-fill.
  const ownerId = isAdmin ? memberId : currentUserId
  const ownerDefaultCategoryId = useMemo(
    () => orgMembers?.find((m) => m._id === ownerId)?.defaultWorkCategoryId,
    [orgMembers, ownerId],
  )
  const selectedTaskCategoryId = selectedTask?.workCategoryId
  const prefillCategoryId =
    mode === "create"
      ? (ownerDefaultCategoryId ?? selectedTaskCategoryId)
      : editEntry?.snapshotCategoryId
  const effectiveCategoryId = categoryId ?? prefillCategoryId
  const effectiveCategory = useMemo(
    () =>
      categories?.find((c) => c._id === effectiveCategoryId) ?? undefined,
    [categories, effectiveCategoryId],
  )
  const taskCategory = useMemo(
    () => categories?.find((c) => c._id === selectedTaskCategoryId) ?? undefined,
    [categories, selectedTaskCategoryId],
  )
  // Muted hint when the create pre-fill came from the owner's default and it
  // differs from the task's category — so the user sees the divergence.
  const showDefaultDivergenceHint =
    mode === "create" &&
    !!ownerDefaultCategoryId &&
    effectiveCategoryId === ownerDefaultCategoryId &&
    !!taskCategory &&
    ownerDefaultCategoryId !== selectedTaskCategoryId

  // Member picker: project-team-first (default), "Show all" appends the rest.
  const { teamMembersInOrg, otherOrgMembers } = useMemo(() => {
    if (!orgMembers) return { teamMembersInOrg: [] as OrgMember[], otherOrgMembers: [] as OrgMember[] }
    const team = new Set(projectTeamMembers ?? [])
    const inTeam = orgMembers.filter((m) => team.has(m._id))
    const rest = orgMembers.filter((m) => !team.has(m._id))
    return { teamMembersInOrg: inTeam, otherOrgMembers: rest }
  }, [orgMembers, projectTeamMembers])

  const hasProjectTeam = teamMembersInOrg.length > 0
  // If the project has no team defined, the picker falls back to all org
  // members (no toggle).
  const shouldShowAllSection = !hasProjectTeam || showAllMembers

  const unsaved =
    editEntry !== undefined &&
    (taskId !== editEntry.taskId ||
      (effectiveDate && formatDateToYMD(effectiveDate)) !== editEntry.date ||
      durationInput.trim() !== formatMinutes(editEntry.durationMinutes) ||
      isBillable !== editEntry.isBillable ||
      categoryId !== editEntry.snapshotCategoryId ||
      note.trim() !== (editEntry.note ?? "").trim())

  async function handleQuickCreateTask() {
    const trimmed = taskTitle.trim()
    if (!trimmed || creatingTask) return
    setCreatingTask(true)
    try {
      const newId = await onCreateTask({
        title: trimmed,
        workCategoryId: taskCategoryId,
        assigneeIds: taskAssigneeId ? [taskAssigneeId] : undefined,
      })
      setTaskId(newId)
      // Default billable from categories falls back to true when no category
      // constraint is known yet — the task row won't be in `projectTasks`
      // until the query re-runs, so use the server default.
      setIsBillable(true)
      setTaskTitle("")
      toast.success("Task created")
    } catch (err) {
      toastError(err, "Failed to create task")
    } finally {
      setCreatingTask(false)
    }
  }

  async function handleSubmit(e?: React.FormEvent) {
    e?.preventDefault()
    if (isLocked) return
    setError("")

    // Block save until org timezone is loaded — anchoring with the fallback
    // tz could disagree with what the server uses to validate the entry's
    // date↔startedAt invariant.
    if (!timezoneReady) {
      setError("Loading workspace settings…")
      return
    }

    if (!taskId) {
      setError("Pick a task for this time entry.")
      return
    }
    if (!effectiveDate) {
      setError("Pick a date.")
      return
    }
    const minutes = parseDuration(durationInput)
    if (minutes === null) {
      setError("Enter a duration (e.g. 1:30, 1h 30m, 90).")
      return
    }

    setIsSubmitting(true)
    try {
      const dateStr = formatDateToYMD(effectiveDate)
      if (mode === "create") {
        await onSubmitCreate({
          taskId,
          durationMinutes: minutes,
          startedAt: anchorStartedAt(dateStr, minutes, timezone),
          date: dateStr,
          isBillable,
          note: note.trim() || undefined,
          userId: isAdmin && memberId ? memberId : undefined,
          // Only send an EXPLICIT selection; an untouched form lets the server
          // resolve via the member-default chain.
          workCategoryId: categoryId,
        })
        toast.success("Time logged")
      } else {
        const args: Parameters<typeof onSubmitUpdate>[0] = {
          id: editEntry!._id,
        }
        if (taskId !== editEntry!.taskId) args.taskId = taskId
        if (minutes !== editEntry!.durationMinutes) args.durationMinutes = minutes
        if (dateStr !== editEntry!.date) {
          // Server enforces the date↔startedAt invariant. Re-anchor here so
          // the entry's wall-clock time-of-day rides along to the new date.
          args.date = dateStr
          args.startedAt = reanchorStartedAt(editEntry!.startedAt, dateStr, timezone)
        }
        if (isBillable !== editEntry!.isBillable) args.isBillable = isBillable
        if (categoryId !== undefined && categoryId !== editEntry!.snapshotCategoryId) {
          args.workCategoryId = categoryId
        }
        const trimmedNote = note.trim()
        const currentNote = editEntry!.note ?? ""
        if (trimmedNote !== currentNote) {
          args.note = trimmedNote === "" ? null : trimmedNote
        }
        await onSubmitUpdate(args)
        toast.success("Entry updated")
      }
      onClose()
    } catch (err) {
      setError(extractErrorMessage(err, "Failed to save entry"))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <FormModalBody>
        {hasNoTasks && mode === "create" && !taskId && (
          <div className="rounded-lg border border-dashed bg-muted-subtle p-5">
            <p className="text-sm font-medium">No tasks yet on this project</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Time entries must belong to a task. Create one here to get started.
            </p>
            <div className="mt-4 flex flex-col gap-3">
              <Field>
                <FieldLabel htmlFor="quick-task-title">Title</FieldLabel>
                <Input
                  id="quick-task-title"
                  value={taskTitle}
                  onChange={(e) => setTaskTitle(e.target.value)}
                  placeholder="What's this task about?"
                  autoFocus
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field>
                  <FieldLabel htmlFor="quick-task-category">Category</FieldLabel>
                  <Select
                    value={taskCategoryId ?? ""}
                    onValueChange={(v) =>
                      setTaskCategoryId(v ? (v as Id<"workCategories">) : undefined)
                    }
                  >
                    <SelectTrigger id="quick-task-category" className="w-full">
                      <SelectValue placeholder="Optional" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {activeCategories.map((c) => (
                          <SelectItem key={c._id} value={c._id}>
                            <CategoryBadge name={c.name} color={c.color} />
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="quick-task-assignee">Assignee</FieldLabel>
                  <Select
                    value={taskAssigneeId ?? ""}
                    onValueChange={(v) =>
                      setTaskAssigneeId(v ? (v as Id<"users">) : undefined)
                    }
                  >
                    <SelectTrigger id="quick-task-assignee" className="w-full">
                      <SelectValue placeholder="Select a user" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {(orgMembers ?? []).map((m) => (
                          <SelectItem key={m._id} value={m._id}>
                            <span className="flex items-center gap-2">
                              <UserAvatar
                                name={m.name}
                                imageUrl={m.imageUrl}
                                size="sm"
                              />
                              {m.name}
                            </span>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              <div className="flex justify-end">
                <Button
                  type="button"
                  onClick={handleQuickCreateTask}
                  disabled={!taskTitle.trim() || creatingTask}
                  size="sm"
                >
                  {creatingTask ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <PlusIcon data-icon="inline-start" />
                  )}
                  {creatingTask ? "Creating…" : "Create task"}
                </Button>
              </div>
            </div>
          </div>
        )}

        <Field>
          <FieldLabel htmlFor="entry-task">Task</FieldLabel>
          {/* Searchable combobox (Popover+Command), not a plain Select —
              projects accumulate dozens of tasks and this is the form's
              primary field. Radix focuses it first on open (create mode),
              so type-to-find is the very first interaction. */}
          <Popover open={taskPickerOpen} onOpenChange={setTaskPickerOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                id="entry-task"
                variant="field"
                size="lg"
                role="combobox"
                aria-expanded={taskPickerOpen}
                disabled={
                  isLocked ||
                  projectTasks === undefined ||
                  projectTasks.length === 0
                }
                className="w-full justify-between"
              >
                {selectedTask ? (
                  <TaskOptionLabel task={selectedTask} />
                ) : (
                  <span className="text-muted-foreground">Select a task</span>
                )}
                <ChevronsUpDownIcon
                  aria-hidden className="text-muted-foreground"
                />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              className="w-[var(--radix-popover-trigger-width)] p-0"
              align="start"
            >
              <Command>
                <CommandInput placeholder="Search tasks…" />
                <CommandList>
                  <CommandEmpty>No tasks found.</CommandEmpty>
                  <CommandGroup>
                    {(projectTasks ?? []).map((t) => (
                      <CommandItem
                        key={t._id}
                        value={t._id}
                        keywords={t.parentTitle ? [t.title, t.parentTitle] : [t.title]}
                        onSelect={() => {
                          handleTaskChange(t._id)
                          setTaskPickerOpen(false)
                        }}
                      >
                        <TaskOptionLabel task={t} />
                        {taskId === t._id && (
                          <CheckIcon aria-hidden className="ml-auto" />
                        )}
                      </CommandItem>
                    ))}
                  </CommandGroup>
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        </Field>

        {/* Billing category — an entry property (defaults to the owner's
            default, else the task's category). It decides the billable rate. */}
        <Field>
          <FieldLabel htmlFor="entry-category">Category</FieldLabel>
          <Select
            value={effectiveCategoryId ?? ""}
            onValueChange={(v) =>
              setCategoryId(v ? (v as Id<"workCategories">) : undefined)
            }
            disabled={isLocked}
          >
            <SelectTrigger id="entry-category" className="w-full">
              <SelectValue placeholder="Select a category">
                {effectiveCategory ? (
                  <CategoryBadge
                    name={effectiveCategory.name}
                    color={effectiveCategory.color}
                  />
                ) : null}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {activeCategories.map((c) => (
                  <SelectItem key={c._id} value={c._id}>
                    <CategoryBadge name={c.name} color={c.color} />
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          {showDefaultDivergenceHint && taskCategory && (
            <FieldDescription>
              Your default · task is {taskCategory.name}
            </FieldDescription>
          )}
        </Field>

        {/* Single-column layout — Date and Duration stack full-width so the
            quick chips sit in one calm row instead of wrapping in a half
            column. */}
        <Field>
          <FieldLabel htmlFor="entry-date">Date</FieldLabel>
          <DatePicker
            id="entry-date"
            value={effectiveDate}
            onChange={setDate}
            disabled={isLocked || !timezoneReady}
          />
        </Field>

        <Field>
          <FieldLabel htmlFor="entry-duration">Duration</FieldLabel>
          <Input
            id="entry-duration"
            value={durationInput}
            onChange={(e) => setDurationInput(e.target.value)}
            // The placeholder doubles as the format hint — the old helper
            // line below the field moved here; the quick chips cover the
            // common values without typing at all.
            placeholder="1:30, 1h 30m, 90…"
            disabled={isLocked}
            inputMode="text"
            // Create mode leaves initial focus on the task picker (the
            // first empty required field); edit mode jumps straight to
            // the duration — that's what the user came to change.
            autoFocus={mode === "edit" && !isLocked}
          />
          {!isLocked && (
            <div className="flex flex-wrap gap-1.5 pt-1.5">
              {QUICK_DURATIONS.map((d) => (
                <Button
                  shape="pill"
                  key={d.label}
                  type="button"
                  onClick={() => setDurationInput(d.label)}
                  variant="outline"
                  size="xs"
                >
                  {d.label}
                </Button>
              ))}
            </div>
          )}
        </Field>

        <div className="flex items-center justify-between rounded-md border px-3 py-2">
          <div>
            <p className="text-sm font-medium">Billable</p>
            <p className="text-xs text-muted-foreground">
              Defaults to the task&apos;s billable setting.
            </p>
          </div>
          <Switch
            checked={isBillable}
            onCheckedChange={setIsBillable}
            disabled={isLocked}
            aria-label="Billable"
          />
        </div>

        {isAdmin && (
          <Field>
            <FieldLabel htmlFor="entry-member">Team member</FieldLabel>
            <Select
              value={memberId ?? ""}
              onValueChange={(v) => setMemberId(v as Id<"users">)}
              disabled={isLocked || mode === "edit"}
            >
              <SelectTrigger id="entry-member" className="w-full">
                <SelectValue placeholder="Select a team member" />
              </SelectTrigger>
              <SelectContent>
                {hasProjectTeam && (
                  <SelectGroup>
                    <SelectLabel>Project team</SelectLabel>
                    {teamMembersInOrg.map((m) => (
                      <SelectItem key={m._id} value={m._id}>
                        <span className="flex items-center gap-2">
                          <UserAvatar
                            name={m.name}
                            imageUrl={m.imageUrl}
                            size="sm"
                          />
                          {m.name}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                )}
                {shouldShowAllSection && otherOrgMembers.length > 0 && (
                  <>
                    {hasProjectTeam && <SelectSeparator />}
                    <SelectGroup>
                      <SelectLabel>All org members</SelectLabel>
                      {otherOrgMembers.map((m) => (
                        <SelectItem key={m._id} value={m._id}>
                          <span className="flex items-center gap-2">
                            <UserAvatar
                              name={m.name}
                              imageUrl={m.imageUrl}
                              size="sm"
                            />
                            {m.name}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </>
                )}
                {hasProjectTeam && !showAllMembers && otherOrgMembers.length > 0 && (
                  <div className="border-t px-2 py-1.5">
                    <Button
                      type="button"
                      variant="link"
                      size="inline"
                      onClick={(e) => {
                        e.preventDefault()
                        setShowAllMembers(true)
                      }}
                      className="text-xs text-muted-foreground"
                    >
                      Show all org members ({otherOrgMembers.length})
                    </Button>
                  </div>
                )}
              </SelectContent>
            </Select>
            {mode === "edit" && (
              <FieldDescription>
                Team member can&apos;t be changed after the entry is logged.
              </FieldDescription>
            )}
          </Field>
        )}

        <Field>
          <FieldLabel htmlFor="entry-note">Note</FieldLabel>
          <Textarea
            id="entry-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Optional details about this time"
            disabled={isLocked}
            rows={3}
          />
        </Field>

        {error && <p className="text-sm text-destructive">{error}</p>}
      </FormModalBody>

      <FormModalFooter>
        {footerAction ? <div className="mr-auto">{footerAction(unsaved)}</div> : null}
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={isSubmitting}>
            Cancel
          </Button>
        </DialogClose>
        {!isLocked && (
          <Button type="submit" disabled={isSubmitting || !timezoneReady}>
            {isSubmitting && (
              <Spinner data-icon="inline-start" />
            )}
            {mode === "create" ? "Add time" : "Save changes"}
          </Button>
        )}
      </FormModalFooter>
    </form>
  )
}
