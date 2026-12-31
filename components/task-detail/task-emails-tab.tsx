"use client"

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import { scrollerOf } from "@/components/docs/editor/geometry"
import { FindBar } from "@/components/mails/find-bar"
import { MailHits } from "@/components/mails/mail-hits"
import { MailsProvider, type Mails } from "@/components/mails/mails-context"
import { TaskFromWords } from "@/components/mails/task-from-words"
import { ThreadEmails, type Aim } from "@/components/mails/thread-emails"
import { ThreadRow } from "@/components/mails/thread-row"
import { useMailFinder, type PickedHit } from "@/components/mails/use-mail-finder"
import { ThreadRowsSkeleton } from "@/components/task-detail/task-email-rows"
import { lineOf, useInOrder, type TaskThread } from "@/components/task-detail/use-task-threads"
import { Button } from "@/components/ui/button"

type TaskEmailsTabProps = {
  taskId: Id<"tasks">
  projectId: Id<"projects"> | null
  /** Undefined while they load. */
  threads: readonly TaskThread[] | undefined
  /** How many there will be. */
  count: number
  /** The email a link leads to. A new object leads there again. */
  linked: PickedHit | null
  onOpenTask: Mails["onOpenTask"]
}

/** All emails of a task, to find something in and to read through. Give it the task as its key. */
export function TaskEmailsTab({ threads, count, ...rest }: TaskEmailsTabProps) {
  return <div className="@container">{threads ? <Emails threads={threads} {...rest} /> : <ThreadRowsSkeleton count={count} />}</div>
}

function Emails({ taskId, projectId, threads: found, linked, onOpenTask }: Omit<TaskEmailsTabProps, "threads" | "count"> & { threads: readonly TaskThread[] }) {
  const threads = useInOrder(found)
  const order = useMemo(() => threads.map(({ docId }) => docId), [threads])
  const finder = useMailFinder(useMemo(() => ({ taskId }), [taskId]), order)
  const { picked, isListing } = finder

  const [isFlat, setIsFlat] = useState(false)
  // One thread stands open; of more, somebody picks. Read through, all are open until they are closed.
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(found.length === 1 ? [found[0].docId] : []))
  const [closedFlat, setClosedFlat] = useState<ReadonlySet<string>>(new Set())
  // Where each thread was opened: at the email of the task, a hit or a link. News of the task do not move it.
  const [aims, setAims] = useState<ReadonlyMap<string, Aim>>(new Map())
  const unaimed = threads.filter(({ docId, focus }) => focus && !aims.has(docId))
  if (unaimed.length > 0) setAims(new Map([...aims, ...unaimed.map(({ docId, focus }) => [docId, { messageId: focus!.messageId }] as const)]))

  // A hit or a link opens its thread there, and only that one. Clearing the field changes nothing.
  const [shown, setShown] = useState<{ picked: PickedHit | null; linked: PickedHit | null }>({ picked: null, linked: null })
  if (picked !== shown.picked || linked !== shown.linked) {
    setShown({ picked, linked })
    const next = linked !== shown.linked ? linked : picked
    if (next) {
      setOpen(new Set([next.docId]))
      setClosedFlat(new Set([...closedFlat].filter((docId) => docId !== next.docId)))
      setAims(new Map([...aims, [next.docId, { messageId: next.messageId }]]))
    }
  }

  const ref = useRef<HTMLDivElement>(null)
  const onTextShown = useScrollToMail(ref, picked, linked)
  useListInSight(ref, isListing)

  const { phrase } = finder
  const mails = useMemo(
    (): Mails => ({ taskId, onOpenTask, onTextShown, found: phrase && { phrase, messageId: picked?.messageId ?? null } }),
    [taskId, onOpenTask, onTextShown, phrase, picked],
  )

  const toggle = (docId: string, isOpen: boolean) => {
    const [set, has] = isFlat ? [setClosedFlat, !isOpen] : [setOpen, isOpen]
    set((last) => new Set(has ? [...last, docId] : [...last].filter((id) => id !== docId)))
  }

  return (
    <div ref={ref}>
      <FindBar finder={finder}>
        <Button
          variant="outline"
          aria-expanded={isFlat}
          className="text-ui @max-lg:h-10"
          onClick={() => {
            setIsFlat(!isFlat)
            setClosedFlat(new Set())
            if (isListing) finder.step(1)
          }}
        >
          {isFlat ? "Fold" : "Read all"}
        </Button>
      </FindBar>
      <MailsProvider value={mails}>
        {isListing ? <MailHits threads={finder.threads} onPick={finder.pick} /> : null}
        {/* Kept while the hits are shown, so whoever clears the field is where they were. */}
        <div hidden={isListing}>
          <TaskFromWords projectId={projectId}>
            <div className="flex flex-col gap-2">
              {threads.map((thread) => {
                const { docId, count, focus, quote } = thread
                // Read through from the start, or from the hit somebody stands at.
                const aim = isFlat && picked?.docId !== docId ? undefined : aims.get(docId)
                return (
                  <ThreadRow
                    key={docId}
                    thread={thread}
                    {...lineOf(thread)}
                    isOpen={isFlat ? !closedFlat.has(docId) : open.has(docId)}
                    onOpenChange={(isOpen) => toggle(docId, isOpen)}
                  >
                    <ThreadEmails docId={docId} count={count} aim={aim ?? null} quoted={{ messageId: focus?.messageId ?? null, quote }} isFlat={isFlat} />
                  </ThreadRow>
                )
              })}
            </div>
          </TaskFromWords>
        </div>
      </MailsProvider>
    </div>
  )
}

/** From the top of the panel to a picked email: the find field, and a little of the email before it. */
const ABOVE_PX = 110

/** Scrolls to the email a hit or link leads to, once its words are on the screen. Answers with what to call when they are. */
function useScrollToMail(ref: RefObject<HTMLElement | null>, picked: PickedHit | null, linked: PickedHit | null) {
  const wanted = useRef<{ hit: PickedHit; isHit: boolean } | null>(null)

  const onTextShown = useCallback((messageId: string) => {
    if (wanted.current?.hit.messageId !== messageId) return
    const mail = ref.current?.querySelector<HTMLElement>(`[data-mail="${CSS.escape(messageId)}"]`)
    if (!mail?.querySelector("[data-mail-words]")) return
    const { isHit } = wanted.current
    wanted.current = null
    const scroller = scrollerOf(mail)
    const [view, box] = [scroller.getBoundingClientRect(), mail.getBoundingClientRect()]
    if (!isHit && box.top >= view.top && box.bottom <= view.bottom) return
    // Words far down in a long email are what somebody looks for, not where it starts.
    const word = isHit ? mail.querySelector("mark")?.getBoundingClientRect() : undefined
    const isFar = word && word.bottom - box.top > view.height - 2 * ABOVE_PX
    scroller.scrollTop += (isFar ? word.top - view.height / 3 : box.top - ABOVE_PX) - view.top
  }, [ref])

  useEffect(() => {
    if (!picked) return
    wanted.current = { hit: picked, isHit: true }
    onTextShown(picked.messageId)
  }, [picked, onTextShown])
  useEffect(() => {
    if (!linked) return
    wanted.current = { hit: linked, isHit: false }
    onTextShown(linked.messageId)
  }, [linked, onTextShown])
  return onTextShown
}

/** Hits come in at the top of the emails: whoever was further down is brought there. */
function useListInSight(ref: RefObject<HTMLElement | null>, isListing: boolean) {
  useEffect(() => {
    const top = isListing ? ref.current : null
    if (!top) return
    const scroller = scrollerOf(top)
    const above = scroller.getBoundingClientRect().top - top.getBoundingClientRect().top
    if (above > 0) scroller.scrollTop -= above
  }, [ref, isListing])
}
