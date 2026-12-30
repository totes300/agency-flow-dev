import { customAlphabet } from "nanoid"
import { findStep, isUnreachable, STEP_OUTPUTS, outputKey, type Step } from "@/convex/workflows/model"

/**
 * Editing the flat list of steps (convex/workflows/model.ts) as the tree people
 * see. Every function returns a new list that is still in order: an "if" comes
 * before the steps of its ways. An edit that changes nothing returns the same list.
 */

export type Branch = "yes" | "no"
/** One way through the steps: the main one, or a branch of an "if". */
export type Way = { parentId: string; branch: Branch } | { parentId: null; branch: null }
/** A place for a step: in a way, before one of its steps or at its end. */
export type Slot = Way & { beforeId: string | null }

export const MAIN_WAY: Way = { parentId: null, branch: null }

/** The server takes letters and digits (`STEP_ID`). */
export const newStepId = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 10)

const wayOf = (step: Step): Way => ({ parentId: step.parentId, branch: step.branch }) as Way

export const stepsOfWay = (steps: readonly Step[], way: Way): Step[] =>
  steps.filter((step) => step.parentId === way.parentId && step.branch === way.branch)

/** Where a step is now. */
export function slotOf(steps: readonly Step[], step: Step): Slot {
  const way = wayOf(step)
  const own = stepsOfWay(steps, way)
  return { ...way, beforeId: own[own.indexOf(step) + 1]?.id ?? null }
}

export const sameSlot = (a: Slot, b: Slot): boolean =>
  a.parentId === b.parentId && a.branch === b.branch && a.beforeId === b.beforeId

/** False once the step or the branch it names is gone, for example after an undo. */
export const slotExists = (steps: readonly Step[], { parentId, beforeId }: Slot): boolean =>
  (parentId === null || findStep(steps, parentId) !== null) && (beforeId === null || findStep(steps, beforeId) !== null)

/** Whether nothing gets to the end of a way, because it stops before. */
export function isDeadEnd(steps: readonly Step[], way: Way): boolean {
  const last: Step = { id: "", ...way, type: "stop" }
  return isUnreachable([...steps, last], last)
}

/** A step with everything inside its ways. */
export function blockOf(steps: readonly Step[], id: string): Step[] {
  const inside = new Set([id])
  for (const step of steps) if (step.parentId !== null && inside.has(step.parentId)) inside.add(step.id)
  return steps.filter((step) => inside.has(step.id))
}

function insertBlock(steps: readonly Step[], [head, ...inside]: readonly Step[], { beforeId, parentId, branch }: Slot): Step[] {
  const at = beforeId === null ? steps.length : steps.findIndex((step) => step.id === beforeId)
  return [...steps.slice(0, at), { ...head, parentId, branch }, ...inside, ...steps.slice(at)]
}

export const insertStep = (steps: readonly Step[], step: Step, slot: Slot): Step[] => insertBlock(steps, [step], slot)

/** The step goes, and with an "if" everything in its ways. */
export function removeStep(steps: readonly Step[], id: string): Step[] {
  const block = new Set(blockOf(steps, id))
  return steps.filter((step) => !block.has(step))
}

/** False for where it already is and for a place inside itself. */
export function canMove(steps: readonly Step[], id: string, slot: Slot): boolean {
  const step = findStep(steps, id)
  if (!step || sameSlot(slotOf(steps, step), slot)) return false
  return !blockOf(steps, id).some((own) => own.id === slot.parentId || own.id === slot.beforeId)
}

export function moveStep(steps: readonly Step[], id: string, slot: Slot): readonly Step[] {
  return canMove(steps, id, slot) ? insertBlock(removeStep(steps, id), blockOf(steps, id), slot) : steps
}

/** One place up or down in its own way. */
export function shiftStep(steps: readonly Step[], id: string, by: -1 | 1): readonly Step[] {
  const step = findStep(steps, id)
  if (!step) return steps
  const own = stepsOfWay(steps, wayOf(step))
  const at = own.indexOf(step)
  if (at + by < 0 || at + by >= own.length) return steps
  const before = own[by === -1 ? at - 1 : at + 2]
  return moveStep(steps, id, { ...wayOf(step), beforeId: before?.id ?? null })
}

/** A copy right after the step, with ids of its own. Fields that point inside the copy follow. */
export function duplicateStep(steps: readonly Step[], id: string, createId: () => string = newStepId): { steps: Step[]; id: string } {
  const block = blockOf(steps, id)
  const ids = new Map(block.map((step) => [step.id, createId()]))
  const copies = block.map((step) => {
    const copy: Step = { ...step, id: ids.get(step.id)! }
    if (copy.parentId !== null) copy.parentId = ids.get(copy.parentId) ?? copy.parentId
    return withFieldsOf(copy, block, ids)
  })
  return { steps: insertBlock(steps, copies, slotOf(steps, block[0])), id: copies[0].id }
}

/** The text of a step with the fields of copied steps pointing at the copies. */
function withFieldsOf(step: Step, block: readonly Step[], ids: ReadonlyMap<string, string>): Step {
  const pairs = block.flatMap((source) =>
    Object.keys(STEP_OUTPUTS[source.type] ?? {}).map((name) => [outputKey(source.id, name), outputKey(ids.get(source.id)!, name)] as const),
  )
  const follow = (text: string) => pairs.reduce((result, [from, to]) => result.replaceAll(from, to), text)
  if ("text" in step) return { ...step, text: follow(step.text) }
  if ("title" in step) return { ...step, title: follow(step.title) }
  return step
}

export const replaceStep = (steps: readonly Step[], changed: Step): Step[] =>
  steps.map((step) => (step.id === changed.id ? changed : step))
