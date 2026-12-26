/** What stays readable of a card that is almost scrolled away. */
const KEEP_WIDTH = 40
const HIDE_WIDTH = 22

/**
 * Keeps a title in view while the start of its card (or time off) is scrolled
 * away under the names: it gets the hidden width as `--cut`. Called on every
 * scroll, so it writes only what changed and never measures.
 */
export function pinTitles(board: HTMLElement): void {
  const scrolled = board.scrollLeft
  for (const element of board.querySelectorAll<HTMLElement>("[data-pin]")) {
    const left = parseFloat(element.style.left)
    const width = parseFloat(element.style.width)
    const cut = `${Math.round(Math.max(0, Math.min(scrolled - left, width - KEEP_WIDTH)))}px`
    if (element.style.getPropertyValue("--cut") !== cut) element.style.setProperty("--cut", cut)
    element.toggleAttribute("data-past", scrolled > left + width - HIDE_WIDTH)
  }
}
