"use client"

import { useRef, useState, type ReactNode } from "react"
import dynamic from "next/dynamic"
import type { Id } from "@/convex/_generated/dataModel"
import type { TaskFormDefaults } from "@/components/tasks/task-form-modal"
import { Button } from "@/components/ui/button"
import { cutText, plainLine } from "@/lib/plain-line"
import { useSelection } from "@/lib/hooks/use-selected-words"

const TaskFormModal = dynamic(() => import("@/components/tasks/task-form-modal").then((m) => m.TaskFormModal), { ssr: false })

/** Longer than this a selection is a story, not the name of a task. */
const TITLE_MAX = 200

/**
 * Emails a task can be made from: words selected in one of them bring a
 * button, in sight as long as that email is. The task keeps the email and the
 * words it was made from. `createFrom`: for a text that is no email of its own.
 */
export function TaskFromWords({ projectId, createFrom, children }: { projectId: Id<"projects"> | null; createFrom?: (words: string) => Promise<void>; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const selected = useSelection(ref, createFrom ? "[data-mail-words]" : "[data-mail] [data-mail-words]")
  const [defaults, setDefaults] = useState<TaskFormDefaults>()
  const [isOpen, setIsOpen] = useState(false)

  const create = () => {
    if (!selected) return
    if (createFrom) return void createFrom(plainLine(selected.words))
    const messageId = selected.element.closest<HTMLElement>("[data-mail]")!.dataset.mail as Id<"docMessages">
    setDefaults({ title: cutText(plainLine(selected.words), TITLE_MAX), projectId: projectId ?? undefined, email: { messageId, quote: selected.words } })
    setIsOpen(true)
  }

  return (
    <div ref={ref} className="relative">
      {children}
      {selected ? (
        <div className="pointer-events-none absolute inset-x-0 flex items-start justify-end pr-4" style={selected.place}>
          {/* Under the find field, which is sticky too. Pressing it must not take the selection away first. */}
          <Button variant="outline" size="sm" className="pointer-events-auto sticky top-14 -mt-8 shadow-xs @max-lg:-mt-11 @max-lg:h-10" onMouseDown={(e) => e.preventDefault()} onClick={create}>
            Create task
          </Button>
        </div>
      ) : null}
      {defaults ? <TaskFormModal open={isOpen} onOpenChange={setIsOpen} defaults={defaults} /> : null}
    </div>
  )
}
