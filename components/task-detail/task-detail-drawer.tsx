"use client"

import { useEffect, useMemo, useRef, useState, type CSSProperties, type HTMLAttributes } from "react"
import { flushSync } from "react-dom"
import { useRouter } from "next/navigation"
import { FocusScope } from "@radix-ui/react-focus-scope"
import { FileQuestionIcon, ChevronsDownIcon, ChevronsRightIcon, FullscreenIcon, PanelRightCloseIcon, PanelRightOpenIcon } from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"
import { ErrorBoundary } from "@/components/error-boundary"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { StatusIcon } from "@/components/icons/status-icon"
import { TimeToggle } from "@/components/tasks/time-toggle"
import { PropertyMenu } from "@/components/task-view/property-menus"
import type { RefIndex, TaskRowModel } from "@/components/task-view/row-model"
import type { TaskActions } from "@/components/task-view/use-task-actions"
import { useLayoutPreferences } from "@/lib/hooks/use-layout-preferences"
import { taskPagePath } from "@/lib/task-detail"
import { cn } from "@/lib/utils"
import { TaskDetailBody, type TaskDetailBodyHandle } from "@/components/task-detail/task-detail"
import { TaskBreadcrumb } from "@/components/task-detail/task-breadcrumb"
import { TaskProperties } from "@/components/task-detail/task-properties"
import { OpenInAgent } from "@/components/task-detail/open-in-agent"
import { TaskActionsMenu, TaskStepper, useTaskDetailMode } from "@/components/task-detail/task-detail-actions"
import { navLabelFor, setDetailNavList } from "@/components/task-detail/detail-nav"
import { useDrawerTask } from "@/components/task-detail/use-drawer-task"
import { setOpenTaskId } from "@/components/task-detail/open-task-store"
import { PanelResizeHandle, usePanelHeaderDrag } from "@/components/task-detail/panel-controls"
import { panelBasis } from "@/components/task-detail/panel-layout"
import type { TaskPanel } from "@/components/task-detail/use-task-panel"
import { EmptyState } from "@/components/empty-state"
import { Skeleton } from "@/components/ui/skeleton"
import { useMediaQuery } from "@/lib/hooks/use-media-query"
import {
  canAddSubtask,
  useTaskDetailController,
  useTaskDetailKeys,
  type TaskDetailDTO,
} from "@/components/task-detail/use-task-detail"

/** From this width the docked panel shows the property column and the full text gutter. */
const ROOMY_PANEL_PX = 720

/**
 * The task drawer (docs/prd-tasks-refactor.md §6.2, U9): the current drawer
 * shell — 54vw, header, content, collapsible 240px property column — with
 * only the U9 deltas: the identifier in the breadcrumb, J/K stepping through
 * the list it was opened from ("3 / 12" + up/down), Priority / Labels / Start
 * date / Today in the property column, the sub-task section, the
 * "N new since your last visit" divider, no Email tab. T and Y work inside
 * it. Opened by `?task=<identifier>` (or an old `?detail=<id>` link) on any
 * route.
 *
 * `taskIds` is the list in screen order; `identifierOf` lets J/K write
 * `?task=` directly (without it the URL is canonicalised after the step).
 *
 * With a `panel` that has room, the same drawer docks beside the list (or
 * below it) as a resizable white card floating on the page sheet: the list stays usable and owns the
 * keyboard, so J/K and the arrows run through the tasks. It is one element in
 * both forms, so a draft survives the window getting narrower.
 *
 * Where the properties show is the user's choice (`users.layout`, Settings →
 * Layout): one line under the title, or the property column.
 */
export function TaskDetailDrawer({
  taskIds,
  isAdmin,
  identifierOf,
  panel,
  listHasKeys = true,
  hasSelection = false,
  setStatus,
  finished = false,
  onRestart,
}: {
  taskIds: string[]
  isAdmin: boolean
  identifierOf?: (taskId: string) => string | null
  /** The list's docked panel (`useTaskPanel`); the drawer must then sit in its split. */
  panel?: TaskPanel
  /** False = what it is docked beside has no J/K, T and Y of its own: they stay here. */
  listHasKeys?: boolean
  /** Rows are selected in the list: a docked panel leaves Escape to clear them first. */
  hasSelection?: boolean
  /** Replaces the plain status write (`useStatusAdvance`: the list moves on to the next task). */
  setStatus?: TaskActions["setStatus"]
  /** The last task of the list was just decided: say so instead of showing it. */
  finished?: boolean
  onRestart?: () => void
}) {
  const dock = panel?.dock ?? null
  const docked = dock !== null
  const { mode, ready } = useTaskDetailMode()
  const route = useDrawerTask({ taskIds, identifierOf, mode, modeReady: ready, docked })
  const { isOpen, task, close } = route
  const controller = useTaskDetailController(isOpen ? task : null, { isAdmin })
  const router = useRouter()

  // Publish the open task for surfaces that highlight its rows.
  const openId = isOpen ? (task?._id ?? null) : null
  useEffect(() => {
    setOpenTaskId(openId)
    return () => setOpenTaskId(null)
  }, [openId])

  // Property column: shown when there is room for it. The user's toggle holds until that changes.
  const wideViewport = useMediaQuery("(min-width: 1440px)")
  const phone = useMediaQuery("(max-width: 767px)")
  const roomy = docked ? panel!.width >= ROOMY_PANEL_PX : wideViewport
  const [choice, setChoice] = useState<{ roomy: boolean; show: boolean } | null>(null)
  const { layout, ready: layoutReady } = useLayoutPreferences()
  const inlineProperties = layout.taskProperties === "inline"
  const showProperties = !inlineProperties && (choice?.roomy === roomy ? choice.show : roomy)
  // Held here, so stepping keeps the other properties open.
  const [expanded, setExpanded] = useState(false)

  const actions = useMemo(
    () => (setStatus ? { ...controller.actions, setStatus } : controller.actions),
    [controller.actions, setStatus],
  )
  const doneStatus = controller.refs?.statuses.find((s) => s.category === "completed" && s.isDefault && !s.archived)
  const canFinish = !!task && !!doneStatus && controller.row?.isClosed === false && !finished
  const markDone = () => {
    if (canFinish) void actions.setStatus([task], doneStatus._id)
  }
  const bodyRef = useRef<TaskDetailBodyHandle>(null)
  const openComposer = () => {
    // On a phone the property column covers the body, and a hidden field can't take the focus.
    if (phone && showProperties) flushSync(() => setChoice({ roomy, show: false }))
    bodyRef.current?.addSubtask()
  }
  const addSubtask = task && canAddSubtask(task) ? openComposer : undefined

  // Close on Escape
  useEffect(() => {
    if (!isOpen) return
    function handleKeyDown(e: KeyboardEvent) {
      // A menu or popover inside the drawer handled it (Radix prevents default).
      if (e.key === "Escape" && !e.defaultPrevented) {
        if (docked) {
          if (hasSelection) return
          // Leaving a text field first; only the next Escape closes the panel.
          const target = e.target
          if (target instanceof HTMLElement) {
            if (target.isContentEditable) return target.blur()
            if (target.closest("input, textarea, select")) return
          }
        }
        e.preventDefault()
        e.stopPropagation()
        close()
      }
    }
    document.addEventListener("keydown", handleKeyDown)
    return () => document.removeEventListener("keydown", handleKeyDown)
  }, [isOpen, close, docked, hasSelection])

  useTaskDetailKeys({
    enabled: isOpen && !!task && !finished,
    // Docked, the list's own keyboard covers these keys.
    onStep: docked && listHasKeys ? undefined : route.step,
    onToday: docked && listHasKeys ? undefined : () => controller.onToday.press(),
    onTimer: docked && listHasKeys ? undefined : controller.toggleTimer,
    onDone: markDone,
    onComment: () => bodyRef.current?.focusComment(),
    onAddSubtask: addSubtask,
  })

  const openFullPage = () => {
    if (!task?.identifier) return
    const params = new URLSearchParams(window.location.search)
    params.delete("task")
    params.delete("detail")
    params.delete("comment")
    const query = params.toString()
    setDetailNavList({
      from: { label: navLabelFor(window.location.pathname), href: `${window.location.pathname}${query ? `?${query}` : ""}` },
      entries: taskIds.map((id) => ({ id: id as Id<"tasks">, identifier: identifierOf?.(id) ?? null })),
    })
    router.push(taskPagePath(task.identifier))
  }

  const headerDrag = usePanelHeaderDrag(panel)

  return (
    <div
      role={docked ? "region" : "dialog"}
      aria-modal={docked ? undefined : true}
      aria-label="Task detail"
      data-task-panel={dock ?? undefined}
      style={
        docked
          ? ({
              flex: `0 0 ${panelBasis(dock)}`,
              "--detail-gutter": panel!.width < ROOMY_PANEL_PX ? "1.75rem" : undefined,
            } as CSSProperties)
          : undefined
      }
      className={docked ? cn(
        // The gap around the card; the resize handle fills it on the list's side.
        "relative min-h-0 min-w-0 flex-col pr-2 pb-2",
        dock === "right" ? "pl-1" : "pt-2.5 pl-2",
        isOpen ? "flex" : "hidden",
      ) : cn(
        // Desktop: a layer inside the shell's page panel — same 0.5rem inset
        // and right-hand radius as the panel, so it reads as part of it
        // rather than a full-height slab over the rounded corners. The list
        // behind stays live (no scrim). Edge = Notion's side peek, measured
        // live: a 1px hairline ring plus two ~3% soft drop shadows, no border.
        "fixed inset-y-0 right-0 z-40 surface-raised flex w-[54vw] flex-col overflow-hidden bg-background max-md:w-full",
        "ring-1 ring-border shadow-lg",
        "md:inset-y-2 md:right-2 md:rounded-r-xl",
        "transition-[translate,visibility] duration-200 ease-out",
        isOpen ? "translate-x-0" : "invisible translate-x-full pointer-events-none md:translate-x-[calc(100%+0.5rem)]",
      )}
    >
      {isOpen && docked ? <PanelResizeHandle panel={panel!} dock={dock} onClose={close} /> : null}
      {isOpen ? (
        <FocusScope
          trapped={!docked}
          // Docked, the focus stays in the list: opening a task must not interrupt stepping.
          onMountAutoFocus={docked ? (e) => e.preventDefault() : undefined}
          onUnmountAutoFocus={docked ? (e) => e.preventDefault() : undefined}
          className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", docked && "surface-float rounded-lg")}
        >
          {finished ? (
            <EmptyState
              className="h-full"
              title="That was the last one"
              description="There is nothing left below that you haven't decided on."
              action={
                <div className="flex gap-2">
                  {onRestart ? <Button variant="outline" size="sm" onClick={onRestart}>Back to the top</Button> : null}
                  <Button variant="ghost" size="sm" onClick={close}>Close</Button>
                </div>
              }
            />
          ) : (
          <ErrorBoundary>
            <DrawerHeader
              task={task ?? null}
              isAdmin={isAdmin}
              onClose={close}
              onOpenTask={(id) => route.navigateTo(id)}
              onOpenFullPage={openFullPage}
              onToggleProperties={inlineProperties ? undefined : () => setChoice({ roomy, show: !showProperties })}
              done={canFinish ? { icon: doneStatus.icon, color: doneStatus.color, name: doneStatus.name, onClick: markDone } : null}
              showProperties={showProperties}
              stepper={<TaskStepper index={route.index} total={route.total} onStep={route.step} />}
              row={controller.row}
              index={controller.index}
              onAddSubtask={addSubtask}
              panel={panel}
              dragProps={headerDrag}
            />

            <div className="flex flex-1 overflow-hidden">
              {task && controller.row && layoutReady ? (
                // Phones: the properties toggle swaps the content for the property column.
                <div className={cn("flex min-w-0 flex-1", showProperties && "max-md:hidden")}>
                  <TaskDetailBody
                    task={task}
                    controller={controller}
                    isAdmin={isAdmin}
                    variant="drawer"
                    onOpenTask={(id) => route.navigateTo(id)}
                    ref={bodyRef}
                    properties={
                      inlineProperties ? (
                        <TaskProperties
                          task={task}
                          row={controller.row}
                          memberById={controller.memberById}
                          isAdmin={isAdmin}
                          layout="inline"
                          onToday={controller.onToday}
                          openMenu={controller.openMenu}
                          expanded={expanded}
                          onExpandedChange={setExpanded}
                        />
                      ) : undefined
                    }
                  />
                </div>
              ) : route.notFound ? (
                <EmptyState
                  icon={FileQuestionIcon}
                  title="Task not found"
                  description="This task doesn't exist, was deleted, or you don't have access to it."
                />
              ) : (
                <div className="flex-1 p-6">
                  <Skeleton className="h-6 w-2/3" />
                  <Skeleton className="mt-3 h-4 w-1/2" />
                </div>
              )}

              {task && controller.row && layoutReady && showProperties ? (
                <div className="w-60 shrink-0 overflow-y-auto overscroll-y-contain scrollbar-thin border-l border-border-subtle max-md:w-full max-md:border-l-0">
                  <TaskProperties
                    task={task}
                    row={controller.row}
                    memberById={controller.memberById}
                    isAdmin={isAdmin}
                    layout="stack"
                    onToday={controller.onToday}
                    openMenu={controller.openMenu}
                  />
                </div>
              ) : null}
            </div>

            {controller.index ? (
              <PropertyMenu
                request={controller.menu}
                tasks={controller.menuTasks}
                index={controller.index}
                actions={actions}
                onClose={controller.closeMenu}
              />
            ) : null}
          </ErrorBoundary>
          )}
        </FocusScope>
      ) : null}
    </div>
  )
}

/**
 * The drawer header (unchanged layout): close · breadcrumb
 * (`TaskBreadcrumb`) · J/K stepper · timer · done · open in Claude · open as
 * full page · properties toggle (property column only) · actions menu.
 */
function DrawerHeader({
  task,
  isAdmin,
  onClose,
  onOpenTask,
  onOpenFullPage,
  onToggleProperties,
  showProperties,
  done,
  stepper,
  row,
  index,
  onAddSubtask,
  panel,
  dragProps,
}: {
  task: TaskDetailDTO | null
  row: TaskRowModel | null
  index: RefIndex | null
  onAddSubtask?: () => void
  isAdmin: boolean
  onClose: () => void
  onOpenTask: (taskId: Id<"tasks">) => void
  onOpenFullPage: () => void
  onToggleProperties?: () => void
  showProperties: boolean
  done: (Pick<NonNullable<TaskRowModel["status"]>, "icon" | "color" | "name"> & { onClick: () => void }) | null
  stepper: React.ReactNode
  panel?: TaskPanel
  dragProps?: HTMLAttributes<HTMLDivElement>
}) {
  const isClosed = row?.isClosed ?? false
  return (
    <div {...dragProps} className={cn("@container flex h-11 shrink-0 items-center gap-2 px-2.5", dragProps && "touch-none select-none")}>
      <div className="flex items-center gap-1.5 min-w-0">
        <Button variant="ghost" size="icon-xs" onClick={onClose} aria-label={panel?.dock ? "Close panel (Esc)" : "Close drawer (Esc)"} title="Close (Esc)">
          {panel?.dock === "bottom" ? <ChevronsDownIcon /> : <ChevronsRightIcon />}
        </Button>

        <Separator orientation="vertical" className="data-vertical:h-4 data-vertical:self-auto" />

        {task ? <TaskBreadcrumb task={task} row={row} onOpenTask={onOpenTask} /> : null}
      </div>

      <div className="flex-1" />

      <div className="flex items-center gap-0.5">
        {stepper}

        {task ? (
          // A narrow panel keeps the breadcrumb: the time shows there only while it runs.
          <div className="shrink-0 @max-[520px]:not-has-data-running:hidden">
            <TimeToggle
              taskId={task._id}
              totalMinutes={task.trackedMinutes}
              isDone={isClosed}
              hasProject={task.projectId !== null}
              size="header"
            />
          </div>
        ) : null}

        {done ? (
          <Button
            variant="outline"
            size="xs"
            className="mx-1"
            onClick={done.onClick}
            aria-label={`Move to ${done.name} (D)`}
            title={`Move to ${done.name} (D)`}
          >
            <StatusIcon icon={done.icon} color={done.color} />
            <span className="hidden @min-[560px]:inline">{done.name}</span>
          </Button>
        ) : null}

        {task ? <OpenInAgent task={task} /> : null}

        <Separator orientation="vertical" className="mx-0.5 data-vertical:h-4 data-vertical:self-auto" />

        <Button
          variant="ghost"
          size="icon-xs"
          onClick={onOpenFullPage}
          disabled={!task?.identifier}
          aria-label="Open as full page"
          title="Open as full page"
        >
          <FullscreenIcon />
        </Button>

        {onToggleProperties ? (
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={onToggleProperties}
            aria-label={showProperties ? "Hide properties" : "Show properties"}
          >
            {showProperties ? <PanelRightCloseIcon /> : <PanelRightOpenIcon />}
          </Button>
        ) : null}

        {task ? (
          <TaskActionsMenu
            task={task}
            index={index}
            isAdmin={isAdmin}
            onAddSubtask={onAddSubtask}
            onOpenTask={onOpenTask}
            onClose={onClose}
            panel={panel}
            layoutChoice
          />
        ) : null}
      </div>
    </div>
  )
}
