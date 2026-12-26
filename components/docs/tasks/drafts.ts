/** What the lines of a page say as tasks (docs/prd-docs.md §4), and putting the made tasks into the text. */
import type { Node as PMNode } from "@tiptap/pm/model"
import { AttrStep, type Transform } from "@tiptap/pm/transform"
import { firstWords } from "@/components/docs/editor/actions"
import { isTaskLine, unitAt } from "@/components/docs/editor/blocks"
import type { TaskSource } from "@/components/docs/editor/slots"
import { typedChip, type Person } from "@/components/docs/editor/typed-chips"
import { shortDate } from "@/lib/docs/dates"
import { firstName } from "@/lib/format"

export type Draft = {
  title: string
  assigneeIds: string[]
  dueDate?: string
  /** The words as they stand in the text. */
  quote: string
  /** The line above it that it goes under: one in this list, or a task already. */
  parent?: number | string
  ticked: boolean
  /** A line becomes the task. After words, a tag is put at `pos`. */
  kind: "line" | "tag"
  pos: number
}

type Part = { text: string } | { person: Person } | { date: string }

const LONGEST_NAME = 4

/** `@Csaba` and `@tomorrow` typed out count like ones picked from the menu. */
function splitTyped(text: string, people: readonly Person[], today: Date): Part[] {
  const parts: Part[] = []
  let done = 0
  for (const at of text.matchAll(/(?<=^|[\s(])@/g)) {
    if (at.index < done) continue
    const words = text.slice(at.index + 1).match(/^[^\s@]+(?: [^\s@]+)*/)?.[0].split(" ").slice(0, LONGEST_NAME) ?? []
    for (let count = words.length; count > 0; count -= 1) {
      const name = words.slice(0, count).join(" ").replace(/[,.;:!?)]+$/, "")
      const chip = typedChip(`@${name} `, people, today)?.chip
      if (!chip || chip.type === "pageMention") continue
      parts.push({ text: text.slice(done, at.index) })
      parts.push(chip.type === "mention" ? { person: { _id: chip.attrs.id, name: chip.attrs.label } } : { date: chip.attrs.date })
      done = at.index + 1 + name.length
      break
    }
  }
  parts.push({ text: text.slice(done) })
  return parts
}

function partsOf(nodes: readonly PMNode[], people: readonly Person[], today: Date): Part[] {
  const parts: Part[] = []
  let text = ""
  const flush = () => {
    if (text) parts.push(...splitTyped(text, people, today))
    text = ""
  }
  for (const node of nodes) {
    if (node.isText) text += node.text
    else if (node.type.name === "hardBreak") text += " "
    else if (node.type.name === "mention") {
      flush()
      parts.push({ person: { _id: String(node.attrs.id), name: String(node.attrs.label ?? "") } })
    } else if (node.type.name === "dateMention") {
      flush()
      parts.push({ date: String(node.attrs.date) })
    }
  }
  flush()
  return parts
}

const CONNECTS = "by|until|on|before|due"
const wordsOf = (parts: readonly Part[]) => parts.map((p) => ("text" in p ? p.text : "person" in p ? firstName(p.person.name) : "")).join("")

/** The first person is the assignee, the only date the due date. A name or a date inside a sentence stays in it, and so do several dates: none of them is surely the due one. */
export function readWords(nodes: readonly PMNode[], people: readonly Person[], today: Date): Pick<Draft, "title" | "assigneeIds" | "dueDate"> {
  const parts = partsOf(nodes, people, today)
  const person = parts.find((p) => "person" in p)
  const dates = parts.filter((p) => "date" in p)
  const date = dates.length === 1 ? dates[0] : undefined
  const title = parts
    .map((part, i) => {
      if ("text" in part) return part.text
      const isLast = parts.slice(i + 1).every((p) => !("text" in p) || /^[\s,.;]*$/.test(p.text))
      if ("date" in part) return date && (isLast || wordsOf(parts.slice(0, i)).trim() === "") ? "" : shortDate(new Date(`${part.date}T12:00`).getTime())
      if (part !== person) return firstName(part.person.name)
      const before = wordsOf(parts.slice(0, i)).trim()
      const after = wordsOf(parts.slice(i + 1))
      const isAside =
        before === "" || (new RegExp(`^[\\s,]*(${CONNECTS})?[\\s,]*$`, "i").test(after) && !/(^|\s)(to|with|for|from|and|ask|call|tell)$/i.test(before))
      return isAside ? "" : firstName(part.person.name)
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/ +([,.;:!?])/g, "$1")
    .replace(new RegExp(`(^|[ ,]+)(${CONNECTS})[ ,.;]*$`, "i"), "")
    .replace(/[ ,;]+$/, "")
    .replace(/^(to|:|-) /, "")
  return {
    title: title.charAt(0).toUpperCase() + title.slice(1),
    assigneeIds: person ? [person.person._id] : [],
    ...(date ? { dueDate: date.date } : {}),
  }
}

const inlineOf = (node: PMNode): PMNode[] => {
  const found: PMNode[] = []
  node.descendants((child) => {
    if (child.isInline) found.push(child)
    else if (found.length > 0 && child.isTextblock) found.push(node.type.schema.text(" "))
  })
  return found
}

const plainOf = (nodes: readonly PMNode[]) =>
  nodes
    .map((n) => (n.isText ? n.text : n.type.name === "hardBreak" ? " " : n.type.name === "mention" ? `@${n.attrs.label ?? ""}` : n.type.name === "dateMention" ? n.attrs.date : ""))
    .join("")
    .replace(/\s+/g, " ")
    .trim()

const isBlank = (nodes: readonly PMNode[]) => plainOf(nodes) === ""

/** The longest title a task takes (convex/tasks/write.ts). */
export const TITLE_MAX = 500

/** A task holds plain words, people and one date. A line with a link, a page or more words than a title keeps them and gets a tag. */
const fitsTask = (nodes: readonly PMNode[]) =>
  plainOf(nodes).length <= TITLE_MAX &&
  nodes.every((n) => (n.isText ? !n.marks.some((m) => m.type.name === "link") : ["hardBreak", "mention", "dateMention"].includes(n.type.name)))

/** Where a tag goes on a checkbox line: after its words. */
const endOfWords = (item: PMNode, pos: number) => pos + 2 + item.firstChild!.content.size

/** The task a table row, or the words of a line, already have a tag of. */
export function rowTask(row: PMNode): string | null {
  let taskId: string | null = null
  row.descendants((node) => {
    if (node.type.name === "taskTag") taskId ??= String(node.attrs.taskId)
  })
  return taskId
}

const tagsOf = (node: PMNode) => tasksIn(node).tags

/** `seen`: the tags that were there when it was asked for. A line that got one since is taken care of. */
export function draftsFrom(doc: PMNode, source: TaskSource, people: readonly Person[], today: Date, seen?: ReadonlySet<string>): Draft[] {
  const tag = (nodes: PMNode[], pos: number): Draft[] =>
    isBlank(nodes) ? [] : [{ ...named(readWords(nodes, people, today)), quote: plainOf(nodes), ticked: false, kind: "tag", pos }]

  if (source.type === "text") return tag(inlineOf(doc.type.create(null, doc.slice(source.from, source.to, true).content)), source.to)

  if (source.type === "row") {
    const row = doc.nodeAt(source.pos)
    if (!row || rowTask(row)) return []
    const drafts: Draft[] = []
    row.forEach((cell, offset) => {
      if (drafts.length > 0) return
      const words = firstWords({ kind: "block", node: cell, pos: source.pos + 1 + offset })
      if (words) drafts.push(...tag(inlineOf(cell), words.to))
    })
    if (drafts.length === 0) return []
    const { assigneeIds, dueDate } = readWords(inlineOf(row), people, today)
    return [{ ...drafts[0], assigneeIds, dueDate }]
  }

  // Asked for by itself, a line with a task for some of its words can have another for the whole.
  const isFree = (item: PMNode, itself: boolean) => {
    if (isTaskLine(item) || isBlank(inlineOf(item.firstChild!))) return false
    return tagsOf(item.firstChild!).every((id) => itself && (!seen || seen.has(id)))
  }
  const picked = new Set<number>()
  const tags: Draft[] = []
  for (const pos of source.positions) {
    const unit = unitAt(doc, pos)
    if (!unit || isTaskLine(unit.node)) continue
    if (unit.node.type.name !== "taskItem") {
      const words = firstWords(unit)
      if (words && seen && tagsOf(unit.node).some((id) => !seen.has(id))) continue
      if (words) tags.push(...tag(inlineOf(doc.resolve(words.from).parent), words.to))
      continue
    }
    if (isFree(unit.node, source.positions.length === 1)) picked.add(pos)
    unit.node.descendants((node, offset) => {
      if (node.type.name === "taskItem" && !node.attrs.checked && isFree(node, false)) picked.add(pos + 1 + offset)
    })
  }
  const lines = [...picked].sort((a, b) => a - b)
  return [
    ...lines.map((pos): Draft => {
      const node = doc.nodeAt(pos)!
      const words = inlineOf(node.firstChild!)
      return {
        ...named(readWords(words, people, today)),
        quote: plainOf(words),
        parent: parentOf(doc, pos, lines),
        ticked: node.attrs.checked === true,
        ...(fitsTask(words) ? { kind: "line", pos } : { kind: "tag", pos: endOfWords(node, pos) }),
      }
    }),
    ...tags,
  ]
}

const named = <T extends { title: string }>(draft: T): T => ({ ...draft, title: draft.title || "Untitled task" })

function parentOf(doc: PMNode, pos: number, lines: readonly number[]): number | string | undefined {
  const $pos = doc.resolve(pos)
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth)
    if (node.type.name !== "taskItem") continue
    if (isTaskLine(node)) return String(node.attrs.taskId)
    const index = lines.indexOf($pos.before(depth))
    if (index >= 0) return index
    const tagged = rowTask(node.firstChild!)
    if (tagged) return tagged
  }
  return undefined
}

/**
 * Puts one made task into the text. `was` is its line when the task was made: a
 * line that says something else by now, was ticked, or is no checkbox any more,
 * keeps its words and gets a tag. Answers with what was put, or null when there
 * is no place for it. The id is set by a step of its own, and taken off by one
 * below: that step in an undo or redo says that the task itself is undone, not
 * a paste or a move of its line (`idSteps`).
 */
export function placeTask(tr: Transform, kind: Draft["kind"], pos: number, taskId: string, was: Was | null): Draft["kind"] | null {
  const { schema } = tr.doc.type
  const tagAt = (at: number) => {
    if (!tr.doc.resolve(at).parent.inlineContent) return null
    tr.insert(at, [schema.text("\u00a0"), schema.nodes.taskTag.create()]).setNodeAttribute(at + 1, "taskId", taskId)
    return "tag" as const
  }
  if (kind === "tag") return tagAt(pos)
  const item = tr.doc.nodeAt(pos)
  if (item?.type.name !== "taskItem") {
    const block = tr.doc.nodeAt(pos + 1)
    return block?.isTextblock && !isBlank(inlineOf(block)) ? tagAt(pos + 2 + block.content.size) : null
  }
  if (isTaskLine(item)) return null
  const now = item.firstChild!.content
  if (was && (!now.eq(was.content) || (item.attrs.checked === true) !== was.ticked)) return now.size > 0 ? tagAt(endOfWords(item, pos)) : null
  if (item.attrs.checked) tr.setNodeAttribute(pos, "checked", false)
  tr.setNodeAttribute(pos, "taskId", taskId)
  if (now.size > 0) tr.delete(pos + 2, pos + 2 + now.size)
  return "line"
}

/** The words a line had before it became a task. */
export type Was = { content: PMNode["content"]; ticked: boolean }

/** Turns task lines back into the words they had and takes their tags away. */
export function removeTasks(tr: Transform, taskIds: ReadonlySet<string>, was: ReadonlyMap<string, Was>): void {
  const found: { pos: number; node: PMNode; taskId: string }[] = []
  tr.doc.descendants((node, pos) => {
    if ((node.type.name === "taskTag" || isTaskLine(node)) && taskIds.has(String(node.attrs.taskId))) found.push({ pos, node, taskId: String(node.attrs.taskId) })
  })
  // From the bottom up, so those still to come keep their places.
  for (const { pos, node, taskId } of found.reverse()) {
    tr.setNodeAttribute(pos, "taskId", null)
    if (node.type.name === "taskTag") {
      const spaced = tr.doc.resolve(pos).nodeBefore?.text?.endsWith("\u00a0") ? 1 : 0
      tr.delete(pos - spaced, pos + 1)
      continue
    }
    const before = was.get(taskId)
    if (before?.ticked) tr.setNodeAttribute(pos, "checked", true)
    if (before) tr.replaceWith(pos + 2, pos + 2 + node.firstChild!.content.size, before.content)
  }
}

/** The tasks a change puts on lines and tags that stay where they are, and takes off them. */
export function idSteps(tr: Transform): { set: Set<string>; cleared: Set<string> } {
  const set = new Set<string>()
  const cleared = new Set<string>()
  tr.steps.forEach((step, i) => {
    if (!(step instanceof AttrStep) || step.attr !== "taskId") return
    const was = tr.docs[i].nodeAt(step.pos)?.attrs.taskId
    if (was) cleared.add(String(was))
    if (step.value) set.add(String(step.value))
  })
  return { set, cleared }
}

/** The tasks on a page, in order. */
export function tasksIn(doc: PMNode): { lines: string[]; tags: string[] } {
  const lines = new Set<string>()
  const tags = new Set<string>()
  doc.descendants((node) => {
    if (isTaskLine(node)) lines.add(String(node.attrs.taskId))
    else if (node.type.name === "taskTag" && node.attrs.taskId) tags.add(String(node.attrs.taskId))
  })
  return { lines: [...lines], tags: [...tags] }
}

/** Every open checkbox of the page that is not a task yet. */
export function openCheckboxes(doc: PMNode): number[] {
  const found: number[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === "taskItem" && !isTaskLine(node) && !node.attrs.checked && !isBlank(inlineOf(node.firstChild!)) && !rowTask(node.firstChild!)) found.push(pos)
  })
  return found
}
