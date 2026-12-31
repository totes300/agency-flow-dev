"use client"

import Link from "next/link"
import { DocIcon } from "@/components/docs/doc-icon"
import type { CallRow } from "@/components/mails/list-memory"
import { FoundWords } from "@/components/mails/mail-hits"
import { LINE, Line, ThreadLine } from "@/components/mails/thread-row"
import { docHref, docLabel } from "@/lib/docs/places"
import { mailSubject } from "@/lib/docs/mail"
import type { FoundLine, Phrase } from "@/lib/docs/phrase"
import { cn } from "@/lib/utils"

/** A thread or a call as one line that leads to its page. `phrase`: words looked for; `found`: the line that has them, when the title has not. */
export function CallRowLink({ row, phrase, found, onOpen }: { row: CallRow; phrase?: Phrase; found?: FoundLine | null; onOpen?: () => void }) {
  const words = found ? <span dir="auto"><FoundWords found={found} /></span> : null
  return (
    <Link href={docHref(row.docId)} className={cn(LINE, "rounded-lg hover:bg-muted")} onClick={onOpen}>
      {row.kind === "thread" ? (
        <ThreadLine
          thread={{ subject: row.title, count: row.count, writers: row.writers, lastAt: row.at }}
          subject={<Title text={mailSubject(row.title)} phrase={phrase} />}
        >
          {words ?? <span dir="auto">{row.snippet}</span>}
        </ThreadLine>
      ) : (
        <Line
          who={
            <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
              <DocIcon source={row.source} className="size-3.5 shrink-0" />
              <span className="truncate">{row.source ?? "Page"}</span>
            </span>
          }
          title={<Title text={docLabel({ title: row.title })} phrase={phrase} />}
          at={row.at}
        >
          {words}
        </Line>
      )}
    </Link>
  )
}

function Title({ text, phrase }: { text: string; phrase?: Phrase }) {
  const at = phrase?.pattern.exec(text)
  return at ? <FoundWords found={{ line: text, start: at.index, end: at.index + at[0].length }} /> : text
}
