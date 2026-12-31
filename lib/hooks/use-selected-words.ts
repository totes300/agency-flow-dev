import { useEffect, useState, type RefObject } from "react"

const bare = (text: string) => text.replace(/\s+/g, "")

type Selected = {
  words: string
  element: HTMLElement
  /** Where the element is in `ref`. */
  place: { top: number; height: number }
}

/** What is selected inside `ref`: the words, a line for each paragraph, and the element that matches `selector` and holds all of them. */
export function useSelection(ref: RefObject<HTMLElement | null>, selector: string): Selected | null {
  const [selected, setSelected] = useState<Selected | null>(null)
  useEffect(() => {
    const read = (): Selected | null => {
      const around = ref.current
      const selection = document.getSelection()
      if (!selection || selection.isCollapsed || !selection.rangeCount) return null
      const node = selection.getRangeAt(0).startContainer
      const element = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>(selector)
      const words = selection.toString().split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n")
      if (!element || !words || !around?.contains(element)) return null
      // By the words, not by where the selection ends: three clicks on the last line end in the element after it.
      if (!bare(element.textContent ?? "").includes(bare(words))) return null
      const { top, height } = element.getBoundingClientRect()
      return { words, element, place: { top: top - around.getBoundingClientRect().top, height } }
    }
    const onChange = () => {
      const next = read()
      setSelected((last) => (last && next && last.words === next.words && last.element === next.element ? last : next))
    }
    document.addEventListener("selectionchange", onChange)
    return () => document.removeEventListener("selectionchange", onChange)
  }, [ref, selector])
  return selected
}

/** The words selected inside `ref`, "" when there are none. */
export function useSelectedWords(ref: RefObject<HTMLElement | null>): string {
  const [words, setWords] = useState("")
  useEffect(() => {
    const onChange = () => {
      const selection = document.getSelection()
      const inside = selection && !selection.isCollapsed && ref.current?.contains(selection.anchorNode) && ref.current.contains(selection.focusNode)
      setWords(inside ? selection.toString().replace(/\s+/g, " ").trim() : "")
    }
    document.addEventListener("selectionchange", onChange)
    return () => document.removeEventListener("selectionchange", onChange)
  }, [ref])
  return words
}
