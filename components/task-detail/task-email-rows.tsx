"use client"

import { useMemo, useState } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import { MailsProvider, type Mails } from "@/components/mails/mails-context"
import { TaskFromWords } from "@/components/mails/task-from-words"
import { ThreadEmails, type Aim } from "@/components/mails/thread-emails"
import { ThreadRow } from "@/components/mails/thread-row"
import { lineOf, useInOrder, type TaskThread } from "@/components/task-detail/use-task-threads"
import { Skeleton } from "@/components/ui/skeleton"

/** As high as the rows that will stand there. */
export function ThreadRowsSkeleton({ count }: { count: number }) {
  return (
    <div className="flex flex-col gap-2" role="status" aria-label="Loading emails">
      {Array.from({ length: count }, (_, i) => <Skeleton key={i} className="h-19.5 rounded-xl @lg:h-10" />)}
    </div>
  )
}

type TaskEmailRowsProps = {
  taskId: Id<"tasks">
  projectId: Id<"projects"> | null
  /** Undefined while they load. */
  threads: readonly TaskThread[] | undefined
  /** How many there will be. */
  count: number
  onOpenTask: Mails["onOpenTask"]
}

/** The client's emails on the Overview: background to the task, so each thread is one quiet row that opens in place. */
export function TaskEmailRows({ taskId, projectId, threads, count, onOpenTask }: TaskEmailRowsProps) {
  const mails = useMemo((): Mails => ({ taskId, onOpenTask, found: null }), [taskId, onOpenTask])
  if (count === 0 || threads?.length === 0) return null
  return (
    <section aria-label="Emails from the client" className="@container mb-4.5">
      {threads ? (
        <MailsProvider value={mails}>
          <TaskFromWords projectId={projectId}>
            <Rows threads={threads} />
          </TaskFromWords>
        </MailsProvider>
      ) : (
        <ThreadRowsSkeleton count={count} />
      )}
    </section>
  )
}

function Rows({ threads }: { threads: readonly TaskThread[] }) {
  return (
    <div className="flex flex-col gap-2">
      {useInOrder(threads).map((thread) => <Row key={thread.docId} thread={thread} />)}
    </div>
  )
}

function Row({ thread }: { thread: TaskThread }) {
  // Set when it opens: the task may get a newer email while somebody reads this one.
  const [aim, setAim] = useState<Aim | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const { docId, count, focus, quote } = thread
  return (
    <ThreadRow
      thread={thread}
      {...lineOf(thread)}
      isOpen={isOpen}
      onOpenChange={(open) => {
        setIsOpen(open)
        setAim(open && focus ? { messageId: focus.messageId } : null)
      }}
    >
      <ThreadEmails docId={docId} count={count} aim={aim} quoted={{ messageId: focus?.messageId ?? null, quote }} />
    </ThreadRow>
  )
}
