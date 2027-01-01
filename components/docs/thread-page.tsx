"use client"

import { useMemo, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { PageMenu, type OpenDoc } from "@/components/docs/page-parts"
import { SourceExtras, SourceHead, SourcePage } from "@/components/docs/source-page"
import { useDocTasks, type PageTasks } from "@/components/docs/tasks/doc-tasks"
import { useOpenAt } from "@/components/docs/use-open-at"
import { FindBar, ReadAllButton } from "@/components/mails/find-bar"
import { useListMemory } from "@/components/mails/list-memory"
import { MailHits } from "@/components/mails/mail-hits"
import type { Quoted } from "@/components/mails/mail-text"
import { MailsProvider, type Mails } from "@/components/mails/mails-context"
import { TaskFromWords } from "@/components/mails/task-from-words"
import { ThreadEmails, type Aim } from "@/components/mails/thread-emails"
import { useMailFinder, type PickedHit } from "@/components/mails/use-mail-finder"
import { useListInSight, useScrollToMail } from "@/components/mails/use-mail-scroll"
import { useSearch } from "@/components/search/search-provider"
import { Skeleton } from "@/components/ui/skeleton"
import { threadLine } from "@/lib/docs/mail-view"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"

type Thread = FunctionReturnType<typeof api.docs.mail.queries.thread>

/** The emails of one subject, on a page of their own: to find something in, to read through, and to make tasks from. */
export function ThreadPage({ doc }: { doc: OpenDoc }) {
  const { data: thread, error } = useOptionalQuery(api.docs.mail.queries.thread, { docId: doc._id })
  const ref = useRef<HTMLElement>(null)
  useOpenAt(doc._id, ref)
  return (
    <SourcePage doc={doc}>
      {(tasks, notes) => (
        <article ref={ref} className="mx-auto w-full max-w-3xl px-4 pt-6 pb-32 md:px-9 md:pt-8">
          <PageMenu doc={doc} tasks={tasks} />
          <SourceHead doc={doc} line={thread ? <span dir="auto">{threadLine(thread)}</span> : error ? undefined : <Skeleton className="h-4 w-64" />} />
          <div className="@container text-ui" data-outside>
            {thread && thread.emails.length === 0 ? <OneText doc={doc} createFrom={tasks.createFrom} /> : <Emails doc={doc} thread={thread} />}
          </div>
          <SourceExtras doc={doc} notes={notes} />
        </article>
      )}
    </SourcePage>
  )
}

const NOT_QUOTED: Quoted = { messageId: null, quote: null }

/** A page from before emails were kept one by one: its text, as it was saved. */
function OneText({ doc, createFrom }: { doc: OpenDoc; createFrom: PageTasks["createFrom"] }) {
  return (
    <div className="-mx-3 pt-3">
      <TaskFromWords projectId={null} createFrom={doc.archived ? undefined : createFrom}>
        <ThreadEmails docId={doc._id} count={0} aim={null} quoted={NOT_QUOTED} />
      </TaskFromWords>
    </div>
  )
}

/** The email the address leads to. The same one looked for again counts as new. */
function useLinked(docId: Id<"docs">): PickedHit | null {
  // "?email=" without one is an address that names none.
  const messageId = (useSearchParams().get("email") || null) as Id<"docMessages"> | null
  const { target } = useSearch()
  const at = target?.docId === docId ? target.at : 0
  const [linked, setLinked] = useState<{ at: number; hit: PickedHit | null }>({ at, hit: messageId && { docId, messageId } })
  if (messageId !== (linked.hit?.messageId ?? null) || (messageId && at > linked.at)) setLinked({ at, hit: messageId && { docId, messageId } })
  return linked.hit
}

function Emails({ doc, thread }: { doc: OpenDoc; thread: Thread | undefined }) {
  const docId = doc._id
  const memory = useListMemory()
  // From a hit in the list the words come along, and the hit is the one to stand at.
  const [start] = useState(() => {
    const words = memory?.wordsFor(docId)
    return words ? { text: words.text, hit: words.messageId && { docId, messageId: words.messageId } } : undefined
  })
  const linked = useLinked(docId)
  const finder = useMailFinder(useMemo(() => ({ docId }), [docId]), useMemo(() => [docId], [docId]), start)
  const { picked, isListing, phrase } = finder
  const [isFlat, setIsFlat] = useState(false)

  // A hit or a link opens the thread there. Clearing the field changes nothing.
  const [opened, setOpened] = useState<{ picked: PickedHit | null; linked: PickedHit | null; aim: Aim | null }>({ picked: null, linked, aim: linked })
  if (picked !== opened.picked || linked !== opened.linked) {
    setOpened({ picked, linked, aim: (linked !== opened.linked ? linked : picked) ?? opened.aim })
  }
  // The address may name an email that is gone, or none at all: then it is the newest, as without one.
  const isKnown = thread?.emails.some(({ id }) => id === opened.aim?.messageId) ?? false
  // Read through from the start, or from the hit somebody stands at.
  const aim = isKnown && (!isFlat || picked) ? opened.aim : null

  const ref = useRef<HTMLDivElement>(null)
  const onTextShown = useScrollToMail(ref, picked, linked)
  useListInSight(ref, isListing)

  const { open } = useDocTasks()
  const mails = useMemo(
    (): Mails => ({ onOpenTask: (id) => open({ id, key: null }), onTextShown, found: phrase && { phrase, messageId: picked?.messageId ?? null } }),
    [open, onTextShown, phrase, picked],
  )
  const emails = <ThreadEmails docId={docId} count={thread?.count ?? 5} aim={aim} quoted={NOT_QUOTED} isFlat={isFlat} />

  return (
    <div ref={ref}>
      <FindBar finder={finder}>
        <ReadAllButton
          isFlat={isFlat}
          onToggle={() => {
            setIsFlat(!isFlat)
            if (isListing) finder.step(1)
          }}
        />
      </FindBar>
      <MailsProvider value={mails}>
        {isListing ? <MailHits finder={finder} /> : null}
        {/* Kept while the hits are shown, so whoever clears the field is where they were. */}
        <div hidden={isListing}>
          {doc.archived ? emails : <TaskFromWords projectId={doc.place.kind === "project" ? doc.place.projectId : null}>{emails}</TaskFromWords>}
        </div>
      </MailsProvider>
    </div>
  )
}
