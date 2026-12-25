"use client"

import type { ReactNode } from "react"
import { useMutation, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { DocArticle } from "@/components/docs/doc-page"
import { DocPageSkeleton } from "@/components/docs/doc-page-skeleton"
import { useLibrary } from "@/components/docs/library-provider"
import { Branch } from "@/components/docs/library-tree"
import { EmptyState } from "@/components/empty-state"
import { ComposeIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import type { DocWhere } from "@/lib/docs/places"
import { toastError } from "@/lib/toast-helpers"

/** A client or a project in words: what is true now on the left, its branch of the library on the right (§3). */
export function PlaceDocs({
  where,
  noBrief,
  children,
  more,
  after,
}: {
  where: Omit<DocWhere, "above">
  noBrief: { title: string; description: string }
  /** Sections above the pages. */
  children?: ReactNode
  /** Pages from elsewhere, right under its own. */
  more?: ReactNode
  /** Sections under the pages. */
  after?: ReactNode
}) {
  const library = useLibrary()
  const { place } = where
  return (
    <div className="flex min-w-0 flex-1 max-lg:flex-col">
      <div className="min-w-0 flex-1">
        <Brief where={where} noBrief={noBrief} />
      </div>
      <aside className="flex shrink-0 flex-col gap-6 border-border-subtle px-4 pt-4 pb-16 max-lg:border-t md:px-5 lg:w-80 lg:border-l">
        {children}
        <section aria-label="Docs">
          <div className="flex h-7 items-center justify-between">
            <h2 className="text-sm font-semibold">Docs</h2>
            <Button variant="outline" size="sm" onClick={() => void library.createPage(place)}>
              <ComposeIcon />
              New page
            </Button>
          </div>
          <div className="mt-2 -ml-2">
            <Branch place={place} where={where} showDate empty={more ? null : <p className="px-2 text-ui text-muted-foreground">Nothing yet.</p>} />
            {more}
          </div>
        </section>
        {after}
      </aside>
    </div>
  )
}

function Brief({ where, noBrief }: { where: Omit<DocWhere, "above">; noBrief: { title: string; description: string } }) {
  const briefId = useQuery(api.docs.pages.brief, { place: where.place })
  const doc = useQuery(api.docs.pages.get, briefId ? { docId: briefId } : "skip")
  const ensureBrief = useMutation(api.docs.pages.ensureBrief)

  if (briefId === null) {
    return (
      <EmptyState
        className="min-h-80"
        title={noBrief.title}
        description={noBrief.description}
        action={
          <Button variant="outline" onClick={() => void ensureBrief({ place: where.place }).catch((e) => toastError(e, "The brief could not be started"))}>
            Write the brief
          </Button>
        }
      />
    )
  }
  if (!doc) return <DocPageSkeleton />
  return <DocArticle key={doc._id} doc={doc} inPlace />
}
