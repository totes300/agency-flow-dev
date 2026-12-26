"use client"

import { useState } from "react"
import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { PlaceInput } from "@/convex/docs/pages"
import { useLastDefined } from "@/lib/hooks/use-last-defined"

const PAGE = 100

/** The pages inside a place or a page, a hundred at a time. Asking for more keeps the ones on screen. Null asks nothing. */
export function useChildren(place: PlaceInput | null, parentDocId?: Id<"docs">) {
  const [limit, setLimit] = useState(PAGE)
  const answer = useLastDefined(useQuery(api.docs.pages.children, place ? { place, parentDocId, limit } : "skip"))
  return { rows: answer?.rows, more: answer?.more ?? false, showMore: () => setLimit(limit + PAGE) }
}
