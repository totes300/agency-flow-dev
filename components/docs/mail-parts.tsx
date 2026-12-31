"use client"

import { useState } from "react"
import { EllipsisIcon } from "lucide-react"
import { DocContent } from "@/components/docs/editor/doc-content"
import { Button } from "@/components/ui/button"
import { markQuote } from "@/lib/docs/quote"

type Part = { quoted: boolean; content: string }

/**
 * The words of one email, the history it repeats folded behind "•••". With a
 * `quote` its words are marked; when only the history has them, it is open.
 */
export function MailParts({ parts, quote = null, className }: { parts: readonly Part[]; quote?: string | null; className?: string }) {
  const marked = parts.map((part) => ({ ...part, marked: markQuote(part.content, quote) }))
  const found = (part: (typeof marked)[number]) => part.marked !== part.content
  const isOwnWord = marked.some((part) => !part.quoted && found(part))
  // An email that is all history, as somebody forwards one, has nothing else to show.
  const isAllHistory = parts.every((part) => part.quoted)
  return marked.map((part, i) =>
    part.quoted && !isAllHistory ? (
      <QuotedPart key={i} content={part.marked} className={className} startsOpen={!isOwnWord && found(part)} />
    ) : (
      <DocContent key={i} content={part.marked} className={className} />
    ),
  )
}

function QuotedPart({ content, className, startsOpen }: { content: string; className?: string; startsOpen: boolean }) {
  const [isOpen, setIsOpen] = useState(startsOpen)
  return (
    <>
      <Button variant="quiet" size="icon-xs" aria-expanded={isOpen} aria-label={isOpen ? "Hide earlier emails" : "Show earlier emails"} onClick={() => setIsOpen(!isOpen)}>
        <EllipsisIcon />
      </Button>
      {isOpen ? <DocContent content={content} className={className} /> : null}
    </>
  )
}
