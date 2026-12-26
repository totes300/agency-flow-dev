import { useCallback } from "react"
import { useConvex } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { SearchPages } from "@/components/docs/editor/mention-items"
import { docLabel, whereText } from "@/lib/docs/places"

/** Pages for the `@` menu of a page and its comments, best first; never the page itself. */
export function useSearchPages(docId: string): SearchPages {
  const convex = useConvex()
  return useCallback(
    async (query) => {
      const found = await convex.query(api.docs.pages.find, { query })
      return found.filter((page) => page._id !== docId).map((page) => ({ _id: page._id, title: docLabel(page), where: whereText(page) }))
    },
    [convex, docId],
  )
}
