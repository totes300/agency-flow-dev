"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { useMutation } from "convex/react"
import { CopyIcon, MoreHorizontalIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { DraftEditor, Workflow } from "@/components/workflows/use-draft"
import { useAskingCount } from "@/components/workflows/approvals/use-asking-count"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { NAME_MAX } from "@/convex/workflows/model"
import { toastError } from "@/lib/toast-helpers"
import { waitingEmailsWords } from "@/lib/workflows/approvals"
import { workflowHref } from "@/lib/workflows/links"

const COPY = " copy"

export function WorkflowMenu({ workflow, draft }: { workflow: Workflow; draft: DraftEditor }) {
  const router = useRouter()
  const create = useMutation(api.workflows.create)
  const remove = useMutation(api.workflows.remove)
  const countAsking = useAskingCount()
  /** How many of its emails wait for an OK, while the question is open. */
  const [askingCount, setAskingCount] = useState<number | null>(null)
  const name = draft.name.trim() || workflow.name

  const duplicate = async () => {
    try {
      const id = await create({ name: name.slice(0, NAME_MAX - COPY.length) + COPY, draft: draft.definition })
      router.push(workflowHref(id))
      toast.success("Copied. The copy is a draft.")
    } catch (error) {
      toastError(error, "Could not copy the workflow")
    }
  }
  const askToDelete = async () => {
    try {
      setAskingCount(await countAsking(workflow._id))
    } catch (error) {
      toastError(error, "Could not check the emails of this workflow")
    }
  }
  const deleteIt = async () => {
    // Nothing of it may be saved or read after this.
    draft.drop()
    router.push("/workflows")
    try {
      await remove({ id: workflow._id })
      toast.success(`“${name}” is deleted`)
    } catch (error) {
      toastError(error, "Could not delete the workflow")
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="quiet" size="icon-sm" aria-label="More">
            <MoreHorizontalIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => void duplicate()}>
            <CopyIcon />
            Duplicate
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => void askToDelete()}>
            <Trash2Icon />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={askingCount !== null}
        onOpenChange={(open) => !open && setAskingCount(null)}
        title={`Delete “${name}”?`}
        description={`${askingCount ? `${waitingEmailsWords(askingCount)} for an OK. None of them will be sent. ` : ""}Its runs are deleted too, and open ones do nothing more. This cannot be undone.`}
        confirmLabel="Delete"
        variant="destructive"
        onConfirm={() => void deleteIt()}
      />
    </>
  )
}
