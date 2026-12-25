import type { ClipboardEvent } from "react"

/** More lines than this is a document pasted by mistake, not a list of titles. */
const MAX_PASTED_TITLES = 50

/** "- ", "* ", "• ", "1. ", "1) " and a checkbox, alone or after a bullet. */
const LIST_MARKER = /^\s*(?:(?:[-*•–]|\d{1,3}[.)])\s+)?(?:\[[ xX]?\]\s+)?/

/**
 * The task titles in a pasted text: one per non-empty line, without the list
 * markers. Empty when the text has too many lines to be a list.
 */
export function parsePastedTitles(text: string): string[] {
  const titles = text
    .split(/\r\n|\r|\n/)
    .map((line) => line.replace(LIST_MARKER, "").trim())
    .filter((line) => line !== "")
  return titles.length > MAX_PASTED_TITLES ? [] : titles
}

/**
 * For a title field's `onPaste`: the titles when the paste makes several (the
 * first and last join what is already typed around the cursor), and the
 * browser's own paste is then stopped. Null = an ordinary paste.
 */
export function takePastedTitles(event: ClipboardEvent<HTMLInputElement>): string[] | null {
  const { value, selectionStart, selectionEnd } = event.currentTarget
  const start = selectionStart ?? value.length
  const pasted = event.clipboardData.getData("text/plain")
  const titles = parsePastedTitles(value.slice(0, start) + pasted + value.slice(selectionEnd ?? start))
  if (titles.length < 2) return null
  event.preventDefault()
  return titles
}
