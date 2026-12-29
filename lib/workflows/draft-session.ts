import { sameContent, type Definition } from "@/convex/workflows/model"
import { createAutosave, type SaveState } from "@/lib/workflows/autosave"
import { commit, redo, startHistory, undo, type History } from "@/lib/workflows/history"

/** What the server has. `revision` goes up with every saved draft, not with a new name. */
export type ServerDraft = { name: string; draft: Definition; revision: number }
type Draft = { name: string; definition: Definition }
/** Only what changed. The server refuses a draft made from an older revision than its own. */
type Update = (change: { name?: string; draft?: { definition: Definition; revision: number } }) => Promise<{ revision: number }>

/** `conflict`: somebody else saved a draft while this one has changes. Nothing is saved until `reload`. */
export type DraftSaveState = SaveState | { status: "conflict" }
type State = { history: History<Draft>; save: DraftSaveState }

const historyOf = ({ name, draft }: ServerDraft) => startHistory<Draft>({ name, definition: draft })

/**
 * One open editor: what is on the screen, and how it gets to the server. What
 * the server pushes replaces it only while nothing here is unsaved.
 */
export function createDraftSession(first: ServerDraft, update: Update) {
  let server = first
  /** What the server has of this draft: the changes are counted from here. */
  let base = first
  let state: State = { history: historyOf(first), save: { status: "saved" } }
  const listeners = new Set<() => void>()
  const set = (next: Partial<State>) => {
    state = { ...state, ...next }
    listeners.forEach((listener) => listener())
  }

  // A name cannot be empty; while it is, the old one counts.
  const nameOf = (draft: Draft) => draft.name.trim() || base.name
  const isEdited = (draft: Draft) => !sameContent(draft.definition, base.draft)

  async function save(draft: Draft): Promise<void> {
    const name = nameOf(draft)
    const { definition } = draft
    const [isRenamed, isChanged] = [name !== base.name, isEdited(draft)]
    if (!isRenamed && !isChanged) return
    const answer = await update({ ...(isRenamed && { name }), ...(isChanged && { draft: { definition, revision: base.revision } }) })
    if (isRenamed) {
      base = { ...base, name }
      server = { ...server, name }
    }
    // After a new name alone the answer may be the revision of a draft that is not here.
    if (isChanged) base = { ...base, draft: definition, revision: answer.revision }
  }

  const autosave = createAutosave(save, settle)

  /** After a save, or news from the server: whose draft counts now. */
  function settle(save: DraftSaveState): void {
    const { history } = state
    const isBehind = server.revision > base.revision
    if (save.status === "failed" && isBehind && isEdited(history.present)) set({ save: { status: "conflict" } })
    else if (save.status === "saved" && isBehind) takeServer()
    else if (save.status === "saved" && server.name !== base.name) {
      // In the past too, or an undo would bring the old name back.
      const [before, name] = [base.name, server.name]
      const renamed = (draft: Draft) => (draft.name === before ? { ...draft, name } : draft)
      base = { ...base, name }
      set({ save, history: { ...history, past: history.past.map(renamed), present: renamed(history.present), future: history.future.map(renamed) } })
    } else set({ save })
  }

  function takeServer(): void {
    autosave.drop()
    base = server
    set({ history: historyOf(server), save: { status: "saved" } })
  }

  function apply(history: History<Draft>): void {
    if (history.present === state.history.present) return
    set({ history })
    if (state.save.status !== "conflict" || !isEdited(history.present)) autosave.put(history.present)
  }

  return {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    receive: (next: ServerDraft) => {
      server = next
      settle(state.save)
    },
    /** `typing` names the text field: a word typed in it is one step back. */
    change: (definition: Definition, typing?: string) => apply(commit(state.history, { ...state.history.present, definition }, typing)),
    rename: (name: string) => apply(commit(state.history, { ...state.history.present, name }, "name")),
    undo: () => apply(undo(state.history)),
    redo: () => apply(redo(state.history)),
    /** Saves what is on the screen now. Its revision, or null when that failed or somebody else's draft took its place. */
    flush: async (): Promise<number | null> => {
      const { definition } = state.history.present
      if (state.save.status === "conflict" || !(await autosave.flush())) return null
      return sameContent(definition, base.draft) ? base.revision : null
    },
    /** Gives up the changes here for the draft of the server. */
    reload: takeServer,
    /** Forgets what is waiting: the workflow is being deleted. */
    drop: () => {
      autosave.drop()
      set({ save: { status: "saved" } })
    },
  }
}
