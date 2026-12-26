"use client"

import { useState } from "react"
import { useConvexAuth, useMutation, useQuery } from "convex/react"
import { toast } from "sonner"
import {
  ArchiveIcon,
  BotIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CopyIcon,
  LinkIcon,
  MoreVerticalIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { RefIndex } from "@/components/task-view/row-model"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { DeleteTaskDialog } from "@/components/tasks/delete-task-dialog"
import { useLayoutPreferences } from "@/lib/hooks/use-layout-preferences"
import { useIsMobile } from "@/lib/hooks/use-is-mobile"
import { LAYOUT_SETTINGS, type Layout } from "@/lib/layout-options"
import { taskPagePath } from "@/lib/task-detail"
import { toastArchiveSuccess, toastError } from "@/lib/toast-helpers"
import { MoveMenuItems } from "@/components/task-detail/move-menu-items"
import { ownAgentPrompt } from "@/components/task-detail/own-agent-copy"
import { ParentPicker } from "@/components/task-detail/parent-picker"
import { canLeaveParent } from "@/components/task-detail/subtask-model"
import { useAfterMenuClose } from "@/components/task-detail/use-after-menu-close"
import { useMoveTask } from "@/components/task-detail/use-move-task"
import type { TaskDetailDTO } from "@/components/task-detail/use-task-detail"
import type { TaskPanel } from "@/components/task-detail/use-task-panel"

export type TaskDetailMode = "drawer" | "page"

/**
 * The caller's task detail mode (`users.taskDetailMode`, §4.4): unset =
 * drawer. Phones always use the drawer (it is full width there).
 */
export function useTaskDetailMode(): {
  mode: TaskDetailMode
  /** The user's setting has loaded (before that, `mode` is the default). */
  ready: boolean
  setMode: (mode: TaskDetailMode) => Promise<void>
} {
  const { isAuthenticated } = useConvexAuth()
  const isMobile = useIsMobile()
  const user = useQuery(api.users.current, isAuthenticated ? {} : "skip")
  const update = useMutation(api.users.updateTaskDetailMode)
  const mode: TaskDetailMode = !isMobile && user?.taskDetailMode === "page" ? "page" : "drawer"
  return {
    mode,
    ready: user !== undefined,
    setMode: async (next) => {
      try {
        await update({ mode: next })
        toast.success(next === "page" ? "Tasks now open as a full page" : "Tasks now open in the drawer")
      } catch (err) {
        toastError(err, "Failed to change the setting")
      }
    },
  }
}

/** "3 / 12" + previous/next (K / J) through the list the task was opened from. */
export function TaskStepper({
  index,
  total,
  onStep,
}: {
  index: number | null
  total: number
  onStep: (direction: "next" | "prev") => void
}) {
  if (index === null || total === 0) return null
  return (
    <div className="flex items-center gap-0.5">
      <span className="mr-1 text-xs text-muted-foreground tabular-nums whitespace-nowrap @max-[600px]:hidden">
        {index + 1} / {total}
      </span>
      <Button
        variant="ghost"
        size="icon-xs"
        onClick={() => onStep("prev")}
        disabled={index === 0}
        aria-label="Previous task (K)"
        title="Previous (K)"
      >
        <ChevronUpIcon />
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        onClick={() => onStep("next")}
        disabled={index >= total - 1}
        aria-label="Next task (J)"
        title="Next (J)"
      >
        <ChevronDownIcon />
      </Button>
    </div>
  )
}

/**
 * The detail's "…" menu, shared by the drawer and the full page: copy link
 * (the full-page URL), copy an instruction for your own agent, duplicate, add a sub-task or change where the task
 * sits (its parent), archive, delete (admins), and where tasks
 * open (the per-user drawer/page setting) and, in the panel, where the
 * properties show (also under Settings → Layout, which only admins can open).
 */
export function TaskActionsMenu({
  task,
  index,
  isAdmin,
  onAddSubtask,
  onOpenTask,
  onClose,
  panel,
  layoutChoice = false,
}: {
  task: TaskDetailDTO
  /** Null while the workspace loads: the move items wait for it. */
  index: RefIndex | null
  isAdmin: boolean
  /** Opens the sub-task composer; absent when the task cannot take sub-tasks. */
  onAddSubtask?: () => void
  onOpenTask: (taskId: Id<"tasks">) => void
  /** Leaves the detail. An archived or deleted sub-task goes back to its parent instead. */
  onClose: () => void
  /** The docked panel, when the surface has one: the menu then offers its positions. */
  panel?: TaskPanel
  /** Offer the task panel's property layout. */
  layoutChoice?: boolean
}) {
  const { layout, update: updateLayout } = useLayoutPreferences()
  const duplicateTask = useMutation(api.tasks.duplicate)
  const archiveTask = useMutation(api.tasks.archive)
  const { mode, setMode } = useTaskDetailMode()
  const isMobile = useIsMobile()
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [pickingParent, setPickingParent] = useState(false)
  const { turnIntoTask } = useMoveTask()
  const { triggerRef, afterClose, onCloseAutoFocus } = useAfterMenuClose()

  const taskId = task._id
  const isSubtask = task.parentTaskId !== null
  const canMove = index !== null && task.permissions.editable.parent && task.archivedAt === null
  const onGone = () => {
    if (task.parent?.canOpen) onOpenTask(task.parent._id)
    else onClose()
  }

  const dock = panel?.dock ?? null
  function changeOpenIn(value: string) {
    if (value === "right" || value === "bottom") panel?.setDock(value)
    const next: TaskDetailMode = value === "page" ? "page" : "drawer"
    if (next !== mode) void setMode(next)
  }

  async function handleCopyLink() {
    const path = task.identifier ? taskPagePath(task.identifier) : `/tasks?detail=${taskId}`
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${path}`)
      toast.success("Link copied")
    } catch {
      toastError(new Error("Clipboard access denied"), "Failed to copy link")
    }
  }

  async function handleCopyForAgent() {
    if (!task.identifier) return
    try {
      await navigator.clipboard.writeText(ownAgentPrompt(task.identifier))
      toast.success("Copied. Your agent reads the rest from here")
    } catch {
      toastError(new Error("Clipboard access denied"), "Failed to copy")
    }
  }

  async function handleDuplicate() {
    try {
      await duplicateTask({ id: taskId })
      toast.success(isSubtask ? "Sub-task duplicated" : "Task duplicated")
    } catch (err) {
      toastError(err, "Failed to duplicate")
    }
  }

  async function handleArchive() {
    try {
      const result = await archiveTask({ id: taskId })
      onGone()
      toastArchiveSuccess(result, isSubtask ? "Sub-task archived" : "Task archived")
    } catch (err) {
      toastError(err, "Failed to archive")
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={triggerRef} variant="ghost" size="icon-xs" aria-label="Task actions">
            <MoreVerticalIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48" onCloseAutoFocus={onCloseAutoFocus}>
          <DropdownMenuItem onClick={handleCopyLink}>
            <LinkIcon />
            Copy link
          </DropdownMenuItem>
          {task.identifier && task.archivedAt === null ? (
            <DropdownMenuItem onClick={() => void handleCopyForAgent()}>
              <BotIcon />
              <span className="flex flex-col">
                Copy for your own agent
                <span className="text-xs text-muted-foreground">Paste it into Claude or ChatGPT</span>
              </span>
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onClick={handleDuplicate}>
            <CopyIcon />
            Duplicate
          </DropdownMenuItem>
          {onAddSubtask || canMove ? <DropdownMenuSeparator /> : null}
          {onAddSubtask ? (
            <DropdownMenuItem onSelect={() => afterClose(onAddSubtask)}>
              <PlusIcon />
              Add sub-task
              <DropdownMenuShortcut>⌘⇧O</DropdownMenuShortcut>
            </DropdownMenuItem>
          ) : null}
          {canMove ? (
            <MoveMenuItems
              isSubtask={isSubtask}
              hasSubtasks={task.subtaskCount > 0}
              canLeaveParent={canLeaveParent(task.assigneeIds, index.refs.me, isAdmin)}
              onPickParent={() => afterClose(() => setPickingParent(true))}
              onTurnIntoTask={() => void turnIntoTask(task)}
            />
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={handleArchive}>
            <ArchiveIcon />
            Archive
          </DropdownMenuItem>
          {isAdmin && task.permissions.canDelete ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => afterClose(() => setShowDeleteConfirm(true))}>
                <Trash2Icon />
                Delete
              </DropdownMenuItem>
            </>
          ) : null}
          {isMobile ? null : (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Open tasks in</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={mode === "page" ? "page" : (dock ?? "drawer")} onValueChange={changeOpenIn}>
                {dock ? (
                  <>
                    <DropdownMenuRadioItem value="right">Side panel</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="bottom">Bottom panel</DropdownMenuRadioItem>
                  </>
                ) : (
                  <DropdownMenuRadioItem value="drawer">Drawer</DropdownMenuRadioItem>
                )}
                <DropdownMenuRadioItem value="page">Full page</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </>
          )}
          {layoutChoice ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{LAYOUT_SETTINGS.taskProperties.title}</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={layout.taskProperties}
                onValueChange={(value) => updateLayout({ taskProperties: value as Layout["taskProperties"] })}
              >
                {LAYOUT_SETTINGS.taskProperties.options.map((option) => (
                  <DropdownMenuRadioItem key={option.value} value={option.value}>{option.label}</DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <DeleteTaskDialog
        taskId={taskId}
        open={showDeleteConfirm}
        onOpenChange={setShowDeleteConfirm}
        entityLabel={isSubtask ? "sub-task" : "task"}
        onDeleted={onGone}
        onArchived={onGone}
      />
      {index ? (
        <ParentPicker
          task={pickingParent ? task : null}
          index={index}
          isAdmin={isAdmin}
          onClose={() => setPickingParent(false)}
        />
      ) : null}
    </>
  )
}
