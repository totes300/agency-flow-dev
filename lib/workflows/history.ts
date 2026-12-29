/** Undo and redo over whole values. Typing in one field is one step back. */
export type History<T> = {
  past: readonly T[]
  present: T
  future: readonly T[]
  /** The field being typed in; the next change with the same name joins it. */
  typing: string | null
}

const PAST_MAX = 100

export const startHistory = <T>(present: T): History<T> => ({ past: [], present, future: [], typing: null })

export function commit<T>(history: History<T>, next: T, typing: string | null = null): History<T> {
  if (next === history.present) return history
  const joins = typing !== null && typing === history.typing
  return { past: joins ? history.past : [...history.past, history.present].slice(-PAST_MAX), present: next, future: [], typing }
}

export function undo<T>({ past, present, future }: History<T>): History<T> {
  const previous = past.at(-1)
  if (previous === undefined) return { past, present, future, typing: null }
  return { past: past.slice(0, -1), present: previous, future: [present, ...future], typing: null }
}

export function redo<T>({ past, present, future }: History<T>): History<T> {
  const [next, ...rest] = future
  if (next === undefined) return { past, present, future, typing: null }
  return { past: [...past, present], present: next, future: rest, typing: null }
}
