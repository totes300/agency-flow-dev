"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useConvexAuth, useQuery } from "convex/react"
import { useSearchParams } from "next/navigation"
import { BoardPopup, type BoardPopupState } from "@/components/planner/board/board-popup"
import { BoardSkeleton } from "@/components/planner/board/board-skeleton"
import { FlyingTask } from "@/components/planner/board/flying-task"
import { drawnSpan } from "@/components/planner/board/gestures"
import { shownHours, weekName } from "@/components/planner/board/labels"
import { NARROW_SCREEN } from "@/components/planner/board/measures"
import {
  findPiece,
  isTemporary,
  ownPieces,
  shownPieces,
  type OwnedPiece,
  type PieceId,
  type PlanRows,
} from "@/components/planner/board/plan"
import { PlannerBoard } from "@/components/planner/board/planner-board"
import { PlannerToolbar } from "@/components/planner/board/planner-toolbar"
import { useBoardDrag } from "@/components/planner/board/use-board-drag"
import { useBoardKeys } from "@/components/planner/board/use-board-keys"
import { useBoardView } from "@/components/planner/board/use-board-view"
import { usePlanGestures } from "@/components/planner/board/use-plan-gestures"
import { useShownPlan } from "@/components/planner/board/use-shown-plan"
import { useViewPreferences } from "@/components/planner/board/use-view-preferences"
import type { PlanSideTab } from "@/components/planner/contract"
import { MAX_RANGE_DAYS } from "@/convex/lib/planHours"
import { PlannerSide } from "@/components/planner/side/planner-side"
import { useOpenTaskId } from "@/components/task-detail/open-task-store"
import { PanelDropPreview } from "@/components/task-detail/panel-controls"
import { TaskDetailDrawer } from "@/components/task-detail/task-detail-drawer"
import { useTaskDetailMode } from "@/components/task-detail/task-detail-actions"
import { useTaskPanel } from "@/components/task-detail/use-task-panel"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { VisibleTimeOff } from "@/convex/lib/timeOffVisibility"
import type { OnTodayRow } from "@/convex/planner"
import { useIsAdmin } from "@/lib/hooks/use-is-admin"
import { useLastDefined } from "@/lib/hooks/use-last-defined"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { useMediaQuery } from "@/lib/hooks/use-media-query"
import { usePlanActions, type Restored } from "@/lib/hooks/use-plan-actions"
import { usePlannerPanelTasks } from "@/lib/hooks/use-planner-panel-tasks"
import { usePlannerQueryArgs, type PlannerZoom } from "@/lib/hooks/use-planner-query-args"
import { formatRange, formatYMD } from "@/lib/hooks/use-week-picker"
import { addDaysYmd, mondayOfYmd, ymdToLocalDate } from "@/lib/planner"
import { buildDetailUrl, isTaskDetailOpen } from "@/lib/task-detail"
import { cn } from "@/lib/utils"
import { getYMDInTimezone } from "@/lib/workday"

const NO_ROWS: PlanRows = []
const NO_TIME_OFF: readonly VisibleTimeOff[] = []
const NOTHING_RESTORED: ReadonlySet<PieceId> = new Set()
/** How long a card brought back by an undo is marked (planner-board.css). */
const RESTORED_MS = 900
/** The week goes into the URL once the board stands still. */
const SETTLE_MS = 400

/** Opens a task in the task panel, or closes it, without leaving the page. */
function showTask(taskId: Id<"tasks"> | null) {
  const { search, pathname } = window.location
  window.history.pushState(null, "", `${pathname}${buildDetailUrl(new URLSearchParams(search), taskId)}`)
}

/** Who works on what, on which day (docs/prd-planner-v3.md). */
export default function PlannerPage() {
  const { isAuthenticated } = useConvexAuth()
  const args = isAuthenticated ? {} : "skip"
  const isAdmin = useIsAdmin() === true
  const viewerId = useQuery(api.users.current, args)?._id ?? null
  const refs = useQuery(api.workspaceRefs.get, args)
  // The workspace's timezone, so everybody sees the same day as today.
  const timezone = useQuery(api.orgSettings.get, args)?.timezone
  const todayYmd = useMemo(
    () => (timezone ? getYMDInTimezone(new Date(), timezone) : formatYMD(new Date())),
    [timezone],
  )

  // ─── What is shown ───
  const query = usePlannerQueryArgs({ orgTimezone: timezone })
  const { zoom, setCategoryIds, commitAnchor } = query
  // A link can carry a category that is gone; it must not empty the board.
  const categoryIds = useMemo<ReadonlySet<string>>(
    () => (refs ? new Set(refs.workCategories.map(({ _id }) => _id as string).filter((id) => query.categoryIds.has(id))) : query.categoryIds),
    [refs, query.categoryIds],
  )
  const preferences = useViewPreferences()
  const foldedIds = useMemo(() => new Set(preferences.folded), [preferences.folded])
  const [focusedClient, setFocusedClient] = useState<{ id: Id<"clients">; name: string; color: string | null } | null>(null)
  const [tab, setTab] = useState<PlanSideTab>("plan")
  const [composerNonce, setComposerNonce] = useState(0)
  const [isComposerAsked, setIsComposerAsked] = useState(false)
  const [popup, setPopup] = useState<BoardPopupState | null>(null)
  const [selectedId, setSelectedId] = useState<PieceId | null>(null)
  const [restoredIds, setRestoredIds] = useState(NOTHING_RESTORED)

  // More days load while the board is panned: until they are here it keeps showing what it has.
  const loadedRows = useLastDefined(useQuery(api.planner.weekGrid, isAuthenticated ? query.window : "skip"))?.rows
  // A bar that reaches past the loaded weeks spreads its hours over days off out there too.
  const loadedTimeOff = useLastDefined(
    useQuery(
      api.timeOff.list,
      isAuthenticated
        ? {
            startDate: addDaysYmd(query.window.startDate, 1 - MAX_RANGE_DAYS),
            endDate: addDaysYmd(query.window.endDate, MAX_RANGE_DAYS - 1),
          }
        : "skip",
    ),
  )
  // Optional: without it the board only lacks the quiet lines under today.
  const { data: todayRows } = useOptionalQuery(api.planner.onToday, isAuthenticated ? { today: todayYmd } : "skip")
  const onToday = useMemo(() => {
    const byPerson = new Map<string, OnTodayRow[]>()
    for (const row of todayRows ?? []) byPerson.set(row.userId, [...(byPerson.get(row.userId) ?? []), row])
    return byPerson
  }, [todayRows])
  const rows = loadedRows ?? NO_ROWS
  const timeOff = loadedTimeOff ?? NO_TIME_OFF
  const tasks = usePlannerPanelTasks(isAuthenticated, todayYmd)

  const canEdit = (userId: string) => isAdmin || userId === viewerId
  const people = rows.map(({ user }) => ({ id: user._id, name: user.name }))
  const chosenPeople = query.userIds.filter((id) => people.some((person) => person.id === id))
  const isShown = (userId: string) => chosenPeople.length === 0 || chosenPeople.some((id) => id === userId)

  const view = useBoardView({
    window: query.window,
    zoom,
    weekends: preferences.weekends,
    anchorYmd: query.anchorYmd,
    extendBack: query.extendBack,
    extendForward: query.extendForward,
    loadAround: query.loadAround,
  })
  const { axis, leftDay, rightDay, revealDay, columnWidth } = view

  const searchParams = useSearchParams()
  // A task was just opened: a write to the address now would cancel the router's way to it.
  const isOpeningTask = searchParams.has("detail")
  useEffect(() => {
    if (isOpeningTask) return
    const timer = window.setTimeout(() => commitAnchor(leftDay), SETTLE_MS)
    return () => window.clearTimeout(timer)
  }, [leftDay, commitAnchor, isOpeningTask])

  // ─── Changing it ───
  useEffect(() => {
    if (restoredIds === NOTHING_RESTORED) return
    const timer = window.setTimeout(() => setRestoredIds(NOTHING_RESTORED), RESTORED_MS)
    return () => window.clearTimeout(timer)
  }, [restoredIds])
  const onRestored = ({ pieceIds, span }: Restored) => {
    setRestoredIds(new Set(pieceIds))
    const isInView = span !== null && span.startDate <= rightDay && span.endDate >= leftDay
    if (span && !isInView) view.showDay(mondayOfYmd(span.startDate))
  }
  const actions = usePlanActions({ rows, timeOff, tasks, onRestored })
  const gestures = usePlanGestures({
    rows,
    timeOff,
    tasks,
    axis,
    todayYmd,
    viewerId,
    actions,
    onSelect: setSelectedId,
    onAskHours: (pieceId, userId) => {
      // A folded person shows no cards: the question would stand at nothing.
      preferences.unfold(userId)
      setPopup({ kind: "hours", pieceId })
    },
    onReveal: view.revealDay,
  })

  const sideRef = useRef<HTMLElement | null>(null)
  const piecesOf = (userId: string) => {
    const row = rows.find(({ user }) => user._id === userId)
    return row ? shownPieces(ownPieces(row), categoryIds) : []
  }
  const { drag, begin, flyRef } = useBoardDrag({
    boardRef: view.boardRef,
    panelRef: sideRef,
    axis,
    columnWidth: view.columnWidth,
    railWidth: view.railWidth,
    piecesOf,
    canEdit,
    onDrop: (dropped) => {
      const days = drawnSpan(dropped)
      if (days) setPopup({ kind: "pick", days })
      else gestures.drop(dropped)
    },
  })
  const plan = useShownPlan({ rows, timeOff, tasks, axis, drag })

  // ─── The task panel, beside the plan in the place of the side panel ───
  const splitRef = useRef<HTMLDivElement>(null)
  const taskPanel = useTaskPanel(splitRef, { enabled: true })
  const isTaskOpen = isTaskDetailOpen(new URLSearchParams(searchParams.toString()))
  const openTaskId = useOpenTaskId()
  const isNarrow = useMediaQuery(NARROW_SCREEN)
  const { mode: taskMode } = useTaskDetailMode()
  const goesToPage = isOpeningTask && taskMode === "page"
  const isDocked = isTaskOpen && taskPanel.dock !== null && !goesToPage
  const isSideWanted = query.panelOpen ?? !isNarrow
  const isSideOpen = isSideWanted && !isDocked
  const [wasTaskOpen, setWasTaskOpen] = useState(isTaskOpen)
  if (wasTaskOpen !== isTaskOpen) {
    setWasTaskOpen(isTaskOpen)
    if (!isTaskOpen) setSelectedId(null)
  }
  // The task panel steps through the tasks as they stand on the board.
  const boardTaskIds = [
    ...new Set(rows.filter(({ user }) => isShown(user._id)).flatMap(({ user }) => piecesOf(user._id).map(({ taskId }) => taskId))),
  ]

  const openPiece = (piece: OwnedPiece) => {
    setSelectedId(piece._id)
    if (!isTaskOpen) openedDay.current = piece.startDate > leftDay ? piece.startDate : leftDay
    showTask(piece.taskId)
  }
  // The task panel takes days away from the board: the card it was opened from stays in view.
  const openedDay = useRef<string | null>(null)
  useEffect(() => {
    if (!isTaskOpen) openedDay.current = null
    if (!isDocked || openedDay.current === null) return
    const timer = window.setTimeout(() => {
      if (openedDay.current) revealDay(openedDay.current)
      openedDay.current = null
    }, 50)
    return () => window.clearTimeout(timer)
  }, [isTaskOpen, isDocked, columnWidth, revealDay])
  const toggleSide = () => {
    if (isTaskOpen) showTask(null)
    query.setPanelOpen(!isSideOpen)
  }
  const startNewTask = () => {
    if (isTaskOpen) showTask(null)
    query.setPanelOpen(true)
    setIsComposerAsked(true)
  }
  // Its field can only take the focus once the panel is in view.
  if (isComposerAsked && isSideOpen) {
    setIsComposerAsked(false)
    setComposerNonce((nonce) => nonce + 1)
  }

  // ─── Moving around ───
  const setZoom = (next: PlannerZoom) => {
    if (next === zoom) return
    setPopup(null)
    view.keepWeek()
    query.setZoom(next)
  }
  const goToday = () => view.showDay(mondayOfYmd(todayYmd), { smooth: true })
  const showOnBoard = (startDate: string, userId: Id<"users"> | null) => {
    if (userId) {
      preferences.unfold(userId)
      if (!isShown(userId)) query.setUserIds([...chosenPeople, userId])
    }
    view.showDay(mondayOfYmd(startDate))
    // Once the person's row is there and open.
    requestAnimationFrame(() =>
      document.querySelector(`[data-person="${userId}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" }),
    )
  }
  const onScroll = () => {
    view.onScroll()
    // What is open stands at a card that has just moved away; drawn days wait for their task.
    if (popup && popup.kind !== "pick") setPopup(null)
  }

  useBoardKeys({
    onZoom: setZoom,
    onToday: goToday,
    onUndo: actions.undo,
    onEscape: () => {
      if (isTaskOpen) return
      if (selectedId) setSelectedId(null)
      else if (focusedClient) setFocusedClient(null)
      else if (categoryIds.size > 0) setCategoryIds([])
    },
    pieceAt: (element) => {
      const id = element?.closest<HTMLElement>("[data-piece]")?.dataset.piece ?? selectedId
      return (id && findPiece(rows, id)) || null
    },
    canEdit: (piece) => canEdit(piece.userId) && !isTemporary(piece._id),
    onOpen: openPiece,
    onHours: (piece) => setPopup({ kind: "hours", pieceId: piece._id }),
    onRemove: gestures.unplan,
    onNudge: gestures.nudge,
    onStretch: gestures.stretch,
    timeOffAt: (element) => {
      const id = element?.closest<HTMLElement>("[data-time-off]")?.dataset.timeOff
      return timeOff.find((entry) => entry._id === id && entry.canEdit && !isTemporary(id)) ?? null
    },
    onOpenTimeOff: (entry) => {
      const { left, top, height } = (document.activeElement ?? document.body).getBoundingClientRect()
      setPopup({ kind: "timeOff", entryId: entry._id, anchor: { left, top, width: 1, height } })
    },
    onRemoveTimeOff: gestures.removeTimeOff,
  })

  // ─── The toolbar ───
  const monday = mondayOfYmd(leftDay)
  const categories = (refs?.workCategories ?? [])
    .filter(({ _id, archived }) => !archived || categoryIds.has(_id))
    .map(({ _id, name }) => ({ id: _id, name }))
  const categoryNameOf = (id: string | null) => refs?.workCategories.find(({ _id }) => _id === id)?.name ?? null
  const chosenCategories = categories.filter(({ id }) => categoryIds.has(id)).map(({ name }) => name)
  const hoursOf = (clientId: Id<"clients"> | null) =>
    `${shownHours(plan.rows.filter(({ user }) => isShown(user._id)), { categoryIds, clientId, timeOff: plan.timeOff, monday })} ${weekName(monday, todayYmd)}`

  const held = drag?.held
  const flyingTitle =
    held?.kind === "move" && drag?.aim.overPanel
      ? held.piece.taskTitle
      : held?.kind === "task" && !drag?.aim.userId
        ? tasks?.find((task) => task._id === held.taskId)?.title
        : undefined

  return (
    <div data-full-bleed data-fill className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PlannerToolbar
        zoom={zoom}
        onZoom={setZoom}
        rangeLabel={formatRange(ymdToLocalDate(leftDay), ymdToLocalDate(rightDay))}
        onPrevious={view.previous}
        onToday={goToday}
        onNext={view.next}
        category={
          categoryIds.size > 0
            ? {
                name: chosenCategories.length > 2 ? `${chosenCategories.length} categories` : chosenCategories.join(", "),
                hours: hoursOf(null),
                onClear: () => setCategoryIds([]),
              }
            : null
        }
        client={
          focusedClient && {
            name: focusedClient.name,
            color: focusedClient.color,
            hours: hoursOf(focusedClient.id),
            onClear: () => setFocusedClient(null),
          }
        }
        filter={{
          categories,
          categoryIds,
          onToggleCategory: (id) => setCategoryIds(toggled([...categoryIds], id)),
          people,
          isPersonShown: isShown,
          onTogglePerson: (id) => {
            const next = toggled(people.map((person) => person.id as string).filter(isShown), id)
            // Everybody is the clean URL; nobody would be an empty board.
            if (next.length > 0) query.setUserIds(next.length === people.length ? [] : next)
          },
        }}
        display={{
          weekends: preferences.weekends,
          onWeekendsChange: preferences.setWeekends,
          onlyHours: people.length > 0 && people.every(({ id }) => foldedIds.has(id)),
          onOnlyHoursChange: (onlyHours) => preferences.setFolded(onlyHours ? people.map(({ id }) => id) : []),
        }}
        isPanelOpen={isSideOpen}
        onTogglePanel={toggleSide}
        onNewTask={startNewTask}
      />

      <div
        ref={splitRef}
        style={taskPanel.splitStyle}
        className={cn("relative flex min-h-0 min-w-0 flex-1", taskPanel.dock === "bottom" && "flex-col")}
      >
        <div className="relative flex min-h-0 min-w-0 flex-1" onPointerDownCapture={() => setSelectedId(null)}>
          {loadedRows && loadedTimeOff ? (
            <PlannerBoard
              setBoard={view.setBoard}
              axis={axis}
              columnWidth={view.columnWidth}
              railWidth={view.railWidth}
              leftDay={leftDay}
              beginDrag={begin}
              isDragging={drag !== null}
              plan={plan}
              savedRows={rows}
              isShown={isShown}
              zoom={zoom}
              todayYmd={todayYmd}
              onToday={onToday}
              categoryIds={categoryIds}
              categoryNameOf={categoryNameOf}
              focusedClientId={focusedClient?.id ?? null}
              canEdit={canEdit}
              foldedIds={foldedIds}
              onToggleFold={preferences.toggleFolded}
              drawn={popup?.kind === "pick" ? popup.days : null}
              selectedPieceId={popup?.kind === "hours" ? popup.pieceId : selectedId}
              openTaskId={openTaskId}
              restoredIds={restoredIds}
              onScroll={onScroll}
              handlers={{
                onOpenTask: openPiece,
                onOpenTodayTask: showTask,
                onOpenHours: (piece) => setPopup({ kind: "hours", pieceId: piece._id }),
                onFocusClient: ({ clientId, clientName, clientColor }) =>
                  setFocusedClient((focused) =>
                    clientId === null || focused?.id === clientId
                      ? null
                      : { id: clientId, name: clientName ?? "", color: clientColor },
                  ),
                onSplit: gestures.split,
                onOpenTimeOff: (entry, anchor) => setPopup({ kind: "timeOff", entryId: entry._id, anchor }),
                onDraw: (days) => setPopup({ kind: "pick", days }),
              }}
            />
          ) : (
            <BoardSkeleton />
          )}
          {isSideWanted ? (
            // Behind a docked task it is only hidden: its scroll and a half-typed task are there again on Esc.
            <div
              ref={(wrapper) => { sideRef.current = (wrapper?.firstElementChild as HTMLElement | null) ?? null }}
              className={isSideOpen ? "contents" : "hidden"}
            >
              <PlannerSide
                tab={tab}
                onTabChange={setTab}
                tasks={tasks}
                plannedPreview={plan.plannedPreview}
                categoryIds={categoryIds}
                todayYmd={todayYmd}
                actions={actions}
                onTaskPointerDown={(event, task) =>
                  begin(event, { kind: "task", taskId: task._id }, { onClick: () => showTask(task._id) })
                }
                draggedTaskId={held?.kind === "task" ? held.taskId : null}
                dropToUnplan={drag?.aim.overPanel ?? false}
                onOpenTask={showTask}
                onShowOnBoard={showOnBoard}
                composerNonce={composerNonce}
                onCloseComposer={() => setComposerNonce(0)}
              />
            </div>
          ) : null}
        </div>
        <TaskDetailDrawer taskIds={boardTaskIds} isAdmin={isAdmin} panel={taskPanel} listHasKeys={false} />
        <PanelDropPreview dock={taskPanel.dropDock} />
      </div>

      {popup ? (
        <BoardPopup
          popup={popup}
          rows={rows}
          timeOff={timeOff}
          tasks={tasks}
          categoryIds={categoryIds}
          todayYmd={todayYmd}
          actions={actions}
          gestures={gestures}
          onOpen={setPopup}
          onClose={() => setPopup(null)}
        />
      ) : null}
      {flyingTitle ? <FlyingTask title={flyingTitle} flyRef={flyRef} /> : null}
    </div>
  )
}

const toggled = (ids: readonly string[], id: string): string[] =>
  ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]
