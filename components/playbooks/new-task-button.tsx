"use client"

import { useState } from "react"
import { NewPlaybookTaskDialog, type PlaybookRef } from "@/components/playbooks/new-task-dialog"
import { PlusNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import { docLabel } from "@/lib/docs/places"

/** Opens "New task from playbook". On a phone only the plus is left. */
export function NewPlaybookTaskButton({ playbook, variant }: { playbook: PlaybookRef; variant: "quiet" | "default" }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button type="button" variant={variant} size="sm" aria-label={`New task from ${docLabel(playbook)}`} onClick={() => setOpen(true)}>
        <PlusNavIcon />
        <span className="max-sm:hidden">New task</span>
      </Button>
      <NewPlaybookTaskDialog playbook={playbook} open={open} onClose={() => setOpen(false)} />
    </>
  )
}
