"use client"

import { DraftCard, ThreadCard } from "@/components/docs/comments/thread-card"
import { useDocComments } from "@/components/docs/comments/doc-comments"

/** The threads about the whole page, open under its title. */
export function PageThreads() {
  const { open, draft } = useDocComments()
  const threads = (open ?? []).filter((thread) => thread.about === "page").sort((a, b) => a.comments[0].at - b.comments[0].at)
  const isDrafting = draft?.about === "page"
  if (threads.length === 0 && !isDrafting) return null
  return (
    <section data-comments aria-label="Comments on the page" className="mt-4 flex flex-col gap-2 border-y border-border-subtle py-3">
      {threads.map((thread) => (
        <ThreadCard key={thread.id} thread={thread} place="page" />
      ))}
      {isDrafting ? <DraftCard place="page" /> : null}
    </section>
  )
}
