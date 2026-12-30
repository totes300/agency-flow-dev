/**
 * Saves the newest value a moment after the last change, one save at a time.
 * A value that could not be saved is kept: the next change, or a `flush`,
 * tries again. `flush` calls `save` before it returns, so it also works while
 * the page closes.
 */
export type SaveState = { status: "saved" | "saving" } | { status: "failed"; error: unknown }

export type Autosave<T> = {
  put: (value: T) => void
  /** Saves what is waiting now. False when that failed. */
  flush: () => Promise<boolean>
  /** Forgets what is waiting: its record is being deleted. */
  drop: () => void
}

const DELAY_MS = 600

export function createAutosave<T>(save: (value: T) => Promise<unknown>, onState: (state: SaveState) => void): Autosave<T> {
  let waiting: { value: T } | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<boolean> | null = null

  async function run(): Promise<boolean> {
    while (waiting) {
      const sent: { value: T } = waiting
      waiting = null
      onState({ status: "saving" })
      try {
        await save(sent.value)
      } catch (error) {
        // Something newer came meanwhile: that one counts.
        if (waiting) continue
        waiting = sent
        onState({ status: "failed", error })
        return false
      }
    }
    onState({ status: "saved" })
    return true
  }

  function flush(): Promise<boolean> {
    clearTimeout(timer)
    if (running) return running
    if (!waiting) return Promise.resolve(true)
    running = run().finally(() => {
      running = null
    })
    return running
  }

  return {
    flush,
    put(value) {
      waiting = { value }
      onState({ status: "saving" })
      clearTimeout(timer)
      timer = setTimeout(flush, DELAY_MS)
    },
    drop() {
      waiting = null
      clearTimeout(timer)
    },
  }
}
