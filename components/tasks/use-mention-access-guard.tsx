"use client"

import { useCallback, useRef, useState } from "react"
import { useMutation, useQuery, useConvexAuth } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { useWorkspaceMembers } from "@/lib/hooks/use-workspace-members"
import { agentsWithoutAccess, peopleWithoutAccess } from "@/components/tasks/mention-list"
import { extractMentionIds } from "@/lib/tiptap-utils"
import { toastError } from "@/lib/toast-helpers"

type PendingGrant = {
  users: Array<{ _id: Id<"users">; name: string }>
  /** Runs after access is granted (post the comment / no-op for description). */
  proceed: () => void
  /** Runs when the user cancels (remove the inserted mention / keep editing). */
  onCancel?: () => void
  /** Adjusts dialog copy + cancel label. */
  kind: "comment" | "description"
}

/**
 * Mention-access guard (Notion rule: a mention never grants access by
 * itself, and must never be silently dropped).
 *
 * Two entry points, one dialog:
 * - `guardMentionAccess(content, proceed)` — SUBMIT-time check for comment
 *   composers. Returns true when the submit may continue immediately;
 *   otherwise opens the dialog and returns false. Confirm adds the members
 *   as assignees, then calls `proceed`. Cancel returns to editing.
 * - `guardMentionInsert(user, onCancel)` — SELECTION-time check for
 *   autosaved description editors (no submit moment exists). Confirm adds
 *   the member as assignee (they get notified via the assignment fan-out,
 *   plus the description mention once saved). Cancel calls `onCancel`,
 *   which removes the just-inserted mention — a description mention only
 *   exists if the person can see the task.
 *
 * Agents are never offered here: tagging one is a question, not an assignment.
 * So a comment never assigns an agent as well, and wakes it at most once. One
 * that cannot open the task is not woken: `agentsNotAsked` names it.
 *
 * Server-side fan-out filters no-access recipients independently — this
 * guard is UX, not the security boundary.
 */
export function useMentionAccessGuard(taskId: Id<"tasks"> | undefined) {
  const { isAuthenticated } = useConvexAuth()
  // The task's assignees (T1 via tasks/access.ts on the server).
  const task = useQuery(
    api.tasks.queries.getDetail,
    isAuthenticated && taskId ? { taskId } : "skip",
  )
  // Whoever is on the parent can open its sub-tasks. Null when the caller cannot open it.
  const parentTaskId = task?.parentTaskId
  const parent = useQuery(api.tasks.queries.getDetail, isAuthenticated && parentTaskId ? { taskId: parentTaskId } : "skip")
  const orgMembers = useWorkspaceMembers()
  const updateTask = useMutation(api.tasks.update)
  const [pending, setPending] = useState<PendingGrant | null>(null)
  /** The confirm button closes the dialog too: that is no cancel. */
  const confirmed = useRef(false)

  const assigneeIds = task?.assigneeIds

  const guardMentionAccess = useCallback(
    (content: unknown, proceed: () => void): boolean => {
      // Context not loaded → post normally; the server filters recipients
      if (!assigneeIds || !orgMembers) return true

      const noAccess = peopleWithoutAccess(orgMembers, extractMentionIds(content), assigneeIds)
      if (noAccess.length === 0) return true

      setPending({
        users: noAccess.map((m) => ({ _id: m._id, name: m.name })),
        proceed,
        kind: "comment",
      })
      return false
    },
    [assigneeIds, orgMembers],
  )

  /** The names of the agents this comment tags in vain. Nobody is named while the parent of a sub-task is not known. */
  const parentAssigneeIds = parent?.assigneeIds
  const agentsNotAsked = useCallback(
    (content: unknown): string[] =>
      assigneeIds && orgMembers && (!parentTaskId || parentAssigneeIds)
        ? agentsWithoutAccess(orgMembers, extractMentionIds(content), [...assigneeIds, ...(parentAssigneeIds ?? [])]).map((m) => m.name)
        : [],
    [assigneeIds, orgMembers, parentTaskId, parentAssigneeIds],
  )

  const guardMentionInsert = useCallback(
    (user: { _id: Id<"users">; name: string }, onCancel: () => void): void => {
      setPending({
        users: [user],
        proceed: () => {},
        onCancel,
        kind: "description",
      })
    },
    [],
  )

  const handleConfirm = useCallback(async () => {
    if (!pending || !taskId || !assigneeIds) return
    try {
      await updateTask({
        id: taskId,
        assigneeIds: [
          ...assigneeIds,
          ...pending.users
            .map((u) => u._id)
            .filter((id) => !assigneeIds.includes(id)),
        ],
      })
    } catch (err) {
      toastError(err, "Failed to add assignees")
      pending.onCancel?.()
      setPending(null)
      return
    }
    const proceed = pending.proceed
    setPending(null)
    proceed()
  }, [pending, assigneeIds, taskId, updateTask])

  function renderMentionAccessDialog() {
    const names = pending?.users.map((u) => u.name).join(", ") ?? ""
    const isDescription = pending?.kind === "description"
    return (
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open && pending) {
            if (!confirmed.current) pending.onCancel?.() // description: remove the inserted mention
            confirmed.current = false
            setPending(null)
          }
        }}
        title={`${names} jelenleg nem látja ezt a taskot`}
        description={
          isDescription
            ? "Ahhoz, hogy értesítést kapjon és láthassa a taskot, hozzáférést kell adnod neki. Ha eltávolítod az említést, nem küldünk értesítést."
            : "Ahhoz, hogy értesítést kapjon és elolvashassa a kommentet, hozzáférést kell adnod neki."
        }
        confirmLabel={
          isDescription ? "Hozzáadás assignee-ként" : "Hozzáadás assignee-ként és említés"
        }
        cancelLabel={isDescription ? "Említés eltávolítása" : "Mégse"}
        stacked
        onConfirm={() => {
          confirmed.current = true
          void handleConfirm()
        }}
      />
    )
  }

  return {
    guardMentionAccess,
    agentsNotAsked,
    guardMentionInsert,
    renderMentionAccessDialog,
    taskAssigneeIds: assigneeIds,
  }
}
