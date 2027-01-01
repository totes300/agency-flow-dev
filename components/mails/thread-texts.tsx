"use client"

import { memo, useEffect, useMemo } from "react"
import { usePaginatedQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { GmailLink } from "@/components/mails/gmail-link"
import { LoadMore } from "@/components/mails/load-more"
import { MailTasks, type Email } from "@/components/mails/mail-row"
import { MailText, MailWords, type Quoted } from "@/components/mails/mail-text"
import type { Aim } from "@/components/mails/thread-emails"
import { UserAvatar } from "@/components/user-avatar"
import { Skeleton } from "@/components/ui/skeleton"
import { shortDate } from "@/lib/docs/dates"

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
  return (
    <div className="flex flex-col gap-6 px-3 pt-0.5 pb-4">
      {results.map((text) => (
        <Article
          key={text.id}
          text={text}
          tasks={heads.get(text.id)?.tasks}
          gmail={heads.get(text.id)?.gmail}
          date={dates.get(text.id) ?? shortDate(text.at)}
          quoted={quoted}
        />
      ))}
      {status === "CanLoadMore" || status === "LoadingMore" ? <div className="flex justify-center"><LoadMore isLoading={status === "LoadingMore"} onMore={() => loadMore(STEP)} /></div> : null}
    </div>
  )
}

const NO_TASKS: Email["tasks"] = []

const Article = memo(function Article({ text, tasks = NO_TASKS, gmail, date, quoted }: { text: Text; tasks?: Email["tasks"]; gmail?: Email["gmail"]; date: string; quoted: Quoted }) {
  const { name } = text
  return (
    <article data-mail={text.id} tabIndex={-1} className="focus-ring -m-1.5 rounded-lg p-1.5">
      <header className="mb-1 flex items-center gap-2.25">
        <UserAvatar name={name} size="xs" />
        <span dir="auto" className="min-w-0 truncate font-medium">{name}</span>
        <MailTasks tasks={tasks} />
        <span className="min-w-11 flex-1 text-right text-xs text-muted-foreground tabular-nums">{date}</span>
        <GmailLink href={gmail} />
      </header>
      <div className="@lg:pl-7.25">
        {text.parts ? <MailWords messageId={text.id} parts={text.parts} quoted={quoted} /> : <MailText messageId={text.id} quoted={quoted} />}
      </div>
    </article>
  )
})
