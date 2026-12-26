import { syncExtension } from "@convex-dev/prosemirror-sync/tiptap"
import type { ConvexReactClient } from "convex/react"
import type { AnyExtension, Editor, JSONContent } from "@tiptap/core"
import type { EditorState, Transaction } from "@tiptap/pm/state"
import { sendableSteps } from "prosemirror-collab"
import { api } from "@/convex/_generated/api"
import { copyText } from "@/components/docs/editor/copy-text"
import { hasUnsent, refusalOf, unsentText } from "@/components/docs/editor/sync-errors"
import { toast } from "sonner"

/** The server keeps the whole text itself, so the package's own copies are never sent. */
const NEVER_MS = 2 ** 31 - 1
const RETRY_FIRST_MS = 1_000
const RETRY_LAST_MS = 30_000

export type Snapshot = { content: JSONContent; version: number }

export type SaveState = {
  /** Something typed here is not on the server yet. */
  unsaved: boolean
  /** The last try failed; another one is coming. */
  failing: boolean
  /** Refused: nothing typed from here on would be kept, so the page is read only. */
  stopped: { message: string; unsent: string } | null
}

/**
 * Saves what one open editor types and brings in what others type, through the
 * package's extension. Create the editor with `extension`, then `attach` it.
 */
export class DocSync {
  readonly extension: AnyExtension
  private state: SaveState = { unsaved: false, failing: false, stopped: null }
  private listeners = new Set<() => void>()
  private editor: Editor | null = null
  private hadUnsent = false
  private last: EditorState | null = null
  /** What was not saved when the editor closed. */
  private left = ""
  private abandoned = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private wait = RETRY_FIRST_MS

  constructor(
    convex: ConvexReactClient,
    docId: string,
    snapshot: Snapshot,
    /** The page moved on too far to catch up, and nothing typed here is waiting. */
    private onOutdated: () => void,
  ) {
    this.extension = syncExtension(
      convex,
      docId,
      api.docs.sync,
      { initialContent: snapshot.content, initialVersion: snapshot.version },
      { onSyncError: this.onError, snapshotDebounceMs: NEVER_MS },
    )
  }

  getState = () => this.state
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  attach(editor: Editor): () => void {
    this.editor = editor
    this.last = editor.state
    const onDestroy = () => {
      this.left = unsentText(editor.state)
    }
    editor.on("transaction", this.onTransaction)
    // Left on at detach: it comes after that when the page closes.
    editor.on("destroy", onDestroy)
    return () => {
      clearTimeout(this.timer)
      editor.off("transaction", this.onTransaction)
    }
  }

  /** The page is opened again without the unsaved text, as the person chose. */
  abandon() {
    this.abandoned = true
  }

  private set(next: Partial<SaveState>) {
    if (Object.entries(next).every(([key, value]) => this.state[key as keyof SaveState] === value)) return
    this.state = { ...this.state, ...next }
    this.listeners.forEach((listener) => listener())
  }

  /** Somebody else's change took the place of words not saved yet, a restored version for one: they are nowhere else. */
  private tellLost(editor: Editor, transaction: Transaction) {
    const before = this.last
    this.last = editor.state
    const waited = Number(transaction.getMeta("rebased") ?? 0)
    if (!before || waited === 0 || waited <= (sendableSteps(editor.state)?.steps.length ?? 0)) return
    const now = editor.state.doc.textBetween(0, editor.state.doc.content.size, "\n")
    const lost = unsentText(before).split("\n").filter((line) => !now.includes(line)).join("\n")
    if (!lost) return
    toast.warning("Someone changed the text you were writing", {
      description: "Your last words did not fit in any more.",
      duration: Infinity,
      action: { label: "Copy my text", onClick: () => copyText(lost) },
    })
  }

  private onTransaction = ({ editor, transaction }: { editor: Editor; transaction: Transaction }) => {
    this.tellLost(editor, transaction)
    const unsaved = hasUnsent(editor.state)
    this.set({ unsaved })
    if (unsaved) return
    clearTimeout(this.timer)
    this.wait = RETRY_FIRST_MS
    this.set({ failing: false })
    // It went through after all: someone made room, or gave access back.
    if (this.state.stopped && (this.hadUnsent || transaction.docChanged)) {
      editor.setEditable(true, false)
      this.set({ stopped: null })
    }
  }

  private onError = (error: Error) => {
    const { editor } = this
    const refused = refusalOf(error)
    if (!editor || editor.isDestroyed) return this.onLost(refused?.message)
    clearTimeout(this.timer)
    if (refused) {
      this.hadUnsent = hasUnsent(editor.state)
      if (refused.outdated && !this.hadUnsent) return this.onOutdated()
      editor.setEditable(false, false)
      return this.set({ stopped: { message: refused.message, unsent: unsentText(editor.state) } })
    }
    if (!hasUnsent(editor.state)) return
    // The connection or the server. The package tries again on a change, so tell it of one.
    this.set({ failing: true })
    this.timer = setTimeout(() => {
      if (!editor.isDestroyed) editor.emit("update", { editor, transaction: editor.state.tr, appendedTransactions: [] })
    }, this.wait)
    this.wait = Math.min(this.wait * 2, RETRY_LAST_MS)
  }

  /** The last changes did not get through after the page was closed. */
  private onLost(message?: string) {
    const text = this.left
    if (this.abandoned || !text) return
    this.left = ""
    toast.error("Your last changes to the page were not saved", {
      description: message,
      duration: Infinity,
      action: { label: "Copy my text", onClick: () => copyText(text) },
    })
  }
}
