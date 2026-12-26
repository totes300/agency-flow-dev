/**
 * The steps ⌘Z walks back. What a step takes back is only known once the server
 * answered (the ids of added pieces), so a step holds a promise of it. Pure.
 */

const MAX_STEPS = 100

type Step<T> = {
  tag: string | undefined
  /** Null = the change failed: there is nothing to take back. */
  inverse: Promise<T | null>
}

export class UndoHistory<T> {
  private steps: Step<T>[] = []
  /** One undo at a time: the next one may need the ids this one brings back. */
  private queue: Promise<void> = Promise.resolve()

  /** `join` makes one step of two: `newer` is taken back first. */
  constructor(private readonly join: (newer: T, older: T) => T) {}

  /** Changes in a row with the same tag are one step. */
  add(inverse: Promise<T | null>, tag?: string): void {
    const last = this.steps.at(-1)
    if (tag !== undefined && last?.tag === tag) {
      const older = last.inverse
      last.inverse = Promise.all([inverse, older]).then(([a, b]) => (a && b ? this.join(a, b) : (a ?? b)))
      return
    }
    this.steps = [...this.steps, { tag, inverse }].slice(-MAX_STEPS)
  }

  /** Takes back the last step that did change something. */
  undo(take: (inverse: T) => Promise<void>): Promise<void> {
    this.queue = this.queue.then(async () => {
      for (let step = this.steps.pop(); step; step = this.steps.pop()) {
        const inverse = await step.inverse
        if (inverse) return take(inverse)
      }
    })
    return this.queue
  }
}
