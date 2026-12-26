/**
 * A button of a run leaves, or is off for a moment, when it is pressed: the
 * keyboard focus would fall back to the top of the page. Once the screen has
 * settled this puts it where `find` says, unless it already is somewhere.
 */
export function restoreFocus(find: () => HTMLElement | null) {
  requestAnimationFrame(() => {
    const at = document.activeElement
    if (at && at !== document.body && !at.matches(":disabled")) return
    find()?.focus({ preventScroll: true })
  })
}

/** The line of a run (`RunLine`), wherever it is on the screen now. */
export const runLineOf = (runId: string) => document.querySelector<HTMLElement>(`[data-run-line="${runId}"]`)
