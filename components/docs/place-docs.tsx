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
import { cn } from "@/lib/utils"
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
  /** Absent: the brief is shown elsewhere (a project's Brief tab). */
  noBrief?: { title: string; description: string }
  /** Sections above the pages. */
  children?: ReactNode
  /** Pages from elsewhere, right under its own. */
  more?: ReactNode
  /** Sections under the pages. */
  after?: ReactNode
}) {
  const library = useLibrary()
  const { place } = where
  const pages = (
    <>
      {children}
      <section aria-label="Docs" className={noBrief ? undefined : "flex flex-1 flex-col"}>
        <div className="flex h-7 items-center justify-between">
          <h2 className="text-sm font-semibold">Docs</h2>
          <Button variant="outline" size="sm" onClick={() => void library.createPage(place)}>
            <ComposeIcon />
            New page
          </Button>
        </div>
        <div className={cn("mt-2 -ml-2", !noBrief && "flex flex-1 flex-col")}>
          <Branch place={place} where={where} showDate empty={
              more ? null : noBrief ? (
                <p className="px-2 text-ui text-muted-foreground">Nothing yet.</p>
              ) : (
                <EmptyState art="pages" title="No pages yet" description="Notes, plans and everything else written for this project." />
              )
            } />
          {more}
        </div>
      </section>
      {after}
    </>
  )
  if (!noBrief) return <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 pt-6 pb-16 md:px-6">{pages}</div>
  return (
    <div className="flex min-w-0 flex-1 max-lg:flex-col">
      <div className="flex min-w-0 flex-1 flex-col">
        <Brief where={where} noBrief={noBrief} />
      </div>
      <aside className="flex shrink-0 flex-col gap-6 border-border-subtle px-4 pt-4 pb-16 max-lg:border-t md:px-5 lg:w-80 lg:border-l">{pages}</aside>
    </div>
  )
}

/** The brief of a client or a project, or the way to start it. `after` goes under a brief that is there. */
export function Brief({ where, noBrief, after, readOnly = false }: { where: Pick<DocWhere, "place">; noBrief: { title: string; description: string }; after?: ReactNode; readOnly?: boolean }) {
  const briefId = useQuery(api.docs.pages.brief, { place: where.place })
  const doc = useQuery(api.docs.pages.get, briefId ? { docId: briefId } : "skip")
  const ensureBrief = useMutation(api.docs.pages.ensureBrief)

  if (briefId === null) {
    return (
      <EmptyState
        className="min-h-80"
        art="clipboard"
        title={noBrief.title}
        description={noBrief.description}
        action={
          readOnly ? undefined : (
            <Button variant="outline" onClick={() => void ensureBrief({ place: where.place }).catch((e) => toastError(e, "The brief could not be started"))}>
              Write the brief
            </Button>
          )
        }
      />
    )
  }
  if (!doc) return <DocPageSkeleton />
  return (
    <>
      <DocArticle key={doc._id} doc={doc} inPlace />
      {after}
    </>
  )
}
