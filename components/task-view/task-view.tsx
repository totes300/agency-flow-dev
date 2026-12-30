"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { ListTodoIcon, NetworkIcon, SearchXIcon } from "lucide-react"
import { usePathname, useSearchParams } from "next/navigation"
import { useConvexAuth, useMutation, useQuery } from "convex/react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import { agentCheck, withPerson } from "@/components/tasks/assignees"
import type { Id } from "@/convex/_generated/dataModel"
import type { TaskViewSpec, TaskViewSurface } from "@/convex/tasks/model"
import type { ParentRef } from "@/convex/tasks/read"
import { useGlide } from "@/lib/hooks/use-glide"
import { useIsAdmin } from "@/lib/hooks/use-is-admin"
import { useLastDefined } from "@/lib/hooks/use-last-defined"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { useRowSelection } from "@/lib/hooks/use-row-selection"
import { buildTaskUrl, parseTaskRef } from "@/lib/task-detail"
import { cn } from "@/lib/utils"
import { formatHoursShort } from "@/lib/format"
import { useToday } from "@/lib/hooks/use-today"
import { useLastInput } from "@/lib/motion"
import { toastError } from "@/lib/toast-helpers"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/empty-state"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { defaultSubtaskStatus } from "@/components/task-detail/subtask-model"
import { TaskDetailDrawer } from "@/components/task-detail/task-detail-drawer"
import { PanelDropPreview } from "@/components/task-detail/panel-controls"
import { useTaskPanel } from "@/components/task-detail/use-task-panel"
import { useToggleTaskTimer } from "@/components/task-view/use-toggle-task-timer"
import { TaskFormModal, type TaskFormDefaults } from "@/components/tasks/task-form-modal"
import { ComposeIcon, PanelNavIcon } from "@/components/icons/nav-icons"
import type { CellContext } from "@/components/task-view/columns"
import {
  PROJECT_CONTEXT_HIDDEN_PROPERTIES,
  PROJECT_CONTEXT_HIDDEN_GROUPS,
  fitCompactColumns,
  tableMinWidthFor,
  boardProperties,
  listColumns as listColumnsFor,
  visibleProperties,
  type ListLayout,
  type ViewContext,
} from "@/components/task-view/column-rules"
import { boardMoveFor, canDragOnBoard } from "@/components/task-view/board-model"
import { createSubtasks } from "@/components/task-view/create-subtasks"
import { DisplayMenu, boardGroupBy } from "@/components/task-view/display-menu"
import { applyChips, applySearch, chipFor, subjectOf, toggleClientFilter, withoutClientFilter, type FilterField } from "@/components/task-view/filter-model"
import { FilterButton, FilterChips, type FacetContext } from "@/components/task-view/filter-menu"
import { ProjectEmptyActive } from "@/components/task-view/project-empty-active"
import { SearchBox, type SearchBoxHandle } from "@/components/task-view/search-box"
import { TaskBoard } from "@/components/task-view/task-board"
import { ViewDialog, type ViewDialogRequest } from "@/components/task-view/view-dialog"
import { matchesFilters } from "@/convex/tasks/filters"
import { SYSTEM_VIEWS, isClosedCategory } from "@/convex/tasks/model"
import { BY_PAGE_VIEW_KEY, TODAY_VIEW_KEY, type ViewOption } from "@/components/task-view/view-state"
import { PageTable, PageTableSkeleton } from "@/components/task-view/page-table"
import { pageLines, pageTaskOrder } from "@/components/task-view/page-table-model"
import { PropertyMenu, type PropertyMenuKind, type PropertyMenuRequest } from "@/components/task-view/property-menus"
import {
  blockSortKey,
  buildParentRefs,
  buildRowModels,
  groupRows,
  indexRefs,
  isInOneGroup,
  keepsSubtasksTogether,
  nestRows,
  sortRows,
  visibleRows,
  withoutNested,
  type NestedGroup,
  type TaskGroup,
  type TaskRowModel,
} from "@/components/task-view/row-model"
import {
  canReorderList,
  inlineAddPrefill,
  newSubtaskShows,
  reorderNeighbours,
  scopeDefaultStatusId,
} from "@/components/task-view/row-editing"
import { SelectionBar } from "@/components/task-view/selection-bar"
import { ShortcutsDialog } from "@/components/task-view/shortcuts-dialog"
import { ActiveRunsProvider } from "@/components/task-view/task-run-labels"
import { TaskTable, type TableNesting } from "@/components/task-view/task-table"
import {
  TASK_VIEW_EMBEDDED_PANEL_CLASS,
  TASK_VIEW_PANEL_CLASS,
  TaskTableSkeleton,
  ViewTabsSkeleton,
} from "@/components/task-view/task-view-skeleton"
import { NO_MOVES, applyMoves } from "@/components/task-view/status-moves"
import { PAGE_FOLDS, SEARCH_FOLDS, SUBTASK_FOLDS, useFolds } from "@/components/task-view/use-folds"
import { undoLastStatusChange } from "@/components/task-view/use-set-status"
import { useStatusAdvance } from "@/components/task-view/use-status-advance"
import { isInSight, useStatusMoves } from "@/components/task-view/use-status-moves"
import { useUnfoldedSubtasks } from "@/components/task-view/use-unfolded-subtasks"
import { useTaskActions } from "@/components/task-view/use-task-actions"
import {
  LIST_POINTED_KEYS,
  TASK_LIST_SHORTCUTS,
  TODAY_POINTED_KEYS,
  TODAY_SHORTCUTS,
  usePointerClearsFocus,
  useTaskKeyboard,
  visibleFocus,
} from "@/components/task-view/use-task-keyboard"
import { useTaskOpener } from "@/components/task-view/use-task-opener"
import { useViewActions, useViewState } from "@/components/task-view/use-view-state"
import { ViewTabs, type ViewTabCount } from "@/components/task-view/view-tabs"
import { TeamToday } from "@/components/task-view/team-today"
import type { TodayMarks } from "@/components/task-view/today-mark"
import { todayStateFor } from "@/components/task-view/today-state"
import { useTodayActions } from "@/components/task-view/use-today-actions"
import { TodayJournal, type TodayJournalHandle } from "@/components/my-tasks/today-journal"
import { useTodayList } from "@/components/my-tasks/use-today-list"
import { useListWidth } from "@/components/task-view/use-list-width"
import { TodayNotes } from "@/components/my-tasks/today-notes"
import { TODAY_SCROLLER_CLASS, TodayPage } from "@/components/my-tasks/today-page"
import { MobileFab } from "@/components/my-tasks/mobile-fab"

/** Closed-row paging, mirroring `CLOSED_ROW_DEFAULT` / `CLOSED_ROW_MAX` in convex/tasks/read.ts (server clamps). */
const CLOSED_ROW_DEFAULT = 200
const CLOSED_ROW_MAX = 2000

/** The selection bar's Today button: T opens its menu there. */
const SELECTION_TODAY = "[role='toolbar'] [data-menu-anchor='today']"

/** The project Overview's Work list (docs/prd-project-billing-redesign.md §7.2): every status, period columns. */
const WORK_COLUMNS: TaskViewSpec["visibleProperties"] = ["priority", "id", "status", "title", "assignee", "time"]
const WORK_IN_PERIOD_VIEW: ViewOption = {
  key: "work",
  name: "Work",
  scope: "system",
  canEdit: false,
  spec: { ...SYSTEM_VIEWS.project.all.spec, visibleProperties: WORK_COLUMNS },
}
/** Fixed fee: no period, the project's active work. */
const WORK_ACTIVE_VIEW: ViewOption = {
  ...WORK_IN_PERIOD_VIEW,
  spec: { ...SYSTEM_VIEWS.project.active.spec, visibleProperties: WORK_COLUMNS },
}

/** Every row of the group counts, sub-tasks and folded ones included: each has its own time. */
function groupTimeTotal(group: TaskGroup): string | undefined {
  const minutes = group.rows.reduce((sum, r) => sum + r.task.trackedMinutes, 0)
  return formatHoursShort(minutes)
}

/** Filter fields a project's own tab hides (every row has that project and client). */
const PROJECT_CONTEXT_HIDDEN_FIELDS: ReadonlySet<FilterField> = new Set(["project", "client"])

/**
 * The task view container (docs/prd-tasks-refactor.md §6.2): surface preset +
 * view (URL ⇄ saved views, `use-view-state`) → `tasks.queries.listView` (the
 * view's scope) → client-side search, filter chips and facets, grouping and
 * ordering → the aligned-column table or the board. Rows open the task detail
 * as the drawer (`?task=<identifier>`) or the full page (`/tasks/[identifier]`)
 * per the user's setting; Space always peeks in the drawer (slice 6). The list edits category, client (project) and due
 * date inline, reorders by drag in manual order and adds tasks from the end
 * of each group (slice 4b, `row-editing.ts`).
 *
 * My Tasks (`surface: "myTasks"`, slice 5) is the same container: its tabs are
 * Today | Assigned | Created + saved views (`?tab=`). Assigned/Created are
 * `listView` presets; Today is a day's list with its own data, look and writes
 * (`TodayJournal`): this container gives it the tabs, the panel and the keyboard. The star (docs/prd-today.md) is on every list row, board card,
 * the selection bar and T; on Tasks, admins have a Today tab with everybody's (`TeamToday`).
 *
 * The project Tasks tab (`surface: "project"`, slice 7b) is the same
 * container scoped to one project (`listView` reads
 * `by_orgId_projectId_statusCategory`), embedded in the project page: no
 * Client column, no project/client grouping or filters (U3), and new tasks
 * land in the project. Once it has page tasks it opens on By page
 * (`PageTable`, docs/prd-project-start.md §5), with its own data like Today.
 */
export function TaskView({
  surface,
  projectId,
  fromLabel,
  embedded = false,
  workedIn,
  workTitle,
  workEmpty,
}: {
  surface: TaskViewSurface
  /** Required for `surface: "project"`. */
  projectId?: Id<"projects">
  /** Back-link label of the full task page opened from this view. */
  fromLabel?: string
  /** Inside another page (the project page) instead of filling the app panel. */
  embedded?: boolean
  /**
   * The project Overview's Work list (docs/prd-project-billing-redesign.md
   * §7.2): tasks worked in this range (`listView` workedIn), one fixed view,
   * the Time column showing the minutes logged in the range. Without a range
   * (fixed fee) the list is the project's active work.
   */
  workedIn?: { from: string; to: string } | null
  /** The Work list's section title ("Work in October"); presence switches the toolbar to Filter + Display. */
  workTitle?: string
  /** The Work list's empty state. */
  workEmpty?: React.ReactNode
}) {
  const { isAuthenticated } = useConvexAuth()
  const projectScoped = surface === "project"
  const scopedProjectId = projectScoped ? projectId : undefined
  const viewContext: ViewContext = useMemo(() => ({ projectScoped }), [projectScoped])
  const isAdmin = useIsAdmin() ?? false
  const searchParams = useSearchParams()
  const workList = workTitle !== undefined
  const view = useViewState(surface, workList ? (workedIn ? WORK_IN_PERIOD_VIEW : WORK_ACTIVE_VIEW) : undefined, scopedProjectId)
  const viewActions = useViewActions(view)
  const { spec, draft } = view
  const viewKey = view.view.key
  // UI affordances follow the Clerk role (like the rest of the app); `tasks/views.ts` enforces it.
  const canManageViews = view.canManageWorkspace || isAdmin
  const today = useToday()
  const [timezone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
  /**
   * Not `listView` views: Today is people's own lists (mine on My Tasks, everybody's for admins on Tasks),
   * By page is a project's sitemap with its tasks.
   */
  const isPlan = view.view.plan === true
  const isToday = isPlan && surface === "myTasks"
  const isTeamToday = isPlan && surface === "tasks"
  const isByPage = isPlan && projectScoped

  // "Load more" for completed/canceled rows, per view.
  const [closedLimits, setClosedLimits] = useState<Record<string, number>>({})
  const closedLimit = closedLimits[viewKey] ?? CLOSED_ROW_DEFAULT

  const listArgs = useMemo(
    () => ({
      surface,
      ...view.listQuery,
      projectId: scopedProjectId,
      closedLimit,
      today,
      ...(workedIn ? { workedIn } : {}),
    }),
    [surface, view.listQuery, scopedProjectId, closedLimit, today, workedIn],
  )
  const canList = !projectScoped || scopedProjectId !== undefined
  const liveResult = useQuery(
    api.tasks.queries.listView,
    isAuthenticated && view.ready && !isPlan && canList ? listArgs : "skip",
  )
  const result = useLastDefined(liveResult)
  const refs = useQuery(api.workspaceRefs.get, isAuthenticated ? {} : "skip")
  const team = useLastDefined(useQuery(api.tasks.today.teamToday, isAuthenticated && isTeamToday ? { today } : "skip"))
  const pageTable = useQuery(
    api.sitemap.pages.byPage,
    isAuthenticated && isByPage && scopedProjectId ? { projectId: scopedProjectId } : "skip",
  )
  // Who has each task on their Today (the star on lists and cards).
  // Optional: without it the star falls back to the row's own `inMyToday`.
  const { data: planned } = useOptionalQuery(api.tasks.today.plannedToday, isAuthenticated && !isToday ? { today } : "skip")
  // My Tasks tab counts (§11.11): one small bounded query, since only the active tab's rows load.
  const { data: tabCounts } = useOptionalQuery(
    api.tasks.today.tabCounts,
    isAuthenticated && surface === "myTasks" ? { today } : "skip",
  )
  const viewCounts = useMemo<Record<string, ViewTabCount> | undefined>(
    () =>
      tabCounts
        ? { [TODAY_VIEW_KEY]: tabCounts.today, assigned: tabCounts.assigned, created: tabCounts.created }
        : undefined,
    [tabCounts],
  )

  // ─── Rows → search → chips → groups ─────────────────────────────────────────
  const index = useMemo(() => (refs ? indexRefs(refs) : null), [refs])
  const me = refs?.me ?? ""
  const todayList = useTodayList({ enabled: isToday, today, timezone, index })
  const board = spec.layout === "board"

  // Which parents are folded. A task that is in one group only keeps its fold wherever it moves.
  const subtaskFolds = useFolds(SUBTASK_FOLDS)
  const searchFolds = useFolds(SEARCH_FOLDS)
  const pageFolds = useFolds(PAGE_FOLDS)
  const { isFolded: isFoldedIn, toggle: toggleFold, unfold } = view.search === "" ? subtaskFolds : searchFolds
  // A search's folds are its own: the next one may match what this one folded away.
  const foldPlace = useCallback(
    (groupKey: string) => `${view.search}${isInOneGroup(spec.groupBy) ? "" : groupKey}`,
    [spec.groupBy, view.search],
  )
  const isFolded = useCallback((groupKey: string, id: Id<"tasks">) => isFoldedIn(foldPlace(groupKey), id), [foldPlace, isFoldedIn])
  /** Unfolding shows every sub-task, unless something was asked for that not all of them answer to. */
  const listsAllSubtasks =
    !board && !isPlan && !workList && spec.showSubtasks && keepsSubtasksTogether(spec.groupBy) && view.search === "" &&
    draft.chips.every((c) => c.property === "client" || c.property === "project")
  const unfoldedIds = useMemo(
    () =>
      listsAllSubtasks && result
        ? result.rows.filter((r) => !r.parentTaskId && r.subtaskCount > 0 && !isFolded("", r._id)).map((r) => r._id)
        : [],
    [isFolded, listsAllSubtasks, result],
  )
  const unfolded = useUnfoldedSubtasks(unfoldedIds, today)

  /** Status changes the list shows before the server has them (`useStatusMoves`). */
  const [moves, setMoves] = useState(NO_MOVES)
  const listRows = useMemo(() => {
    if (!result || !index) return []
    // The Work list's Time column is the time logged in the period.
    const worked = result.workedMinutes
    const rows = worked ? result.rows.map((r) => ({ ...r, trackedMinutes: worked[r._id] ?? 0 })) : result.rows
    const loaded = new Set(rows.map((r) => r._id))
    const models = buildRowModels(
      [...rows, ...unfolded.rows.filter((r) => !loaded.has(r._id))],
      { ...unfolded.perUser, ...result.perUser },
      index,
      result.parents,
    )
    return sortRows(applyMoves(models, moves), spec.orderBy)
  }, [result, index, moves, spec.orderBy, unfolded])
  const teamRows = useMemo(
    () => (team && index ? buildRowModels(team.rows, team.perUser, index, team.parents) : []),
    [index, team],
  )
  const pageTaskRows = useMemo(() => {
    if (!pageTable || !index) return []
    const tasks = pageTable.rows.flatMap((row) => row.cells.flatMap((cell) => (cell.state === "task" ? cell.task : [])))
    return buildRowModels(tasks, {}, index)
  }, [index, pageTable])
  const allRows = isToday ? todayList.rows : isTeamToday ? teamRows : isByPage ? pageTaskRows : listRows
  const searched = useMemo(() => applySearch(allRows, view.search), [allRows, view.search])
  const rows = useMemo(() => applyChips(searched, draft.chips, me), [searched, draft.chips, me])
  // The filter menu offers what the view itself holds: a filter folds away what only unfolding brought in.
  const facetRows = useMemo(() => {
    if (unfolded.rows.length === 0 || !result) return searched
    const own = new Set(result.rows.map((r) => r._id))
    return searched.filter((r) => own.has(r.task._id))
  }, [result, searched, unfolded])
  const rowById = useMemo(() => new Map(allRows.map((r) => [r.task._id, r])), [allRows])
  // Before search and chips: a parent they hide still names its matching sub-tasks.
  const parentRefs = useMemo(
    () => buildParentRefs(allRows, (isToday ? todayList.result : isTeamToday ? team : isByPage ? null : result)?.parents ?? []),
    [allRows, isByPage, isTeamToday, isToday, result, team, todayList.result],
  )

  const boardGroup = boardGroupBy(spec.groupBy)
  const listGroups = useMemo(
    () => (index && !board ? nestRows(rows, spec, index, parentRefs, isFolded) : []),
    [board, index, isFolded, parentRefs, rows, spec],
  )
  const boardColumns = useMemo(() => {
    if (!index || !board) return []
    // A sub-task gets a card only when its parent has none; otherwise the parent's ring stands for it.
    // Status columns always show (inside the view's scope) so every status is a drop target.
    return groupRows(
      withoutNested(rows),
      { ...spec, groupBy: boardGroup, showEmptyGroups: spec.showEmptyGroups || boardGroup === "status" },
      index,
    )
  }, [board, boardGroup, index, rows, spec])
  const columns = useMemo(() => listColumnsFor(spec, viewContext), [spec, viewContext])
  const boardKeys = useMemo(() => boardProperties({ ...spec, groupBy: boardGroup }, viewContext), [boardGroup, spec, viewContext])
  const grouped = board || spec.groupBy !== "none"

  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set())
  const groupStateKey = useCallback((key: string) => `${viewKey}|${spec.groupBy}|${key}`, [viewKey, spec.groupBy])
  const isCollapsed = useCallback(
    (key: string) => !board && collapsedGroups.has(groupStateKey(key)),
    [board, collapsedGroups, groupStateKey],
  )
  const toggleGroup = useCallback(
    (key: string) =>
      setCollapsedGroups((prev) => {
        const next = new Set(prev)
        const k = groupStateKey(key)
        if (!next.delete(k)) next.add(k)
        return next
      }),
    [groupStateKey],
  )

  /** Visible rows in screen order (a multi-assignee/label row counts once). */
  const listOrder = useMemo(() => {
    const seen = new Set<Id<"tasks">>()
    for (const column of boardColumns) for (const r of column.rows) seen.add(r.task._id)
    for (const g of listGroups) {
      if (grouped && isCollapsed(g.key)) continue
      for (const r of visibleRows(g)) seen.add(r.task._id)
    }
    return [...seen]
  }, [boardColumns, listGroups, grouped, isCollapsed])
  const teamOrder = useMemo(
    () => [...new Set((team?.people ?? []).flatMap((p) => p.taskIds))].filter((id) => rowById.has(id)),
    [rowById, team],
  )
  const { isFolded: isPageFolded, toggle: togglePage } = pageFolds
  const pageRows = useMemo(
    () => pageLines(pageTable?.rows ?? [], (pageId) => isPageFolded(BY_PAGE_VIEW_KEY, pageId)),
    [isPageFolded, pageTable],
  )
  const pageOrder = useMemo(() => pageTaskOrder(pageRows), [pageRows])
  const orderedIds = isToday ? todayList.orderedIds : isTeamToday ? teamOrder : isByPage ? pageOrder : listOrder
  /** What there is still to decide on: on Today and By page the done tasks are only there to look at. */
  const undecidedIds = useMemo(
    () => (isToday ? todayList.openIds : isByPage ? pageOrder.filter((id) => !rowById.get(id)?.isClosed) : orderedIds),
    [isByPage, isToday, orderedIds, pageOrder, rowById, todayList.openIds],
  )

  // ─── Selection, focus, detail ───────────────────────────────────────────────
  const selection = useRowSelection(orderedIds)
  const [focusState, setFocusState] = useState<Id<"tasks"> | null>(null)
  const parentOf = useCallback((id: Id<"tasks">) => rowById.get(id)?.task.parentTaskId ?? null, [rowById])
  /** Always a row on screen: folding a parent moves the focus from its sub-task to the parent. */
  const focusedId = useMemo(() => visibleFocus(orderedIds, focusState, parentOf), [focusState, orderedIds, parentOf])
  const setFocusedId = useCallback((id: Id<"tasks"> | null) => {
    setFocusState(id)
    if (id) document.querySelector(`[data-task-id="${id}"]`)?.scrollIntoView({ block: "nearest" })
  }, [])

  // The open task (`?task=<identifier>`, or an old `?detail=<id>` link) — highlighted in the list.
  const taskRef = parseTaskRef(searchParams)
  const detailOpen = taskRef !== null
  const identifierOf = useCallback(
    (taskId: string) =>
      rowById.get(taskId as Id<"tasks">)?.task.identifier ?? parentRefs.get(taskId as Id<"tasks">)?.identifier ?? null,
    [parentRefs, rowById],
  )
  const detailId = useMemo(() => {
    if (!taskRef) return null
    if (taskRef.kind === "id") return taskRef.id
    const wanted = taskRef.identifier.toUpperCase()
    return allRows.find((r) => r.task.identifier?.toUpperCase() === wanted)?.task._id ?? null
  }, [allRows, taskRef])

  // Beside the list the open task is a docked panel; without room for it, the overlay drawer.
  const splitRef = useRef<HTMLDivElement>(null)
  const panel = useTaskPanel(splitRef, { enabled: !workList })
  const panelOpen = detailOpen && panel.dock !== null
  const openRow = detailId ? rowById.get(detailId as Id<"tasks">) : undefined
  /** Where J/K step from. An open task that isn't on screen (a folded sub-task) leaves it to the focus. */
  const activeId = panelOpen && openRow && orderedIds.includes(openRow.task._id) ? openRow.task._id : focusedId
  /** What S, P, A, L, X, T and Y change: with the panel open only the open task, never a row behind it. */
  const targetId = panelOpen ? (openRow?.task._id ?? null) : focusedId
  /** J/K and the arrows with the panel open: show that task, without adding to the browser history. */
  const showInPanel = useCallback(
    (id: Id<"tasks">, identifier: string | null = identifierOf(id)) => {
      setFocusState(id)
      const target = { id, identifier }
      const query = buildTaskUrl(new URLSearchParams(window.location.search), target)
      window.history.replaceState(null, "", `${window.location.pathname}${query}`)
    },
    [identifierOf],
  )
  useEffect(() => {
    if (panelOpen && detailId) document.querySelector(`[data-task-id="${detailId}"]`)?.scrollIntoView({ block: "nearest" })
  }, [detailId, panelOpen])

  const actions = useTaskActions()
  useLastInput()
  const listRef = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  /** Call right before the list changes its order: then its rows glide. */
  const armGlide = useGlide(gridRef, listRef)
  /** A list of rows, with its focus, its glide and its keys; not a board, a day or the sitemap. */
  const isTable = !board && !isPlan
  const setStatusOnList = useStatusMoves({
    enabled: isTable,
    gridRef,
    scrollerRef: listRef,
    setMoves,
    arm: armGlide,
    save: actions.setStatus,
    rowById,
    statusById: index?.statusById,
    orderedIds,
    focusedId: panelOpen ? null : focusedId,
    setFocusedId: setFocusState,
    parentOf,
    staysInView: (row, status) =>
      (listsAllSubtasks && row.task.parentTaskId !== null && orderedIds.includes(row.task.parentTaskId)) ||
      matchesFilters({ ...subjectOf(row), statusId: status._id, statusCategory: status.category }, spec.filters, me, row.perUser.unreadComments),
    isGroupedByStatus: spec.groupBy === "status",
  })
  const advance = useStatusAdvance({
    enabled: panelOpen,
    openRef: taskRef,
    orderedIds: undecidedIds,
    parentOf,
    isClosing: (statusId) => {
      const category = index?.statusById.get(statusId)?.category
      return category !== undefined && isClosedCategory(category)
    },
    setStatus: setStatusOnList,
    // An undone task may have left the view, so it brings its own identifier.
    show: (task) => showInPanel(task._id, task.identifier ?? undefined),
  })
  const { setStatus: setStatusAndAdvance, clearFinished } = advance
  const menuActions = useMemo(() => ({ ...actions, setStatus: setStatusAndAdvance }), [actions, setStatusAndAdvance])
  const onOpened = useCallback(
    (id: Id<"tasks">) => {
      setFocusState(id)
      clearFinished()
    },
    [clearFinished],
  )

  // Click/Enter: drawer or full page per the user's setting (U9); Space: always the drawer.
  const { open: openTask, peek: peekTask } = useTaskOpener({
    identifierOf,
    orderedIds,
    fromLabel: fromLabel ?? (surface === "myTasks" ? "My Tasks" : "Tasks"),
    onOpened,
    docked: panel.dock !== null,
  })

  // ─── Menus and actions ──────────────────────────────────────────────────────
  const [menu, setMenu] = useState<PropertyMenuRequest | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const toggleMenu = useCallback((kind: PropertyMenuKind, taskIds: Id<"tasks">[], anchor: HTMLElement) => {
    setMenu((current) =>
      current && current.anchor === anchor && current.kind === kind ? null : { kind, taskIds, anchor },
    )
  }, [])
  const menuTasks = useMemo(
    () => (menu ? menu.taskIds.flatMap((id) => rowById.get(id)?.task ?? []) : []),
    [menu, rowById],
  )

  // ─── Today (docs/prd-today.md) ──────────────────────────────────────────────
  const memberById = useMemo(() => index?.memberById ?? new Map(), [index])
  const todayActions = useTodayActions({ today, me: refs?.me ?? null, memberById })
  const myId = refs?.me
  const marks = useMemo<TodayMarks | undefined>(() => {
    if (!myId) return undefined
    const viewer = { me: myId, isAdmin }
    return {
      stateFor: (row) => todayStateFor(row, viewer, planned, memberById),
      press: (row, state, anchor) =>
        todayActions.press(row.task._id, state, () => toggleMenu("today", [row.task._id], anchor)),
    }
  }, [isAdmin, memberById, myId, planned, todayActions, toggleMenu])
  const takeOffToday = useCallback(
    (taskId: Id<"tasks">, userId: Id<"users">) => void todayActions.setOn([taskId], userId, false),
    [todayActions],
  )
  const { clear: clearSelection } = selection
  /** The selection's Today: an admin picks whose; a member has only their own. */
  const handOutSelection = (anchor: HTMLElement | null) => {
    // A closed task has no Today: one in the selection must not keep the rest from being "all on it".
    const ids = [...selection.selectedIds].filter((id) => !rowById.get(id)?.isClosed)
    if (ids.length === 0) return void toast.info("Closed tasks can’t be on Today")
    if (isAdmin) return anchor ? toggleMenu("today", ids, anchor) : undefined
    if (!myId) return
    void todayActions.setOn(ids, myId, !ids.every((id) => planned?.[id]?.includes(myId)))
    clearSelection()
  }
  /** One pick hands the selection out, and it is dealt with. */
  const onTodayPicked = () => {
    if (menu?.taskIds.every((id) => selection.isSelected(id))) clearSelection()
    closeMenu()
  }
  const journalRef = useRef<TodayJournalHandle>(null)
  const [notesOpen, setNotesOpen] = useSidePanelPreference()
  const [notesDay, setNotesDay] = useState<string | null>(null)
  // Daily Notes sit beside every My Tasks tab, as on the old My Tasks page
  // (owner, 2026-10-18). An admin reads a member's notes via `?user=`.
  const isMyTasks = surface === "myTasks"
  const viewingUserId = isAdmin && isMyTasks ? (searchParams.get("user") as Id<"users"> | null) : null
  const showNotes = isMyTasks && (notesOpen || viewingUserId !== null)
  // The panel on the right takes the notes' place while a task is open.
  const notesCovered = panelOpen && panel.dock === "right"
  /** On Today the notes are the other page of the day: asked for while a task covers them, they come back. */
  const uncoversNotes = isToday && notesCovered
  const closeOpenTask = () => {
    const query = buildTaskUrl(new URLSearchParams(window.location.search), null)
    window.history.replaceState(null, "", `${window.location.pathname}${query}`)
  }
  const toggleNotes = () => {
    if (!uncoversNotes) return setNotesOpen(!showNotes)
    setNotesOpen(true)
    closeOpenTask()
  }

  const notesPage =
    showNotes && !notesCovered ? (
      <TodayNotes
        placement={isToday ? "page" : "side"}
        earlier={notesDay}
        setEarlier={setNotesDay}
        myId={myId ?? null}
        viewingUserId={viewingUserId}
        viewingUserName={viewingUserId ? (index?.memberById.get(viewingUserId)?.name ?? null) : null}
      />
    ) : null

  // The full columns when they fit beside the panel or the notes, otherwise the compact ones.
  const ownWidth = useListWidth(listRef, !workList && !notesCovered)
  const listWidth = notesCovered ? panel.listWidth : ownWidth
  const compact = listWidth !== null && listWidth < tableMinWidthFor(columns)
  const fitted = useMemo(
    () => (compact ? fitCompactColumns(columns, listWidth) : { keys: columns, details: true }),
    [columns, compact, listWidth],
  )
  const listColumns = fitted.keys
  const listLayout: ListLayout | undefined = compact ? "compact" : workList ? "fluid" : undefined

  /** Where a key opens a menu: at the control in the task's row, else at the open task's own. */
  const menuAnchorFor = (kind: PropertyMenuKind, id: Id<"tasks">): HTMLElement | null => {
    const control = `[data-menu-anchor="${kind}"]`
    // The open task's row may be folded away, and a line of Today has no such control:
    // then the menu opens at the panel's own.
    const row = isToday && panelOpen ? null : document.querySelector<HTMLElement>(`[data-task-id="${id}"]`)
    if (row) return row.querySelector<HTMLElement>(control) ?? row.querySelector<HTMLElement>("[data-col='title']") ?? row
    const panel = document.querySelector<HTMLElement>("[data-task-panel]")
    return panel?.querySelector<HTMLElement>(control) ?? panel?.querySelector<HTMLElement>("[data-menu-anchor='status']") ?? null
  }

  /** T: the selection's Today, else the focused task's; on My Tasks Today, the line to write the next task on. */
  const onTodayKey = (focused: Id<"tasks"> | null) => {
    if (isToday) return journalRef.current?.write()
    if (selection.size > 0) return handOutSelection(document.querySelector<HTMLElement>(SELECTION_TODAY))
    const row = focused ? rowById.get(focused) : undefined
    const anchor = focused ? menuAnchorFor("today", focused) : null
    if (row && marks && anchor) marks.press(row, marks.stateFor(row), anchor)
  }

  // A press on a client's name shows only that client; a second one shows everybody again.
  const { chips } = draft
  const { setChips } = view
  const clientChip = useMemo(() => chipFor(chips, "client"), [chips])
  const clientFilter = useMemo(() => (clientChip ? new Set(clientChip.values) : null), [clientChip])
  const filterClient = useCallback(
    (clientId: string) => {
      armGlide()
      setChips(toggleClientFilter(chips, clientId))
    },
    [armGlide, chips, setChips],
  )
  const shown = useMemo(() => visibleProperties(spec, viewContext), [spec, viewContext])

  const cellContext: CellContext = useMemo(
    () => ({
      today,
      me: myId ?? null,
      memberById,
      statusById: index?.statusById ?? new Map(),
      isStatusGrouped: isTable && spec.groupBy === "status",
      place: { client: shown.has("client"), category: shown.has("category") },
      onFilterClient: isTable && !projectScoped ? filterClient : undefined,
      clientFilter,
      openMenu: (kind, taskId, anchor) => toggleMenu(kind, [taskId], anchor),
      canEditBilling: isAdmin,
      marks,
      titleDetails: !fitted.details ? "none" : compact && shown.has("client") ? "client" : undefined,
    }),
    [clientFilter, compact, filterClient, fitted.details, index, isAdmin, isTable, marks, memberById, myId, projectScoped, shown, spec.groupBy, today, toggleMenu],
  )

  const [createDefaults, setCreateDefaults] = useState<TaskFormDefaults | null>(null)
  // On a project's tab new tasks land in that project; on Today they are mine and planned work, like those of the writing line.
  const openCreate = useCallback(
    (defaults: TaskFormDefaults = {}) => {
      const mine: TaskFormDefaults | null =
        isToday && refs
          ? {
              assigneeIds: [refs.me],
              statusId: refs.statuses.find((s) => s.category === "unstarted" && s.isDefault && !s.archived)?._id,
            }
          : null
      setCreateDefaults({ projectId: scopedProjectId, ...mine, ...defaults })
    },
    [isToday, refs, scopedProjectId, setCreateDefaults],
  )
  const createInGroup = useCallback(
    (group: TaskGroup) => {
      const h = group.header
      if (h.kind === "status") return () => openCreate({ statusId: h.status._id })
      if (h.kind === "project" && h.project) return () => openCreate({ projectId: h.project!._id })
      if (h.kind === "assignee" && h.member) {
        const member = h.member
        return () => openCreate({ assigneeIds: withPerson([member._id], refs?.me, () => member.isAgent) })
      }
      return undefined
    },
    [openCreate, refs?.me],
  )

  // ─── Row editing: drag reorder + inline add (§11.7) ─────────────────────────
  const { reorder } = actions
  const reorderInGroup = useMemo(() => {
    if (!canReorderList(spec)) return null
    return (group: NestedGroup, from: number, to: number) => {
      const moved = group.blocks[from]?.row
      const neighbours = reorderNeighbours(group.blocks.map(blockSortKey), from, to)
      if (!moved || !neighbours) {
        toast.error("This task can't be placed there")
        return
      }
      void reorder(moved.task._id, neighbours)
    }
  }, [reorder, spec])

  const createTask = useMutation(api.tasks.create)
  const defaultStatusId = useMemo(
    () => (refs ? scopeDefaultStatusId(spec, refs.statuses) : undefined),
    [refs, spec],
  )
  /** A new task takes its place in the group's order, which may be far below the field it was typed in. */
  const sayIfOutOfSight = useCallback(
    (id: Id<"tasks">) => {
      // Once the list has drawn it.
      requestAnimationFrame(() => {
        if (isInSight(gridRef.current, listRef.current, id)) return
        toast.success("Task created", { id: "task-created", action: { label: "Open task", onClick: () => openTask(id) } })
      })
    },
    [openTask],
  )
  const inlineAdd = useCallback(
    (group: TaskGroup) => {
      const prefill = inlineAddPrefill(group, { defaultStatusId, isAdmin, me: refs?.me })
      if (!prefill) return undefined
      return (title: string) => {
        createTask({ projectId: scopedProjectId, ...prefill, title }).then(sayIfOutOfSight, (err) => toastError(err, "Failed to create task"))
      }
    },
    [createTask, defaultStatusId, isAdmin, refs?.me, sayIfOutOfSight, scopedProjectId],
  )

  const createPageTask = useMutation(api.sitemap.pages.createTasks)
  const onCreatePageTask = useCallback(
    async (pageId: Id<"sitemapPages">, job: string) => {
      if (!scopedProjectId) return
      try {
        await createPageTask({ projectId: scopedProjectId, only: { pageId, job } })
      } catch (err) {
        toastError(err, "Failed to create the task")
      }
    },
    [createPageTask, scopedProjectId],
  )
  const archivedProject = scopedProjectId !== undefined && index?.projectById.get(scopedProjectId)?.archived === true
  const pathname = usePathname()
  const sitemapHref = `${pathname}?tab=sitemap`

  // Time worked in a period: a new sub-task has none, so it would not show up where it was added.
  const canAddSubtasks = spec.showSubtasks && !workedIn
  const subtaskStatusFor = useCallback(
    (parent: TaskRowModel) => (refs ? defaultSubtaskStatus(refs.statuses, parent.category) : null),
    [refs],
  )
  const openParent = useCallback((parent: ParentRef) => openTask(parent._id), [openTask])
  const tableNesting = useMemo<TableNesting>(
    () => ({
      parents: parentRefs,
      rowOf: (id) => rowById.get(id),
      statusById: index?.statusById ?? new Map(),
      onToggle: (groupKey, id) => {
        armGlide()
        toggleFold(foldPlace(groupKey), id)
      },
      onUnfold: (groupKey, id) => unfold(foldPlace(groupKey), id),
      listsAll: listsAllSubtasks,
      onOpenParent: openParent,
      add: canAddSubtasks
        ? {
            offeredFor: (parent) =>
              refs !== undefined &&
              newSubtaskShows(parent, {
                groupBy: spec.groupBy,
                filters: spec.filters,
                search: view.search,
                status: subtaskStatusFor(parent),
                me: refs.me,
              }),
            statusFor: subtaskStatusFor,
            onCreate: (parent, titles) => void createSubtasks((title) => createTask({ parentTaskId: parent.task._id, title }), titles),
          }
        : undefined,
    }),
    [
      armGlide,
      canAddSubtasks,
      createTask,
      foldPlace,
      index,
      listsAllSubtasks,
      openParent,
      parentRefs,
      refs,
      rowById,
      spec,
      subtaskStatusFor,
      toggleFold,
      unfold,
      view.search,
    ],
  )

  const boardDraggable = canDragOnBoard(boardGroup, isAdmin)
  const moveOnBoard = useCallback(
    (taskId: Id<"tasks">, fromKey: string, toKey: string) => {
      const row = rowById.get(taskId)
      if (!row) return
      const move = boardMoveFor(boardGroup, row.task, fromKey, toKey, agentCheck(refs?.members ?? []))
      if (!move) return
      switch (move.kind) {
        case "status":
          return void actions.setStatus([row.task], move.statusId)
        case "priority":
          return void actions.setPriority([row.task], move.priority)
        case "assignees":
          return void actions.patchTask(row.task, { assigneeIds: move.assigneeIds }, "Failed to change assignees")
        case "labels":
          return void actions.patchTask(row.task, { labelIds: move.labelIds }, "Failed to change labels")
        case "project":
          return void actions.patchTask(row.task, { projectId: move.projectId }, "Failed to move the task")
        case "workCategory":
          return void actions.patchTask(row.task, { workCategoryId: move.workCategoryId }, "Failed to change the category")
      }
    },
    [actions, boardGroup, refs?.members, rowById],
  )

  // ─── Views: dialogs ─────────────────────────────────────────────────────────
  const [viewDialog, setViewDialog] = useState<
    (ViewDialogRequest & { spec?: TaskViewSpec; target?: ViewOption }) | null
  >(null)
  const [deleting, setDeleting] = useState<ViewOption | null>(null)
  const submitViewDialog = async (name: string, scope: "personal" | "workspace") => {
    if (!viewDialog) return
    if (viewDialog.mode === "rename" && viewDialog.target) await viewActions.rename(viewDialog.target, name)
    else if ((await viewActions.saveAsNew(name, scope, viewDialog.spec)) === null) return
    setViewDialog(null)
  }

  const facetCtx: FacetContext | null = useMemo(
    () =>
      index
        ? {
            rows: facetRows,
            chips: draft.chips,
            index,
            me,
            onChange: view.setChips,
            hiddenFields: projectScoped ? PROJECT_CONTEXT_HIDDEN_FIELDS : undefined,
          }
        : null,
    [draft.chips, facetRows, index, me, projectScoped, view.setChips],
  )
  const [filterOpen, setFilterOpen] = useState(false)
  const searchRef = useRef<SearchBoxHandle>(null)

  const toggleTimer = useToggleTaskTimer()
  const [shortcutsOpen, setShortcutsOpen] = useState(false)

  /** D: the task, or the selection it is in. */
  const markDone = (id: Id<"tasks">) => {
    const done = refs?.statuses.find((s) => s.category === "completed" && s.isDefault && !s.archived)
    const ids = selection.isSelected(id) ? [...selection.selectedIds] : [id]
    if (done) void setStatusAndAdvance(ids.flatMap((i) => rowById.get(i)?.task ?? []), done._id)
  }
  usePointerClearsFocus(isTable && focusState !== null && !panelOpen && menu === null, () => setFocusState(null))

  useTaskKeyboard({
    enabled: !!index && (!detailOpen || panelOpen) && menu === null,
    panelOpen,
    orderedIds,
    focusedId: activeId,
    targetId,
    setFocusedId: (id) => {
      if (!panelOpen) setFocusedId(id)
      else if (id) {
        clearFinished()
        showInPanel(id)
      }
    },
    hasSelection: selection.size > 0,
    onOpen: openTask,
    onPeek: peekTask,
    onToggleSelect: (id) => { if (!isPlan) selection.toggle(id) },
    onClearSelection: selection.clear,
    onOpenMenu: (kind, id) => {
      const anchor = menuAnchorFor(kind, id)
      if (!anchor) return
      const ids = selection.size > 0 && selection.isSelected(id) ? [...selection.selectedIds] : [id]
      setMenu({ kind, taskIds: ids, anchor })
    },
    onToggleTimer: (id) => {
      const row = rowById.get(id)
      if (row) void toggleTimer(row.task._id, { isClosed: row.isClosed, hasProject: row.task.projectId !== null })
    },
    onToday: onTodayKey,
    onDone: isToday ? (id) => journalRef.current?.checkOff(id) : isTable ? markDone : undefined,
    onMove: isToday ? (id, step) => journalRef.current?.move(id, step) : undefined,
    pointed: isToday ? TODAY_POINTED_KEYS : isTable ? LIST_POINTED_KEYS : undefined,
    onEscape: isTable && clientFilter ? () => setChips(withoutClientFilter(chips)) : undefined,
    onNewTask: () => openCreate(),
    onShowShortcuts: () => setShortcutsOpen(true),
    onFilter: () => { if (!isPlan) setFilterOpen(true) },
    onSearch: () => { if (!isPlan) searchRef.current?.focus() },
    onUndo: undoLastStatusChange,
  })

  const loaded = !view.pending && (isTeamToday ? team : isByPage ? pageTable : result) !== undefined && index !== null
  const narrowed = draft.chips.length > 0 || view.search !== ""
  // After a tab switch the rows are still the previous tab's: do not call the new one empty yet.
  const settled = liveResult !== undefined
  const emptyView = (
    <EmptyState
      className="h-full"
      icon={ListTodoIcon}
      title="No tasks in this view"
      description={
        projectScoped
          ? "Tasks of this project you can see show up here."
          : "Tasks you create or are assigned to show up here."
      }
      action={
        <Button variant="outline" size="sm" onClick={() => openCreate()}>
          <ComposeIcon data-icon="inline-start" />
          New task
        </Button>
      }
    />
  )

  return (
    <ActiveRunsProvider>
      <div
        className={cn("pointer-motion", workList ? "flex w-full flex-col" : embedded ? TASK_VIEW_EMBEDDED_PANEL_CLASS : TASK_VIEW_PANEL_CLASS)}
        data-full-bleed={embedded || workList ? undefined : true}
        data-fill={embedded || workList ? undefined : true}
      >
        {workList ? (
          <div className="flex h-11 shrink-0 items-center gap-2 pr-1 pl-3">
            <h3 className="text-sm font-semibold">{workTitle}</h3>
            <span className="text-sm text-muted-foreground tabular-nums">{loaded ? withoutNested(rows).length : ""}</span>
            <span className="flex-1" />
            {facetCtx ? <FilterButton open={filterOpen} onOpenChange={setFilterOpen} ctx={facetCtx} /> : null}
            <DisplayMenu
              display={draft.display}
              view={view.view}
              modified={view.modified}
              isAdmin={false}
              savable={false}
              onChange={view.updateDisplay}
              onReset={view.reset}
              onSave={() => {}}
              onSaveAsNew={() => {}}
              onSetDefault={() => {}}
              hiddenGroupBy={PROJECT_CONTEXT_HIDDEN_GROUPS}
              hiddenProperties={PROJECT_CONTEXT_HIDDEN_PROPERTIES}
            />
          </div>
        ) : (
        <div className="@container shrink-0">
        <div className="flex h-12 items-center gap-2 px-3">
          {view.pending ? <ViewTabsSkeleton /> : <ViewTabs
            views={view.options}
            activeKey={viewKey}
            isAdmin={canManageViews}
            customizedDefaults={view.customizedDefaults}
            counts={viewCounts}
            actions={{
              onSelect: (key) => { selection.clear(); view.setView(key) },
              // From Today (a plan), a new view starts from the surface's own preset.
              onNew: () =>
                setViewDialog(
                  isPlan
                    ? {
                        mode: "create",
                        filterCount: 0,
                        spec: isToday ? SYSTEM_VIEWS.myTasks.assigned.spec : SYSTEM_VIEWS.tasks.active.spec,
                      }
                    : { mode: "create", filterCount: draft.chips.length },
                ),
              onRename: (target) => setViewDialog({ mode: "rename", initialName: target.name, target }),
              onDuplicate: (target) =>
                setViewDialog({
                  mode: "create",
                  initialName: `${target.name} copy`,
                  filterCount: target.key === viewKey ? draft.chips.length : 0,
                  spec: target.key === viewKey ? spec : target.spec,
                }),
              onDelete: setDeleting,
              onMove: (target, afterKey) => void viewActions.move(target, afterKey),
              onResetDefault: (target) => void viewActions.resetDefaultForEveryone(target),
            }}
          />}
          {facetCtx && !isPlan && !view.pending ? <FilterChips ctx={facetCtx} placement="toolbar" /> : null}
          <span className="flex-1" />
          {isByPage ? (
            <Button asChild variant="quiet" size="sm">
              <Link href={sitemapHref} scroll={false}>{archivedProject ? "Open the sitemap" : "Edit the sitemap"}</Link>
            </Button>
          ) : null}
          {isPlan || view.pending ? null : (
            <>
              <SearchBox ref={searchRef} value={view.search} onChange={view.setSearch} shortcut="/" />
              {facetCtx ? <FilterButton open={filterOpen} onOpenChange={setFilterOpen} ctx={facetCtx} /> : null}
              <DisplayMenu
                display={draft.display}
                view={view.view}
                modified={view.modified}
                isAdmin={canManageViews}
                onChange={view.updateDisplay}
                onReset={view.reset}
                onSave={() => void viewActions.save()}
                onSaveAsNew={() => setViewDialog({ mode: "create", filterCount: draft.chips.length })}
                onSetDefault={() => void viewActions.setDefaultForEveryone()}
                hiddenGroupBy={projectScoped ? PROJECT_CONTEXT_HIDDEN_GROUPS : undefined}
                hiddenProperties={projectScoped ? PROJECT_CONTEXT_HIDDEN_PROPERTIES : undefined}
              />
            </>
          )}
          {isMyTasks ? (
            <Button
              shape="pill"
              variant="outline"
              size="icon-sm"
              className="hidden lg:inline-flex"
              aria-label={showNotes && !uncoversNotes ? "Hide daily notes" : "Show daily notes"}
              aria-pressed={showNotes && !uncoversNotes}
              title="Daily notes"
              onClick={toggleNotes}
            >
              <PanelNavIcon />
            </Button>
          ) : null}
          <Button
            shape="pill"
            variant="outline"
            size="icon-sm"
            aria-label="New task"
            title="New task (C)"
            onClick={() => openCreate()}
          >
            <ComposeIcon />
          </Button>
        </div>
        {facetCtx && !isPlan && !view.pending ? <FilterChips ctx={facetCtx} placement="underToolbar" /> : null}
        </div>
        )}
        {workList && facetCtx ? <FilterChips ctx={facetCtx} /> : null}

        {(isTeamToday ? team : isPlan ? null : result)?.truncated ? (
          <p className="shrink-0 border-t border-border-subtle px-4 py-2 text-xs text-muted-foreground">
            Showing the first 1,000 {isTeamToday ? "tasks." : "open tasks. Refine with filters."}
          </p>
        ) : null}

        <div
          ref={splitRef}
          style={panel.splitStyle}
          className={cn("relative flex min-h-0 flex-1", panel.dock === "bottom" && "flex-col")}
        >
        <div className="flex min-h-0 min-w-0 flex-1">
        <div ref={listRef} className={isToday ? TODAY_SCROLLER_CLASS : isByPage ? "min-w-0 flex-1 overflow-hidden px-3 pt-1 pb-3" : workList ? "min-w-0 flex-1 overflow-x-auto" : board && !isPlan ? "min-w-0 flex-1 overflow-auto" : "min-w-0 flex-1 overflow-auto pb-20"}>
          {isToday ? (
            <TodayPage notes={notesPage}>
              <TodayJournal
                ref={journalRef}
                list={todayList}
                index={index}
                today={today}
                focusedId={panelOpen ? null : focusedId}
                openId={detailId}
                onOpen={openTask}
                onClose={closeOpenTask}
                onFocusRow={setFocusedId}
              />
            </TodayPage>
          ) : !loaded ? (
            isByPage ? <PageTableSkeleton /> : <TaskTableSkeleton />
          ) : isByPage ? (
            pageTable && pageTable.rows.length > 0 ? (
              <PageTable
                jobs={pageTable.jobs}
                pages={pageRows.pages}
                removed={pageRows.removed}
                rowOf={(id) => rowById.get(id)}
                beside={panelOpen && panel.dock === "right"}
                focusedId={activeId}
                openId={detailId}
                onOpen={openTask}
                onToggle={(pageId) => togglePage(BY_PAGE_VIEW_KEY, pageId)}
                onCreate={isAdmin && !archivedProject ? onCreatePageTask : undefined}
              />
            ) : (
              <EmptyState
                className="h-full"
                icon={NetworkIcon}
                title="No pages yet"
                description="Draw the sitemap first. Its pages and their tasks show up here."
                action={
                  <Button asChild variant="outline" size="sm">
                    <Link href={sitemapHref} scroll={false}>Open the sitemap</Link>
                  </Button>
                }
              />
            )
          ) : isTeamToday && team ? (
            <TeamToday
              people={team.people}
              rowById={rowById}
              columns={listColumns}
              layout={listLayout}
              ctx={cellContext}
              me={myId ?? null}
              takeOff={takeOffToday}
              focusedId={activeId}
              openId={detailId}
              onOpen={openTask}
            />
          ) : rows.length === 0 && !board && workList && !narrowed && workEmpty ? (
            workEmpty
          ) : rows.length === 0 && !board ? (
            narrowed ? (
              <EmptyState
                className="h-full"
                icon={SearchXIcon}
                title="No tasks match"
                description="Nothing in this view matches the current filters or search."
                action={
                  <Button variant="outline" size="sm" onClick={view.clearFilters}>
                    Clear filters
                  </Button>
                }
              />
            ) : projectScoped && !settled ? null : scopedProjectId && !workList && viewKey === "active" ? (
              <ProjectEmptyActive
                projectId={scopedProjectId}
                isAdmin={isAdmin}
                onShowView={(key) => view.setView(key)}
                onCreate={() => openCreate()}
                fallback={emptyView}
              />
            ) : (
              emptyView
            )
          ) : board ? (
            <TaskBoard
              columns={boardColumns}
              keys={boardKeys}
              ctx={cellContext}
              draggable={boardDraggable}
              focusedId={activeId}
              openId={detailId}
              onOpen={openTask}
              onMove={moveOnBoard}
              onCreateInColumn={createInGroup}
            />
          ) : (
            <>
              <TaskTable
                columns={listColumns}
                layout={listLayout}
                groups={listGroups}
                grouped={grouped}
                isCollapsed={isCollapsed}
                onToggleGroup={toggleGroup}
                onCreateInGroup={createInGroup}
                ctx={cellContext}
                isSelected={selection.isSelected}
                hasSelection={selection.size > 0}
                onToggleSelect={selection.toggle}
                focusedId={activeId}
                openId={detailId}
                onOpen={openTask}
                onReorder={reorderInGroup}
                inlineAdd={inlineAdd}
                groupTotal={workedIn ? groupTimeTotal : undefined}
                nesting={tableNesting}
                gridRef={gridRef}
              />
              {result?.hasMoreClosed && closedLimit < CLOSED_ROW_MAX ? (
                <div className="flex justify-center py-4">
                  <Button
                    variant="quiet"
                    size="sm"
                    onClick={() =>
                      setClosedLimits((prev) => ({ ...prev, [viewKey]: Math.min(CLOSED_ROW_MAX, closedLimit + CLOSED_ROW_DEFAULT) }))
                    }
                  >
                    Load more closed tasks
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </div>
        {isToday ? null : notesPage}
        </div>
        <TaskDetailDrawer
          taskIds={orderedIds}
          isAdmin={isAdmin}
          identifierOf={identifierOf}
          panel={panel}
          hasSelection={selection.size > 0}
          setStatus={setStatusAndAdvance}
          finished={advance.finished}
          onRestart={undecidedIds.length > 0 ? advance.restart : undefined}
        />
        <PanelDropPreview dock={panel.dropDock} />
        </div>
      </div>

      <SelectionBar
        count={isPlan ? 0 : selection.size}
        state={selection.headerState}
        onToggleAll={selection.toggleAllVisible}
        onClear={selection.clear}
        onOpenMenu={(kind, anchor) =>
          kind === "today" ? handOutSelection(anchor) : toggleMenu(kind, [...selection.selectedIds], anchor)
        }
        canMove={isAdmin}
        onArchive={() => {
          const ids = [...selection.selectedIds]
          selection.clear()
          void actions.archive(ids)
        }}
      />

      {index ? (
        <PropertyMenu request={menu} tasks={menuTasks} index={index} actions={menuActions} onClose={closeMenu} onTodayPicked={onTodayPicked} />
      ) : null}

      <ViewDialog
        request={viewDialog}
        canManageWorkspace={canManageViews}
        onOpenChange={(open) => { if (!open) setViewDialog(null) }}
        onSubmit={submitViewDialog}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => { if (!open) setDeleting(null) }}
        title={`Delete “${deleting?.name ?? ""}”?`}
        description={
          deleting?.scope === "workspace"
            ? "The view disappears for everyone in the workspace. Tasks are not affected."
            : "The view is removed. Tasks are not affected."
        }
        confirmLabel="Delete view"
        variant="destructive"
        onConfirm={() => {
          if (deleting) void viewActions.remove(deleting)
          setDeleting(null)
        }}
      />

      <TaskFormModal
        open={createDefaults !== null}
        onOpenChange={(open) => { if (!open) setCreateDefaults(null) }}
        defaults={createDefaults ?? undefined}
        // On the list at once when it is mine; somebody else's is not for my day.
        onCreated={
          isToday
            ? (id, assigneeIds) => {
                if (myId && assigneeIds.includes(myId)) void todayActions.putOnMine(id)
              }
            : undefined
        }
      />
      <ShortcutsDialog
        shortcuts={isToday ? TODAY_SHORTCUTS : TASK_LIST_SHORTCUTS}
        open={shortcutsOpen}
        onOpenChange={setShortcutsOpen}
      />
      {/* The selection bar takes its place on a phone. */}
      {isMyTasks && selection.size === 0 ? (
        <MobileFab me={refs?.me ?? null} onAdd={isToday ? () => journalRef.current?.write() : undefined} />
      ) : null}
    </ActiveRunsProvider>
  )
}

const NOTES_PANEL_KEY = "my-tasks-today-notes-open"

/** Whether My Tasks' daily-notes side panel is open (per browser; open by default, like the old My Tasks page). */
function useSidePanelPreference(): [boolean, (open: boolean) => void] {
  // The view renders client-only (below the page's useSearchParams Suspense
  // boundary), so the stored value can be read on the first render.
  const [open, setOpen] = useState(() => {
    try {
      return typeof window === "undefined" || window.localStorage.getItem(NOTES_PANEL_KEY) !== "0"
    } catch {
      return true
    }
  })
  const update = useCallback((next: boolean) => {
    setOpen(next)
    try {
      window.localStorage.setItem(NOTES_PANEL_KEY, next ? "1" : "0")
    } catch {
      // Storage unavailable (private mode): the toggle still works for this visit.
    }
  }, [])
  return [open, update]
}
