import { useEffect, useState, type RefObject } from "react"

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
