"use client"

import { useMemo, useState } from "react"
import { EllipsisIcon } from "lucide-react"
import { StaticContent } from "@/components/docs/editor/static-content"
import { MailPicture, MissingPicture } from "@/components/mails/mail-pictures"
import { TiptapLightbox } from "@/components/tasks/tiptap-lightbox"
import { Button } from "@/components/ui/button"
import type { MailPartContent } from "@/convex/docs/mail/content"
import type { Phrase } from "@/lib/docs/phrase"
import { markPhrase, markQuote } from "@/lib/docs/quote"

export type MailPart = MailPartContent

/**
 * The words and pictures of one email, the history it repeats folded behind
 * "•••". The words of `phrase` are marked, without one those of `quote`; when
 * only the history has them, it is open, unless `isPassing`: an email that
 * repeats what is looked for is not the one that said it.
 */
export function MailParts({ parts, quote = null, phrase = null, isPassing = false, className = "doc-text" }: { parts: readonly MailPart[]; quote?: string | null; phrase?: Phrase | null; isPassing?: boolean; className?: string }) {
  const [shown, setShown] = useState({ open: false, index: 0 })
  const marked = useMemo(() => {
    const words = parts.filter((part) => part.type === "words")
    const contents = words.map(({ content }) => content)
    const all = phrase ? markPhrase(contents, phrase) : markQuote(contents, quote)
    return new Map<MailPart, string>(words.map((part, i) => [part, all[i]]))
  }, [parts, phrase, quote])
  const pictures = parts.filter((part) => part.type === "picture")
  const isFound = (part: MailPart) => part.type === "words" && marked.get(part) !== part.content
  const isOwnWord = parts.some((part) => part.type === "words" && !part.quoted && isFound(part))
  // An email that is all history, as somebody forwards one, has nothing else to show.
  const isAllHistory = parts.every((part) => (part.type === "words" ? part.quoted : part.type === "picture" && part.below))

  const pictureOf = (part: (typeof pictures)[number], key: number) => (
    <MailPicture key={key} url={part.url} name={part.name} below={part.below} onOpen={() => setShown({ open: true, index: pictures.indexOf(part) })} />
  )
  const below = pictures.filter((part) => part.below)
  return (
    <>
      {parts.map((part, i) => {
        if (part.type === "missing") return <MissingPicture key={i} name={part.name} />
        if (part.type === "picture") return part.below ? null : pictureOf(part, i)
        const content = marked.get(part)!
        if (!part.quoted || isAllHistory) return <StaticContent key={i} content={content} className={className} />
        return <QuotedPart key={i} content={content} className={className} isWanted={!isPassing && !isOwnWord && isFound(part)} />
      })}
      {below.length > 0 ? <div className="mt-3.5 flex flex-wrap gap-2">{below.map(pictureOf)}</div> : null}
      {pictures.length > 0 ? <TiptapLightbox {...shown} slides={pictures.map(({ url, name }) => ({ src: url, name }))} onClose={() => setShown((was) => ({ ...was, open: false }))} /> : null}
    </>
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
