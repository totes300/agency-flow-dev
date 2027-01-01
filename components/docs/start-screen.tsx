"use client"

import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { DocIcon } from "@/components/docs/doc-icon"
import { DocListRow } from "@/components/docs/doc-list-row"
import { shortDate } from "@/lib/docs/dates"
import { EmptyState } from "@/components/empty-state"
import { useSearch } from "@/components/search/search-provider"
import { SearchNavIcon } from "@/components/icons/nav-icons"
import { Kbd } from "@/components/ui/kbd"
import { Skeleton } from "@/components/ui/skeleton"
import { docHref, docLabel, whereText } from "@/lib/docs/places"

/** Search first, then the pages last worked on, with their place. */
export function StartScreen() {
  const openSearch = useSearch().open
  const recent = useQuery(api.docs.pages.recent, {})
  return (
    <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 pt-6 pb-20 md:px-6 md:pt-12">
      <h1 className="sr-only">Docs</h1>
      <button
        type="button"
        onClick={openSearch}
        className="focus-ring surface-float flex h-11 w-full items-center gap-2.5 rounded-lg px-3.5 text-left text-sm text-muted-foreground hover:text-foreground"
      >
        <SearchNavIcon className="shrink-0" />
        <span className="flex-1 truncate">Search everything, also what was said on calls</span>
        <Kbd className="hidden md:inline-flex">⌘K</Kbd>
      </button>
      <h2 className="mt-7 mb-1.5 px-2 text-ui font-medium text-muted-foreground">Jump back in</h2>
      {recent === undefined ? (
        <div className="flex flex-col gap-2 px-2" aria-hidden>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-8" />
          ))}
        </div>
      ) : recent.length === 0 ? (
        <EmptyState className="py-10" art="pages" title="No pages yet" description="Start one with New page. It is only yours until you move it." />
      ) : (
        recent.map((doc) => (
          <DocListRow
            key={doc._id}
            href={docHref(doc._id)}
            icon={<DocIcon source={doc.callSource} />}
            name={docLabel(doc)}
            detail={whereText(doc)}
            date={shortDate(doc.updatedAt)}
          />
        ))
      )}
    </div>
  )
}
