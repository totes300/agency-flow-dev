"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import type { OpenDoc } from "@/components/docs/page-parts"
import { useTrash } from "@/components/trash/use-trash"
import { Button } from "@/components/ui/button"
import { daysLeft } from "@/lib/docs/trash"
import { pluralize } from "@/lib/format"

/** On a page that is in Trash: until when, and the way back. */
export function TrashNotice({ doc }: { doc: OpenDoc }) {
  const router = useRouter()
  const [now] = useState(() => Date.now())
  const { restore, askErase, dialog } = useTrash({ onErased: () => router.replace("/trash") })
  if (!doc.trash) return null
  const { at, inside } = doc.trash
  const left = daysLeft(at, now)
  return (
    <div className="mb-5 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-muted px-3 py-2 text-ui text-muted-foreground">
      <span className="min-w-40 flex-1">
        In Trash, {left} {pluralize(left, "day", "days")} left.
      </span>
      <span className="flex items-center gap-1">
        {doc.trash.mayRestore ? (
          <Button variant="outline" size="sm" onClick={() => void restore(doc)}>
            Restore
          </Button>
        ) : null}
        {doc.trash.mayErase ? (
          <Button variant="quiet" size="sm" onClick={() => askErase({ ...doc, inside })}>
            Delete forever
          </Button>
        ) : null}
      </span>
      {dialog}
    </div>
  )
}
