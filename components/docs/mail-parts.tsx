"use client"

import { useMemo, useState } from "react"
import { EllipsisIcon } from "lucide-react"
import { StaticContent } from "@/components/docs/editor/static-content"
import { Button } from "@/components/ui/button"
import type { Phrase } from "@/lib/docs/phrase"
import { markPhrase, markQuote } from "@/lib/docs/quote"

export type MailPart = { quoted: boolean; content: string }

/**
 * The words of one email, the history it repeats folded behind "•••". The
 * words of `phrase` are marked, without one those of `quote`; when only the
 * history has them, it is open, unless `isPassing`: an email that repeats what
 * is looked for is not the one that said it.
 */
export function MailParts({ parts, quote = null, phrase = null, isPassing = false, className = "doc-text" }: { parts: readonly MailPart[]; quote?: string | null; phrase?: Phrase | null; isPassing?: boolean; className?: string }) {
  const marked = useMemo(() => {
    const contents = parts.map(({ content }) => content)
    const all = phrase ? markPhrase(contents, phrase) : markQuote(contents, quote)
    return parts.map((part, i) => ({ ...part, marked: all[i] }))
  }, [parts, phrase, quote])
  const found = (part: (typeof marked)[number]) => part.marked !== part.content
  const isOwnWord = marked.some((part) => !part.quoted && found(part))
  // An email that is all history, as somebody forwards one, has nothing else to show.
  const isAllHistory = parts.every((part) => part.quoted)
  return marked.map((part, i) =>
    part.quoted && !isAllHistory ? (
      <QuotedPart key={i} content={part.marked} className={className} isWanted={!isPassing && !isOwnWord && found(part)} />
    ) : (
      <StaticContent key={i} content={part.marked} className={className} />
    ),
  )
}

/** Opens when it is wanted, and closes only when somebody closes it. */
function QuotedPart({ content, className, isWanted }: { content: string; className: string; isWanted: boolean }) {
  const [isOpen, setIsOpen] = useState(isWanted)
  const [wasWanted, setWasWanted] = useState(isWanted)
  if (isWanted !== wasWanted) {
    setWasWanted(isWanted)
    if (isWanted) setIsOpen(true)
  }
  return (
    <>
      <Button variant="quiet" size="icon-xs" aria-expanded={isOpen} aria-label={isOpen ? "Hide earlier emails" : "Show earlier emails"} onClick={() => setIsOpen(!isOpen)}>
        <EllipsisIcon />
      </Button>
      {isOpen ? <StaticContent content={content} className={className} /> : null}
    </>
  )
}
