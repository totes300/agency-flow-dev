/**
 * Whether something is open above the page that owns the keyboard: a Radix
 * dialog, popover or menu, or the image lightbox (its own portal, without
 * Radix's `data-state`). Page shortcuts stay quiet while one is.
 *
 * The task detail drawer is always mounted with role="dialog" and is not
 * matched: its callers switch the list keys off themselves.
 */
const OVERLAY = "[role='dialog'][data-state='open'], [role='menu'][data-state='open'], .yarl__portal"

export function overlayOpen(): boolean {
  return document.querySelector(OVERLAY) !== null
}
