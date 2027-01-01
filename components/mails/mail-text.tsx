"use client"

import { useEffect } from "react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { MailParts, type MailPart } from "@/components/docs/mail-parts"
import { useMails } from "@/components/mails/mails-context"
import { Skeleton } from "@/components/ui/skeleton"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { cn } from "@/lib/utils"

/** The words a task is about, and the email that says them. */
export type Quoted = { messageId: string | null; quote: string | null }

/** The words of one email: marked are those somebody looks for, else those the task is about. */
export function MailWords({ messageId, parts, quoted }: { messageId: string | null; parts: readonly MailPart[]; quoted?: Quoted }) {
  const { found, onTextShown } = useMails()
  useEffect(() => {
    if (messageId) onTextShown?.(messageId)
  }, [messageId, onTextShown])
  const isCurrent = messageId !== null && found?.messageId === messageId
  return (
    <div data-mail-words className={cn("text-foreground", !found ? "[&_mark]:bg-accent" : isCurrent ? "[&_mark]:bg-found-current" : "[&_mark]:bg-found")}>
      <MailParts parts={parts} phrase={found?.phrase} isPassing={found !== null && !isCurrent} quote={quoted?.messageId === messageId ? quoted.quote : null} className="mail-text" />
    </div>
  )
}

/** The same for an email whose words are not here yet. Read only while it is mounted. */
export function MailText({ messageId, quoted }: { messageId: Id<"docMessages">; quoted?: Quoted }) {
  const { data: parts, error } = useOptionalQuery(api.docs.mail.queries.text, { messageId })
  if (parts) return <MailWords messageId={messageId} parts={parts} quoted={quoted} />
  if (parts === undefined && !error) return <Skeleton className="h-16" />
  return <p className="text-muted-foreground">This email could not be shown.</p>
}
