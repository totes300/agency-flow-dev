"use client"

import { useEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { useMutation } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import type { Editor } from "@tiptap/react"
import type { Node as PMNode } from "@tiptap/pm/model"
import { Plugin, PluginKey } from "@tiptap/pm/state"
import { Decoration, DecorationSet } from "@tiptap/pm/view"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import { Button } from "@/components/ui/button"
import { changedLines, findLine } from "@/lib/docs/changes"
import { docHref, UNTITLED } from "@/lib/docs/places"
import { shortDate } from "@/lib/docs/dates"
import { toastError } from "@/lib/toast-helpers"

export type DocChange = FunctionReturnType<typeof api.docs.history.changes>[number]

const key = new PluginKey<DecorationSet>("docChangeMarks")

type Mark = { change: DocChange; old: string; lines: string[]; note: HTMLElement }

/** Where each change stands now; one that was written over since has no place. */
function place(doc: PMNode, marks: readonly Mark[]): { decorations: DecorationSet; lost: string[] } {
  const found: Decoration[] = []
  const lost: string[] = []
  for (const { change, old, lines, note } of marks) {
    const ranges = lines.map((line) => findLine(doc, line))
    if (lines.length === 0 || ranges.some((range) => range === null)) {
      lost.push(change._id)
      continue
    }
    const at = ranges as { from: number; to: number }[]
    for (const { from, to } of at) found.push(Decoration.inline(from, to, { class: "rounded-xs bg-success/15" }))
    if (old) {
      const gone = () => {
        const del = document.createElement("del")
        del.className = "mr-1 rounded-xs bg-destructive/10 text-destructive"
        del.textContent = old
        return del
      }
      found.push(Decoration.widget(at[0].from, gone, { side: -1, key: `old-${change._id}` }))
    }
    found.push(Decoration.widget(doc.resolve(at.at(-1)!.to).end(), note, { side: 1, key: `note-${change._id}`, stopEvent: () => true, ignoreSelection: true }))
  }
  return { decorations: DecorationSet.create(doc, found), lost }
}

/** What agents changed, shown in the text itself: the old words, why, where from, and Undo. */
export function ChangeMarks({ editor, changes }: { editor: Editor; changes: readonly DocChange[] }) {
  const [lost, setLost] = useState<string[]>([])
  const marks = useMemo<Mark[]>(
    () =>
      changes.map((change) => {
        const note = document.createElement("div")
        note.contentEditable = "false"
        return { change, ...changedLines(change.oldText, change.newText), note }
      }),
    [changes],
  )

  useEffect(() => {
    const show = (doc: PMNode) => {
      const { decorations, lost: missing } = place(doc, marks)
      // The editor is in the middle of an update here; React hears of it after.
      queueMicrotask(() => setLost((now) => (now.join() === missing.join() ? now : missing)))
      return decorations
    }
    editor.registerPlugin(
      new Plugin<DecorationSet>({
        key,
        state: { init: (_, state) => show(state.doc), apply: (tr, now) => (tr.docChanged ? show(tr.doc) : now) },
        props: { decorations: (state) => key.getState(state) },
      }),
    )
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(key)
    }
  }, [editor, marks])

  return (
    <>
      {marks.map(({ change, old, lines, note }) =>
        lost.includes(change._id) ? (
          <div key={change._id} className="mb-3 text-ui">
            {old ? <del className="rounded-xs bg-destructive/10 text-destructive">{old}</del> : null} {lines.length > 0 ? <ins className="rounded-xs bg-success/15 no-underline">{lines.join(" ")}</ins> : null}
            <ChangeNote change={change} />
          </div>
        ) : (
          createPortal(<ChangeNote change={change} />, note, change._id)
        ),
      )}
    </>
  )
}

function ChangeNote({ change }: { change: DocChange }) {
  const undo = useMutation(api.docs.history.undo)
  const [busy, setBusy] = useState(false)
  const { source, sourceText } = change
  return (
    <div className="surface-float my-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg py-1.5 pr-1.5 pl-3 text-ui text-muted-foreground select-none">
      <span className="min-w-48 flex-1">
        {change.reason ?? `Changed by ${change.by}.`}{" "}
        {source ? (
          <>
            From{" "}
            <Link href={docHref(source.docId)} className="focus-ring rounded-xs font-medium text-foreground underline underline-offset-3">
              {source.title || UNTITLED}
            </Link>
            , {shortDate(source.at)}
          </>
        ) : sourceText ? (
          `From ${sourceText}`
        ) : null}
      </span>
      <Button
        variant="ghost"
        size="sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          try {
            await undo({ changeId: change._id })
            toast("Changed back")
          } catch (error) {
            toastError(error, "It could not be changed back")
          } finally {
            setBusy(false)
          }
        }}
      >
        Undo
      </Button>
    </div>
  )
}
