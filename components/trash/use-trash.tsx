"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { useMutation } from "convex/react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { docHref, docLabel } from "@/lib/docs/places"
import { insideText } from "@/lib/docs/trash"
import { toastError } from "@/lib/toast-helpers"

type Deleted = { _id: Id<"docs">; kind?: "page" | "brief"; title: string; callSource?: string | null }
/** `inside`: the pages that go with it. */
type Asked = Deleted & { inside: number }

/** What one can do to something in Trash, with the question before it is gone for good. `dialog` has to be rendered. */
export function useTrash({ onErased }: { onErased?: () => void } = {}) {
  const router = useRouter()
  const restoreDoc = useMutation(api.docs.pages.restore)
  const eraseDoc = useMutation(api.docs.trash.erase)
  const [asked, setAsked] = useState<Asked | null>(null)

  const restore = async (doc: Deleted) => {
    try {
      await restoreDoc({ docId: doc._id })
      toast(`“${docLabel(doc)}” is back`, { action: { label: "Open", onClick: () => router.push(docHref(doc._id)) } })
    } catch (error) {
      toastError(error, "It could not be restored")
    }
  }

  const erase = async (doc: Deleted) => {
    setAsked(null)
    try {
      await eraseDoc({ docId: doc._id })
      toast("Deleted forever")
      onErased?.()
    } catch (error) {
      toastError(error, "It could not be deleted")
    }
  }

  const inside = asked?.inside ?? 0
  const dialog = (
    <ConfirmDialog
      open={asked !== null}
      onOpenChange={(open) => !open && setAsked(null)}
      title={asked ? `Delete “${docLabel(asked)}” forever?` : ""}
      description={`${inside > 0 ? `The ${inside === 1 ? "page" : `${insideText(inside)} pages`} inside it ${inside === 1 ? "is" : "are"} deleted too. ` : ""}This cannot be undone.`}
      confirmLabel="Delete forever"
      variant="destructive"
      onConfirm={() => asked && void erase(asked)}
    />
  )
  return { restore, askErase: setAsked, dialog }
}
