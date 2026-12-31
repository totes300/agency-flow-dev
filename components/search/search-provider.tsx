"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react"
import { usePathname } from "next/navigation"
import { SearchDialog } from "@/components/search/search-dialog"
import { docHref } from "@/lib/docs/places"

/** Where a page opens: at the sentence that was found, in the email the address names when it is in one. `at` makes a second visit count. */
export type SearchTarget = { docId: string; words: string[]; part: "page" | "synced" | "transcript" | "email"; line: number | null; at: number }

type SearchValue = { open: () => void; target: SearchTarget | null }

const SearchContext = createContext<SearchValue>({ open: () => {}, target: null })
export const useSearch = () => useContext(SearchContext)

/** One search for the whole app: ⌘K from anywhere. */
export function SearchProvider({ children }: { children: ReactNode }) {
  const [searching, setSearching] = useState(false)
  // Kept here and not in the address: what was searched for is nobody else's business.
  const [target, setTarget] = useState<SearchTarget | null>(null)
  // Until that page is left: coming back to it by a link is not a search any more.
  const pathname = usePathname()
  const [path, setPath] = useState(pathname)
  if (path !== pathname) {
    setPath(pathname)
    if (target && path === docHref(target.docId)) setTarget(null)
  }
  const open = useCallback(() => setSearching(true), [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // In a page ⌘K on selected words is a link; the editor takes the key then.
      if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== "k") return
      event.preventDefault()
      setSearching(true)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const value = useMemo(() => ({ open, target }), [open, target])
  return (
    <SearchContext.Provider value={value}>
      {children}
      <SearchDialog open={searching} onOpenChange={setSearching} onTarget={setTarget} />
    </SearchContext.Provider>
  )
}
