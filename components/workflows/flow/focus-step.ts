/** Puts the focus on a card of the flow once it is drawn. `trigger` is the first one. */
export function focusStep(id: string): void {
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-step="${CSS.escape(id)}"]`)?.focus())
}
