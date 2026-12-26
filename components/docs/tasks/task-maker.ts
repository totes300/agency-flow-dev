import type { Editor } from "@tiptap/react"
import { closeHistory } from "@tiptap/pm/history"
import { Selection, TextSelection, type Transaction } from "@tiptap/pm/state"
import { isItem, isTaskLine } from "@/components/docs/editor/blocks"
import type { TaskSource } from "@/components/docs/editor/slots"
import type { Person } from "@/components/docs/editor/typed-chips"
import { draftsFrom, idSteps, placeTask, removeTasks, tasksIn, type Draft, type Was } from "@/components/docs/tasks/drafts"

export type MakerServer = {
  create: (drafts: Draft[], known: string[]) => Promise<string[]>
  undoCreate: (taskIds: string[]) => Promise<unknown>
}

type Made = {
  draft: Draft
  was: Was | null
  parentId: string | null
}

const idsIn = (doc: Editor["state"]["doc"]) => {
  const { lines, tags } = tasksIn(doc)
  return new Set([...lines, ...tags])
}

/** Where a press points to, while the page changes. */
function followSource(source: TaskSource, mapping: Transaction["mapping"]): TaskSource {
  if (source.type === "text") return { ...source, from: mapping.map(source.from, 1), to: mapping.map(source.to, -1) }
  if (source.type === "row") return { ...source, pos: mapping.map(source.pos + 1, 1) - 1 }
  return { ...source, positions: source.positions.flatMap((pos) => followLine(pos, mapping) ?? []) }
}
/** Just inside the line: that place survives a change of the line or its first letter, and goes with its deletion. */
function followLine(pos: number, mapping: Transaction["mapping"]): number | null {
  const inside = mapping.mapResult(pos + 1, 1)
  return inside.deletedAcross ? null : inside.pos - 1
}

/**
 * Makes tasks from an open page and keeps its Undo true: taking the lines back
 * (⌘Z or the toast) removes the tasks made in that step, bringing them forward
 * again makes them anew. Only the step that made a task can unmake it, and that
 * is the one that set its id (`idSteps`): a line deleted, moved or pasted, by
 * anyone, leaves its task alone, also when that is undone and redone.
 */
export class TaskMaker {
  private made = new Map<string, Made>()
  private waiting = new Set<string>()
  private queue: Promise<unknown> = Promise.resolve()
  private undoing: Promise<unknown> = Promise.resolve()

  constructor(
    readonly editor: Editor,
    private server: MakerServer,
    private onError: (error: unknown, message: string) => void,
  ) {
    editor.on("transaction", this.onTransaction)
  }

  detach() {
    this.editor.off("transaction", this.onTransaction)
  }

  /**
   * Answers with the made tasks and their drafts, or null when nothing was made.
   * One press after the other: a line both of them cover is a task already when
   * the second gets to it.
   */
  async make(source: TaskSource, people: readonly Person[], today = new Date()): Promise<{ taskIds: string[]; drafts: Draft[] } | null> {
    const { editor } = this
    const asked = draftsFrom(editor.state.doc, source, people, today)
    const seen = new Set(tasksIn(editor.state.doc).tags)
    const key = JSON.stringify(asked.map((d) => [d.pos, d.quote]))
    if (key === "[]" || this.waiting.has(key)) return null
    this.waiting.add(key)
    let now = source
    const follow = ({ transaction }: { transaction: Transaction }) => {
      now = followSource(now, transaction.mapping)
    }
    editor.on("transaction", follow)
    const turn = this.queue.then(() => {
      editor.off("transaction", follow)
      if (editor.isDestroyed) return null
      const drafts = draftsFrom(editor.state.doc, now, people, today, seen)
      if (source.type === "text" && drafts[0]?.quote !== asked[0].quote) {
        this.onError(null, "The words were changed meanwhile, so no task was made")
        return null
      }
      return this.makeNow(drafts)
    })
    this.queue = turn.catch(() => {})
    try {
      return await turn
    } finally {
      this.waiting.delete(key)
    }
  }

  private async makeNow(drafts: Draft[]): Promise<{ taskIds: string[]; drafts: Draft[] } | null> {
    const { editor } = this
    if (drafts.length === 0) return null
    const lines = drafts.map((d): Was | null => (d.kind === "line" ? { content: editor.state.doc.nodeAt(d.pos)!.firstChild!.content, ticked: d.ticked } : null))
    // The page may change while the server answers.
    let places: (number | null)[] = drafts.map((d) => d.pos)
    const follow = ({ transaction }: { transaction: Transaction }) => {
      places = places.map((pos, i) => {
        if (pos === null) return null
        if (drafts[i].kind === "line") return followLine(pos, transaction.mapping)
        const moved = transaction.mapping.mapResult(pos, -1)
        return moved.deletedAcross ? null : moved.pos
      })
    }
    editor.on("transaction", follow)
    let taskIds: string[]
    try {
      taskIds = await this.server.create(drafts, [...idsIn(editor.state.doc)])
    } catch (error) {
      this.onError(error, drafts.length > 1 ? "The tasks could not be created" : "The task could not be created")
      return null
    } finally {
      editor.off("transaction", follow)
    }
    const lost = editor.isDestroyed ? taskIds : this.place(drafts, taskIds, places, lines)
    if (lost.length > 0) {
      const many = lost.length > 1
      try {
        await this.server.undoCreate(lost)
        if (!editor.isDestroyed) this.onError(null, many ? `${lost.length} lines were moved or deleted meanwhile, so they are no tasks` : "The line was moved or deleted meanwhile, so it is no task")
      } catch (error) {
        this.onError(error, many ? "The tasks stay in Tasks" : "The task stays in Tasks")
      }
    }
    const kept = taskIds.map((id, i) => ({ id, draft: drafts[i] })).filter(({ id }) => !lost.includes(id))
    return kept.length > 0 ? { taskIds: kept.map((k) => k.id), drafts: kept.map((k) => k.draft) } : null
  }

  /** Answers with the tasks whose words are gone from the page. */
  private place(drafts: Draft[], taskIds: string[], places: (number | null)[], lines: (Was | null)[]): string[] {
    const { editor } = this
    const lost: string[] = []
    // Somebody else's press on the same words got there first, with the same task.
    const there = idsIn(editor.state.doc)
    const tr = closeHistory(editor.state.tr)
    const { selection } = editor.state
    const caretIn = drafts.some(({ kind }, i) => {
      const pos = places[i]
      const node = pos !== null && kind === "line" ? tr.doc.nodeAt(pos) : null
      return !!node && selection.empty && selection.from > pos! && selection.from < pos! + node.nodeSize
    })
    let last = -1
    // From the bottom up, so those still to come keep their places.
    for (const i of drafts.map((_, n) => n).sort((a, b) => (places[b] ?? -1) - (places[a] ?? -1))) {
      const pos = places[i]
      const taskId = taskIds[i]
      if (there.has(taskId)) continue
      const kind = pos === null ? null : placeTask(tr, drafts[i].kind, pos, taskId, lines[i])
      if (kind === null) {
        lost.push(taskId)
        continue
      }
      if (kind === "line") last = Math.max(last, i)
      const { parent } = drafts[i]
      this.made.set(taskId, {
        draft: { ...drafts[i], kind },
        was: kind === "line" ? lines[i] : null,
        parentId: typeof parent === "number" ? taskIds[parent] : (parent ?? null),
      })
    }
    if (caretIn && last >= 0) this.writeOn(tr, taskIds[last])
    this.dispatchAlone(tr)
    return lost
  }

  /** One step for Undo, however soon the changes around it come. */
  private dispatchAlone(tr: Transaction) {
    if (!tr.docChanged) return
    this.editor.view.dispatch(tr)
    this.editor.view.dispatch(closeHistory(this.editor.state.tr))
  }

  /** From the keyboard, the caret goes on to the next line, or to a new checkbox. */
  private writeOn(tr: Transaction, taskId: string) {
    let at = -1
    tr.doc.descendants((node, pos) => {
      if (isTaskLine(node) && node.attrs.taskId === taskId) at = pos
    })
    const item = at >= 0 ? tr.doc.nodeAt(at) : null
    if (!item) return
    const end = at + item.nodeSize
    const next = tr.doc.resolve(end).nodeAfter
    if (next && isItem(next) && !isTaskLine(next)) {
      tr.setSelection(Selection.near(tr.doc.resolve(end + 1), 1))
      return
    }
    const { taskItem, paragraph } = tr.doc.type.schema.nodes
    tr.insert(end, taskItem.create(null, paragraph.create()))
    tr.setSelection(TextSelection.create(tr.doc, end + 2))
  }

  /** Undo from the toast: only these tasks go, text typed since stays. */
  async takeBack(taskIds: readonly string[]): Promise<void> {
    try {
      await this.server.undoCreate([...taskIds])
    } catch (error) {
      this.onError(error, "It could not be undone")
      return
    }
    if (this.editor.isDestroyed) return
    const was = new Map(taskIds.flatMap((id) => (this.made.get(id)?.was ? [[id, this.made.get(id)!.was!] as const] : [])))
    const tr = closeHistory(this.editor.state.tr)
    removeTasks(tr, new Set(taskIds), was)
    for (const id of taskIds) this.unmade.add(id)
    this.dispatchAlone(tr)
  }

  /** Made here and taken back since: such an id in the text stands for no task. */
  private unmade = new Set<string>()
  /** The task that was made anew for one taken back. Older steps of the history still say the old id. */
  private madeAnew = new Map<string, string>()

  private onTransaction = ({ transaction }: { transaction: Transaction }) => {
    if (!transaction.docChanged) return
    const history = transaction.getMeta("history$") as { redo?: boolean } | undefined
    const before = idsIn(transaction.before)
    const after = idsIn(transaction.doc)

    const { set, cleared } = idSteps(transaction)
    const back = history ? [...cleared].filter((id) => this.made.has(id) && !this.unmade.has(id) && !after.has(id)) : []
    if (back.length > 0) {
      for (const id of back) this.unmade.add(id)
      this.undoing = this.server.undoCreate(back).catch((error) => {
        for (const id of back) this.unmade.delete(id)
        this.onError(error, "The task stays in Tasks")
      })
    }

    const forward = [...after].filter((id) => !before.has(id) && this.unmade.has(id))
    const again = forward.filter((id) => history && set.has(id) && this.unmade.has(this.latest(id)))
    if (again.length > 0) void this.makeAgain(again)
    if (forward.length > again.length) void this.tidy(forward.filter((id) => !again.includes(id)))
  }

  private latest(id: string): string {
    const next = this.madeAnew.get(id)
    return next === undefined ? id : this.latest(next)
  }

  /** A line that came back by a move, a paste or somebody else, with the id of a task taken back: it is the task made since, or its words again. */
  private async tidy(ids: string[]) {
    await this.undoing
    if (this.editor.isDestroyed) return
    const tr = this.editor.state.tr.setMeta("addToHistory", false)
    const gone = new Set<string>()
    const old = new Set(ids.filter((id) => this.unmade.has(id)))
    tr.doc.descendants((node, pos) => {
      const id = String(node.attrs.taskId)
      if (!old.has(id)) return
      const now = this.latest(id)
      if (this.unmade.has(now)) gone.add(id)
      else tr.setNodeAttribute(pos, "taskId", now)
    })
    removeTasks(tr, gone, new Map([...gone].flatMap((id) => (this.made.get(id)?.was ? [[id, this.made.get(id)!.was!] as const] : []))))
    if (tr.docChanged) this.editor.view.dispatch(tr)
  }

  private async makeAgain(ids: string[]) {
    // A task that could not be taken back is still there, and so is its line now.
    await this.undoing
    const oldIds = ids.filter((id) => this.unmade.has(id))
    if (oldIds.length === 0 || this.editor.isDestroyed) return
    const drafts = oldIds.map((id): Draft => {
      const { draft, parentId } = this.made.get(id)!
      const index = parentId === null ? -1 : oldIds.indexOf(parentId)
      const parent = index >= 0 ? index : parentId !== null && !this.unmade.has(parentId) ? parentId : undefined
      return { ...draft, parent }
    })
    const known = [...idsIn(this.editor.state.doc)].filter((id) => !this.unmade.has(id))
    let newIds: string[]
    try {
      newIds = await this.server.create(drafts, known)
    } catch (error) {
      this.onError(error, "The task could not be created again")
      return
    }
    if (this.editor.isDestroyed) return void this.server.undoCreate(newIds).catch(() => {})
    const tr = this.editor.state.tr.setMeta("addToHistory", false)
    const placed = new Set<string>()
    this.editor.state.doc.descendants((node, pos) => {
      const index = oldIds.indexOf(String(node.attrs.taskId))
      if (index < 0) return
      tr.setNodeAttribute(pos, "taskId", newIds[index])
      placed.add(newIds[index])
    })
    oldIds.forEach((old, i) => {
      const made = this.made.get(old)!
      const parentIndex = made.parentId === null ? -1 : oldIds.indexOf(made.parentId)
      if (placed.has(newIds[i])) this.madeAnew.set(old, newIds[i])
      this.made.set(newIds[i], { ...made, parentId: parentIndex >= 0 ? newIds[parentIndex] : made.parentId })
    })
    if (tr.docChanged) this.editor.view.dispatch(tr)
    // Undone again before the server answered. For the same line twice it answers with the same task.
    const there = idsIn(this.editor.state.doc)
    const lost = newIds.filter((id) => !there.has(id))
    if (lost.length > 0) this.server.undoCreate(lost).catch((error) => this.onError(error, "The task stays in Tasks"))
  }
}
