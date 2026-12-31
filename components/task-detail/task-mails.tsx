"use client"

import type { ComponentProps } from "react"
import Link from "next/link"
import { useConvexAuth } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { ChevronDownIcon, MailIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { MailParts } from "@/components/docs/mail-parts"
import { DocumentNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Skeleton } from "@/components/ui/skeleton"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { shortDate } from "@/lib/docs/dates"
import { mailSubject } from "@/lib/docs/mail"
import { docHref } from "@/lib/docs/places"

type TaskMail = FunctionReturnType<typeof api.docs.mail.queries.ofTask>[number]

/**
 * The client's email a task came from: one quiet row above the description
 * that opens in place, with the words this task is about marked. Nothing at
 * all for a task without one, or when the reader may not open its page.
 */
export function TaskMails({ taskId }: { taskId: Id<"tasks"> }) {
  const { isAuthenticated } = useConvexAuth()
  const { data: mails } = useOptionalQuery(api.docs.mail.queries.ofTask, isAuthenticated ? { taskId } : "skip")
  if (!mails || mails.length === 0) return null
  return (
    <section aria-label={mails.length > 1 ? "Emails from the client" : "Email from the client"} className="mb-4 flex flex-col gap-1.5">
      {mails.map((mail) => <MailRow key={mail.docId} mail={mail} />)}
    </section>
  )
}

function MailRow({ mail }: { mail: TaskMail }) {
  const name = mail.focus?.name ?? mail.writers[0]?.name
  return (
    <Collapsible className="rounded-lg bg-muted-subtle text-ui">
      <CollapsibleTrigger className="group/mail focus-ring flex h-9 w-full min-w-0 items-center gap-2 rounded-lg px-2.5 text-left transition-colors hover:bg-muted">
        <MailIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        {name ? <span className="max-w-1/2 shrink-0 truncate font-medium">{name}</span> : null}
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{mailSubject(mail.subject)}</span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{shortDate(mail.at)}</span>
        <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/mail:rotate-180" aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent className="pr-4 pb-2 pl-8.5">
        {mail.focus ? <FocusText messageId={mail.focus.messageId} to={mail.focus.to} quote={mail.quote} /> : <OldText docId={mail.docId} quote={mail.quote} />}
        <Button asChild variant="quiet" size="sm" className="mt-1 -ml-2">
          <Link href={docHref(mail.docId)}>
            <DocumentNavIcon />
            {mail.count > 1 ? `Open all ${mail.count} emails` : "Open as a page"}
          </Link>
        </Button>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** The one email of the thread the task is about. Mounted, and so read, only while the row is open. */
function FocusText({ messageId, to, quote }: { messageId: Id<"docMessages">; to: string | null; quote: string | null }) {
  const { data: parts, error } = useOptionalQuery(api.docs.mail.queries.text, { messageId })
  return <MailText to={to && `To ${to}`} parts={parts} isLoading={parts === undefined && !error} quote={quote} />
}

/** All a page has that keeps its emails as one text. */
function OldText({ docId, quote }: { docId: Id<"docs">; quote: string | null }) {
  const { data, error } = useOptionalQuery(api.docs.mail.queries.texts, { docId, paginationOpts: { numItems: 1, cursor: null } })
  const [mail] = data?.page ?? []
  return <MailText to={mail?.to && (mail.name ? `To ${mail.to}` : mail.to)} parts={mail?.parts} isLoading={data === undefined && !error} quote={quote} />
}

type MailTextProps = {
  to: string | null | undefined
  parts: ComponentProps<typeof MailParts>["parts"] | null | undefined
  isLoading: boolean
  quote: string | null
}

function MailText({ to, parts, isLoading, quote }: MailTextProps) {
  return (
    <>
      {to ? <p className="pt-1 pb-2 text-xs text-muted-foreground">{to}</p> : null}
      {parts ? (
        <div className="[&_mark]:bg-accent">
          <MailParts parts={parts} quote={quote} className="tiptap-content mail-text" />
        </div>
      ) : isLoading ? (
        <Skeleton className="h-16" />
      ) : (
        <p className="text-muted-foreground">The text of this email was not saved here.</p>
      )}
    </>
  )
}
