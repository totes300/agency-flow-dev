"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { useMutation } from "convex/react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { docHref, docLabel } from "@/lib/docs/places"
import { insideText, taskContents } from "@/lib/docs/trash"
import { taskPagePath } from "@/lib/task-detail"
import { toastError } from "@/lib/toast-helpers"

type DeletedPage = { _id: Id<"docs">; kind?: "page" | "brief"; title: string; callSource?: string | null }
type DeletedTask = { _id: Id<"tasks">; kind: "task"; title: string; key: string }
type Deleted = DeletedPage | DeletedTask
/** `inside`: the pages that go with it. */
type Asked = (DeletedPage & { inside: number }) | (DeletedTask & { subtasks: number; minutes: number })

const nameOf = (row: Deleted) => (row.kind === "task" ? row.title : docLabel(row))

/** What else is gone with it, as the first words of a sentence. */
function alongText(asked: Asked): string {
  if (asked.kind === "task") {
    const contents = taskContents(asked)
    return contents.length > 0 ? `Its ${contents.join(" and ")} ${contents.length > 1 || asked.subtasks > 1 ? "are" : "is"} deleted too. ` : ""
  }
  if (asked.inside === 0) return ""
  return `The ${asked.inside === 1 ? "page" : `${insideText(asked.inside)} pages`} inside it ${asked.inside === 1 ? "is" : "are"} deleted too. `
}

/** What one can do to something in Trash, with the question before it is gone for good. `dialog` has to be rendered. */
export function useTrash({ onErased }: { onErased?: () => void } = {}) {
  const router = useRouter()
  const restoreDoc = useMutation(api.docs.pages.restore)
  const eraseDoc = useMutation(api.docs.trash.erase)
  const restoreTask = useMutation(api.tasks.trash.restore)
  const eraseTask = useMutation(api.tasks.trash.erase)
  const [asked, setAsked] = useState<Asked | null>(null)

  const restore = async (row: Deleted) => {
    try {
      await (row.kind === "task" ? restoreTask({ taskId: row._id }) : restoreDoc({ docId: row._id }))
      const href = row.kind === "task" ? taskPagePath(row.key) : docHref(row._id)
      toast(`“${nameOf(row)}” is back`, { action: { label: "Open", onClick: () => router.push(href) } })
    } catch (error) {
      toastError(error, "It could not be restored")
    }
  }

  const erase = async (row: Deleted) => {
    setAsked(null)
    try {
      await (row.kind === "task" ? eraseTask({ taskId: row._id }) : eraseDoc({ docId: row._id }))
      toast("Deleted forever")
      onErased?.()
    } catch (error) {
      toastError(error, "It could not be deleted")
    }
  }

  const dialog = (
    <ConfirmDialog
      open={asked !== null}
      onOpenChange={(open) => !open && setAsked(null)}
      title={asked ? `Delete “${nameOf(asked)}” forever?` : ""}
      description={`${asked ? alongText(asked) : ""}This cannot be undone.`}
      confirmLabel="Delete forever"
      variant="destructive"
      onConfirm={() => asked && void erase(asked)}
    />
  )
  return { restore, askErase: setAsked, dialog }
}
