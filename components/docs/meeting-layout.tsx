"use client"

import { useState } from "react"
import { useMutation } from "convex/react"
import type { Editor } from "@tiptap/react"
import { AudioLinesIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { Button } from "@/components/ui/button"
import { toastError } from "@/lib/toast-helpers"

const heading = (text: string) => ({ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text }] })
const line = (taskId?: string) => ({ type: "taskItem", attrs: { checked: false, ...(taskId ? { taskId } : {}) }, content: [{ type: "paragraph" }] })

/** On an empty page: what is still open, room for notes, next steps. The page goes among the project's calls. */
export function MeetingLayout({ docId, editor }: { docId: Id<"docs">; editor: Editor }) {
  const asMeeting = useMutation(api.docs.pages.asMeeting)
  const [busy, setBusy] = useState(false)
  const use = async () => {
    setBusy(true)
    try {
      const open = await asMeeting({ docId })
      // Somebody may have started to write meanwhile.
      if (editor.isDestroyed || !editor.isEmpty) return
      editor.commands.insertContentAt({ from: 0, to: editor.state.doc.content.size }, [
        ...(open.length > 0 ? [heading("Still open"), { type: "taskList", content: open.map((id) => line(id)) }] : []),
        heading("Notes"),
        { type: "paragraph" },
        heading("Next steps"),
        { type: "taskList", content: [line()] },
      ])
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "heading" && node.textContent === "Notes") editor.commands.focus(pos + node.nodeSize + 1)
      })
    } catch (error) {
      toastError(error, "The layout could not be added")
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button variant="outline" size="sm" className="mt-3" disabled={busy} onClick={() => void use()}>
      <AudioLinesIcon />
      Use the meeting layout
    </Button>
  )
}
