"use client"

import { memo, useEffect, useMemo } from "react"
import { usePaginatedQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { LoadMore } from "@/components/mails/load-more"
import { MailTasks, type Email } from "@/components/mails/mail-row"
import { MailText, MailWords, type Quoted } from "@/components/mails/mail-text"
import type { Aim } from "@/components/mails/thread-emails"
import { UserAvatar } from "@/components/user-avatar"
import { Skeleton } from "@/components/ui/skeleton"
import { shortDate } from "@/lib/docs/dates"
import { receiverNames } from "@/lib/docs/mail-view"
import { cn } from "@/lib/utils"

type Text = FunctionReturnType<typeof api.docs.mail.queries.texts>["page"][number]

/** Emails one step brings; the server ends it earlier when they are long. */
const STEP = 20

/** A thread to read through: the words of every email, in steps as somebody scrolls. */
export function ThreadTexts({ docId, emails, dates, aim, quoted }: { docId: Id<"docs">; emails: readonly Email[]; dates: Map<string, string>; aim: Aim | null; quoted: Quoted }) {
  const { results, status, loadMore } = usePaginatedQuery(api.docs.mail.queries.texts, { docId }, { initialNumItems: STEP })
  const heads = useMemo(() => new Map<string, Email>(emails.map((email) => [email.id, email])), [emails])
  // A hit further down than what is here: read up to it.
  const isMissing = aim !== null && heads.has(aim.messageId) && !results.some(({ id }) => id === aim.messageId)
  useEffect(() => {
    if (isMissing && status === "CanLoadMore") loadMore(STEP)
  }, [isMissing, status, loadMore])

  if (status === "LoadingFirstPage") return <Skeleton className="mx-3 h-24" />
  if (results.length === 0) return <p className="px-3 pb-2 text-muted-foreground">The text of this email was not saved here.</p>
  return (
    <div className="flex flex-col gap-6 px-3 pt-0.5 pb-4">
      {results.map((text) => (
        <Article
          key={text.id ?? docId}
          text={text}
          tasks={text.id ? heads.get(text.id)?.tasks : undefined}
          date={(text.id && dates.get(text.id)) || shortDate(text.at)}
          quoted={quoted}
        />
      ))}
      {status === "CanLoadMore" || status === "LoadingMore" ? <div className="flex justify-center"><LoadMore isLoading={status === "LoadingMore"} onMore={() => loadMore(STEP)} /></div> : null}
    </div>
  )
}

const NO_TASKS: Email["tasks"] = []

const Article = memo(function Article({ text, tasks = NO_TASKS, date, quoted }: { text: Text; tasks?: Email["tasks"]; date: string; quoted: Quoted }) {
  const { name } = text
  // A page kept as one text knows its people only as somebody wrote them down.
  const people = text.id || !text.to ? null : name ? `To ${receiverNames(text.to)}` : text.to
  return (
    <article data-mail={text.id ?? undefined} tabIndex={-1} className="focus-ring -m-1.5 rounded-lg p-1.5">
      <header className="mb-1 flex items-center gap-2.25">
        {name ? <UserAvatar name={name} size="xs" /> : null}
        {name ? <span dir="auto" className="min-w-0 truncate font-medium">{name}</span> : null}
        <MailTasks tasks={tasks} />
        <span className="min-w-11 flex-1 text-right text-xs text-muted-foreground tabular-nums">{date}</span>
      </header>
      <div className={cn(name && "@lg:pl-7.25")}>
        {people ? <p dir="auto" className="mb-2.5 text-xs text-muted-foreground">{people}</p> : null}
        {text.parts ? <MailWords messageId={text.id} parts={text.parts} quoted={quoted} /> : text.id ? <MailText messageId={text.id} quoted={quoted} /> : null}
      </div>
    </article>
  )
})
